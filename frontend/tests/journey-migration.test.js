const test = require('node:test');
const assert = require('node:assert/strict');
const {
  migrateLegacyData,
  startAutomaticMigration,
  MIGRATION_MARKER_KEY,
  CAREER_ID,
  ROADMAP_ID
} = require('../journey-migration');
const { createJourneyStore } = require('../journey-store');

const careerResult = {
  careers: [{ title: 'Data Analyst', whyItMatches: 'Python experience', jobRoles: [], skillsNeeded: [] }],
  skillGap: { skillsYouHave: ['Python'], missingSkills: [] }
};
const careerProfile = { educationLevel: 'Undergraduate', degree: 'Computer Science' };
const roadmapData = {
  summary: 'A practical plan',
  stages: [{ name: 'Beginner', milestones: ['Learn SQL', 'Build a dashboard'] }]
};
const milestoneProgress = { '0-0': true, '0-1': false };

function legacyState(overrides = {}) {
  return {
    aiC: careerResult,
    aiCprofile: careerProfile,
    aiR: { data: roadmapData, done: milestoneProgress },
    aiRF: { target: 'possibly unrelated', hours: 2 },
    res: [{ name: 'Do not import' }],
    road: ['SQL'],
    prog: { SQL: 'Completed' },
    ...overrides
  };
}

function makeStorage(raw) {
  const calls = [];
  return {
    calls,
    getItem(key) {
      calls.push(['getItem', key]);
      return raw;
    },
    setItem(...args) { calls.push(['setItem', ...args]); },
    removeItem(...args) { calls.push(['removeItem', ...args]); }
  };
}

function makeStore(seed = []) {
  const records = new Map(seed.map((record) => [record.id, structuredClone(record)]));
  const metadata = new Map();
  const calls = [];
  const store = {
    records,
    metadata,
    calls,
    failCreateId: null,
    failMetadataRead: false,
    failMetadataWrite: false,
    async createRecord(record) {
      calls.push(['createRecord', record.id]);
      if (store.failCreateId === record.id) {
        store.failCreateId = null;
        throw new Error('simulated IndexedDB write failure');
      }
      if (records.has(record.id)) {
        const error = new Error('Key already exists');
        error.name = 'ConstraintError';
        throw error;
      }
      records.set(record.id, structuredClone(record));
    },
    async getRecord(id) {
      calls.push(['getRecord', id]);
      return records.has(id) ? structuredClone(records.get(id)) : null;
    },
    async getMetadata(key) {
      calls.push(['getMetadata', key]);
      if (store.failMetadataRead) throw new Error('simulated IndexedDB read failure');
      return metadata.has(key) ? structuredClone(metadata.get(key)) : undefined;
    },
    async setMetadata(key, value) {
      calls.push(['setMetadata', key]);
      if (store.failMetadataWrite) throw new Error('simulated IndexedDB metadata write failure');
      metadata.set(key, structuredClone(value));
    }
  };
  return store;
}

const fixedNow = () => new Date('2026-12-16T20:00:00.000Z');

function makeRoot({ storage = makeStorage(JSON.stringify(legacyState())), store = makeStore(), locks } = {}) {
  const timers = [];
  const root = {
    JourneyStore: store,
    navigator: locks ? { locks } : {},
    setTimeout(callback) {
      timers.push(callback);
      return timers.length;
    },
    console: { warn() {}, error() {} }
  };
  Object.defineProperty(root, 'localStorage', { value: storage, configurable: true });
  return { root, store, storage, timers };
}

function makeLockManager() {
  let tail = Promise.resolve();
  let active = 0;
  let maximumActive = 0;
  return {
    get maximumActive() { return maximumActive; },
    request(name, options, callback) {
      assert.equal(name, 'skillora-journey-legacy-v1');
      assert.equal(options.mode, 'exclusive');
      const current = tail.then(async () => {
        active++;
        maximumActive = Math.max(maximumActive, active);
        try {
          return await callback();
        } finally {
          active--;
        }
      });
      tail = current.then(() => undefined, () => undefined);
      return current;
    }
  };
}

test('imports valid career and roadmap snapshots with deterministic IDs and import timestamps', async () => {
  const raw = JSON.stringify(legacyState());
  const storage = makeStorage(raw);
  const store = makeStore();
  const result = await migrateLegacyData({ storage, store, now: fixedNow });

  assert.equal(result.status, 'complete');
  assert.deepEqual(storage.calls, [['getItem', 'sk'], ['getItem', 'sk']]);
  assert.deepEqual(result.importedRecordIds, [CAREER_ID, ROADMAP_ID]);
  const career = store.records.get(CAREER_ID);
  const roadmap = store.records.get(ROADMAP_ID);
  assert.equal(career.type, 'career-plan');
  assert.equal(career.title, 'Legacy import: AI Career Assistant');
  assert.deepEqual(career.profile, careerProfile);
  assert.deepEqual(career.result, careerResult);
  assert.equal(career.createdAt, fixedNow().toISOString());
  assert.equal(roadmap.type, 'learning-roadmap');
  assert.equal(roadmap.title, 'Legacy import: AI learning roadmap');
  assert.deepEqual(roadmap.request, {});
  assert.deepEqual(roadmap.roadmap, roadmapData);
  assert.deepEqual(roadmap.milestoneProgress, milestoneProgress);
  assert.equal(roadmap.createdAt, fixedNow().toISOString());
  assert.deepEqual(store.metadata.get(MIGRATION_MARKER_KEY), {
    migrationId: 'legacy-v1',
    status: 'complete',
    recordIds: [CAREER_ID, ROADMAP_ID]
  });
});

test('repeated migration is idempotent and leaves completed records unchanged', async () => {
  const storage = makeStorage(JSON.stringify(legacyState()));
  const store = makeStore();
  await migrateLegacyData({ storage, store, now: fixedNow });
  const before = [...store.records].map(([id, record]) => [id, structuredClone(record)]);

  const repeated = await migrateLegacyData({
    storage: makeStorage(JSON.stringify(legacyState({ aiC: { careers: [{ title: 'Changed later' }] } }))),
    store,
    now: () => new Date('2030-01-01T00:00:00.000Z')
  });

  assert.equal(repeated.status, 'already-complete');
  assert.deepEqual([...store.records], before);
  assert.equal(store.calls.filter(([name]) => name === 'createRecord').length, 2);
});

test('retry after partial import verifies the prior record and imports the missing one', async () => {
  const storage = makeStorage(JSON.stringify(legacyState()));
  const store = makeStore();
  store.failCreateId = ROADMAP_ID;

  const interrupted = await migrateLegacyData({ storage, store, now: fixedNow });
  assert.equal(interrupted.status, 'failed');
  assert.deepEqual(interrupted.completedRecordIds, [CAREER_ID]);
  assert.equal(store.records.has(CAREER_ID), true);
  assert.equal(store.records.has(ROADMAP_ID), false);
  assert.equal(store.metadata.has(MIGRATION_MARKER_KEY), false);

  const retried = await migrateLegacyData({ storage, store, now: fixedNow });
  assert.equal(retried.status, 'complete');
  assert.deepEqual(retried.verifiedRecordIds, [CAREER_ID]);
  assert.deepEqual(retried.importedRecordIds, [ROADMAP_ID]);
  assert.equal(store.records.size, 2);
});

test('conflicting deterministic IDs are reported without overwriting the record or setting the marker', async () => {
  const existing = {
    id: CAREER_ID,
    type: 'career-plan',
    title: 'A user-created record',
    createdAt: fixedNow().toISOString(),
    schemaVersion: 1,
    profile: { degree: 'Different' },
    result: { careers: [{ title: 'Other' }] }
  };
  const store = makeStore([existing]);
  const result = await migrateLegacyData({
    storage: makeStorage(JSON.stringify(legacyState())),
    store,
    now: fixedNow
  });

  assert.equal(result.status, 'conflict');
  assert.equal(result.id, CAREER_ID);
  assert.deepEqual(store.records.get(CAREER_ID), existing);
  assert.equal(store.records.has(ROADMAP_ID), false);
  assert.equal(store.metadata.has(MIGRATION_MARKER_KEY), false);
});

test('missing or malformed localStorage data never sets a migration marker', async () => {
  const store = makeStore();
  const missingStorage = makeStorage(null);
  assert.equal((await migrateLegacyData({ storage: missingStorage, store })).status, 'missing-data');
  const malformedStorage = makeStorage('{"aiC":');
  assert.equal((await migrateLegacyData({ storage: malformedStorage, store })).status, 'invalid-data');
  assert.equal(store.metadata.size, 0);
  assert.equal(missingStorage.calls.some(([name]) => name !== 'getItem'), false);
});

test('invalid saved AI data does not import or mark completion', async () => {
  const store = makeStore();
  const result = await migrateLegacyData({
    storage: makeStorage(JSON.stringify(legacyState({ aiCprofile: null }))),
    store,
    now: fixedNow
  });
  assert.equal(result.status, 'invalid-data');
  assert.equal(store.records.size, 0);
  assert.equal(store.metadata.size, 0);
});

test('storage is read-only and never imports crafted resumes, skill roadmaps, or raw resume data', async () => {
  const raw = JSON.stringify(legacyState({
    resumeText: 'private resume text',
    uploadedFile: 'private upload',
    res: [{ name: 'crafted resume', d: { p: { name: 'A' } } }],
    road: ['SQL', 'Git'],
    prog: { SQL: 'Completed' }
  }));
  const storage = makeStorage(raw);
  const store = makeStore();
  await migrateLegacyData({ storage, store, now: fixedNow });

  assert.equal(storage.calls.filter(([name]) => name === 'getItem').length, 2);
  assert.equal(storage.calls.some(([name]) => name === 'setItem' || name === 'removeItem'), false);
  assert.equal(store.records.size, 2);
  assert.equal([...store.records.values()].some((record) =>
    JSON.stringify(record).includes('private resume text') ||
    JSON.stringify(record).includes('private upload') ||
    record.type === 'resume-analysis'), false);
  assert.equal(storage.calls.some(([name]) => name === 'setItem' || name === 'removeItem'), false);
  assert.equal(raw, JSON.stringify(legacyState({
    resumeText: 'private resume text',
    uploadedFile: 'private upload',
    res: [{ name: 'crafted resume', d: { p: { name: 'A' } } }],
    road: ['SQL', 'Git'],
    prog: { SQL: 'Completed' }
  })));
});

test('IndexedDB read, record-write, and marker-write failures do not falsely complete migration', async (t) => {
  await t.test('metadata read failure', async () => {
    const store = makeStore();
    store.failMetadataRead = true;
    const result = await migrateLegacyData({ storage: makeStorage(JSON.stringify(legacyState())), store });
    assert.equal(result.status, 'failed');
    assert.equal(store.records.size, 0);
    assert.equal(store.metadata.size, 0);
  });

  await t.test('record write failure', async () => {
    const store = makeStore();
    store.failCreateId = CAREER_ID;
    const result = await migrateLegacyData({ storage: makeStorage(JSON.stringify(legacyState())), store });
    assert.equal(result.status, 'failed');
    assert.equal(store.metadata.size, 0);
  });

  await t.test('metadata marker write failure', async () => {
    const raw = JSON.stringify(legacyState());
    const storage = makeStorage(raw);
    const store = makeStore();
    store.failMetadataWrite = true;
    const result = await migrateLegacyData({ storage, store, now: fixedNow });
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.completedRecordIds, [CAREER_ID, ROADMAP_ID]);
    assert.equal(store.records.size, 2);
    assert.equal(store.metadata.size, 0);
    assert.deepEqual(storage.calls, [['getItem', 'sk'], ['getItem', 'sk']]);
  });
});

test('an unavailable IndexedDB leaves legacy localStorage unchanged and writes no marker', async () => {
  const raw = JSON.stringify(legacyState());
  const storage = makeStorage(raw);
  const store = createJourneyStore({
    indexedDB: { open() { throw new Error('IndexedDB unavailable'); } }
  });
  const result = await migrateLegacyData({ storage, store, now: fixedNow });

  assert.equal(result.status, 'failed');
  assert.match(result.message, /migration marker/);
  assert.deepEqual(storage.calls, [['getItem', 'sk']]);
});

test('automatic migration is deferred until the scheduled callback runs', async () => {
  const setup = makeRoot({ locks: makeLockManager() });
  const pending = startAutomaticMigration(setup.root);

  assert.equal(setup.timers.length, 1);
  assert.equal(setup.store.calls.length, 0);
  setup.timers[0]();
  const result = await pending;

  assert.equal(result.status, 'complete');
  assert.equal(setup.store.records.size, 2);
});

test('restricted localStorage access is caught without a synchronous throw', async () => {
  const setup = makeRoot({ locks: makeLockManager() });
  Object.defineProperty(setup.root, 'localStorage', {
    configurable: true,
    get() { throw new Error('Storage access denied'); }
  });

  let pending;
  assert.doesNotThrow(() => { pending = startAutomaticMigration(setup.root); });
  const result = await pending;

  assert.equal(result.status, 'failed');
  assert.equal(setup.timers.length, 0);
  assert.equal(setup.store.calls.length, 0);
});

test('concurrent automatic migration requests across tabs serialize through Web Locks', async () => {
  const locks = makeLockManager();
  const first = makeRoot({ locks });
  const second = makeRoot({ storage: first.storage, store: first.store, locks });
  const firstPending = startAutomaticMigration(first.root);
  const secondPending = startAutomaticMigration(second.root);

  first.timers[0]();
  second.timers[0]();
  const results = await Promise.all([firstPending, secondPending]);

  assert.deepEqual(results.map((result) => result.status).sort(), ['already-complete', 'complete']);
  assert.equal(locks.maximumActive, 1);
  assert.equal(first.store.calls.filter(([name]) => name === 'createRecord').length, 2);
});

test('missing Web Locks fails closed without importing or marking migration complete', async () => {
  const setup = makeRoot();
  const pending = startAutomaticMigration(setup.root);
  setup.timers[0]();
  const result = await pending;

  assert.equal(result.status, 'lock-unavailable');
  assert.equal(setup.storage.calls.length, 0);
  assert.equal(setup.store.records.size, 0);
  assert.equal(setup.store.metadata.size, 0);
});

test('changed legacy data is not marked complete after records are imported', async () => {
  const original = JSON.stringify(legacyState());
  const changed = JSON.stringify(legacyState({ aiC: { careers: [{ title: 'Updated plan' }] } }));
  let reads = 0;
  const storage = {
    getItem(key) {
      assert.equal(key, 'sk');
      reads++;
      return reads === 1 ? original : changed;
    }
  };
  const store = makeStore();
  const result = await migrateLegacyData({ storage, store, now: fixedNow });

  assert.equal(result.status, 'changed-data');
  assert.equal(reads, 2);
  assert.equal(store.records.size, 2);
  assert.equal(store.metadata.has(MIGRATION_MARKER_KEY), false);
});

test('a synchronous IndexedDB open failure can be retried after IndexedDB becomes available', async () => {
  let openCalls = 0;
  const database = {
    close() {},
    transaction() {
      const tx = {
        objectStore() {
          return {
            get() {
              const request = {};
              queueMicrotask(() => {
                request.result = undefined;
                if (request.onsuccess) request.onsuccess({ target: request });
                queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
              });
              return request;
            }
          };
        }
      };
      return tx;
    }
  };
  const indexedDB = {
    open() {
      openCalls++;
      if (openCalls === 1) throw new Error('IndexedDB temporarily unavailable');
      const request = {};
      queueMicrotask(() => {
        request.result = database;
        if (request.onsuccess) request.onsuccess({ target: request });
      });
      return request;
    }
  };
  const store = createJourneyStore({ indexedDB });

  await assert.rejects(store.getMetadata('retry-check'), /temporarily unavailable/);
  assert.equal(await store.getMetadata('retry-check'), undefined);
  assert.equal(openCalls, 2);
});

test('an unexpected existing migration marker is not overwritten', async () => {
  const store = makeStore();
  const existingMarker = { status: 'in-progress', source: 'other' };
  store.metadata.set(MIGRATION_MARKER_KEY, existingMarker);
  const result = await migrateLegacyData({
    storage: makeStorage(JSON.stringify(legacyState())),
    store,
    now: fixedNow
  });

  assert.equal(result.status, 'conflict');
  assert.deepEqual(store.metadata.get(MIGRATION_MARKER_KEY), existingMarker);
  assert.equal(store.records.size, 0);
});

test('completed migration markers contain only unique legacy record IDs', async (t) => {
  const cases = [
    ['arbitrary string ID', ['not-a-legacy-id'], 'conflict'],
    ['duplicate IDs', [CAREER_ID, CAREER_ID], 'conflict'],
    ['unknown legacy ID', [CAREER_ID, 'legacy-v1:resume-analysis'], 'conflict'],
    ['valid completed marker', [CAREER_ID, ROADMAP_ID], 'already-complete']
  ];

  for (const [name, recordIds, expectedStatus] of cases) {
    await t.test(name, async () => {
      const store = makeStore();
      const marker = { migrationId: 'legacy-v1', status: 'complete', recordIds };
      store.metadata.set(MIGRATION_MARKER_KEY, marker);

      const result = await migrateLegacyData({
        storage: makeStorage(JSON.stringify(legacyState())),
        store,
        now: fixedNow
      });

      assert.equal(result.status, expectedStatus);
      assert.deepEqual(store.metadata.get(MIGRATION_MARKER_KEY), marker);
      assert.equal(store.records.size, 0);
    });
  }
});
