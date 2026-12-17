/* Keeps Learn and My Journey on one source of truth for roadmap progress (the IndexedDB record),
   and identifies exact legacy duplicates. Nothing here ever deletes a record. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JourneyProgress = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const LEGACY = { 'career-plan': 'legacy-v1:career-plan', 'learning-roadmap': 'legacy-v1:ai-roadmap' };

  const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
    ? Object.keys(v).sort().reduce((o, k) => { o[k] = canonical(v[k]); return o; }, {}) : v);
  const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
  const isLegacy = (r) => r.id === LEGACY[r.type];
  const sameContent = (a, b) => a.type === b.type && (a.type === 'career-plan'
    ? same(a.profile, b.profile) && same(a.result, b.result)
    : a.type === 'learning-roadmap' && same(a.roadmap, b.roadmap));

  // A verified duplicate: the legacy import of content that was already saved earlier.
  const isExactCopy = (copy, original) => isLegacy(copy) && !isLegacy(original) && sameContent(copy, original) &&
    Date.parse(original.createdAt) < Date.parse(copy.createdAt) &&
    (copy.type !== 'learning-roadmap' || same(copy.request, {}));

  function label(record, key) {
    const [s, m] = key.split('-').map(Number);
    const stage = record.roadmap.stages[s];
    return (stage && stage.milestones && stage.milestones[m]) || key;
  }

  // Merges sources that have not been merged before. Disagreements are recorded, never applied.
  function merge(record, meta, sources) {
    const state = meta || { sources: [], pending: {}, backups: [] };
    const fresh = sources.filter((s) => !state.sources.includes(s.id));
    if (!fresh.length) return { meta: state };
    const progress = { ...record.milestoneProgress };
    const pending = { ...state.pending };
    let changed = false;
    let conflicted = false;
    new Set(fresh.flatMap((s) => Object.keys(s.progress))).forEach((key) => {
      const values = {};
      if (pending[key]) Object.assign(values, pending[key]);
      else if (typeof progress[key] === 'boolean') values['My Journey'] = progress[key];
      fresh.forEach((s) => { if (typeof s.progress[key] === 'boolean') values[s.name] = s.progress[key]; });
      const list = Object.values(values);
      if (list.includes(true) && list.includes(false)) { pending[key] = values; conflicted = true; }
      else if (list.includes(true) && progress[key] !== true) { progress[key] = true; changed = true; }
    });
    const backups = changed || conflicted
      ? state.backups.concat({
        at: new Date().toISOString(),
        record: { ...record.milestoneProgress },
        sources: fresh.map((s) => ({ id: s.id, progress: { ...s.progress } }))
      })
      : state.backups;
    return {
      progress: changed ? progress : undefined,
      meta: { sources: state.sources.concat(fresh.map((s) => s.id)), pending, backups }
    };
  }

  function create({ store, getLearn, saveLearn, ready }) {
    const saving = new WeakSet();
    let tail = Promise.resolve();
    const queue = (task) => {
      const run = tail.then(task);
      tail = run.catch(() => {});
      return run;
    };

    function mirror(learn, record, pending) {
      const done = { ...record.milestoneProgress };
      Object.keys(pending).forEach((key) => { done[key] = false; });
      Object.assign(done, learn.unsynced);
      if (!same(done, learn.done)) { learn.done = done; saveLearn(); }
    }

    async function write(id, changes) {
      const result = await store.syncRoadmapProgress(id, (record, meta) => {
        const state = meta || { sources: [], pending: {}, backups: [] };
        const pending = { ...state.pending };
        Object.keys(changes).forEach((key) => { delete pending[key]; });
        return { progress: { ...record.milestoneProgress, ...changes }, meta: { ...state, pending } };
      });
      const learn = getLearn();
      if (result && learn && learn.recordId === id) { // only the changed keys; sync() mirrors the rest
        learn.done = { ...learn.done, ...changes };
        saveLearn();
      }
      return result && result.record;
    }

    async function run() {
      if (ready) await ready();
      const records = await store.listRecords();
      const roadmaps = records.filter((r) => r.type === 'learning-roadmap');
      const learn = getLearn();
      const usable = learn && learn.data && learn.done;

      if (usable && learn.recordId === undefined && !saving.has(learn)) {
        const matches = roadmaps.filter((r) => same(r.roadmap, learn.data)); // newest first
        const match = matches.find((r) => !isLegacy(r)) || matches[0];
        if (match) { learn.recordId = match.id; saveLearn(); }
      }
      const linked = usable ? roadmaps.find((r) => r.id === learn.recordId) : undefined;
      if (linked && learn.unsynced) {
        const changes = learn.unsynced;
        delete learn.unsynced;
        try { await write(linked.id, changes); } catch (error) { learn.unsynced = changes; throw error; }
        saveLearn();
      }

      const copies = []; // { copy, original }
      records.filter(isLegacy).forEach((copy) => {
        const originals = records.filter((r) => isExactCopy(copy, r));
        const original = originals.find((r) => linked && r.id === linked.id) || originals[0];
        if (original) copies.push({ copy, original });
      });

      const ids = new Set(copies.filter((c) => c.copy.type === 'learning-roadmap').map((c) => c.original.id));
      if (linked) ids.add(linked.id);
      const conflicts = [];
      const unresolved = new Set();
      for (const id of ids) {
        const sources = copies.filter((c) => c.original.id === id)
          .map((c) => ({ id: c.copy.id, name: 'Imported copy', progress: c.copy.milestoneProgress || {} }));
        if (linked && linked.id === id) sources.unshift({ id: 'learn', name: 'Learn', progress: { ...learn.done } });
        const result = await store.syncRoadmapProgress(id, (record, meta) => merge(record, meta, sources));
        if (!result) continue;
        const { record, meta } = result;
        if (linked && linked.id === id) mirror(learn, record, meta.pending);
        Object.keys(meta.pending).forEach((key) => {
          unresolved.add(id);
          conflicts.push({ id, key, label: label(record, key), values: meta.pending[key] });
        });
      }
      const hidden = new Set(copies.filter((c) => !unresolved.has(c.original.id)).map((c) => c.copy.id));
      return { conflicts, hidden };
    }

    return {
      sync: () => queue(run),
      set: (id, key, value) => queue(() => write(id, { [key]: value })),
      resolve: (conflicts, value) => queue(async () => {
        for (const id of new Set(conflicts.map((c) => c.id))) {
          await write(id, Object.fromEntries(conflicts.filter((c) => c.id === id).map((c) => [c.key, value])));
        }
      }),
      saving: (state, on) => { if (on) saving.add(state); else saving.delete(state); }
    };
  }

  // Shared report of disagreeing milestones; nothing changes until the user chooses.
  function notice(conflicts, onChoose) {
    const make = (tag, text, className) => {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      if (className) el.className = className;
      return el;
    };
    const box = make('div', '', 'aierr');
    box.setAttribute('role', 'alert');
    box.append(make('b', 'Some milestone progress disagrees. Nothing changes until you choose.'));
    const list = make('ul');
    conflicts.forEach((c) => {
      const states = Object.entries(c.values).map(([name, v]) => `${name}: ${v ? 'ticked' : 'unticked'}`);
      list.append(make('li', `${c.label} (${states.join(', ')})`));
    });
    box.append(list);
    [['Tick all of these', true], ['Keep them unticked', false]].forEach(([text, value]) => {
      const button = make('button', text, 'btn o sm');
      button.type = 'button';
      button.addEventListener('click', () => onChoose(value));
      box.append(button, ' ');
    });
    return box;
  }

  return { create, merge, isExactCopy, sameContent, notice };
});
