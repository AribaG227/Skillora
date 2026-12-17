(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JourneyStore = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const DATABASE_NAME = 'skillora-journey';
  const DATABASE_VERSION = 1;
  const RECORDS = 'records';
  const METADATA = 'metadata';
  const TYPES = new Set(['resume-analysis', 'career-plan', 'learning-roadmap']);
  const TYPE_TITLES = {
    'resume-analysis': 'Resume analysis',
    'career-plan': 'Career plan',
    'learning-roadmap': 'Learning roadmap'
  };

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  function createJourneyStore(options = {}) {
    let databasePromise;

    function indexedDBApi() {
      const api = options.indexedDB || (typeof globalThis !== 'undefined' && globalThis.indexedDB);
      if (!api) throw new Error('IndexedDB is unavailable in this browser.');
      return api;
    }

    function makeId() {
      const cryptoApi = options.crypto || (typeof globalThis !== 'undefined' && globalThis.crypto);
      if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
      if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
        const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      }
      throw new Error('A secure random ID generator is unavailable.');
    }

    function open() {
      if (databasePromise) return databasePromise;
      let request;
      try {
        request = indexedDBApi().open(DATABASE_NAME, DATABASE_VERSION);
      } catch (error) {
        return Promise.reject(error);
      }
      databasePromise = new Promise((resolve, reject) => {
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(RECORDS)) {
            const records = db.createObjectStore(RECORDS, { keyPath: 'id' });
            records.createIndex('type', 'type', { unique: false });
            records.createIndex('createdAt', 'createdAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(METADATA)) {
            db.createObjectStore(METADATA, { keyPath: 'key' });
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            databasePromise = null;
          };
          resolve(db);
        };
        request.onerror = () => {
          databasePromise = null;
          reject(request.error || new Error('Could not open the Journey database.'));
        };
        request.onblocked = () => {
          databasePromise = null;
          reject(new Error('The Journey database upgrade is blocked by another open tab.'));
        };
      });
      return databasePromise;
    }

    function transact(storeNames, mode, action) {
      return open().then((db) => new Promise((resolve, reject) => {
        let result;
        let actionError;
        let tx;
        try {
          tx = db.transaction(storeNames, mode);
          tx.oncomplete = () => resolve(result);
          tx.onabort = () => reject(actionError || tx.error || new Error('The Journey database transaction was aborted.'));
          tx.onerror = () => {};
          action(tx, (value) => { result = value; });
        } catch (error) {
          actionError = error;
          if (tx) {
            try { tx.abort(); } catch (_) { reject(error); }
          } else reject(error);
        }
      }));
    }

    function recordForInsert(input) {
      if (!isObject(input) || !TYPES.has(input.type)) {
        throw new TypeError('A valid Journey record type is required.');
      }
      const id = input.id === undefined ? makeId() : input.id;
      if (typeof id !== 'string' || !id.trim()) throw new TypeError('Journey record ID must be a non-empty string.');
      const createdAt = input.createdAt === undefined ? new Date().toISOString() : input.createdAt;
      if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) {
        throw new TypeError('Journey record timestamp must be a valid date string.');
      }

      const record = {
        id,
        type: input.type,
        title: typeof input.title === 'string' && input.title.trim() ? input.title.trim() : TYPE_TITLES[input.type],
        createdAt,
        schemaVersion: 1
      };

      if (input.type === 'resume-analysis') {
        if (!isObject(input.feedback)) throw new TypeError('Resume analysis feedback must be an object.');
        record.sourceLabel = typeof input.sourceLabel === 'string' ? input.sourceLabel : '';
        record.feedback = input.feedback;
      } else if (input.type === 'career-plan') {
        if (!isObject(input.profile) || !isObject(input.result)) {
          throw new TypeError('Career plan profile and result must be objects.');
        }
        record.profile = input.profile;
        record.result = input.result;
      } else {
        if (!isObject(input.request) || !isObject(input.roadmap)) {
          throw new TypeError('Learning roadmap request and roadmap must be objects.');
        }
        const progress = input.milestoneProgress === undefined ? {} : input.milestoneProgress;
        if (!isObject(progress) || Object.values(progress).some((value) => typeof value !== 'boolean')) {
          throw new TypeError('Roadmap milestone progress must map milestone IDs to booleans.');
        }
        record.request = input.request;
        record.roadmap = input.roadmap;
        record.milestoneProgress = progress;
      }
      return record;
    }

    async function createRecord(input) {
      const record = recordForInsert(input);
      return transact(RECORDS, 'readwrite', (tx, setResult) => {
        const request = tx.objectStore(RECORDS).add(record);
        request.onsuccess = () => setResult(record);
      });
    }

    function getRecord(id) {
      if (typeof id !== 'string' || !id) return Promise.reject(new TypeError('Journey record ID is required.'));
      return transact(RECORDS, 'readonly', (tx, setResult) => {
        const request = tx.objectStore(RECORDS).get(id);
        request.onsuccess = () => setResult(request.result || null);
      });
    }

    function listRecords({ type } = {}) {
      if (type !== undefined && !TYPES.has(type)) {
        return Promise.reject(new TypeError('Unknown Journey record type.'));
      }
      return transact(RECORDS, 'readonly', (tx, setResult) => {
        const store = tx.objectStore(RECORDS);
        const request = type ? store.index('type').getAll(type) : store.getAll();
        request.onsuccess = () => {
          const records = request.result || [];
          records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id));
          setResult(records);
        };
      });
    }

    function updateRoadmapMilestone(id, milestoneId, completed) {
      if (typeof id !== 'string' || !id) return Promise.reject(new TypeError('Journey record ID is required.'));
      if (typeof milestoneId !== 'string' || !milestoneId) {
        return Promise.reject(new TypeError('Milestone ID is required.'));
      }
      if (typeof completed !== 'boolean') return Promise.reject(new TypeError('Milestone state must be a boolean.'));
      return transact(RECORDS, 'readwrite', (tx, setResult) => {
        const store = tx.objectStore(RECORDS);
        const request = store.get(id);
        request.onsuccess = () => {
          const record = request.result;
          if (!record) {
            setResult(null);
            return;
          }
          if (record.type !== 'learning-roadmap') {
            setResult({ error: new TypeError('Milestone progress can only be updated on a learning roadmap.') });
            return;
          }
          const updated = {
            ...record,
            milestoneProgress: { ...record.milestoneProgress, [milestoneId]: completed },
            updatedAt: new Date().toISOString()
          };
          const put = store.put(updated);
          put.onsuccess = () => setResult(updated);
        };
      }).then((result) => {
        if (result && result.error) throw result.error;
        return result;
      });
    }

    // Reads a roadmap and its sync state, and writes both in one transaction.
    function syncRoadmapProgress(id, compute) {
      if (typeof id !== 'string' || !id) return Promise.reject(new TypeError('Journey record ID is required.'));
      const key = `progress-sync:${id}`;
      return transact([RECORDS, METADATA], 'readwrite', (tx, setResult) => {
        const records = tx.objectStore(RECORDS);
        const metadata = tx.objectStore(METADATA);
        const request = records.get(id);
        request.onsuccess = () => {
          let record = request.result;
          if (!record || record.type !== 'learning-roadmap') {
            setResult(null);
            return;
          }
          const stored = metadata.get(key);
          stored.onsuccess = () => {
            const outcome = compute(record, stored.result && stored.result.value);
            if (outcome.progress) {
              record = { ...record, milestoneProgress: outcome.progress, updatedAt: new Date().toISOString() };
              records.put(record);
            }
            metadata.put({ key, value: outcome.meta });
            setResult({ record, meta: outcome.meta });
          };
        };
      });
    }

    function deleteRecord(id) {
      if (typeof id !== 'string' || !id) return Promise.reject(new TypeError('Journey record ID is required.'));
      return transact(RECORDS, 'readwrite', (tx, setResult) => {
        const store = tx.objectStore(RECORDS);
        const request = store.get(id);
        request.onsuccess = () => {
          if (!request.result) {
            setResult(false);
            return;
          }
          const deletion = store.delete(id);
          deletion.onsuccess = () => setResult(true);
        };
      });
    }

    function getMetadata(key) {
      if (typeof key !== 'string' || !key) return Promise.reject(new TypeError('Metadata key is required.'));
      return transact(METADATA, 'readonly', (tx, setResult) => {
        const request = tx.objectStore(METADATA).get(key);
        request.onsuccess = () => setResult(request.result ? request.result.value : undefined);
      });
    }

    function setMetadata(key, value) {
      if (typeof key !== 'string' || !key) return Promise.reject(new TypeError('Metadata key is required.'));
      return transact(METADATA, 'readwrite', (tx, setResult) => {
        const request = tx.objectStore(METADATA).put({ key, value });
        request.onsuccess = () => setResult(value);
      });
    }

    function close() {
      if (!databasePromise) return Promise.resolve();
      const pending = databasePromise;
      databasePromise = null;
      return pending.then((db) => db.close(), () => {});
    }

    return {
      createRecord,
      getRecord,
      listRecords,
      updateRoadmapMilestone,
      syncRoadmapProgress,
      deleteRecord,
      getMetadata,
      setMetadata,
      close
    };
  }

  return {
    DATABASE_NAME,
    DATABASE_VERSION,
    createJourneyStore,
    ...createJourneyStore()
  };
});
