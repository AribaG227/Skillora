const test = require('node:test');
const assert = require('node:assert/strict');
const { createJourneyStore } = require('../journey-store');
const { migrateLegacyData, CAREER_ID, ROADMAP_ID } = require('../journey-migration');
const JourneyProgress = require('../journey-progress');
const { FakeIndexedDB } = require('./helpers/fake-indexeddb');

const roadmap = { summary: 's', stages: [{ name: 'Beginner', milestones: ['A', 'B', 'C'] }] };
const profile = { degree: 'CS' };
const result = { careers: [{ title: 'Analyst' }] };
const clone = (v) => structuredClone(v);
const storage = (state) => ({ getItem: () => (state ? JSON.stringify(state) : null) });

function setup(aiR) {
  const store = createJourneyStore({ indexedDB: new FakeIndexedDB() });
  const state = { aiR: aiR && clone(aiR) };
  const app = () => JourneyProgress.create({ store, getLearn: () => state.aiR, saveLearn: () => {} });
  return { store, state, app };
}
const road = (id, progress = {}, createdAt = '2026-12-01T00:00:00.000Z', extra = {}) => ({
  id, type: 'learning-roadmap', createdAt, request: { targetCareer: 'X' }, roadmap: clone(roadmap), milestoneProgress: progress, ...extra
});
const copy = (progress, extra) => road(ROADMAP_ID, progress, '2026-12-02T00:00:00.000Z', { request: {}, ...extra });

test('fresh user: a later reload does not re-import saved data', async () => {
  const { store } = setup();
  assert.equal((await migrateLegacyData({ storage: storage(null), store })).status, 'missing-data');
  await store.createRecord({ type: 'career-plan', profile, result });
  await store.createRecord(road('new'));
  const sk = storage({ aiC: result, aiCprofile: profile, aiR: { data: roadmap, done: { '0-0': true } } });
  for (let i = 0; i < 3; i++) await migrateLegacyData({ storage: sk, store });
  assert.equal((await store.listRecords()).length, 2);
});

test('existing user: legacy data is imported once and Learn links to it', async () => {
  const aiR = { data: roadmap, done: { '0-0': true } };
  const { store, state, app } = setup(aiR);
  const sk = storage({ aiR });
  await migrateLegacyData({ storage: sk, store });
  await migrateLegacyData({ storage: sk, store });
  const out = await app().sync();
  assert.equal((await store.listRecords()).length, 1);
  assert.equal(state.aiR.recordId, ROADMAP_ID);
  assert.deepEqual(out.conflicts, []);
  assert.deepEqual((await store.getRecord(ROADMAP_ID)).milestoneProgress, { '0-0': true });
});

test('only exact legacy copies are hidden, and nothing is deleted', async () => {
  const { store, app } = setup();
  const plan = (id, createdAt, extra = {}) => ({ id, type: 'career-plan', createdAt, profile, result, ...extra });
  await store.createRecord(plan('one', '2026-12-01T00:00:00.000Z'));
  await store.createRecord(plan('two', '2026-12-01T01:00:00.000Z'));
  await store.createRecord(plan(CAREER_ID, '2026-12-02T00:00:00.000Z'));
  assert.deepEqual([...(await app().sync()).hidden], [CAREER_ID]);
  assert.equal((await store.listRecords()).length, 3);
});

test('near matches and legacy records that came first stay visible', async () => {
  const older = setup();
  await older.store.createRecord(road('later', {}, '2026-12-03T00:00:00.000Z'));
  await older.store.createRecord(copy({}));
  assert.equal((await older.app().sync()).hidden.size, 0);
  const different = setup();
  await different.store.createRecord(road('a'));
  await different.store.createRecord(copy({}, { roadmap: { ...roadmap, summary: 'other' } }));
  assert.equal((await different.app().sync()).hidden.size, 0);
});

test('disagreements are reported and left unapplied until the user chooses', async () => {
  const { store, state, app } = setup({ data: roadmap, done: { '0-0': false, '0-2': true } });
  await store.createRecord(road('a', { '0-1': true }));
  await store.createRecord(copy({ '0-0': true }));
  const progress = app();
  const first = await progress.sync();
  assert.deepEqual(first.conflicts.map((c) => [c.label, c.values]), [['A', { Learn: false, 'Imported copy': true }]]);
  assert.equal(first.hidden.size, 0);
  assert.deepEqual((await store.getRecord('a')).milestoneProgress, { '0-1': true, '0-2': true });
  assert.deepEqual(state.aiR.done, { '0-0': false, '0-1': true, '0-2': true });
  assert.equal((await app().sync()).conflicts.length, 1, 'still pending after a reload');
  const meta = await store.getMetadata('progress-sync:a');
  assert.deepEqual(meta.backups[0].record, { '0-1': true });
  assert.deepEqual(meta.backups[0].sources.map((s) => s.progress), [{ '0-0': false, '0-2': true }, { '0-0': true }]);
  assert.deepEqual((await store.getRecord(ROADMAP_ID)).milestoneProgress, { '0-0': true }, 'copy untouched');
});

for (const choice of [true, false]) {
  test(`choosing ${choice ? 'ticked' : 'unticked'} applies once and survives reloads`, async () => {
    const { store, state, app } = setup({ data: roadmap, done: { '0-0': false } });
    await store.createRecord(road('a', { '0-0': true }));
    const progress = app();
    await progress.resolve((await progress.sync()).conflicts, choice);
    for (let i = 0; i < 3; i++) assert.deepEqual((await app().sync()).conflicts, []);
    assert.equal((await store.getRecord('a')).milestoneProgress['0-0'], choice);
    assert.equal(state.aiR.done['0-0'], choice);
  });
}

test('ticks and unticks sync both ways without being restored', async () => {
  const { store, state, app } = setup({ data: roadmap, done: {} });
  await store.createRecord(road('a'));
  await store.createRecord(copy({ '0-1': true }));
  const progress = app();
  await progress.sync();
  await progress.set('a', '0-0', true);
  assert.equal(state.aiR.done['0-0'], true);
  await progress.set('a', '0-1', false);
  await app().sync();
  assert.deepEqual((await store.getRecord('a')).milestoneProgress, { '0-0': true, '0-1': false });
  assert.equal(state.aiR.done['0-1'], false);
});

test('a failed save is retried, and a deleted record is not recreated', async () => {
  const { store, state, app } = setup({ data: roadmap, done: { '0-0': true }, recordId: 'a', unsynced: { '0-0': true } });
  await store.createRecord(road('a', { '0-0': false }));
  await app().sync();
  assert.equal((await store.getRecord('a')).milestoneProgress['0-0'], true);
  assert.equal(state.aiR.unsynced, undefined);
  await store.deleteRecord('a');
  await app().sync();
  assert.equal((await store.listRecords()).length, 0);
  assert.equal(state.aiR.done['0-0'], true);
});
