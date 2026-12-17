// Frontend + real backend controllers wired together. Only Adaption itself is faked.
// Run: node tests/frontend.e2e.js
const vm = require('vm'), fs = require('fs'), path = require('path');
const { indexedDB } = require('fake-indexeddb');
const { webcrypto } = require('node:crypto');
process.env.ADAPTION_API_KEY = 'fake-key-for-tests-only';
const career = require('../controllers/careerController'), resume = require('../controllers/resumeController'), roadmap = require('../controllers/roadmapController');
const fe = path.join(__dirname, '..', '..', 'frontend');

// ---- fake Adaption (outer realm) ----
const CAREER = { careers: [{ title: 'Data Analyst', whyItMatches: 'You like Business and know Python.', jobRoles: ['Junior Analyst'], skillsNeeded: ['SQL', 'Excel'] }, { title: 'Backend Developer', whyItMatches: 'a', jobRoles: [], skillsNeeded: [] }, { title: 'Product Analyst', whyItMatches: 'b', jobRoles: [], skillsNeeded: [] }], skillGap: { skillsYouHave: ['Python'], missingSkills: [{ skill: 'SQL', whyItMatters: 'Every analyst queries data.', priority: 'high' }, { skill: 'Statistics', whyItMatters: 'x', priority: 'medium' }] }, roadmap: { beginner: { skills: ['SQL'], topics: ['Joins'], projects: ['Sales dashboard'], objectives: ['Write queries'], outcomes: ['Query confidence'] }, intermediate: { skills: [], topics: [], projects: [], objectives: [], outcomes: [] }, advanced: { skills: [], topics: [], projects: [], objectives: [], outcomes: [] } }, actionPlan: { immediateSteps: ['Install PostgreSQL'], weeklyGoals: ['2 SQL lessons'], portfolioProjects: ['Sales dashboard'], internshipPrep: ['Update resume'] } };
const RESUME = { overallFeedback: 'Clear skills section; add measurable results.', strengths: ['Relevant projects'], skills: { technical: ['Python', 'SQL'], soft: ['Teamwork'] }, weakSections: [{ section: 'Summary', issue: 'Missing' }], improvements: [{ section: 'Projects', suggestion: 'Add numbers.' }], relevantRoles: ['Web Developer'], skillsToDevelop: ['Docker'], actionItems: ['Add a summary'] };
const ROAD = { summary: 'A 12 week plan.', stages: [{ name: 'Beginner', duration: '4 weeks', skills: ['SQL'], topics: ['Joins'], projects: ['p'], milestones: ['Finish SQL basics', 'Build a query set'], outcomes: ['o'] }, { name: 'Intermediate', duration: '4 weeks', milestones: ['Build a dashboard'] }] };
let mode = 'ok', upstreamCalls = [];
globalThis.fetch = async (url, init) => {
  upstreamCalls.push({ url, init });
  if (mode === 'down') throw new TypeError('fetch failed');
  const b = JSON.parse(init.body), which = /career profile|Student profile/.test(b.input) ? CAREER : /<resume>/.test(b.input) ? RESUME : ROAD;
  return { ok: true, status: 200, json: async () => ({ status: 'completed', output_text: mode === 'garbage' ? 'sorry' : JSON.stringify(which) }) };
};
const route = { '/api/career/recommend': career.recommend, '/api/resume/analyze': resume.analyze, '/api/roadmap/generate': roadmap.generate };

// ---- browser stub ----
const els = {}, store = {}, groups = {};
const E = (s) => (els[s] = els[s] || { value: '', checked: false, innerHTML: '', textContent: '', disabled: false, scrollIntoView() {}, focus() {} });
let hash = '';
const sandbox = {
 indexedDB,
  crypto: webcrypto,
  console, setTimeout, clearTimeout, AbortController, URL, Promise, JSON,
  document: { querySelector: (s) => E(s), querySelectorAll: (s) => { const m = /name="(\w+)"/.exec(s); return m && groups[m[1]] ? groups[m[1]] : []; }, createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:x' }) },
  localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => (store[k] = v) },
  location: { get hash() { return hash; }, set hash(v) { hash = '#' + String(v).replace(/^#/, ''); } },
  addEventListener() {}, scrollTo() {}, pdfjsLib: {}, mammoth: {},
  window: { SKILLORA_API: 'http://localhost:3001' },
  fetch: async (url, init) => {
    if (mode === 'offline') throw new (vm.runInContext('TypeError', sandbox))('Failed to fetch'); // same realm as the page, like a browser
    const p = url.replace('http://localhost:3001', ''); let res = { code: 200, body: null };
    const r = { status(c) { res.code = c; return r; }, json(b) { res.body = b; return r; } };
    await new Promise((done) => route[p]({ body: JSON.parse(init.body) }, r, (err) => { res = { code: err.status || 500, body: { error: { message: err.message } } }; done(); }).then(done));
    return { ok: res.code < 400, status: res.code, json: async () => res.body };
  }
};
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(fe, 'script.js'), 'utf8'), sandbox, { filename: 'script.js' });
vm.runInContext(fs.readFileSync(path.join(fe, 'journey-store.js'), 'utf8'), sandbox, { filename: 'journey-store.js' });
vm.runInContext(fs.readFileSync(path.join(fe, 'ai.js'), 'utf8'), sandbox, { filename: 'ai.js' }); // throws on duplicate declarations
const run = (c) => vm.runInContext(c, sandbox);

const fails = []; const ok = (c, m) => { if (!c) fails.push(m); else console.log('ok  ' + m); };
(async () => {
  for (const r of ['home', 'dashboard', 'discover', 'craft', 'match', 'learn', 'ai']) { run(`location.hash='${r}';go()`); const h = E('#app').innerHTML; ok(h.length > 300 && !/undefined|NaN|\[object/.test(h), 'page renders: ' + r); }
  ok(/AI Assistant/.test(E('#nv').innerHTML), 'AI Assistant is in the navigation');
  ok(/Analyze with AI/.test((run("location.hash='match';go()"), E('#app').innerHTML)), 'Match shows the AI resume section');
  ok(/Generate AI roadmap/.test((run("location.hash='learn';go()"), E('#app').innerHTML)), 'Learn shows the AI roadmap section');

  // Career assistant
  run("location.hash='ai';go()");
  E('#ed').value = 'Undergraduate'; E('#dg').value = 'B.Tech CSBS'; E('#ts').value = 'Python'; groups.int = [{ value: 'Business' }]; groups.sk = [{ value: 'Communication' }];
  await run('aiCareer()');
  ok(/Data Analyst/.test(E('#aiout').innerHTML) && /Skill gap analysis/.test(E('#aiout').innerHTML) && /Action plan/.test(E('#aiout').innerHTML), 'career plan renders all four parts');
  const sent = JSON.parse(upstreamCalls.at(-1).init.body).input;
  ok(/B\.Tech CSBS/.test(sent) && /Business/.test(sent), 'student input reaches the AI prompt');
  ok(run('S.aiC.careers.length') === 3, 'career result saved to localStorage state');
  E('#dg').value = ''; await run('aiCareer()'); ok(/degree or stream/.test(E('#aiout').innerHTML), 'client-side validation message');
  E('#dg').value = 'B.Tech'; mode = 'garbage'; await run('aiCareer()'); ok(/unexpected format/.test(E('#aiout').innerHTML), 'bad AI output shows a friendly error');
  mode = 'down'; await run('aiCareer()'); ok(/Could not reach the AI service/.test(E('#aiout').innerHTML), 'AI service down shows a friendly error');
  mode = 'offline'; await run('aiCareer()'); ok(/Cannot reach the Skillora server/.test(E('#aiout').innerHTML), 'backend offline shows a friendly error');
  mode = 'ok'; run('aiToRoadmap()'); ok(run("S.road.includes('SQL')") && hash === '#learn', 'missing skills are added to the Learn roadmap');

  // Resume AI
  run("location.hash='match';go()");
  await run('aiResume()'); ok(/No resume text/.test(E('#airs').innerHTML), 'resume AI needs a loaded resume');
  run("analyze('Bella Trevino web developer. Skills: JavaScript, Python, SQL, Git. Project: social media scheduler built with Django. B.S. Computer Science University of Illinois.','test')");
  ok(run('RT.length') > 80, 'resume text is captured in memory');
  const before = upstreamCalls.length; E('#aic').checked = false; await run('aiResume()');
  ok(/consent/.test(E('#airs').innerHTML) && upstreamCalls.length === before, 'nothing is sent without consent');
  E('#aic').checked = true; await run('aiResume()');
  ok(/Clear skills section/.test(E('#airs').innerHTML) && /not a guarantee/.test(E('#airs').innerHTML), 'resume feedback renders with disclaimer');
  ok(!/resumeText/.test(store.sk || '') && !/Bella/.test(store.sk || ''), 'resume text is not saved to localStorage');

  // AI roadmap
  run("location.hash='learn';go()");
  E('#rt').value = 'Data Analyst'; E('#rs2').value = 'Python'; E('#rh').value = '6'; E('#rl').value = 'beginner';
  await run('aiRoad()');
  const h = E('#app').innerHTML; ok(/12 week plan/.test(h) && /Finish SQL basics/.test(h) && /0\/3 milestones/.test(h), 'AI roadmap renders with milestones and progress');
  run("aiMs('0-0',true)"); ok(/1\/3 milestones/.test(E('#app').innerHTML) && /checked/.test(E('#app').innerHTML), 'milestone completion updates progress');
  ok(/"done":\{"0-0":true\}/.test(store.sk), 'milestone progress persists in localStorage');
  E('#rt').value = ''; await run('aiRoad()'); ok(/target career/.test(E('#rout').innerHTML), 'roadmap validation message');
  // Original features still work
  run("S.d={p:{name:'A B'},proj:[{name:'X'}]};S.photo=null"); ok(/A B/.test(run("RH(S.d,'classic')")), 'original resume builder still renders');
  ok(run('ext("Python and SQL").length') === 2 && run("cmp(J[8],{skills:['Python'],edu:1,proj:true,exp:false}).tot") > 0, 'original skill extraction and match score still work');
  ok(upstreamCalls.every((c) => !/localStorage/.test(c.init.body)), 'no browser storage contents sent upstream');
  console.log(fails.length ? '\nFAILED:\n' + fails.join('\n') : '\nALL FRONTEND CHECKS PASSED');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
