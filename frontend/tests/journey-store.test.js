const test = require('node:test');
const assert = require('node:assert/strict');
const { createJourneyStore, DATABASE_NAME, DATABASE_VERSION } = require('../journey-store');

class FakeRequest {}

class FakeDatabase {
  constructor(name) {
    this.name = name;
    this.objectStoreNames = { contains: (storeName) => this.stores.has(storeName) };
    this.stores = new Map();
  }
  createObjectStore(name, options) {
    const store = new FakeObjectStore(this, name, options.keyPath);
    this.stores.set(name, store);
    return store;
  }
  transaction(names, mode) {
    return new FakeTransaction(this, Array.isArray(names) ? names : [names], mode);
  }
  close() {}
}

class FakeObjectStore {
  constructor(database, name, keyPath) {
    this.database = database;
    this.name = name;
    this.keyPath = keyPath;
    this.indexes = new Set();
    this.records = new Map();
  }
  createIndex(name) { this.indexes.add(name); }
  index(name) {
    assert.ok(this.indexes.has(name), `index ${name} exists`);
    return {
      getAll: (value) => this.request(() => [...this.records.values()].filter((item) => item[name] === value))
    };
  }
  add(value) {
    return this.request(() => {
      const key = value[this.keyPath];
      if (this.records.has(key)) {
        const error = new Error('Key already exists');
        error.name = 'ConstraintError';
        throw error;
      }
      this.records.set(key, structuredClone(value));
      return key;
    });
  }
  put(value) {
    return this.request(() => {
      const key = value[this.keyPath];
      this.records.set(key, structuredClone(value));
      return key;
    });
  }
  get(key) { return this.request(() => this.records.has(key) ? structuredClone(this.records.get(key)) : undefined); }
  getAll() { return this.request(() => [...this.records.values()].map((item) => structuredClone(item))); }
  delete(key) { return this.request(() => this.records.delete(key)); }
  request(operation) {
    const request = new FakeRequest();
    this.transaction.request(operation, request);
    return request;
  }
}

class FakeTransaction {
  constructor(database, names, mode) {
    this.database = database;
    this.names = names;
    this.mode = mode;
    this.pending = 0;
    this.finished = false;
    this.error = null;
    queueMicrotask(() => this.finishIfIdle());
  }
  objectStore(name) {
    assert.ok(this.names.includes(name));
    const store = this.database.stores.get(name);
    store.transaction = this;
    return store;
  }
  request(operation, request) {
    this.pending++;
    queueMicrotask(() => {
      if (this.finished) return;
      try {
        request.result = operation();
        if (request.onsuccess) request.onsuccess({ target: request });
      } catch (error) {
        this.error = error;
        request.error = error;
        if (request.onerror) request.onerror({ target: request });
        this.abort();
        return;
      }
      this.pending--;
      this.finishIfIdle();
    });
  }
  finishIfIdle() {
    if (this.finished || this.pending) return;
    this.finished = true;
    queueMicrotask(() => { if (this.oncomplete) this.oncomplete(); });
  }
  abort() {
    if (this.finished) return;
    this.finished = true;
    queueMicrotask(() => { if (this.onabort) this.onabort(); });
  }
}

class FakeIndexedDB {
  constructor() { this.databases = new Map(); }
  open(name, version) {
    const request = new FakeRequest();
    queueMicrotask(() => {
      let db = this.databases.get(name);
      const isNew = !db;
      if (!db) {
        db = new FakeDatabase(name);
        this.databases.set(name, db);
      }
      request.result = db;
      if (isNew || version > DATABASE_VERSION) {
        if (request.onupgradeneeded) request.onupgradeneeded({ target: request });
      }
      queueMicrotask(() => { if (request.onsuccess) request.onsuccess({ target: request }); });
    });
    return request;
  }
}

function makeStore() {
  return createJourneyStore({
    indexedDB: new FakeIndexedDB(),
    crypto: { randomUUID: () => `id-${Math.random().toString(16).slice(2)}` }
  });
}

const resumeRecord = (extra = {}) => ({
  type: 'resume-analysis',
  sourceLabel: 'resume.pdf',
  feedback: { overallFeedback: 'Clear experience section.' },
  ...extra
});

test('creates separate records, assigns IDs and returns newest records first', async () => {
  const store = makeStore();
  const older = await store.createRecord({
    type: 'career-plan',
    title: 'Career plan',
    createdAt: '2026-01-01T00:00:00.000Z',
    profile: { degree: 'Computer Science' },
    result: { careers: [{ title: 'Analyst' }] }
  });
  const newer = await store.createRecord({
    ...resumeRecord(),
    createdAt: '2026-02-01T00:00:00.000Z'
  });

  assert.ok(older.id);
  assert.ok(newer.id);
  assert.notEqual(older.id, newer.id);
  assert.equal(older.schemaVersion, 1);
  assert.deepEqual((await store.listRecords()).map((record) => record.id), [newer.id, older.id]);
  assert.deepEqual((await store.listRecords({ type: 'resume-analysis' })).map((record) => record.id), [newer.id]);
});

test('resume history stores feedback and source label without accepting raw resume content', async () => {
  const store = makeStore();
  const record = await store.createRecord(resumeRecord({ resumeText: 'private resume text' }));
  const loaded = await store.getRecord(record.id);

  assert.equal(loaded.sourceLabel, 'resume.pdf');
  assert.deepEqual(loaded.feedback, { overallFeedback: 'Clear experience section.' });
  assert.equal(Object.hasOwn(loaded, 'resumeText'), false);
  assert.equal(Object.hasOwn(loaded, 'file'), false);
});

test('roadmap milestone updates are isolated to the selected record', async () => {
  const store = makeStore();
  const first = await store.createRecord({
    type: 'learning-roadmap',
    request: { targetCareer: 'Data Analyst' },
    roadmap: { stages: [{ milestones: ['Build a dashboard'] }] }
  });
  const second = await store.createRecord({
    type: 'learning-roadmap',
    request: { targetCareer: 'Backend Developer' },
    roadmap: { stages: [{ milestones: ['Build an API'] }] }
  });

  await store.updateRoadmapMilestone(first.id, '0-0', true);
  assert.deepEqual((await store.getRecord(first.id)).milestoneProgress, { '0-0': true });
  assert.deepEqual((await store.getRecord(second.id)).milestoneProgress, {});
});

test('duplicate IDs do not overwrite records; delete affects only the requested ID', async () => {
  const store = makeStore();
  const original = await store.createRecord(resumeRecord({ id: 'preserve-me' }));

  await assert.rejects(store.createRecord(resumeRecord({
    id: 'preserve-me',
    feedback: { overallFeedback: 'replacement' }
  })), { name: 'ConstraintError' });
  assert.deepEqual((await store.getRecord('preserve-me')).feedback, original.feedback);
  assert.equal(await store.deleteRecord('preserve-me'), true);
  assert.equal(await store.getRecord('preserve-me'), null);
  assert.equal(await store.deleteRecord('preserve-me'), false);
});

test('metadata operations persist values separately from Journey records', async () => {
  const store = makeStore();
  await store.setMetadata('migration-v1', { completed: true });

  assert.deepEqual(await store.getMetadata('migration-v1'), { completed: true });
  assert.deepEqual(await store.listRecords(), []);
});

test('rejects invalid record shapes and milestone changes on non-roadmap records', async () => {
  const store = makeStore();
  await assert.rejects(store.createRecord({ type: 'resume-analysis', feedback: 'not an object' }), TypeError);
  const career = await store.createRecord({
    type: 'career-plan',
    profile: {},
    result: { careers: [] }
  });

  await assert.rejects(store.updateRoadmapMilestone(career.id, '0-0', true), TypeError);
  await assert.rejects(store.updateRoadmapMilestone(career.id, '0-0', 'yes'), TypeError);
});

test('opens the expected versioned database', async () => {
  const indexedDB = new FakeIndexedDB();
  const store = createJourneyStore({ indexedDB, crypto: { randomUUID: () => 'fixed-id' } });
  await store.createRecord(resumeRecord());

  assert.equal(DATABASE_NAME, 'skillora-journey');
  assert.equal(DATABASE_VERSION, 1);
  assert.ok(indexedDB.databases.has(DATABASE_NAME));
});
