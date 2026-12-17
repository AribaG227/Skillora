const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const frontend = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(frontend, f), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));

const careerResult = {
  careers: [{ title: 'Data Analyst', whyItMatches: 'Strong fit.', jobRoles: ['Analyst'], skillsNeeded: ['SQL'] }],
  skillGap: { skillsYouHave: ['Python'], missingSkills: [{ skill: 'SQL', whyItMatters: 'Useful', priority: 'high' }] },
  roadmap: Object.fromEntries(['beginner', 'intermediate', 'advanced'].map((l) => [l, { skills: [], topics: [], projects: [], objectives: [], outcomes: [] }])),
  actionPlan: { immediateSteps: [], weeklyGoals: [], portfolioProjects: [], internshipPrep: [] }
};
const resumeFeedback = { overallFeedback: 'Add measurable results.', strengths: ['Projects'], skills: { technical: ['JavaScript'], soft: ['Teamwork'] }, weakSections: [], improvements: [], relevantRoles: ['Developer'], skillsToDevelop: ['SQL'], actionItems: ['Add metrics'] };
const roadmapResult = { summary: 'A practical plan.', stages: [{ name: 'Beginner', duration: '4 weeks', skills: ['SQL'], topics: ['Queries'], projects: ['Report'], milestones: ['Complete SQL basics'], outcomes: ['Write queries'] }] };
const quota = () => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });

/* A small fake browser. `hidden` lists selectors that are not on screen (the user is on another page). */
function createApp({ storage = {}, localStorage, fetchImpl, store, JourneyProgress, windowExtra = {}, drafts = [], withReliability = true } = {}) {
  const elements = new Map(), hidden = new Set(), listeners = {}, requests = [];
  let printed = 0;
  const element = (selector) => {
    if (hidden.has(selector)) return null;
    if (!elements.has(selector)) elements.set(selector, { value: '', checked: false, innerHTML: '', textContent: '', disabled: false, style: {}, replaceChildren() {}, scrollIntoView() {}, focus() {} });
    return elements.get(selector);
  };
  const sandbox = {
    console: { warn() {}, error() {} }, setTimeout, clearTimeout, AbortController, URL, Promise, JSON, Object, Array,
    JourneyStore: store, JourneyProgress,
    document: { querySelector: element, querySelectorAll: (s) => (s === '#app [data-draft]' ? drafts : []), getElementById: () => null },
    localStorage: localStorage || { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
    location: { hash: '#home' }, addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, scrollTo() {},
    print: () => { printed++; },
    window: { SKILLORA_API: 'http://localhost:3001', ...windowExtra },
    fetch: async (url, init) => {
      requests.push(String(url));
      if (fetchImpl) return fetchImpl(String(url), init);
      const data = url.endsWith('career/recommend') ? careerResult : url.endsWith('resume/analyze') ? resumeFeedback : roadmapResult;
      return { ok: true, status: 200, json: async () => ({ data }) };
    }
  };
  vm.createContext(sandbox);
  for (const f of withReliability ? ['reliability.js', 'script.js', 'ai.js'] : ['script.js', 'ai.js']) vm.runInContext(read(f), sandbox, { filename: f });
  // Values from the sandbox belong to another realm; cloning them lets deepStrictEqual compare plain data.
  const plain = (v) => (v && typeof v === 'object' && typeof v.then !== 'function' ? JSON.parse(JSON.stringify(v)) : v);
  return { run: (c) => plain(vm.runInContext(c, sandbox)), sandbox, element, hidden, listeners, requests, storage, printed: () => printed, notices: () => (withReliability ? plain(vm.runInContext('Reliability.notices.list()', sandbox)) : []) };
}
const pending = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const okReply = (data) => ({ ok: true, status: 200, json: async () => ({ data }) });

/* ================= 1. Career matching ================= */
const skills = (app, text) => app.run(`ext(${JSON.stringify(text)})`);

test('matching: naming variants and line-break artefacts from PDFs are recognised', () => {
  const app = createApp();
  const got = skills(app, 'Skills: NodeJS, ReactJS, MS Excel, PostgreSQL, Amazon Web Services, Problem-\nsolving, Team\u00a0player, ES6, C plus plus');
  for (const s of ['Node.js', 'React', 'Excel', 'SQL', 'Cloud Computing', 'Problem Solving', 'Teamwork', 'JavaScript', 'C++']) assert.ok(got.includes(s), s + ' missing from ' + got);
  assert.ok(skills(app, 'problem   solving and\nproblem-solving').includes('Problem Solving'));
});

test('matching: everyday words are not counted as skills', () => {
  const app = createApp();
  const no = (text, skill) => assert.ok(!skills(app, text).includes(skill), `"${text}" must not give ${skill}`);
  no('I excel at teamwork and excel in exams.', 'Excel');
  no('Able to react quickly to feedback and react to change', 'React');
  no('Plan C was approved. Vitamin C helps. C-level support. Grade C', 'C');
  no('a node in the linked list', 'Node.js');
  assert.ok(skills(app, 'Technical skills: Python, C, Java').includes('C'));
  assert.ok(skills(app, 'C/C++ and C programming').includes('C'));
  assert.ok(skills(app, 'Tools: python, excel, sql').includes('Excel'));
  assert.ok(skills(app, 'Built a site with React and Node, plus Excel dashboards').includes('Node.js'));
});

test('matching: one half of a two-part skill, or a related tool, is only a partial match', () => {
  const app = createApp();
  const r = (t) => app.run(`extp(${JSON.stringify(t)})`);
  assert.deepEqual([r('Wrote HTML pages').skills.includes('HTML/CSS'), r('Wrote HTML pages').part.includes('HTML/CSS')], [false, true]);
  assert.equal(r('Styled with CSS3 only').part.includes('HTML/CSS'), true);
  assert.equal(r('HTML5 and Sass, CSS3').skills.includes('HTML/CSS'), true);
  assert.equal(r('HTML/CSS').skills.includes('HTML/CSS'), true);
  const k = r('Deployed on Kubernetes (k8s)');
  assert.equal(k.skills.includes('Docker'), false);
  assert.equal(k.part.includes('Docker'), true);
  assert.equal(r('Docker and Kubernetes').skills.includes('Docker'), true);
  assert.deepEqual(r('Docker and Kubernetes').part, []);
});

test('matching: partial and related evidence never becomes a full match, and says why', () => {
  const app = createApp();
  const job = '({req:["Docker","JavaScript","Problem Solving"],pref:["HTML/CSS","Python"]})';
  const c = app.run(`cmp(${job},{skills:["React","Algorithms"],part:["Docker","HTML/CSS"],edu:0,proj:0,exp:0})`);
  const by = Object.fromEntries([...c.rq, ...c.pf].map((x) => [x.s, x]));
  assert.equal(by.Docker.v, 0.5); assert.match(by.Docker.why, /only part/);
  assert.equal(by['HTML/CSS'].v, 0.5);
  assert.equal(by.JavaScript.v, 0.5); assert.match(by.JavaScript.why, /related to React/);
  assert.equal(by['Problem Solving'].v, 0.5); assert.match(by['Problem Solving'].why, /Algorithms/);
  assert.equal(by.Python.v, 0); assert.equal(by.Python.why, '');
  for (const x of Object.values(by)) assert.ok(x.v < 1);
});

test('matching: a resume analysed before this change (no partial list) still compares and renders', () => {
  const app = createApp();
  app.run('S.ex={src:"old",skills:["Python"],edu:1,proj:true,exp:false}; S.job=0');
  const c = app.run('cmp(J[0],S.ex)');
  assert.equal(c.rq.find((x) => x.s === 'Python').v, 1);
  const el = app.element('#cp');
  app.run('cp()');
  assert.match(el.innerHTML, /Match score/);
});

test('matching: the comparison table explains a partial status', () => {
  const app = createApp();
  app.run('S.ex={src:"t",skills:["Python","Data Structures"],part:["Docker"],edu:1,proj:true,exp:true}; S.job=9'); // IBM: Docker preferred
  app.run('cp()');
  assert.match(app.element('#cp').innerHTML, /Partially Matched<\/span> <small>\(only part of this skill is on your resume\)/);
});

/* ================= 2. PDF export ================= */
function printTree() {
  const mk = (id) => { const n = { id, children: [], parentElement: null, cls: new Set() }; n.classList = { add: (c) => n.cls.add(c), remove: (c) => n.cls.delete(c), toggle: (c, on) => (on ? n.cls.add(c) : n.cls.delete(c)) }; return n; };
  const add = (p, c) => { c.parentElement = p; p.children.push(c); return c; };
  const body = mk('body'), header = add(body, mk('header')), main = add(body, mk('main')), footer = add(body, mk('footer'));
  const band1 = add(main, mk('band1')), band2 = add(main, mk('band2')), cr = add(band2, mk('cr'));
  const form = add(cr, mk('form')), right = add(cr, mk('right')), tpl = add(right, mk('templates')), pv = add(right, mk('pv')), note = add(right, mk('note'));
  const all = [body, header, main, footer, band1, band2, cr, form, right, tpl, pv, note];
  return { body, pv, all, hidden: () => all.filter((n) => n.cls.has('pr-hide')).map((n) => n.id) };
}
function printApp() {
  const app = createApp(); const t = printTree(); const msg = { textContent: '' };
  app.sandbox.document.body = t.body;
  app.sandbox.document.querySelectorAll = (s) => (s === '.pr-hide' ? t.all.filter((n) => n.cls.has('pr-hide')) : []);
  const q = app.sandbox.document.querySelector;
  app.sandbox.document.querySelector = (s) => (s === '#pv' ? t.pv : s === '#pdfmsg' ? msg : q(s));
  return { app, t, msg };
}

test('PDF export: the Craft page offers a working print button and no longer points at a non-existent Export menu', () => {
  const app = createApp();
  const html = app.run('R.craft()');
  assert.match(html, /onclick="printResume\(\)"[^>]*>Print \/ Save as PDF</);
  assert.match(html, /Save as PDF” as the destination/);
  assert.doesNotMatch(html, /Export → PDF/);
});

test('PDF export: an empty resume gets a clear message and nothing is printed', () => {
  const { app, msg } = printApp();
  app.run('S.d={}; printResume()');
  assert.match(msg.textContent, /Add some details/);
  assert.equal(app.printed(), 0);
});

test('PDF export: printing keeps only the resume and its ancestors, and afterprint cleans up', () => {
  const { app, t, msg } = printApp();
  app.run('S.d={p:{name:"Asha Rao"}}; printResume()');
  assert.equal(app.printed(), 1);
  assert.equal(t.body.cls.has('pr-on'), true);
  assert.deepEqual(t.hidden().sort(), ['band1', 'footer', 'form', 'header', 'note', 'templates'].sort());
  assert.equal(t.pv.cls.has('pr-hide'), false);
  app.listeners.afterprint.forEach((f) => f());
  assert.equal(t.body.cls.has('pr-on'), false);
  assert.deepEqual(t.hidden(), []);
  assert.equal(msg.textContent, '');
});

test('PDF export: Ctrl+P on the Craft page prints only the resume, other pages print normally', () => {
  const { app, t } = printApp();
  app.run('location.hash="#match"');
  app.listeners.beforeprint.forEach((f) => f());
  assert.equal(t.body.cls.has('pr-on'), false);
  app.run('location.hash="#craft"');
  app.listeners.beforeprint.forEach((f) => f());
  assert.equal(t.body.cls.has('pr-on'), true);
});

test('PDF export: when printing throws, the user is told what to do instead', () => {
  const { app, t, msg } = printApp();
  app.sandbox.print = () => { throw new Error('blocked'); };
  app.run('S.d={p:{name:"Asha"}}; printResume()');
  assert.match(msg.textContent, /Printing could not start/);
  assert.equal(t.body.cls.has('pr-on'), false);
});

test('PDF export: print stylesheet hides everything except the resume and is loaded with the page', () => {
  const css = read('style.css');
  const printBlock = css.slice(css.indexOf('@media print'));
  assert.match(printBlock, /body\.pr-on \.pr-hide[^}]*display:none!important/);
  assert.match(printBlock, /print-color-adjust:exact/);
  assert.doesNotMatch(printBlock, /body \*\{visibility:hidden\}/);
  const html = read('index.html');
  assert.ok(html.indexOf('reliability.js') > -1 && html.indexOf('reliability.js') < html.indexOf('script.js'));
});

/* ================= 3. Form persistence ================= */
function field(props) { return { type: 'text', value: '', checked: false, ...props }; }
function container(name, fields, persist) {
  const attrs = { 'data-draft': name, ...(persist ? { 'data-draft-persist': '' } : {}) };
  const c = { getAttribute: (a) => attrs[a], hasAttribute: (a) => a in attrs, querySelectorAll: () => fields };
  fields.forEach((f) => { f.closest = () => c; });
  return c;
}

test('drafts: the AI and roadmap forms are draft containers kept in browser storage, the paste box is memory-only', () => {
  const app = createApp();
  assert.match(app.run('R.ai()'), /id="aiform" data-draft="career" data-draft-persist/);
  assert.match(app.run('R.learn()'), /data-draft="road" data-draft-persist/);
  const match = app.run('R.match()');
  assert.match(match, /data-draft="paste"><label>Or paste resume text/);
  assert.doesNotMatch(match, /data-draft="paste" data-draft-persist/);
});

test('drafts: typed values are saved, restored after the page is rendered again, and skip files and passwords', () => {
  const live = [field({ id: 'dg', value: 'CSBS' }), field({ id: 'ts', value: 'Python, SQL' }), field({ type: 'checkbox', name: 'int', value: 'Technology', checked: true }),
    field({ type: 'password', id: 'pw', value: 'secret' }), field({ type: 'file', id: 'cv', value: 'C:\\cv.pdf' })];
  const c = container('career', live, true);
  const app = createApp({ drafts: [c] });
  assert.equal(app.run('Reliability.drafts.handle').length, 1);
  assert.equal(app.sandbox.Reliability.drafts.handle(live[0]), true);
  const saved = JSON.parse(app.storage.sk).drafts.career;
  assert.deepEqual(saved, { dg: 'CSBS', ts: 'Python, SQL', '#int=Technology': true });
  assert.doesNotMatch(app.storage.sk, /secret|cv\.pdf/);
  // the form is rendered again with empty fields (what go() does after leaving and returning)
  live[0].value = ''; live[1].value = ''; live[2].checked = false;
  app.run('go()');
  assert.deepEqual([live[0].value, live[1].value, live[2].checked], ['CSBS', 'Python, SQL', true]);
});

test('drafts: a draft survives a full reload because it is in browser storage', () => {
  const first = [field({ id: 'rt', value: 'Data Analyst' }), field({ id: 'rh', type: 'number', value: '9' })];
  const a = createApp({ drafts: [container('road', first, true)] });
  a.sandbox.Reliability.drafts.handle(first[0]);
  const second = [field({ id: 'rt' }), field({ id: 'rh', type: 'number' })];
  createApp({ storage: a.storage, drafts: [container('road', second, true)] }); // reload: go() restores
  assert.deepEqual([second[0].value, second[1].value], ['Data Analyst', '9']);
});

test('drafts: pasted resume text is kept while navigating but never written to browser storage', () => {
  const box = [field({ id: 'pt', value: 'PRIVATE RESUME TEXT Jane Doe' })];
  const c = container('paste', box, false);
  const app = createApp({ drafts: [c] });
  app.sandbox.Reliability.drafts.handle(box[0]);
  assert.doesNotMatch(app.storage.sk || '', /PRIVATE RESUME TEXT/);
  box[0].value = '';
  app.run('go()');
  assert.equal(box[0].value, 'PRIVATE RESUME TEXT Jane Doe');
  const reload = [field({ id: 'pt' })];
  createApp({ storage: app.storage, drafts: [container('paste', reload, false)] });
  assert.equal(reload[0].value, '');
});

test('drafts: oversized values are capped so drafts cannot fill the storage quota', () => {
  const f = [field({ id: 'oi', value: 'x'.repeat(50000) })];
  const app = createApp({ drafts: [container('career', f, true)] });
  app.sandbox.Reliability.drafts.handle(f[0]);
  assert.equal(JSON.parse(app.storage.sk).drafts.career.oi.length, 4000);
});

test('drafts: Craft resume entries are stored as you type and are still there after a reload', () => {
  const a = createApp();
  a.run('R.craft()'); a.run("sf('p',-1,'name','Asha Rao')");
  const b = createApp({ storage: a.storage });
  assert.match(b.run('R.craft()'), /value="Asha Rao"/);
});

/* ================= 4. Loading states ================= */
function careerForm(app) { app.element('#ed').value = 'Undergraduate'; app.element('#dg').value = 'CSBS'; }

test('loading: a running request is shown on return, the button stays disabled and a second click sends nothing', async () => {
  const gate = pending();
  const app = createApp({ fetchImpl: () => gate.promise });
  careerForm(app);
  const run = app.run('aiCareer()');
  await tick();
  const page = app.run('R.ai()');
  assert.match(page, /aibusy/);
  assert.match(page, /id="aigo" onclick="aiCareer\(\)" disabled/);
  await app.run('aiCareer()');
  assert.equal(app.requests.length, 1);
  gate.resolve(okReply(careerResult)); await run;
  assert.doesNotMatch(app.run('R.ai()'), /aibusy/);
  assert.doesNotMatch(app.run('R.ai()'), /id="aigo"[^>]*disabled/);
});

test('loading: a result that arrives while the user is on another page is shown when they come back', async () => {
  const gate = pending();
  const app = createApp({ fetchImpl: () => gate.promise });
  careerForm(app);
  const run = app.run('aiCareer()'); await tick();
  app.hidden.add('#aiout'); app.hidden.add('#aigo'); // user left the AI page
  gate.resolve(okReply(careerResult)); await run;
  assert.ok(app.run('S.aiC'));
  const back = app.run('R.ai()');
  assert.match(back, /Your career paths/); assert.doesNotMatch(back, /aibusy/);
});

test('loading: a result that arrives while the user is still on the page is painted into the live element', async () => {
  const gate = pending();
  const app = createApp({ fetchImpl: () => gate.promise });
  careerForm(app);
  const run = app.run('aiCareer()'); await tick();
  assert.match(app.element('#aiout').innerHTML, /aibusy/); assert.equal(app.element('#aigo').disabled, true);
  gate.resolve(okReply(careerResult)); await run;
  assert.match(app.element('#aiout').innerHTML, /Your career paths/); assert.equal(app.element('#aigo').disabled, false);
});

test('loading: an error that happens while the user is away is shown on return, and a retry clears it', async () => {
  let fail = true, app;
  // the browser raises TypeError in the page's own realm, so create it inside the sandbox
  app = createApp({ fetchImpl: async () => { if (fail) throw vm.runInContext('new TypeError("fetch failed")', app.sandbox); return okReply(careerResult); } });
  careerForm(app);
  app.hidden.add('#aiout'); app.hidden.add('#aigo');
  await app.run('aiCareer()');
  app.hidden.clear();
  const back = app.run('R.ai()');
  assert.match(back, /Cannot reach the Skillora server/); assert.doesNotMatch(back, /aibusy/); assert.doesNotMatch(back, /id="aigo"[^>]*disabled/);
  fail = false; await app.run('aiCareer()');
  assert.match(app.run('R.ai()'), /Your career paths/); assert.doesNotMatch(app.run('R.ai()'), /Something went wrong/);
});

test('loading: the same rules apply to AI resume feedback', async () => {
  const gate = pending();
  const app = createApp({ fetchImpl: () => gate.promise, store: { createRecord: async (r) => ({ ...r, id: 'j1' }) } });
  app.run("analyze('Jane Example. Python and SQL developer with project experience at a small startup, built dashboards. '.repeat(2),'Pasted text')");
  app.element('#aic').checked = true;
  const run = app.run('aiResume()'); await tick();
  const during = app.run('R.match()');
  assert.match(during, /aibusy/); assert.match(during, /id="airb" onclick="aiResume\(\)" disabled/);
  gate.resolve(okReply(resumeFeedback)); await run;
  const after = app.run('R.match()');
  assert.match(after, /<h3>AI resume feedback<\/h3>/); assert.doesNotMatch(after, /aibusy/);
});

test('loading: feedback for an older resume is dropped when a new resume is analysed meanwhile', async () => {
  const gate = pending(); const saved = [];
  const app = createApp({ fetchImpl: () => gate.promise, store: { createRecord: async (r) => { saved.push(r); return { ...r, id: 'j1' }; } } });
  const text = (n) => `${n}. Python and SQL developer with project experience at a small startup, built dashboards. `.repeat(2);
  app.run(`analyze(${JSON.stringify(text('Old resume'))},'old')`);
  app.element('#aic').checked = true;
  const run = app.run('aiResume()'); await tick();
  app.run(`analyze(${JSON.stringify(text('New resume'))},'new')`);
  assert.doesNotMatch(app.run('R.match()'), /id="airb"[^>]*disabled/);
  gate.resolve(okReply(resumeFeedback)); await run; await tick();
  assert.doesNotMatch(app.run('R.match()'), /<h3>AI resume feedback<\/h3>/);
  assert.equal(saved.length, 0);
});

test('loading: a roadmap that finishes on another page does not redraw that page, and appears on Learn', async () => {
  const gate = pending();
  const app = createApp({ fetchImpl: () => gate.promise });
  app.element('#rt').value = 'Data Analyst'; app.element('#rh').value = '6';
  app.run('location.hash="#learn"');
  const run = app.run('aiRoad()'); await tick();
  assert.match(app.run('R.learn()'), /aibusy/);
  app.run('location.hash="#craft"'); app.element('#app').innerHTML = 'CRAFT PAGE';
  gate.resolve(okReply(roadmapResult)); await run; await tick();
  assert.equal(app.element('#app').innerHTML, 'CRAFT PAGE');
  app.run('location.hash="#learn"');
  const learn = app.run('R.learn()');
  assert.match(learn, /A practical plan\./); assert.doesNotMatch(learn, /aibusy/);
});

/* ================= 5. Storage warnings ================= */
test('storage: classification of browser errors', () => {
  const { classify } = require('../reliability.js');
  assert.equal(classify(quota()), 'full');
  assert.equal(classify({ code: 22 }), 'full');
  assert.equal(classify(Object.assign(new Error('x'), { name: 'SecurityError' })), 'blocked');
  assert.equal(classify(new Error('IndexedDB is unavailable in this browser.')), 'blocked');
  assert.equal(classify(new Error('boom')), 'failed');
  assert.equal(classify(null), 'failed');
});

test('storage: a failed localStorage save is reported with a reason, and the warning clears when saving works again', () => {
  let full = true; const data = {};
  const app = createApp({ localStorage: { getItem: () => null, setItem: (k, v) => { if (full) throw quota(); data[k] = v; } } });
  app.run("S.tpl='modern'");
  assert.equal(app.run('sv()'), false);
  const n = app.notices();
  assert.equal(n.length, 1); assert.equal(n[0].kind, 'local'); assert.equal(n[0].cls, 'full'); assert.match(n[0].message, /storage is full/);
  assert.match(n[0].message, /Delete a saved resume/);
  full = false;
  assert.equal(app.run('sv()'), true);
  assert.deepEqual(app.notices(), []);
  assert.match(data.sk, /modern/);
});

test('storage: blocked storage is reported at start-up and the app keeps working in memory', () => {
  const app = createApp({ localStorage: { getItem: () => { throw Object.assign(new Error('denied'), { name: 'SecurityError' }); }, setItem: () => { throw Object.assign(new Error('denied'), { name: 'SecurityError' }); } } });
  assert.equal(app.notices()[0].cls, 'blocked');
  assert.match(app.run('R.craft()'), /Craft your resume/);
  app.run("S.tpl='min'"); assert.equal(app.run('sv()'), false); assert.equal(app.run('S.tpl'), 'min');
});

test('storage: unreadable saved data is backed up before anything can overwrite it', () => {
  const storage = { sk: '{"res":[{"id":1,"name":"My CV"' }; // truncated JSON
  const app = createApp({ storage });
  const backup = Object.keys(storage).find((k) => k.startsWith('sk.backup.'));
  assert.ok(backup, 'a backup key was written');
  assert.equal(storage[backup], '{"res":[{"id":1,"name":"My CV"');
  assert.equal(app.notices()[0].cls, 'corrupt');
  assert.match(app.notices()[0].message, /backup copy/);
  app.run('sv()');
  assert.equal(storage[backup], '{"res":[{"id":1,"name":"My CV"'); // still intact after the first save
});

test('storage: valid saved data and a missing value raise no warning and nothing is backed up', () => {
  const storage = { sk: JSON.stringify({ tpl: 'min', res: [{ id: 1 }] }) };
  const a = createApp({ storage });
  assert.deepEqual(a.notices(), []); assert.equal(a.run('S.tpl'), 'min');
  assert.deepEqual(Object.keys(storage), ['sk']);
  assert.deepEqual(createApp().notices(), []);
});

test('storage: a JSON value that is not an object is treated as unreadable, not crashed on', () => {
  const storage = { sk: '42' };
  const app = createApp({ storage });
  assert.equal(app.notices()[0].cls, 'corrupt');
  assert.ok(Object.keys(storage).some((k) => k.startsWith('sk.backup.')));
});

test('storage: a failed save to My Journey shows a warning that is not tied to the AI page', async () => {
  const app = createApp({ store: { createRecord: async () => { throw quota(); } } });
  careerForm(app);
  await app.run('aiCareer()'); await tick();
  const n = app.notices();
  assert.equal(n.length, 1); assert.equal(n[0].kind, 'idb'); assert.equal(n[0].cls, 'full');
  assert.match(app.element('#aiout').innerHTML, /My Journey save failed/); // the existing inline note is kept
});

test('storage: roadmap progress that cannot be written to My Journey is flagged, kept locally, and cleared after a good sync', async () => {
  let syncFails = false;
  const progress = { saving() {}, set: () => Promise.reject(quota()), sync: async () => { if (syncFails) throw new Error('idb down'); return { conflicts: [] }; } };
  const app = createApp({ store: {}, JourneyProgress: { create: () => progress } });
  app.run("S.aiR={data:{stages:[{milestones:['m']}]},done:{},recordId:'r1'}");
  app.run("aiMs('0-0',true)"); await tick(); await tick();
  assert.deepEqual(app.run('S.aiR.unsynced'), { '0-0': true });
  assert.equal(app.run('S.aiR.done["0-0"]'), true); // the tick is never lost
  assert.equal(app.notices()[0].kind, 'sync'); assert.equal(app.notices()[0].cls, 'full');
  await app.run('refreshLearn()');
  assert.deepEqual(app.notices(), []);
  syncFails = true; await app.run('refreshLearn()');
  assert.equal(app.notices()[0].kind, 'sync');
});

test('storage: a failed legacy-data migration is surfaced; skipped or complete ones are not', async () => {
  const failed = createApp({ windowExtra: { SkilloraJourneyMigrationPromise: Promise.resolve({ status: 'failed' }) } });
  await tick();
  assert.equal(failed.notices()[0].cls, 'migration');
  for (const status of ['complete', 'already-complete', 'skipped', 'missing-data']) {
    const ok = createApp({ windowExtra: { SkilloraJourneyMigrationPromise: Promise.resolve({ status }) } });
    await tick(); assert.deepEqual(ok.notices(), [], status);
  }
});

test('storage: the warning banner renders with a Dismiss control, escapes text and replaces itself on change', () => {
  const box = { id: 'skwarn', innerHTML: '', setAttribute(k, v) { this[k] = v; } };
  const sandbox = vm.createContext({ document: { getElementById: () => box, querySelector: () => null, createElement: () => box, body: { appendChild() {} } } });
  vm.runInContext(read('reliability.js'), sandbox);
  vm.runInContext("Reliability.notices.fail('local', { name: 'QuotaExceededError' })", sandbox);
  assert.match(box.innerHTML, /Changes not saved in this browser/); assert.match(box.innerHTML, /Dismiss/); assert.equal(box.role, 'alert');
  vm.runInContext("Reliability.notices.dismiss('local')", sandbox);
  assert.equal(box.innerHTML, '');
  assert.equal(vm.runInContext("Reliability.escapeHtml('<b onclick=\"x\">&')", sandbox), '&lt;b onclick=&quot;x&quot;&gt;&amp;');
});

test('storage: the app still starts and saves when reliability.js is missing', () => {
  const app = createApp({ withReliability: false });
  assert.equal(app.run('sv()'), true);
  assert.match(app.run('R.ai()'), /Skillora AI Career Assistant/);
});

test('previous phases: privacy wording and the PDF.js eval flag are unchanged', () => {
  const script = read('script.js');
  assert.match(script, /isEvalSupported:false/);
  assert.match(read('index.html'), /sent|send/);
  assert.doesNotMatch(read('index.html') + script, /never uploaded|Resumes are processed in your browser/);
});
