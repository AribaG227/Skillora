(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.SkilloraJourneyMigration = api;
    api.startAutomaticMigration(root);
  }
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const MIGRATION_ID = 'legacy-v1';
  const MIGRATION_MARKER_KEY = 'legacy-v1:migration';
  const LOCK_NAME = 'skillora-journey-legacy-v1';
  const CAREER_ID = 'legacy-v1:career-plan';
  const ROADMAP_ID = 'legacy-v1:ai-roadmap';
  const LEGACY_RECORD_IDS = new Set([CAREER_ID, ROADMAP_ID]);
  const CAREER_TITLE = 'Legacy import: AI Career Assistant';
  const ROADMAP_TITLE = 'Legacy import: AI learning roadmap';

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (isObject(value)) {
      return Object.keys(value).sort().reduce((result, key) => {
        result[key] = canonical(value[key]);
        return result;
      }, {});
    }
    return value;
  }

  function sameValue(left, right) {
    return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
  }

  function validCareer(state) {
    const hasResult = state.aiC !== undefined && state.aiC !== null;
    const hasProfile = state.aiCprofile !== undefined && state.aiCprofile !== null;
    if (!hasResult && !hasProfile) return { present: false };
    if (!hasResult || !hasProfile || !isObject(state.aiC) || !isObject(state.aiCprofile) ||
        !Array.isArray(state.aiC.careers) || state.aiC.careers.length === 0) {
      return { present: true, error: 'Saved career assistant data is incomplete or invalid.' };
    }
    return {
      present: true,
      record: {
        id: CAREER_ID,
        type: 'career-plan',
        title: CAREER_TITLE,
        profile: state.aiCprofile,
        result: state.aiC
      }
    };
  }

  function validRoadmap(state) {
    if (state.aiR === undefined || state.aiR === null) return { present: false };
    const saved = state.aiR;
    if (!isObject(saved) || !isObject(saved.data) || !Array.isArray(saved.data.stages) ||
        saved.data.stages.length === 0 || !isObject(saved.done) ||
        Object.values(saved.done).some((completed) => typeof completed !== 'boolean')) {
      return { present: true, error: 'Saved AI roadmap data or milestone progress is invalid.' };
    }
    return {
      present: true,
      record: {
        id: ROADMAP_ID,
        type: 'learning-roadmap',
        title: ROADMAP_TITLE,
        request: {},
        roadmap: saved.data,
        milestoneProgress: saved.done
      }
    };
  }

  function expectedStoredRecord(record, createdAt) {
    return { ...record, createdAt, schemaVersion: 1 };
  }

  function matchesImportedRecord(existing, expected) {
    if (!isObject(existing) || existing.id !== expected.id ||
        existing.type !== expected.type || existing.title !== expected.title ||
        existing.schemaVersion !== 1 || typeof existing.createdAt !== 'string' ||
        !Number.isFinite(Date.parse(existing.createdAt))) return false;

    const fields = expected.type === 'career-plan'
      ? ['profile', 'result']
      : ['request', 'roadmap', 'milestoneProgress'];
    return fields.every((field) => sameValue(existing[field], expected[field]));
  }

  function markerIsComplete(marker) {
    if (!isObject(marker) || marker.migrationId !== MIGRATION_ID || marker.status !== 'complete' ||
        !Array.isArray(marker.recordIds)) return false;
    const seen = new Set();
    return marker.recordIds.every((id) => {
      if (!LEGACY_RECORD_IDS.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  async function importOrVerify(record, store, now) {
    let existing;
    try {
      existing = await store.getRecord(record.id);
    } catch (error) {
      return { status: 'failed', message: 'Could not check existing Journey records.', error };
    }

    if (existing) {
      const expected = expectedStoredRecord(record, existing.createdAt);
      if (matchesImportedRecord(existing, expected)) return { status: 'verified', id: record.id };
      return { status: 'conflict', id: record.id, message: `A different Journey record already uses ${record.id}.` };
    }

    // Content already saved by the app itself must not be imported a second time.
    if (typeof store.listRecords === 'function') {
      let sameType;
      try {
        sameType = await store.listRecords({ type: record.type });
      } catch (error) {
        return { status: 'failed', message: 'Could not check existing Journey records.', error };
      }
      const alreadySaved = sameType.some((item) => !LEGACY_RECORD_IDS.has(item.id) &&
        (record.type === 'career-plan' ? ['profile', 'result'] : ['roadmap'])
          .every((field) => sameValue(item[field], record[field])));
      if (alreadySaved) return { status: 'skipped', id: record.id };
    }

    let importedAt;
    try {
      importedAt = new Date(now()).toISOString();
    } catch (error) {
      return { status: 'failed', message: 'Could not create a valid legacy import timestamp.', error };
    }
    const expected = expectedStoredRecord(record, importedAt);

    try {
      await store.createRecord(expected);
    } catch (createError) {
      let afterFailure;
      try {
        afterFailure = await store.getRecord(record.id);
      } catch (readError) {
        return { status: 'failed', message: 'Could not verify a Journey record after an import error.', error: readError };
      }
      if (afterFailure && matchesImportedRecord(afterFailure, expected)) {
        return { status: 'verified', id: record.id };
      }
      if (afterFailure) {
        return { status: 'conflict', id: record.id, message: `A different Journey record already uses ${record.id}.` };
      }
      return { status: 'failed', message: `Could not import ${record.id}.`, error: createError };
    }

    let stored;
    try {
      stored = await store.getRecord(record.id);
    } catch (error) {
      return { status: 'failed', message: 'Could not verify the imported Journey record.', error };
    }
    if (!stored || !matchesImportedRecord(stored, expected)) {
      return {
        status: stored ? 'conflict' : 'failed',
        id: record.id,
        message: stored ? `A different Journey record already uses ${record.id}.` : `The imported record ${record.id} could not be verified.`
      };
    }
    return { status: 'imported', id: record.id };
  }

  async function migrateLegacyData({ storage, store, now = () => new Date() } = {}) {
    if (!storage || typeof storage.getItem !== 'function') {
      return { status: 'failed', message: 'The legacy localStorage data is unavailable.' };
    }
    if (!store || ['createRecord', 'getRecord', 'getMetadata', 'setMetadata'].some((method) => typeof store[method] !== 'function')) {
      return { status: 'failed', message: 'The Journey IndexedDB store is unavailable.' };
    }

    let raw;
    try {
      raw = storage.getItem('sk');
    } catch (error) {
      return { status: 'failed', message: 'Could not read the legacy localStorage data.', error };
    }
    if (raw === null) return { status: 'missing-data', message: 'No legacy Skillora data was found.' };

    let state;
    try {
      state = JSON.parse(raw);
    } catch (error) {
      return { status: 'invalid-data', message: 'The legacy Skillora data is not valid JSON.', error };
    }
    if (!isObject(state)) return { status: 'invalid-data', message: 'The legacy Skillora data must be an object.' };

    const career = validCareer(state);
    const roadmap = validRoadmap(state);
    if (career.error || roadmap.error) {
      return {
        status: 'invalid-data',
        message: [career.error, roadmap.error].filter(Boolean).join(' ')
      };
    }
    const records = [career.record, roadmap.record].filter(Boolean);

    let marker;
    try {
      marker = await store.getMetadata(MIGRATION_MARKER_KEY);
    } catch (error) {
      return { status: 'failed', message: 'Could not check the legacy migration marker.', error };
    }
    if (marker !== undefined) {
      if (markerIsComplete(marker)) return { status: 'already-complete', recordIds: marker.recordIds };
      return { status: 'conflict', message: 'The legacy migration marker already exists with unexpected contents.' };
    }

    const outcomes = [];
    for (const record of records) {
      const outcome = await importOrVerify(record, store, now);
      if (outcome.status === 'failed' || outcome.status === 'conflict') {
        return { ...outcome, completedRecordIds: outcomes.map((item) => item.id) };
      }
      if (outcome.status !== 'skipped') outcomes.push(outcome);
    }

    let latestRaw;
    try {
      latestRaw = storage.getItem('sk');
    } catch (error) {
      return {
        status: 'failed',
        message: 'Could not re-check the legacy data before completing migration.',
        completedRecordIds: outcomes.map((item) => item.id),
        error
      };
    }
    if (latestRaw !== raw) {
      return {
        status: 'changed-data',
        message: 'Legacy data changed during migration; completion was not marked.',
        completedRecordIds: outcomes.map((item) => item.id)
      };
    }

    let latestMarker;
    try {
      latestMarker = await store.getMetadata(MIGRATION_MARKER_KEY);
    } catch (error) {
      return {
        status: 'failed',
        message: 'Could not re-check the legacy migration marker.',
        completedRecordIds: outcomes.map((item) => item.id),
        error
      };
    }
    if (latestMarker !== undefined) {
      if (markerIsComplete(latestMarker)) {
        return { status: 'already-complete', recordIds: latestMarker.recordIds };
      }
      return {
        status: 'conflict',
        message: 'The legacy migration marker already exists with unexpected contents.',
        completedRecordIds: outcomes.map((item) => item.id)
      };
    }

    const recordIds = outcomes.map((item) => item.id);
    const completion = { migrationId: MIGRATION_ID, status: 'complete', recordIds };
    try {
      await store.setMetadata(MIGRATION_MARKER_KEY, completion);
    } catch (error) {
      return {
        status: 'failed',
        message: 'Journey records were imported, but the migration completion marker could not be saved.',
        completedRecordIds: recordIds,
        error
      };
    }
    return {
      status: 'complete',
      importedRecordIds: outcomes.filter((item) => item.status === 'imported').map((item) => item.id),
      verifiedRecordIds: outcomes.filter((item) => item.status === 'verified').map((item) => item.id),
      recordIds
    };
  }

  function report(root, result) {
    if (result.status === 'complete' || result.status === 'already-complete') return result;
    try {
      const logger = root.console && root.console.warn;
      if (typeof logger === 'function') logger.call(root.console, '[journey-migration]', result.message);
    } catch (_) {}
    return result;
  }

  function startAutomaticMigration(root) {
    let storage;
    let store;
    try {
      storage = root.localStorage;
      store = root.JourneyStore;
    } catch (error) {
      const result = { status: 'failed', message: 'Browser storage is unavailable for Journey migration.' };
      root.SkilloraJourneyMigrationPromise = Promise.resolve(report(root, result));
      return root.SkilloraJourneyMigrationPromise;
    }
    if (!storage || !store) {
      const result = { status: 'unavailable', message: 'Journey migration dependencies are unavailable.' };
      root.SkilloraJourneyMigrationPromise = Promise.resolve(report(root, result));
      return root.SkilloraJourneyMigrationPromise;
    }

    let resolveScheduled;
    const scheduled = new Promise((resolve) => { resolveScheduled = resolve; });
    try {
      if (typeof root.setTimeout !== 'function') throw new Error('Deferred startup is unavailable.');
      root.setTimeout(() => resolveScheduled(), 0);
    } catch (error) {
      resolveScheduled({ status: 'failed', message: 'Journey migration could not be deferred safely.', error });
    }

    const pending = scheduled.then((scheduleError) => {
      if (scheduleError) return scheduleError;
      let locks;
      try {
        locks = root.navigator && root.navigator.locks;
      } catch (error) {
        return { status: 'lock-unavailable', message: 'Cross-tab migration locking is unavailable.', error };
      }
      if (!locks || typeof locks.request !== 'function') {
        return { status: 'lock-unavailable', message: 'Web Locks are unavailable; migration was skipped safely.' };
      }
      return locks.request(LOCK_NAME, { mode: 'exclusive' }, () => migrateLegacyData({ storage, store }));
    }).then((result) => report(root, result)).catch((error) => {
      try {
        const logger = root.console && root.console.error;
        if (typeof logger === 'function') logger.call(root.console, '[journey-migration]', error && error.message ? error.message : error);
      } catch (_) {}
      return { status: 'failed', message: 'Journey migration failed.' };
    });
    root.SkilloraJourneyMigrationPromise = pending;
    return pending;
  }

  return {
    MIGRATION_ID,
    MIGRATION_MARKER_KEY,
    CAREER_ID,
    ROADMAP_ID,
    migrateLegacyData,
    startAutomaticMigration
  };
});
