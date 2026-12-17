const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function load(extra = {}) {
  const elements = {};
  const el = (s) => (elements[s] ||= { innerHTML: '', textContent: '', value: '', focus() {} });
  const sandbox = vm.createContext({
    window: {}, location: { hash: '' }, localStorage: { getItem: () => null, setItem() {} },
    document: { querySelector: el, querySelectorAll: () => [] },
    addEventListener() {}, scrollTo() {}, AbortController, setTimeout, clearTimeout, console, ...extra
  });
  vm.runInContext(read('script.js'), sandbox);
  vm.runInContext(read('ai.js'), sandbox);
  return { run: (code) => vm.runInContext(code, sandbox), el };
}

test('privacy text discloses what is sent and makes no "never uploaded" claim', () => {
  const app = load();
  const pages = ['home', 'match', 'ai', 'learn'].map((p) => app.run(`R.${p}()`));
  for (const html of pages) assert.match(html, /Adaption AI/);
  const all = pages.join('') + read('index.html');
  assert.doesNotMatch(all, /never uploaded|Resumes are processed in your browser|is not stored/);
  assert.match(read('index.html'), /sent|send/);
});

test('PDF.js is opened with eval disabled and text is still extracted', async () => {
  let options;
  const app = load({
    pdfjsLib: {
      GlobalWorkerOptions: {},
      getDocument(o) {
        options = o;
        return { promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [{ str: 'Python developer with several student projects' }] }) }) }) };
      }
    }
  });
  app.run('globalThis.file = { name: "cv.pdf", size: 100, arrayBuffer: async () => new ArrayBuffer(8) }');
  await app.run('up(file)');
  assert.equal(options.isEvalSupported, false);
  assert.equal(app.run('S.ex.skills.includes("Python")'), true);
});

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
for (const [name, fetchImpl] of [
  ['before the reply', (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(abortError())))],
  ['while reading the reply', async (url, { signal }) => ({ ok: true, json: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(abortError()))) })]
]) {
  test(`browser timeout ${name} aborts the request and says so`, async () => {
    let delay;
    const app = load({ fetch: fetchImpl, setTimeout: (fn, ms) => { delay = ms; return setTimeout(fn, 5); } });
    await assert.rejects(app.run('aiPost("/api/roadmap/generate", {})'), /took too long/);
    assert.equal(delay, 90000);
  });
}
