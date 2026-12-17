const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const frontend = path.join(__dirname, '..');

class Element {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.className = '';
    this.textContent = '';
    this.children = [];
    this.parentElement = null;
    this.hidden = false;
    this.attributes = {};
    this.listeners = {};
    this.type = '';
    this.checked = false;
    this.disabled = false;
  }
  append(child) {
    child.parentElement = this;
    this.children.push(child);
  }
  replaceChildren(...children) {
    this.children = [];
    children.forEach((child) => this.append(child));
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) {
    (this.listeners[name] ||= []).push(callback);
  }
  async click() {
    for (const listener of this.listeners.click || []) await listener();
  }
  async change() {
    for (const listener of this.listeners.change || []) await listener();
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  querySelectorAll(selector) {
    const matches = [];
    const selectors = selector.split(',').map((item) => item.trim());
    const match = (element, query) => {
      if (query.startsWith('#')) return element.id === query.slice(1);
      if (query.startsWith('.')) return element.className.split(/\s+/).includes(query.slice(1));
      return element.tagName.toLowerCase() === query.toLowerCase();
    };
    const visit = (element) => {
      for (const child of element.children) {
        if (selectors.some((query) => match(child, query))) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
  get textContentDeep() {
    return this.textContent + this.children.map((child) => child.textContentDeep).join('');
  }
}

function setup({ records = [], failList, failGet, failDelete, failUpdate, confirmValue = true, hash = '#home' } = {}) {
  const nav = new Element('nav', 'nv');
  const app = new Element('main', 'app');
  const externalElements = new Map();
  const recordsById = new Map(records.map((record) => [record.id, structuredClone(record)]));
  const calls = [];
  const confirms = [];
  const listeners = {};
  const journeyStore = {
    async listRecords(options = {}) {
      calls.push(['listRecords', options.type]);
      if (failList) throw new Error('list failed');
      return [...recordsById.values()]
        .filter((record) => !options.type || record.type === options.type)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    },
    async getRecord(id) {
      calls.push(['getRecord', id]);
      if (failGet) throw new Error('get failed');
      return recordsById.has(id) ? structuredClone(recordsById.get(id)) : null;
    },
    async deleteRecord(id) {
      calls.push(['deleteRecord', id]);
      if (failDelete) throw new Error('delete failed');
      return recordsById.delete(id);
    },
    async updateRoadmapMilestone(id, milestoneId, completed) {
      calls.push(['updateRoadmapMilestone', id, milestoneId, completed]);
      if (failUpdate) throw new Error('update failed');
      const record = recordsById.get(id);
      if (!record) return null;
      record.milestoneProgress ||= {};
      record.milestoneProgress[milestoneId] = completed;
      return structuredClone(record);
    }
  };
  const document = {
    querySelector(selector) {
      if (selector === '#nv') return nav;
      if (selector === '#app') return app;
      if (selector === '#journey-content') return app.querySelector(selector);
      return app.querySelector(selector) || externalElements.get(selector) ||
        (selector.startsWith('#journey-content') ? null : externalElements.set(selector, new Element()).get(selector));
    },
    createElement(tag) { return new Element(tag); }
  };
  Object.defineProperty(app, 'innerHTML', {
    set(html) {
      this.html = html;
      this.replaceChildren();
      if (!html.includes('id="journey-content"')) return;
      const root = new Element('div', 'journey-content');
      root.className = 'journey-grid';
      for (const [id, title] of [
        ['resume-vault', 'Resume Vault'],
        ['ai-insights', 'AI Insights'],
        ['my-roadmaps', 'My Roadmaps'],
        ['career-plans', 'Career Plans']
      ]) {
        const section = new Element('section', id);
        const heading = new Element('h2', `${id}-title`);
        heading.textContent = title;
        const status = new Element('p');
        status.className = 'journey-section-status journey-status';
        status.textContent = 'Loading saved history…';
        const list = new Element('div');
        list.className = 'journey-record-list';
        const detail = new Element('div');
        detail.className = 'journey-record-detail';
        detail.hidden = true;
        section.append(heading);
        section.append(status);
        section.append(list);
        section.append(detail);
        root.append(section);
      }
      this.append(root);
    },
    get innerHTML() { return this.html || ''; }
  });
  const localStorageCalls = [];
  const context = vm.createContext({
    AbortController,
    URLSearchParams,
    console,
    document,
    JourneyStore: journeyStore,
    localStorage: {
      getItem(key) { localStorageCalls.push(['getItem', key]); return null; },
      setItem(key, value) { localStorageCalls.push(['setItem', key, value]); }
    },
    location: { hash },
    confirm: (message) => { confirms.push(message); return confirmValue; },
    addEventListener: (name, callback) => { (listeners[name] ||= []).push(callback); },
    scrollTo() {},
    setTimeout,
    clearTimeout,
    window: {}
  });
  vm.runInContext(fs.readFileSync(path.join(frontend, 'script.js'), 'utf8'), context, { filename: 'script.js' });
  vm.runInContext(fs.readFileSync(path.join(frontend, 'journey-store.js'), 'utf8'), context, { filename: 'journey-store.js' });
  context.JourneyStore = journeyStore;
  vm.runInContext(fs.readFileSync(path.join(frontend, 'ai.js'), 'utf8'), context, { filename: 'ai.js' });
  vm.runInContext(fs.readFileSync(path.join(frontend, 'journey-ui.js'), 'utf8'), context, { filename: 'journey-ui.js' });
  return {
    context, app, nav, recordsById, calls, confirms, listeners, localStorageCalls,
    navigate(route) {
      context.location.hash = `#${route}`;
      vm.runInContext('go()', context);
      (listeners.hashchange || []).forEach((listener) => listener());
    },
    root: () => app.querySelector('#journey-content'),
    section: (id) => app.querySelector(`#${id}`),
    findButton(sectionId, label) {
      return this.section(sectionId).querySelectorAll('button')
        .find((button) => button.textContent === label);
    }
  };
}

function recordsFixture() {
  return [
    {
      id: 'resume-1',
      type: 'resume-analysis',
      sourceLabel: 'resume.pdf',
      createdAt: '2026-03-01T10:00:00.000Z',
      feedback: { overallFeedback: 'Add quantified impact.', improvements: ['Show <img src=x onerror=alert(1)>'] }
    },
    {
      id: 'career-1',
      type: 'career-plan',
      title: 'Career plan: Analyst',
      createdAt: '2026-03-02T10:00:00.000Z',
      profile: { degree: 'Computer Science' },
      result: { careers: [{ title: 'Data Analyst' }], skillGap: { missingSkills: [{ skill: '<script>alert(1)</script>' }] } }
    },
    {
      id: 'roadmap-1',
      type: 'learning-roadmap',
      title: 'Roadmap: Analytics',
      createdAt: '2026-03-03T10:00:00.000Z',
      request: { targetCareer: 'Data Analyst', hoursPerWeek: 6 },
      roadmap: { summary: 'Learn SQL.', stages: [{ milestones: ['Build reports'] }] },
      milestoneProgress: {}
    }
  ];
}

const flush = () => new Promise(setImmediate);

test('lists each record type separately and shows source/title/date', async () => {
  const app = setup({ records: recordsFixture(), hash: '#journey' });
  await flush();
  assert.deepEqual(app.calls.filter(([name]) => name === 'listRecords').map(([, type]) => type).sort(),
    ['career-plan', 'learning-roadmap', 'resume-analysis']);
  assert.match(app.section('resume-vault').textContentDeep, /resume\.pdf/);
  assert.match(app.section('career-plans').textContentDeep, /Career plan: Analyst/);
  assert.match(app.section('my-roadmaps').textContentDeep, /Roadmap: Analytics/);
  assert.match(app.section('resume-vault').textContentDeep, /2026/);
  assert.equal(app.section('career-plans').querySelectorAll('.journey-record').length, 1);
});

test('preserves newest-first order returned by JourneyStore', async () => {
  const records = recordsFixture();
  records.push({
    ...records[0],
    id: 'resume-newer',
    sourceLabel: 'newer-resume.docx',
    createdAt: '2026-03-05T10:00:00.000Z'
  });
  const app = setup({ records, hash: '#journey' });
  await flush();
  const entries = app.section('resume-vault').querySelectorAll('.journey-record');
  assert.equal(entries.length, 2);
  assert.match(entries[0].textContentDeep, /newer-resume\.docx/);
  assert.match(entries[1].textContentDeep, /resume\.pdf/);
});

test('opens and displays details for each historical record type', async (t) => {
  for (const [sectionId, id, expected] of [
    ['resume-vault', 'resume-1', 'Add quantified impact.'],
    ['career-plans', 'career-1', 'Computer Science'],
    ['my-roadmaps', 'roadmap-1', 'Data Analyst']
  ]) {
    await t.test(sectionId, async () => {
      const app = setup({ records: recordsFixture(), hash: '#journey' });
      await flush();
      await app.findButton(sectionId, 'Open').click();
      await flush();
      const detail = app.section(sectionId).querySelector('.journey-record-detail');
      assert.equal(detail.hidden, false);
      assert.match(detail.textContentDeep, new RegExp(expected));
      assert.ok(app.calls.some(([name, recordId]) => name === 'getRecord' && recordId === id));
      if (sectionId === 'my-roadmaps') {
        assert.match(detail.textContentDeep, /Milestone progress/);
        assert.equal(detail.querySelectorAll('input').length, 1);
        assert.equal(detail.querySelectorAll('input')[0].checked, false);
      }
    });
  }
});

test('historical roadmap milestone progress is saved independently per record', async () => {
  const records = recordsFixture();
  records.push({
    ...structuredClone(records[2]),
    id: 'roadmap-2',
    title: 'Roadmap: Backend',
    createdAt: '2026-03-04T10:00:00.000Z',
    milestoneProgress: { '0-0': true }
  });
  const app = setup({ records, hash: '#journey' });
  await flush();
  const roadmapList = app.section('my-roadmaps').querySelector('.journey-record-list');
  const openButtons = roadmapList.querySelectorAll('button')
    .filter((button) => button.textContent === 'Open');

  await openButtons[0].click();
  await flush();
  const latestCheckbox = app.section('my-roadmaps').querySelector('.journey-record-detail').querySelector('input');
  assert.equal(latestCheckbox.checked, true);
  latestCheckbox.checked = false;
  await latestCheckbox.change();
  await flush();

  assert.deepEqual(app.recordsById.get('roadmap-2').milestoneProgress, { '0-0': false });
  assert.deepEqual(app.recordsById.get('roadmap-1').milestoneProgress, {});
  assert.ok(app.calls.some((call) =>
    call[0] === 'updateRoadmapMilestone' && call[1] === 'roadmap-2' && call[2] === '0-0' && call[3] === false));

  await openButtons[1].click();
  await flush();
  const earlierCheckbox = app.section('my-roadmaps').querySelector('.journey-record-detail').querySelector('input');
  assert.equal(earlierCheckbox.checked, false);
  earlierCheckbox.checked = true;
  await earlierCheckbox.change();
  await flush();
  assert.deepEqual(app.recordsById.get('roadmap-1').milestoneProgress, { '0-0': true });
  assert.deepEqual(app.recordsById.get('roadmap-2').milestoneProgress, { '0-0': false });
});

test('failed historical milestone update restores the checkbox and reports the error', async () => {
  const app = setup({ records: recordsFixture(), failUpdate: true, hash: '#journey' });
  await flush();
  await app.findButton('my-roadmaps', 'Open').click();
  await flush();
  const checkbox = app.section('my-roadmaps').querySelector('.journey-record-detail').querySelector('input');
  checkbox.checked = true;
  await checkbox.change();
  await flush();
  assert.equal(checkbox.checked, false);
  assert.equal(checkbox.disabled, false);
  const status = app.section('my-roadmaps').querySelector('.journey-section-status');
  assert.match(status.textContent, /Could not save milestone progress/);
  assert.equal(status.attributes.role, 'alert');
});

test('a missing saved roadmap is reported when milestone progress cannot be saved', async () => {
  const app = setup({ records: recordsFixture(), hash: '#journey' });
  await flush();
  await app.findButton('my-roadmaps', 'Open').click();
  await flush();
  const checkbox = app.section('my-roadmaps').querySelector('.journey-record-detail').querySelector('input');
  app.recordsById.delete('roadmap-1');
  checkbox.checked = true;
  await checkbox.change();
  await flush();
  assert.equal(checkbox.checked, false);
  const status = app.section('my-roadmaps').querySelector('.journey-section-status');
  assert.match(status.textContent, /could not be found/);
  assert.equal(status.attributes.role, 'alert');
});

test('deletes only the confirmed record and refreshes the relevant lists', async () => {
  const app = setup({ records: recordsFixture(), hash: '#journey' });
  await flush();
  await app.findButton('resume-vault', 'Delete').click();
  await flush();
  assert.equal(app.recordsById.has('resume-1'), false);
  assert.ok(app.confirms[0].includes('resume-1') || app.confirms[0].includes('resume.pdf'));
  assert.equal(app.section('resume-vault').querySelectorAll('.journey-record').length, 0);
  assert.equal(app.calls.filter(([name, type]) => name === 'listRecords' && type === 'resume-analysis').length, 2);
});

test('deleting a career plan refreshes its linked AI Insights without duplication', async () => {
  const app = setup({ records: recordsFixture(), hash: '#journey' });
  await flush();
  assert.equal(app.section('ai-insights').querySelectorAll('.journey-record').length, 1);
  await app.findButton('career-plans', 'Delete').click();
  await flush();
  assert.equal(app.recordsById.has('career-1'), false);
  assert.equal(app.section('career-plans').querySelectorAll('.journey-record').length, 0);
  assert.equal(app.section('ai-insights').querySelectorAll('.journey-record').length, 0);
  assert.equal(app.recordsById.size, 2);
});

test('cancelled deletion leaves record and store unchanged', async () => {
  const app = setup({ records: recordsFixture(), confirmValue: false, hash: '#journey' });
  await flush();
  await app.findButton('resume-vault', 'Delete').click();
  assert.equal(app.recordsById.has('resume-1'), true);
  assert.equal(app.calls.some(([name]) => name === 'deleteRecord'), false);
});

test('empty record types show a clear empty state', async () => {
  const app = setup({ hash: '#journey' });
  await flush();
  for (const id of ['resume-vault', 'ai-insights', 'my-roadmaps', 'career-plans']) {
    assert.match(app.section(id).querySelector('.journey-section-status').textContent, /No .*yet/);
  }
});

test('list, open and delete failures show graceful status messages', async (t) => {
  await t.test('list failures', async () => {
    const app = setup({ failList: true, hash: '#journey' });
    await flush();
    assert.match(app.section('resume-vault').querySelector('.journey-section-status').textContent, /Could not load/);
  });
  await t.test('open failure', async () => {
    const app = setup({ records: recordsFixture(), failGet: true, hash: '#journey' });
    await flush();
    await app.findButton('resume-vault', 'Open').click();
    await flush();
    assert.match(app.section('resume-vault').querySelector('.journey-section-status').textContent, /Could not open/);
  });
  await t.test('delete failure', async () => {
    const app = setup({ records: recordsFixture(), failDelete: true, hash: '#journey' });
    await flush();
    await app.findButton('resume-vault', 'Delete').click();
    await flush();
    assert.match(app.section('resume-vault').querySelector('.journey-section-status').textContent, /Could not delete/);
  });
});

test('missing records during open or delete are reported without changing active state', async (t) => {
  await t.test('missing open record', async () => {
    const app = setup({ records: recordsFixture(), hash: '#journey' });
    await flush();
    app.recordsById.delete('resume-1');
    await app.findButton('resume-vault', 'Open').click();
    await flush();
    assert.match(app.section('resume-vault').querySelector('.journey-section-status').textContent, /could not be found/);
  });
  await t.test('missing delete record', async () => {
    const app = setup({ records: recordsFixture(), hash: '#journey' });
    await flush();
    app.recordsById.delete('resume-1');
    await app.findButton('resume-vault', 'Delete').click();
    await flush();
    assert.match(app.section('resume-vault').querySelector('.journey-section-status').textContent, /was not found/);
  });
});

test('saved hostile content is rendered as text, never parsed as HTML', async () => {
  const app = setup({ records: recordsFixture(), hash: '#journey' });
  await flush();
  await app.findButton('resume-vault', 'Open').click();
  await flush();
  const detail = app.section('resume-vault').querySelector('.journey-record-detail');
  assert.match(detail.textContentDeep, /<img src=x onerror=alert\(1\)>/);
  assert.equal(detail.querySelectorAll('img,script').length, 0);

  await app.findButton('ai-insights', 'View Career Plan').click();
  await flush();
  const careerDetail = app.section('career-plans').querySelector('.journey-record-detail');
  assert.match(careerDetail.textContentDeep, /<script>alert\(1\)<\/script>/);
  assert.equal(careerDetail.querySelectorAll('script').length, 0);
});

test('AI Insights reuse career-plan IDs and link to the corresponding plan', async () => {
  const app = setup({ records: recordsFixture(), hash: '#journey' });
  await flush();
  assert.equal(app.section('ai-insights').querySelectorAll('.journey-record').length, 1);
  await app.findButton('ai-insights', 'View Career Plan').click();
  await flush();
  assert.ok(app.calls.some(([name, id]) => name === 'getRecord' && id === 'career-1'));
  assert.match(app.section('career-plans').querySelector('.journey-record-detail').textContentDeep, /Computer Science/);
  assert.equal(app.recordsById.size, 3);
});

test('pending loads do not update a route after navigating away', async () => {
  let resolveRecords;
  const app = setup({ hash: '#home' });
  app.context.JourneyStore.listRecords = () => new Promise((resolve) => { resolveRecords = resolve; });
  app.navigate('journey');
  const oldRoot = app.root();
  app.navigate('dashboard');
  resolveRecords([]);
  await flush();
  assert.equal(app.root(), null);
  assert.equal(oldRoot.querySelector('.journey-section-status').textContent, 'Loading saved history…');
});

test('existing routes and active AI/localStorage behavior remain untouched', () => {
  const app = setup({ hash: '#journey' });
  const storageCallCount = app.localStorageCalls.length;
  for (const route of ['home', 'dashboard', 'discover', 'craft', 'match', 'learn', 'ai']) {
    app.navigate(route);
    assert.ok(app.app.html && app.app.html.length > 0);
    assert.match(app.nav.innerHTML, new RegExp(`href="#${route}" class="on"`));
  }
  assert.equal(app.calls.some(([name]) => name === 'deleteRecord'), false);
  assert.equal(app.localStorageCalls.length, storageCallCount);
});
