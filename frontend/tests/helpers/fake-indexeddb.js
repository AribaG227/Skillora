const assert = require('node:assert/strict');
const { DATABASE_VERSION } = require('../../journey-store');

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

module.exports = { FakeIndexedDB };
