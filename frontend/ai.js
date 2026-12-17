/* Skillora AI features. Talks ONLY to the Skillora backend (never to Adaption directly).
   The Adaption API key lives in backend/.env and is never present in this file. */
const API = (window.SKILLORA_API || 'http://localhost:3001').replace(/\/+$/, '');
let RT = ''; // resume text from the latest upload/paste, kept in memory only (not saved)

const AI_TIMEOUT_MS = 90000; // must stay above the server's total budget (80s by default, 85s max)
async function aiPost(path, body) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), AI_TIMEOUT_MS);
  try {
    const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: c.signal });
    const j = await r.json().catch((e) => { if (e.name === 'AbortError') throw e; return null; });
    if (!r.ok) throw new Error((j && j.error && j.error.message) || 'The request failed (' + r.status + ').');
    if (!j || !j.data) throw new Error('The server sent an unexpected reply.');
    return j.data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The request took too long. Please try again.');
    if (e instanceof TypeError) throw new Error('Cannot reach the Skillora server at ' + API + '. Is the backend running?');
    throw e;
  } finally { clearTimeout(t); }
}
const lst = (a) => (a && a.length ? `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="mu">Nothing listed.</p>');
const busy = (m) => `<div class="aibusy"><span class="spin"></span><p>${m}</p></div>`;
const aerr = (m) => `<div class="aierr"><b>Something went wrong.</b><p>${esc(m)}</p></div>`;
/* ---------- AI request state ----------
   One record per feature (career, resume, road), kept in memory. A request keeps running when the user
   changes page; its result is written to whatever is on screen when it finishes (never to a detached
   element) and each page reads this state when it renders, so loading/success/error never disagree. */
const AT = {};
let atSeq = 0;
const atGet = (k) => AT[k] || (AT[k] = { status: 'idle', id: 0, msg: '', html: '' });
const AT_UI = { career: ['#aiout', '#aigo'], resume: ['#airs', '#airb'], road: ['#rout', '#rgo'] };
function atPaint(k) {
  const t = atGet(k), o = $(AT_UI[k][0]), b = $(AT_UI[k][1]);
  if (b) b.disabled = t.status === 'loading';
  if (!o) return;
  if (t.status === 'loading') o.innerHTML = busy(t.msg); else if (t.html) o.innerHTML = t.html;
}
function atStart(k, msg) { // returns 0 when a request for this feature is already running
  const t = atGet(k); if (t.status === 'loading') return 0;
  t.id = ++atSeq; t.status = 'loading'; t.msg = msg; t.html = ''; atPaint(k); return t.id;
}
function atFinish(k, id, status, html) { // ignored if the request was reset or replaced meanwhile
  const t = atGet(k); if (t.id !== id || t.status !== 'loading') return false;
  t.status = status; t.html = html || ''; atPaint(k); return true;
}
function atReset(k) { const t = atGet(k); t.id = ++atSeq; t.status = 'idle'; t.html = ''; }
const atView = (k, fallback) => { const t = atGet(k); return t.status === 'loading' ? busy(t.msg) : t.html || fallback; };
const atOff = (k) => (atGet(k).status === 'loading' ? ' disabled' : '');
async function saveJourneyRecord(record, outputSelector) {
  try {
    return await JourneyStore.createRecord(record);
  } catch (error) {
    console.warn('Could not save the successful AI result to My Journey.', error);
    if (typeof Reliability !== 'undefined') Reliability.notices.fail('idb', error);
    const output = $(outputSelector);
    if (output) {
      output.innerHTML += '<div class="aierr journey-save-warning" role="status"><b>My Journey save failed.</b><p>Your AI result is still available.</p></div>';
    }
  }
}
const journeyProgress = typeof JourneyProgress === 'undefined' || typeof JourneyStore === 'undefined' ? null
  : JourneyProgress.create({ store: JourneyStore, getLearn: () => S.aiR, saveLearn: sv, ready: () => window.SkilloraJourneyMigrationPromise });
globalThis.journeyProgress = journeyProgress;
const val = (id) => { const e = $('#' + id); return e ? e.value : ''; };
const checked = (n) => [...document.querySelectorAll(`input[name="${n}"]:checked`)].map((e) => e.value);

/* ---------- Career assistant ---------- */
const INT = ['Technology', 'Business', 'Design', 'Engineering', 'Marketing', 'Finance', 'Research'];
const SOFT = ['Communication', 'Leadership', 'Creativity', 'Problem-solving'];
const cb = (n, a) => a.map((x) => `<label class="ck"><input type="checkbox" name="${n}" value="${x}"> ${x}</label>`).join('');
const fld = (id, l, ph = '') => `<label>${l}<input id="${id}" placeholder="${ph}"></label>`;

function careerResult(d) {
  return `<h2>Your career paths</h2>${d.careers.map((c, i) => `<div class="ft2"><span class="num">0${i + 1}</span><div><h3>${esc(c.title)}</h3><p>${esc(c.whyItMatches)}</p><dl><dt>Job roles</dt><dd>${esc(c.jobRoles.join(', ') || '-')}</dd><dt>Skills needed</dt><dd>${esc(c.skillsNeeded.join(', ') || '-')}</dd></dl></div></div>`).join('')}
<h2>Skill gap analysis</h2><h3>Skills you already have</h3><p>${d.skillGap.skillsYouHave.map((s) => ch(s, 'ok')).join('') || '<span class="mu">None listed.</span>'}</p>
<h3>Skills to learn (most important first)</h3>${d.skillGap.missingSkills.map((m) => `<div class="job"><div><b>${esc(m.skill)}</b> ${m.priority ? ch(m.priority, m.priority == 'high' ? 'no' : m.priority == 'medium' ? 'pt' : '') : ''}<p class="mu" style="margin:2px 0">${esc(m.whyItMatters)}</p></div></div>`).join('') || '<p class="mu">No gaps listed.</p>'}
<h2>Personalised roadmap</h2>${['beginner', 'intermediate', 'advanced'].map((k) => { const s = d.roadmap[k]; return `<div class="ft2"><span class="num" style="font-size:20px">${k[0].toUpperCase() + k.slice(1)}</span><div><dl><dt>Skills to learn</dt><dd>${esc(s.skills.join(', ') || '-')}</dd><dt>Topics</dt><dd>${lst(s.topics)}</dd><dt>Practical projects</dt><dd>${lst(s.projects)}</dd><dt>Learning objectives</dt><dd>${lst(s.objectives)}</dd><dt>Expected outcomes</dt><dd>${lst(s.outcomes)}</dd></dl></div></div>`; }).join('')}
<h2>Action plan</h2><dl><dt>Immediate next steps</dt><dd>${lst(d.actionPlan.immediateSteps)}</dd><dt>Weekly learning goals</dt><dd>${lst(d.actionPlan.weeklyGoals)}</dd><dt>Portfolio projects</dt><dd>${lst(d.actionPlan.portfolioProjects)}</dd><dt>Internship preparation</dt><dd>${lst(d.actionPlan.internshipPrep)}</dd></dl>
<p class="mu">AI suggestions are guidance based on what you entered. They are not a guarantee of any job or outcome.</p>
<div class="bt"><button class="btn sm" onclick="aiToRoadmap()">Add missing skills to my Learn roadmap</button></div>`;
}

R.ai = () => sec('s', `<p class="ey">Powered by Adaption</p><h1>Skillora AI Career Assistant</h1><p class="lead">Tell us about yourself. You get career paths, a skill-gap analysis, a roadmap and an action plan based only on what you enter. What you submit is sent to the Skillora server and Adaption AI, and results are saved in this browser.</p>`) +
  sec('', `<div class="g2"><div id="aiform" data-draft="career" data-draft-persist><h3>About you</h3><div class="row"><label>Education level<select id="ed"><option value="">Select…</option><option>High school</option><option>Diploma</option><option>Undergraduate</option><option>Postgraduate</option><option>Graduate (working)</option></select></label>${fld('dg', 'Degree / stream', 'e.g. B.Tech Computer Science')}${fld('yr', 'Year of study', 'e.g. 2nd year')}</div>
<h3>Interests</h3><div>${cb('int', INT)}</div>${fld('oi', 'Other interests')}
<h3>Current skills</h3>${fld('ts', 'Programming languages & technical skills (comma separated)', 'Python, SQL, Excel')}<div>${cb('sk', SOFT)}</div>${fld('os', 'Other skills')}
<h3>Career goals</h3><div class="row">${fld('cf', 'Desired career field')}${fld('pr', 'Preferred job roles')}</div>${fld('st', 'Short-term goals')}${fld('lt', 'Long-term goals')}
<div class="bt"><button class="btn" id="aigo" onclick="aiCareer()"${atOff('career')}>Generate my career plan</button></div></div>
<div id="aiout">${atView('career', S.aiC ? careerResult(S.aiC) : em('Your personalised plan will appear here.', 'Learn how Skillora works', '#home'))}</div></div>`);

async function aiCareer() {
  const body = { educationLevel: val('ed'), degree: val('dg'), year: val('yr'), interests: checked('int'), otherInterests: val('oi'), technicalSkills: val('ts'), softSkills: checked('sk'), otherSkills: val('os'), careerField: val('cf'), preferredRoles: val('pr'), shortTermGoals: val('st'), longTermGoals: val('lt') };
  if (!body.educationLevel || !body.degree.trim()) { const o = $('#aiout'); if (o) o.innerHTML = aerr('Please choose your education level and enter your degree or stream.'); return; }
  const id = atStart('career', 'Skillora AI is building your plan. This can take up to a minute…'); if (!id) return;
  try {
    const d = await aiPost('/api/career/recommend', body);
    S.aiC = d; S.aiCprofile = body; sv();
    atFinish('career', id, 'idle', careerResult(d));
    void saveJourneyRecord({ type: 'career-plan', profile: body, result: d }, '#aiout');
  } catch (e) { atFinish('career', id, 'error', aerr(e.message)); }
}
function aiToRoadmap() {
  const m = ((S.aiC && S.aiC.skillGap.missingSkills) || []).map((x) => x.skill);
  const known = Object.keys(SK), hit = m.filter((x) => known.includes(x));
  S.aiRF = { target: (S.aiC.careers[0] || {}).title || '', skills: (S.aiCprofile && S.aiCprofile.technicalSkills) || '', hours: 6, level: 'beginner' };
  if (hit.length) S.road = [...new Set([...S.road, ...hit])];
  sv(); location.hash = 'learn';
}

/* ---------- AI resume analysis (inside Match) ---------- */
const _analyze = analyze;
analyze = function (t, src, d) {
  RT = typeof t === 'string' ? t : '';
  if (RT.trim().length >= 30) atReset('resume'); // new resume: an older AI answer no longer applies
  return _analyze(t, src, d);
};
function resumeAI(r) {
  return `<h3>AI resume feedback</h3><p>${esc(r.overallFeedback)}</p><dl><dt>Strengths</dt><dd>${lst(r.strengths)}</dd><dt>Skills found</dt><dd>${r.skills.technical.concat(r.skills.soft).map((s) => ch(s)).join('') || '-'}</dd>
<dt>Missing or weak sections</dt><dd>${r.weakSections.length ? lst(r.weakSections.map((w) => w.section + ': ' + w.issue)) : '<p class="mu">None flagged.</p>'}</dd><dt>Suggested improvements</dt><dd>${lst(r.improvements.map((w) => (w.section ? w.section + ': ' : '') + w.suggestion))}</dd>
<dt>Relevant roles</dt><dd>${lst(r.relevantRoles)}</dd><dt>Skills to develop</dt><dd>${lst(r.skillsToDevelop)}</dd><dt>Next actions</dt><dd>${lst(r.actionItems)}</dd></dl>
<p class="mu">AI feedback is advice, not a guarantee of ATS approval or selection. Check every suggestion before using it.</p>`;
}
async function aiResume() {
  const o = $('#airs'), b = $('#airb');
  if (!RT || RT.trim().length < 80) { o.innerHTML = aerr('No resume text is loaded yet. Upload or paste your resume above first.'); return; }
  if (!$('#aic').checked) { o.innerHTML = aerr('Please tick the consent box first. Your resume text is only sent when you agree.'); return; }
  const sourceLabel = S.ex && S.ex.src ? S.ex.src : '';
  const text = RT, id = atStart('resume', 'Skillora AI is reading your resume…'); if (!id) return;
  try {
    const feedback = await aiPost('/api/resume/analyze', { resumeText: text });
    if (atFinish('resume', id, 'idle', resumeAI(feedback))) void saveJourneyRecord({ type: 'resume-analysis', sourceLabel, feedback }, '#airs');
  } catch (e) { atFinish('resume', id, 'error', aerr(e.message)); }
}
const _match = R.match;
R.match = () => _match() + sec('', `<h2>3. AI resume feedback <span class="ch sm">Adaption AI</span></h2><p class="mu">Get written feedback on your resume. The text is sent to the Skillora server and Adaption AI. The Skillora server does not save it and asks Adaption not to store the response; Adaption’s own data policy applies. The feedback is saved in this browser.</p>
<label class="ck"><input type="checkbox" id="aic"> I agree to send my resume text to the Skillora server and Adaption AI for analysis.</label>
<div class="bt"><button class="btn sm" id="airb" onclick="aiResume()"${atOff('resume')}>Analyze with AI</button></div><div id="airs">${atView('resume', RT ? '' : em('Upload, paste or pick a resume above to enable AI feedback.', 'Build a resume', '#craft'))}</div>`);

/* ---------- AI roadmap (inside Learn) ---------- */
const aiKeys = (r) => r.stages.flatMap((s, i) => s.milestones.map((m, j) => i + '-' + j));
function aiRoadHTML() {
  const a = S.aiR, f = S.aiRF || {};
  const form = `<div data-draft="road" data-draft-persist><div class="row">${fld('rt', 'Target career', 'e.g. Data Analyst').replace('<input', `<input value="${esc(f.target || '')}"`)}${fld('rs2', 'Current skills (comma separated)').replace('<input', `<input value="${esc(f.skills || '')}"`)}</div>
<div class="row"><label>Hours per week<input id="rh" type="number" min="1" max="60" value="${esc(f.hours || 6)}"></label><label>Current level<select id="rl">${['beginner', 'intermediate', 'advanced'].map((x) => `<option ${f.level == x ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
<div class="bt"><button class="btn" id="rgo" onclick="aiRoad()"${atOff('road')}>Generate AI roadmap</button></div></div><div id="rout">${atView('road', '')}`;
  if (!a) return form + '</div>';
  const keys = aiKeys(a.data), done = keys.filter((k) => a.done[k]).length, pct = keys.length ? Math.round((done / keys.length) * 100) : 0;
  return form + `<div style="margin-top:24px"><div class="bar"><i style="width:${pct}%"></i></div><p id="rcount">${done}/${keys.length} milestones completed (${pct}%)</p><div id="rconf"></div><p>${esc(a.data.summary)}</p>
<div class="tl">${a.data.stages.map((s, i) => `<div><h3>${esc(s.name)} ${s.duration ? ch(s.duration) : ''}</h3><p><b>Skills:</b> ${esc(s.skills.join(', ') || '-')}</p><p><b>Topics:</b> ${esc(s.topics.join(' → ') || '-')}</p><p><b>Projects:</b> ${esc(s.projects.join('; ') || '-')}</p>
${s.milestones.map((m, j) => `<label class="ck" style="display:block"><input type="checkbox" data-ms="${i}-${j}" ${a.done[i + '-' + j] ? 'checked' : ''} onchange="aiMs('${i}-${j}',this.checked)"> ${esc(m)}</label>`).join('')}<p class="mu">${esc(s.outcomes.join(' '))}</p></div>`).join('')}</div>
<p class="mu">Roadmaps are AI-generated suggestions. Verify resources and timelines for yourself.</p></div></div>`;
}
const aiMs = (k, v) => {
  const state = S.aiR;
  state.done[k] = v; sv();
  if (journeyProgress && state.recordId) {
    journeyProgress.set(state.recordId, k, v).catch((e) => { state.unsynced = { ...state.unsynced, [k]: v }; sv(); if (typeof Reliability !== 'undefined') Reliability.notices.fail('sync', e); });
  }
  go();
};
// Brings the Learn checkboxes in line with My Journey without re-rendering the page.
async function refreshLearn() {
  if (!journeyProgress || !S.aiR) return;
  let result;
  try { result = await journeyProgress.sync(); } catch (e) { console.warn('Could not sync roadmap progress.', e); if (typeof Reliability !== 'undefined') Reliability.notices.fail('sync', e); return; }
  if (typeof Reliability !== 'undefined') Reliability.notices.ok('sync');
  const box = $('#rconf');
  if (!box || !S.aiR) return;
  document.querySelectorAll('#rout input[data-ms]').forEach((c) => { c.checked = Boolean(S.aiR.done[c.dataset.ms]); });
  const keys = aiKeys(S.aiR.data), done = keys.filter((k) => S.aiR.done[k]).length, pct = keys.length ? Math.round((done / keys.length) * 100) : 0;
  $('#rout .bar i').style.width = pct + '%';
  $('#rcount').textContent = `${done}/${keys.length} milestones completed (${pct}%)`;
  const mine = result.conflicts.filter((c) => c.id === S.aiR.recordId);
  box.replaceChildren(...(mine.length ? [JourneyProgress.notice(mine, async (value) => {
    await journeyProgress.resolve(mine, value); go();
  })] : []));
}
PS.learn = refreshLearn;
async function aiRoad() {
  const f = { target: val('rt'), skills: val('rs2'), hours: val('rh'), level: val('rl') };
  S.aiRF = f;
  if (!f.target.trim()) { const o = $('#rout'); if (o) o.innerHTML = aerr('Please enter a target career.'); return; }
  const id = atStart('road', 'Skillora AI is planning your roadmap…'); if (!id) return;
  try {
    const request = { targetCareer: f.target, currentSkills: f.skills, level: f.level, hoursPerWeek: Number(f.hours) };
    const d = await aiPost('/api/roadmap/generate', request);
    const state = { data: d, done: {} };
    if (journeyProgress) journeyProgress.saving(state, true);
    atFinish('road', id, 'idle', '');
    S.aiR = state; sv(); if (location.hash === '#learn') go(); // other pages pick the roadmap up from S.aiR when opened
    void saveJourneyRecord({ type: 'learning-roadmap', request, roadmap: d, milestoneProgress: {} }, '#rout').then((record) => {
      if (journeyProgress) journeyProgress.saving(state, false);
      state.recordId = record ? record.id : ''; // '' = not saved: stays local only
      if (S.aiR === state) { sv(); return refreshLearn(); }
    });
  } catch (e) { atFinish('road', id, 'error', aerr(e.message)); }
}
const _learn = R.learn;
R.learn = () => _learn() + sec('s', `<h2>AI learning roadmap <span class="ch sm">Adaption AI</span></h2><p class="mu">Pick a target career and your weekly time. The AI builds stages and milestones you can tick off. Your entries are sent to the Skillora server and Adaption AI.</p>${aiRoadHTML()}`);

if (typeof Reliability !== 'undefined' && window.SkilloraJourneyMigrationPromise) {
  window.SkilloraJourneyMigrationPromise.then((r) => { if (r && r.status === 'failed') Reliability.notices.fail('idb', null, 'migration'); })
    .catch(() => Reliability.notices.fail('idb', null, 'migration'));
}

go();
