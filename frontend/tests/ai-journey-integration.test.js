const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const frontend = path.join(__dirname, '..');
const careerResult = {
  careers: [{ title: 'Data Analyst', whyItMatches: 'Strong fit.', jobRoles: ['Analyst'], skillsNeeded: ['SQL'] }],
  skillGap: { skillsYouHave: ['Python'], missingSkills: [{ skill: 'SQL', whyItMatters: 'Useful', priority: 'high' }] },
  roadmap: Object.fromEntries(['beginner', 'intermediate', 'advanced'].map((level) => [level, {
    skills: [], topics: [], projects: [], objectives: [], outcomes: []
  }])),
  actionPlan: { immediateSteps: [], weeklyGoals: [], portfolioProjects: [], internshipPrep: [] }
};
const resumeFeedback = {
  overallFeedback: 'Add measurable results.',
  strengths: ['Projects'],
  skills: { technical: ['JavaScript'], soft: ['Teamwork'] },
  weakSections: [],
  improvements: [],
  relevantRoles: ['Developer'],
  skillsToDevelop: ['SQL'],
  actionItems: ['Add metrics']
};
const roadmap = {
  summary: 'A practical plan.',
  stages: [{
    name: 'Beginner',
    duration: '4 weeks',
    skills: ['SQL'],
    topics: ['Queries'],
    projects: ['Build a report'],
    milestones: ['Complete SQL basics'],
    outcomes: ['Write queries']
  }]
};
const rawResume = 'PRIVATE RESUME TEXT Bella Example JavaScript SQL project experience '.repeat(3);

function createApp({ save, fetchHandler } = {}) {
  const elements = new Map();
  const storage = {};
  const records = [];
  const requests = [];
  const warnings = [];
  let nextRecordId = 0;
  const element = (selector) => {
    if (!elements.has(selector)) {
      const el = {
        value: '',
        checked: false,
        textContent: '',
        disabled: false,
        scrollIntoView() {},
        focus() {}
      };
      let html = '';
      Object.defineProperty(el, 'innerHTML', {
        get: () => html,
        set: (value) => {
          html = value;
          if (selector === '#app') {
            const roadmapOutput = value.match(/<div id="rout">([\s\S]*)$/);
            if (roadmapOutput) element('#rout').innerHTML = roadmapOutput[1];
          }
        }
      });
      elements.set(selector, el);
    }
    return elements.get(selector);
  };
  const store = {
    async createRecord(record) {
      records.push(structuredClone(record));
      if (save) await save(record);
      return { ...record, id: `journey-${++nextRecordId}` };
    }
  };
  const sandbox = {
    console: { warn: (...args) => warnings.push(args) },
    setTimeout,
    clearTimeout,
    AbortController,
    URL,
    Promise,
    JSON,
    JourneyStore: store,
    document: {
      querySelector: element,
      querySelectorAll: (selector) => {
        const match = /name="(\w+)"/.exec(selector);
        return match && match[1] === 'int' ? [{ value: 'Technology' }] : [];
      }
    },
    localStorage: {
      getItem: (key) => storage[key] || null,
      setItem: (key, value) => { storage[key] = value; }
    },
    location: { hash: '#home' },
    addEventListener() {},
    scrollTo() {},
    window: { SKILLORA_API: 'http://localhost:3001' },
    fetch: async (url, init) => {
      const request = { url: String(url), body: JSON.parse(init.body) };
      requests.push(request);
      if (fetchHandler) return fetchHandler(request);
      let data;
      if (request.url.endsWith('/api/career/recommend')) data = careerResult;
      else if (request.url.endsWith('/api/resume/analyze')) data = resumeFeedback;
      else if (request.url.endsWith('/api/roadmap/generate')) data = roadmap;
      else throw new Error(`Unexpected request: ${request.url}`);
      return { ok: true, status: 200, json: async () => ({ data }) };
    }
  };
  vm.createContext(sandbox);
  for (const file of ['script.js', 'ai.js']) {
    vm.runInContext(fs.readFileSync(path.join(frontend, file), 'utf8'), sandbox, { filename: file });
  }
  return {
    run: (code) => vm.runInContext(code, sandbox),
    element,
    records,
    requests,
    warnings,
    storage
  };
}

function prepareCareer(app, degree = 'B.Sc. Computer Science') {
  app.run("location.hash = '#ai'; go()");
  app.element('#ed').value = 'Undergraduate';
  app.element('#dg').value = degree;
  app.element('#ts').value = 'Python';
}

function prepareResume(app, sourceLabel = 'resume.pdf') {
  app.run("location.hash = '#match'; go()");
  app.run(`analyze(${JSON.stringify(rawResume)}, ${JSON.stringify(sourceLabel)})`);
  app.element('#aic').checked = true;
}

function prepareRoadmap(app) {
  app.run("location.hash = '#learn'; go()");
  app.element('#rt').value = 'Data Analyst';
  app.element('#rs2').value = 'Python, SQL';
  app.element('#rh').value = '6';
  app.element('#rl').value = 'intermediate';
}

const flushSave = () => new Promise(setImmediate);

test('successful resume analysis saves feedback and a pre-request source snapshot only', async () => {
  let resolveResponse;
  const app = createApp({
    fetchHandler: () => new Promise((resolve) => { resolveResponse = resolve; })
  });
  prepareResume(app, 'first-resume.pdf');

  const pending = app.run('aiResume()');
  app.run("S.ex.src = 'changed-after-request-start.pdf'");
  resolveResponse({ ok: true, status: 200, json: async () => ({ data: resumeFeedback }) });
  await pending;
  await flushSave();

  assert.equal(app.records.length, 1);
  assert.deepEqual(app.records[0], {
    type: 'resume-analysis',
    sourceLabel: 'first-resume.pdf',
    feedback: resumeFeedback
  });
  assert.doesNotMatch(JSON.stringify(app.records[0]), /PRIVATE RESUME TEXT|resumeText|file/i);
  assert.match(app.element('#airs').innerHTML, /Add measurable results/);
  assert.match(app.requests[0].url, /\/api\/resume\/analyze$/);
  assert.equal(app.requests[0].body.resumeText, rawResume);
});

test('each successful career request stores a distinct profile and result', async () => {
  const app = createApp();
  prepareCareer(app, 'B.Sc. Computer Science');
  await app.run('aiCareer()');
  prepareCareer(app, 'B.Tech Information Technology');
  await app.run('aiCareer()');
  await flushSave();

  assert.equal(app.records.length, 2);
  assert.deepEqual(app.records.map(({ type }) => type), ['career-plan', 'career-plan']);
  assert.equal(app.records[0].profile.degree, 'B.Sc. Computer Science');
  assert.equal(app.records[1].profile.degree, 'B.Tech Information Technology');
  assert.deepEqual(app.records[0].result, careerResult);
  assert.ok(app.records.every((record) => !Object.hasOwn(record, 'id')));
  assert.match(app.element('#aiout').innerHTML, /Data Analyst/);
  assert.equal(app.storage.sk && JSON.parse(app.storage.sk).aiC.careers[0].title, 'Data Analyst');
});

test('successful roadmap saves the exact API request with numeric hours and empty progress', async () => {
  const app = createApp();
  prepareRoadmap(app);
  await app.run('aiRoad()');
  await flushSave();

  const request = {
    targetCareer: 'Data Analyst',
    currentSkills: 'Python, SQL',
    level: 'intermediate',
    hoursPerWeek: 6
  };
  assert.equal(app.records.length, 1);
  assert.deepEqual(app.records[0], {
    type: 'learning-roadmap',
    request,
    roadmap,
    milestoneProgress: {}
  });
  assert.deepEqual(app.requests[0].body, request);
  assert.equal(typeof app.records[0].request.hoursPerWeek, 'number');
  assert.match(app.element('#app').innerHTML, /Complete SQL basics/);
});

test('failed AI requests create no Journey records', async (t) => {
  for (const scenario of ['career', 'resume', 'roadmap']) {
    await t.test(scenario, async () => {
      const app = createApp({
        fetchHandler: async () => ({
          ok: false,
          status: 500,
          json: async () => ({ error: { message: 'Simulated AI request failure.' } })
        })
      });
      if (scenario === 'career') {
        prepareCareer(app);
        await app.run('aiCareer()');
      } else if (scenario === 'resume') {
        prepareResume(app);
        await app.run('aiResume()');
      } else {
        prepareRoadmap(app);
        await app.run('aiRoad()');
      }
      await flushSave();

      assert.equal(app.records.length, 0);
      assert.match(
        scenario === 'resume' ? app.element('#airs').innerHTML :
          scenario === 'roadmap' ? app.element('#rout').innerHTML : app.element('#aiout').innerHTML,
        /Something went wrong/
      );
    });
  }
});

test('Journey save failures do not block AI results and show separate warnings', async (t) => {
  for (const scenario of ['career', 'resume', 'roadmap']) {
    await t.test(scenario, async () => {
      const app = createApp({
        save: async () => { throw new Error('Simulated IndexedDB failure.'); }
      });
      if (scenario === 'career') {
        prepareCareer(app);
        await app.run('aiCareer()');
      } else if (scenario === 'resume') {
        prepareResume(app);
        await app.run('aiResume()');
      } else {
        prepareRoadmap(app);
        await app.run('aiRoad()');
      }
      await flushSave();

      const output = scenario === 'resume' ? app.element('#airs').innerHTML :
        scenario === 'roadmap' ? app.element('#rout').innerHTML : app.element('#aiout').innerHTML;
      assert.match(output, /journey-save-warning/);
      assert.match(output, /Your AI result is still available/);
      assert.match(output, scenario === 'resume' ? /Add measurable results/ : /Data Analyst|Complete SQL basics/);
      assert.equal(app.warnings.length, 1);
    });
  }
});

test('successful AI output is displayed without waiting for Journey persistence', async () => {
  let finishSave;
  const app = createApp({
    save: () => new Promise((resolve) => { finishSave = resolve; })
  });
  prepareCareer(app);

  await app.run('aiCareer()');
  assert.match(app.element('#aiout').innerHTML, /Data Analyst/);
  assert.equal(typeof finishSave, 'function');

  finishSave();
  await flushSave();
});

test('active AI roadmap state and localStorage persistence continue after saving', async () => {
  const app = createApp();
  prepareRoadmap(app);
  await app.run('aiRoad()');
  await flushSave();

  assert.equal(JSON.stringify(app.run('S.aiR.done')), '{}');
  assert.equal(app.run('S.aiR.data.summary'), 'A practical plan.');
  assert.equal(JSON.parse(app.storage.sk).aiR.data.summary, 'A practical plan.');
  assert.ok(app.requests.some((request) => request.url.endsWith('/api/roadmap/generate')));
});
