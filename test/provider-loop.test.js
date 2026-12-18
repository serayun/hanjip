'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { runChatLoop } = require('../core/providers/chat-loop');
const secret = ['synthetic', 'credential', 'only'].join('-');
const answer = text => ({ usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: text } }] });
const call = (name = 'read_file', args = { path: 'demo.txt' }) => ({ usage: { total_tokens: 10 }, choices: [{ message: {
  role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
async function fixture(t, respond, overrides = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', data => { body += data; });
    req.on('end', () => { requests.push({ body: JSON.parse(body), auth: req.headers.authorization }); respond(res, requests.length, requests); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return { requests, options: { synthetic: true, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'synthetic',
    prefix: { rules: 'rules', personality: 'personality', notes: 'notes' }, prompt: 'fixture',
    readKey: () => secret, executeTool: () => ({ text: 'fixture' }),
    maxCost: 100, tokenPriceCeiling: 0.0001, limits: { tokens: 100000 }, ...overrides } };
}
const send = (res, value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
test('three tools, stable prefix, ordered results and reflected key redaction', async t => {
  const operations = [];
  const f = await fixture(t, (res, n) => send(res, n <= 3 ? call(['read_file', 'write_file', 'list_dir'][n - 1],
    n === 2 ? { path: 'demo.txt', content: 'changed' } : { path: '.' }) : answer(secret)),
  { executeTool: (name, args) => { operations.push([name, args]); return { text: secret }; } });
  const result = await runChatLoop(f.options);
  assert.equal(result.text, '[REDACTED]');
  assert.deepEqual(operations.map(x => x[0]), ['read_file', 'write_file', 'list_dir']);
  assert.deepEqual(f.requests[0].body.tools.map(x => x.function.name), ['read_file', 'write_file', 'list_dir']);
  for (const request of f.requests) {
    assert.deepEqual(request.body.messages.slice(0, 3).map(x => x.content), ['rules', 'personality', 'notes']);
    assert.equal(JSON.stringify(request.body).includes(secret), false);
    assert.equal(request.auth, `Bearer ${secret}`);
  }
});
test('denial returned to model without leaking underlying error', async t => {
  const f = await fixture(t, (res, n) => send(res, n === 1 ? call() : answer('done')),
    { executeTool: () => { throw Error(secret); } });
  await runChatLoop(f.options);
  assert.equal(f.requests[1].body.messages.at(-1).role, 'tool');
  assert.match(f.requests[1].body.messages.at(-1).content, /denied/);
});
test('third identical canonicalized call stops before execution', async t => {
  let count = 0;
  const f = await fixture(t, res => send(res, call()), { executeTool: () => { count++; return {}; } });
  await assert.rejects(runChatLoop(f.options), { code: 'PROVIDER_REPEAT' });
  assert.equal(count, 2);
});
for (const name of ['run_command', 'unknown']) test(`reject ${name} before dispatch`, async t => {
  let count = 0;
  const f = await fixture(t, res => send(res, call(name)), { executeTool: () => count++ });
  await assert.rejects(runChatLoop(f.options), { code: 'PROVIDER_TOOLS' });
  assert.equal(count, 0);
});
for (const [label, responder, code] of [
  ['429 capped', res => { res.writeHead(429); res.end(secret); }, 'PROVIDER_RETRY'],
  ['network capped', res => res.destroy(), 'PROVIDER_NETWORK'],
  ['malformed JSON', res => res.end(secret), 'PROVIDER_JSON'],
  ['HTTP failure', res => { res.writeHead(500); res.end(secret); }, 'PROVIDER_HTTP'],
  ['missing usage', res => send(res, { choices: answer('ok').choices }), 'PROVIDER_USAGE'],
  ['redirect blocked', res => { res.writeHead(302, { location: 'https://example.invalid' }); res.end(); }, 'PROVIDER_HTTP'],
]) test(label, async t => {
  const f = await fixture(t, responder, { limits: { retries: 1, tokens: 100000 } });
  await assert.rejects(runChatLoop(f.options), error => error.code === code && !JSON.stringify(error).includes(secret) && !error.message.includes(secret));
  assert.ok(f.requests.length <= 2);
});
test('byte, time, step and budget limits', async t => {
  const size = await fixture(t, res => res.end('x'.repeat(70000)));
  await assert.rejects(runChatLoop(size.options), { code: 'PROVIDER_SIZE' });
  const time = await fixture(t, () => {}, { limits: { milliseconds: 20 } });
  await assert.rejects(runChatLoop(time.options), { code: 'PROVIDER_CANCELLED' });
  const step = await fixture(t, res => send(res, call()), { limits: { steps: 1 } });
  await assert.rejects(runChatLoop(step.options), { code: 'PROVIDER_STEPS' });
  const budget = await fixture(t, res => send(res, answer('ok')), { maxCost: 0.000001 });
  await assert.rejects(runChatLoop(budget.options), { code: 'PROVIDER_BUDGET' });
  assert.equal(budget.requests.length, 0);
});
test('cancellation and production config fail closed before requests', async t => {
  const abort = new AbortController(); abort.abort();
  const f = await fixture(t, res => send(res, answer('no')), { signal: abort.signal });
  await assert.rejects(runChatLoop(f.options), { code: 'PROVIDER_CANCELLED' });
  await assert.rejects(runChatLoop({ ...f.options, synthetic: false }), { code: 'PROVIDER_CONFIG' });
  await assert.rejects(runChatLoop({ ...f.options, baseUrl: 'https://example.invalid/v1' }), { code: 'PROVIDER_CONFIG' });
  assert.equal(f.requests.length, 0);
});
test('i18n key parity', () => {
  const dictionaries = ['ko', 'ja', 'en'].map(x => require(`../i18n/${x}.json`));
  for (const d of dictionaries) for (const key of ['provider.stopped', 'provider.toolDenied']) assert.equal(typeof d[key], 'string');
});
test('hanging credential or fixture callback respects deadline', async t => {
  const never = () => new Promise(() => {});
  const key = await fixture(t, res => send(res, answer('ok')), { readKey: never, limits: { milliseconds: 20 } });
  await assert.rejects(runChatLoop(key.options), { code: 'PROVIDER_CANCELLED' });
  const tool = await fixture(t, res => send(res, call()), { executeTool: never, limits: { milliseconds: 20 } });
  await assert.rejects(runChatLoop(tool.options), { code: 'PROVIDER_CANCELLED' });
});
for (const nested of [false, true]) test(`escaped credential is scrubbed before tools and replay (nested=${nested})`, async t => {
  const observed = [];
  const f = await fixture(t, (res, n) => {
    if (n > 1) return send(res, answer('done'));
    const response = call('write_file', { path: secret, content: secret });
    response.choices[0].message.content = secret;
    response.choices[0].message.extension = { reflected: secret };
    if (nested) response.choices[0].message.tool_calls[0].function.arguments =
      response.choices[0].message.tool_calls[0].function.arguments.replaceAll(secret, '\\u0073' + secret.slice(1));
    const encoded = JSON.stringify(response).replaceAll(secret, '\\u0073' + secret.slice(1));
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(encoded);
  }, { executeTool: (name, args) => { observed.push(args); return { [secret]: secret }; } });
  const result = await runChatLoop(f.options);
  assert.deepEqual(observed, [{ path: '[REDACTED]', content: '[REDACTED]' }]);
  const replay = f.requests[1].body;
  assert.equal(JSON.stringify(replay).includes(secret), false);
  const assistant = replay.messages.find(x => x.role === 'assistant');
  assert.equal(assistant.content, '[REDACTED]');
  assert.equal(assistant.extension.reflected, '[REDACTED]');
  assert.equal(assistant.tool_calls[0].function.arguments.includes('\\u0073'), false);
  assert.equal(JSON.stringify(result).includes(secret), false);
});
const encodings = { plain: x => x, base64url: x => Buffer.from(x).toString('base64url'),
  hexUpper: x => Buffer.from(x).toString('hex').toUpperCase(), base64: x => Buffer.from(x).toString('base64'), hex: x => Buffer.from(x).toString('hex'),
  url: x => [...Buffer.from(x)].map(b => '%' + b.toString(16).padStart(2, '0')).join(''),
  json: x => [...x].map(c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join('') };
for (const [format, encode] of Object.entries(encodings)) for (const split of [false, true])
  test(`all synthetic application outputs: ${format}, two pieces=${split}`, async t => {
    const encoded = encode(secret), half = Math.floor(encoded.length / 2);
    const payload = split ? [encoded.slice(0, half), encoded.slice(half)] : [encoded];
    const observed = [], logs = [], original = console.log;
    console.log = (...args) => logs.push(args); t.after(() => { console.log = original; });
    const f = await fixture(t, (res, n) => {
      if (n === 1) return send(res, call('write_file', { path: payload[0], content: payload.at(-1) }));
      send(res, answer(payload.join(' | ')));
    }, { executeTool: (name, args) => { observed.push(args); return { parts: payload }; } });
    const report = await runChatLoop(f.options), seratalk = JSON.stringify(report);
    const bad = await fixture(t, res => { res.writeHead(500); res.end(payload.join(' ')); });
    let error; try { await runChatLoop(bad.options); } catch (e) { error = { message: e.message, stack: e.stack, ...e }; }
    // Authentication header is intentionally excluded: the fake transport must receive it.
    const outputs = JSON.stringify({ logs, report, seratalk, error, observed,
      replay: f.requests.map(r => r.body), failedRequest: bad.requests.map(r => r.body) });
    for (const forbidden of [secret, encoded]) assert.equal(outputs.includes(forbidden), false);
    if (split) assert.equal(outputs.includes(payload.join('')), false);
    assert.equal(outputs.includes(payload.at(-1)), false);
  });
test('scrub-expanded wire bytes and reservations are checked before every send', async t => {
  for (const [limits, code] of [[{ bytes: 2000, tokens: 100000 }, 'PROVIDER_SIZE'],
    [{ bytes: 10000, tokens: 3000 }, 'PROVIDER_BUDGET']]) {
    const f = await fixture(t, res => send(res, answer('done')), { prompt: 'z'.repeat(1100), readKey: () => 'z'.repeat(8) + 'q'.repeat(8), limits });
    await assert.rejects(runChatLoop(f.options), { code }); assert.equal(f.requests.length, 0);
  }
  const cost = await fixture(t, res => send(res, answer('done')), { prompt: 'z'.repeat(1100), readKey: () => 'z'.repeat(8) + 'q'.repeat(8), maxCost: 0.3 });
  await assert.rejects(runChatLoop(cost.options), { code: 'PROVIDER_BUDGET' }); assert.equal(cost.requests.length, 0);
  let reads = 0;
  const retry = await fixture(t, res => { res.writeHead(429); res.end(); },
    { prompt: 'z'.repeat(1100), readKey: () => ++reads === 1 ? secret : 'z'.repeat(8) + 'q'.repeat(8), limits: { bytes: 2000, tokens: 100000 } });
  await assert.rejects(runChatLoop(retry.options), { code: 'PROVIDER_SIZE' }); assert.equal(retry.requests.length, 1);
});
for (const offset of [0, 1, 2]) for (const format of ['base64', 'base64url']) for (const split of [false, true])
  test(`embedded credential alignment ${offset} ${format} split=${split}`, async t => {
  const encoded = Buffer.from('X'.repeat(offset) + secret + 'suffix').toString(format), observed = [];
  const payload = split ? encoded.slice(0, encoded.length >> 1) + ' | ' + encoded.slice(encoded.length >> 1) : encoded;
  const f = await fixture(t, (res, n) => send(res, n === 1 ? call('write_file', { path: '.', content: payload }) : answer(payload)),
    { executeTool: (name, args) => { observed.push(args); return { content: payload }; } });
  const result = await runChatLoop(f.options);
  assert.equal(JSON.stringify({ result, observed, replay: f.requests.map(r => r.body) }).includes(payload), false);
});
test('short keys are rejected and cooperative callback cannot commit after cancellation', async t => {
  const short = await fixture(t, res => send(res, answer('no')), { readKey: () => 'short' });
  await assert.rejects(runChatLoop(short.options), { code: 'PROVIDER_KEY' }); assert.equal(short.requests.length, 0);
  const controller = new AbortController(); let committed = false, finished;
  const done = new Promise(resolve => { finished = resolve; });
  const f = await fixture(t, res => send(res, call()), { signal: controller.signal,
    executeTool: async (name, args, context) => { controller.abort(); await new Promise(r => setTimeout(r, 5));
      try { assert.equal(context.signal.aborted, true); context.checkCancelled(); committed = true; } finally { finished(); } } });
  await assert.rejects(runChatLoop(f.options), { code: 'PROVIDER_CANCELLED' }); await done;
  assert.equal(committed, false); assert.equal(f.requests.length, 1);
});

// 일꾼 OpenAI gpt-6 모델이 PROVIDER_HTTP — 새 모델은 max_tokens를 거절해서 max_completion_tokens로
test('OpenAI는 max_completion_tokens, 다른 회사는 max_tokens', async t => {
  const f = await fixture(t, (res) => send(res, answer('ok')));
  await runChatLoop({ ...f.options, provider: 'openai' });
  assert.equal(f.requests[0].body.max_completion_tokens > 0, true); assert.equal('max_tokens' in f.requests[0].body, false);
  await runChatLoop({ ...f.options, provider: 'venice' });
  assert.equal(f.requests[1].body.max_tokens > 0, true); assert.equal('max_completion_tokens' in f.requests[1].body, false);
});

// "일꾼 멈춤?": PROVIDER_HTTP에 상태 번호와 짧은 오류 이름만 붙음(회사 오류 문장·열쇠 조각은 안 붙음)
test('PROVIDER_HTTP carries status and a safe error name only', async t => {
  const f = await fixture(t, res => { res.writeHead(401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-abc...' + secret, type: 'invalid_request_error', code: 'invalid_api_key' } })); });
  const e = await runChatLoop(f.options).then(() => null, x => x);
  assert.equal(e.code, 'PROVIDER_HTTP'); assert.equal(e.status, 401); assert.equal(e.why, 'invalid_api_key');
  assert.ok(!JSON.stringify({ m: e.message, w: e.why }).includes(secret));
  const g = await fixture(t, res => { res.writeHead(429, {}); res.end('x'); }, { limits: { tokens: 100000, retries: 0 } });
  const e2 = await runChatLoop(g.options).then(() => null, x => x);
  assert.ok(['PROVIDER_RETRY', 'PROVIDER_HTTP'].includes(e2.code));
  const p = await fixture(t, res => { res.writeHead(400, {}); res.end(JSON.stringify({ error: { message: 'Unsupported parameter ' + secret, type: 'invalid_request_error', param: 'max_completion_tokens', code: null } })); });
  const ep = await runChatLoop(p.options).then(() => null, x => x);
  assert.equal(ep.why, 'invalid_request_error @max_completion_tokens');
  const q = await fixture(t, res => { res.writeHead(400, {}); res.end(JSON.stringify({ error: { type: 'invalid_request_error', param: 'x y ' + secret } })); });
  assert.equal((await runChatLoop(q.options).then(() => null, x => x)).why, 'invalid_request_error');
  const h = await fixture(t, res => { res.writeHead(400, {}); res.end(JSON.stringify({ error: { code: 'Bad Code!' } })); });
  const e3 = await runChatLoop(h.options).then(() => null, x => x);
  assert.equal(e3.status, 400); assert.equal(e3.why, '');
});

// 일꾼 #934: OpenAI가 400 @reasoning_effort로 거절하면 reasoning_effort:none으로 한 번만 다시
test('OpenAI 400 @reasoning_effort → none·minimal·low로 한 번씩 다시(1.12.4), 다 거절이면 멈춤', async t => {
  const f = await fixture(t, (res, n) => n === 1 ? (res.writeHead(400, {}), res.end(JSON.stringify({ error: { type: 'invalid_request_error', param: 'reasoning_effort' } }))) : send(res, answer('ok')));
  const r = await runChatLoop({ ...f.options, provider: 'openai' });
  assert.ok(r); assert.equal(f.requests.length, 2);
  assert.equal('reasoning_effort' in f.requests[0].body, false); assert.equal(f.requests[1].body.reasoning_effort, 'none');
  const g = await fixture(t, res => { res.writeHead(400, {}); res.end(JSON.stringify({ error: { type: 'invalid_request_error', param: 'reasoning_effort' } })); });
  const e = await runChatLoop({ ...g.options, provider: 'openai' }).then(() => null, x => x);
  assert.equal(e.code, 'PROVIDER_HTTP'); assert.equal(g.requests.length, 4);
  assert.deepStrictEqual(g.requests.map(q => q.body.reasoning_effort), [undefined, 'none', 'minimal', 'low']);
  const h = await fixture(t, res => { res.writeHead(400, {}); res.end(JSON.stringify({ error: { type: 'invalid_request_error', param: 'reasoning_effort' } })); });
  await runChatLoop({ ...h.options, provider: 'venice' }).then(() => null, x => x);
  assert.equal(h.requests.length, 1, '다른 회사는 다시 안 함');
});
