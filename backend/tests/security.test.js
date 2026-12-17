// Offline tests for usage limits, timeouts and cancellation. Adaption is faked.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
Object.assign(process.env, { ADAPTION_API_KEY: 'fake-key-for-tests-only', RATE_LIMIT_MAX: '100', AI_DAILY_PER_IP: '3' });
const svc = require('../services/adaptionService');
const { usageLimit } = require('../middleware/usageLimit');
const app = require('../server');

function call(limit, ip = '1.1.1.1') {
  const res = Object.assign(new EventEmitter(), { statusCode: 200, writableFinished: false, headers: {}, set(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  let passed = false;
  limit({ ip }, res, () => { passed = true; });
  res.done = (code = 200) => { res.statusCode = code; res.writableFinished = true; res.emit('close'); };
  return { res, passed };
}
const hang = (seen) => (url, init) => new Promise((_, reject) => {
  if (seen) seen.push(init.signal);
  init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
});

test('per-IP and total daily caps block, then reset the next day', () => {
  let time = Date.parse('2026-12-17T10:00:00Z');
  const limit = usageLimit({ perIpDaily: 2, totalDaily: 3, maxConcurrent: 9, now: () => time });
  call(limit).res.done(); call(limit).res.done();
  const third = call(limit);
  assert.equal(third.passed, false); assert.equal(third.res.statusCode, 429); assert.ok(third.res.headers['Retry-After']);
  call(limit, '2.2.2.2').res.done();
  assert.equal(call(limit, '3.3.3.3').res.body.error.code, 'daily_limit');
  time += 86400000;
  assert.equal(call(limit).passed, true);
});

test('unbilled requests are refunded; cancelled ones still count', () => {
  const limit = usageLimit({ perIpDaily: 2 });
  for (const code of [400, 413, 503, 429]) call(limit).res.done(code);
  call(limit).res.emit('close'); // browser gave up
  call(limit).res.done(502);
  assert.equal(call(limit).passed, false);
});

test('concurrency cap frees a slot when a response closes', () => {
  const limit = usageLimit({ maxConcurrent: 1 });
  const first = call(limit);
  assert.equal(call(limit).res.statusCode, 503);
  first.res.done();
  assert.equal(call(limit).passed, true);
});

test('a cancelled request aborts upstream and is not retried', async () => {
  const controller = new AbortController(), seen = [];
  const pending = svc.generateJSON({ instructions: 'i', input: 'x', normalize: (x) => x, signal: controller.signal }, hang(seen));
  controller.abort();
  await assert.rejects(pending, (e) => e.code === 'client_closed');
  assert.equal(seen.length, 1); assert.equal(seen[0].aborted, true);
});

test('the total budget limits an attempt and blocks a late retry', async () => {
  assert.equal(svc.cfg().total, 80000);
  process.env.ADAPTION_TOTAL_TIMEOUT_MS = '200000';
  assert.equal(svc.cfg().total, 85000);
  process.env.ADAPTION_TOTAL_TIMEOUT_MS = '100';
  try {
    const started = Date.now();
    await assert.rejects(svc.generateJSON({ instructions: 'i', input: 'x', normalize: (x) => x }, hang()), (e) => e.code === 'timeout');
    assert.ok(Date.now() - started < 5000);
    let calls = 0;
    await assert.rejects(svc.generateJSON({ instructions: 'i', input: 'x', normalize: (x) => x },
      async () => { calls++; return { ok: true, json: async () => ({ output_text: 'no json' }) }; }), (e) => e.code === 'bad_format');
    assert.equal(calls, 1);
  } finally { delete process.env.ADAPTION_TOTAL_TIMEOUT_MS; }
});

test('real server: disconnect aborts upstream, and the daily cap applies', async () => {
  const real = globalThis.fetch, seen = [];
  const server = app.listen(0);
  const body = JSON.stringify({ targetCareer: 'Data Analyst', level: 'beginner', hoursPerWeek: 6 });
  const post = () => {
    const req = http.request({ port: server.address().port, path: '/api/roadmap/generate', method: 'POST', headers: { 'Content-Type': 'application/json' } });
    const response = new Promise((resolve) => { req.on('response', (r) => { r.resume(); resolve(r.statusCode); }); req.on('error', () => resolve(0)); });
    req.end(body);
    return { req, response };
  };
  const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(check()); };
  try {
    globalThis.fetch = hang(seen);
    const first = post();
    await until(() => seen.length === 1);
    first.req.destroy();
    await until(() => seen[0].aborted);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ output_text: JSON.stringify({ summary: 's', stages: [{ name: 'Beginner' }] }) }) });
    assert.equal(await post().response, 200);
    assert.equal(await post().response, 200);
    assert.equal(await post().response, 429);
  } finally { globalThis.fetch = real; server.close(); }
});
