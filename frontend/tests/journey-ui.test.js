const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const frontend = path.join(__dirname, '..');

function createApp({ hash = '#home', listRecords = async () => [] } = {}) {
  const elements = new Map();
  const getElement = (selector) => {
    if (!elements.has(selector)) {
      const element = {
        textContent: '',
        value: '',
        checked: false,
        disabled: false,
        setAttribute(name, value) { this[name] = value; },
        scrollIntoView() {}
      };
      let html = '';
      Object.defineProperty(element, 'innerHTML', {
        get: () => html,
        set: (value) => {
          html = value;
          for (const match of value.matchAll(/\bid="([^"]+)"[^>]*>([^<]*)/g)) {
            getElement(`#${match[1]}`).textContent = match[2];
          }
        }
      });
      elements.set(selector, element);
    }
    return elements.get(selector);
  };
  const context = vm.createContext({
    AbortController,
    URLSearchParams,
    console,
    document: {
      querySelector: getElement,
      querySelectorAll: () => []
    },
    localStorage: { getItem: () => null, setItem() {} },
    location: { hash },
    window: { SKILLORA_API: 'http://localhost:3001' },
    JourneyStore: { listRecords },
    addEventListener() {},
    scrollTo() {},
    setTimeout,
    clearTimeout
  });

  for (const file of ['script.js', 'ai.js', 'journey-ui.js']) {
    vm.runInContext(fs.readFileSync(path.join(frontend, file), 'utf8'), context, { filename: file });
  }
  return { context, elements, getElement };
}

test('registers the Journey route and shows its navigation link', () => {
  const { context, getElement } = createApp();
  assert.equal(vm.runInContext("typeof R.journey", context), 'function');

  vm.runInContext("location.hash = '#journey'; go()", context);
  assert.match(getElement('#nv').innerHTML, /href="#journey"[^>]*>My Journey<\/a>/);
  assert.match(getElement('#nv').innerHTML, /href="#journey" class="on"/);
  assert.match(getElement('#app').innerHTML, /<h1>My Journey<\/h1>/);
});

test('renders all four Journey sections', () => {
  const { context } = createApp({ hash: '#journey' });
  const html = getJourneyHtml(context);
  for (const title of ['Resume Vault', 'AI Insights', 'My Roadmaps', 'Career Plans']) {
    assert.ok(html.includes(title), `Journey page includes ${title}`);
  }
});

test('shows loading, empty and error states', async (t) => {
  await t.test('loading then empty state', async () => {
    let resolveRecords;
    const app = createApp({
      hash: '#journey',
      listRecords: () => new Promise((resolve) => { resolveRecords = resolve; })
    });
    assert.match(app.getElement('#journey-load-status').textContent, /Loading/);

    resolveRecords([]);
    await new Promise(setImmediate);
    assert.match(app.getElement('#journey-load-status').textContent, /No Journey records/);
  });

  await t.test('error state when history cannot load', async () => {
    const app = createApp({
      hash: '#journey',
      listRecords: async () => { throw new Error('IndexedDB unavailable'); }
    });
    await vm.runInContext('PS.journey()', app.context);
    assert.match(app.getElement('#journey-load-status').textContent, /could not be loaded/i);
    assert.equal(app.getElement('#journey-load-status').role, 'alert');
  });
});

test('existing routes still render and remain navigable', () => {
  const { context, getElement } = createApp();
  for (const route of ['home', 'dashboard', 'discover', 'craft', 'match', 'learn', 'ai']) {
    vm.runInContext(`location.hash = '#${route}'; go()`, context);
    assert.notEqual(getElement('#app').innerHTML, '', `${route} renders`);
    assert.match(getElement('#nv').innerHTML, new RegExp(`href="#${route}" class="on"`));
  }
  assert.match(getElement('#nv').innerHTML, /href="#journey"/);
});

function getJourneyHtml(context) {
  return vm.runInContext('R.journey()', context);
}
