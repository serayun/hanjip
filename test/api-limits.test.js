'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { apiLimits, API_LIMIT_DEFAULTS } = require('../core/api-limits');
const { validateConfig } = require('../settings');

test('API 일꾼 한도: 안 적으면 기본값, 적은 칸만 바뀜', () => {
  assert.deepStrictEqual(apiLimits({}), { ...API_LIMIT_DEFAULTS });
  assert.deepStrictEqual(apiLimits(undefined), { ...API_LIMIT_DEFAULTS });
  const l = apiLimits({ limits: { outputTokens: 32000, steps: 40 } });
  assert.strictEqual(l.outputTokens, 32000); assert.strictEqual(l.steps, 40);
  assert.strictEqual(l.tokens, API_LIMIT_DEFAULTS.tokens);
});

test('API 일꾼 한도: 이상한 값은 무시하고, 너무 큰 값은 끝값으로', () => {
  const l = apiLimits({ limits: { outputTokens: -1, steps: 1.5, tokens: '9', bytes: 1e12, nope: 3 } });
  assert.strictEqual(l.outputTokens, API_LIMIT_DEFAULTS.outputTokens);
  assert.strictEqual(l.steps, API_LIMIT_DEFAULTS.steps);
  assert.strictEqual(l.tokens, API_LIMIT_DEFAULTS.tokens);
  assert.strictEqual(l.bytes, 16777216);
  assert.ok(!('nope' in l));
});

test('설정: limits는 API 일꾼만, 아는 칸만, 양의 정수만', () => {
  const base = { owner: '방장', workRoot: path.resolve('/w'), workers: {} };
  const api = x => ({ ...base, workers: { 일꾼: { kind: 'api', provider: 'openai', model: 'gpt-x', ...x } } });
  const opts = { providers: [{ name: 'openai' }] };
  assert.doesNotThrow(() => validateConfig(api({ limits: { outputTokens: 32000, tokens: 400000, steps: 40, milliseconds: 600000 } }), opts));
  for (const bad of [{ limits: [] }, { limits: { outputTokens: 0 } }, { limits: { steps: '40' } }, { limits: { what: 1 } }, { limits: { tokens: 1e9 } }])
    assert.throws(() => validateConfig(api(bad), opts), { code: 'CONFIG_LIMITS' }, JSON.stringify(bad));
  assert.throws(() => validateConfig({ ...base, workers: { 디아: { kind: 'claude-code', exe: '', limits: { steps: 9 } } } }), { code: 'CONFIG_LIMITS' });
});

// ── 1.12.3 멈추지 않게: 잘린 답은 이어 쓰기, 어림값은 실제 토큰으로 ──
const http = require('node:http');
const { runChatLoop } = require('../core/providers/chat-loop');
const fakeKey = ['synthetic', 'key', 'value', 'only'].join('-');
async function server(t, script) {
  const bodies = [];
  const s = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
    bodies.push(JSON.parse(b)); const out = script(bodies.length); const st = out.__status || 200; delete out.__status; res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); }); });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { s.closeAllConnections(); s.close(r); }));
  return { bodies, base: `http://127.0.0.1:${s.address().port}/v1` };
}
const loopOpts = (base, extra = {}) => ({ synthetic: true, baseUrl: base, model: 'm', prompt: 'p', readKey: () => fakeKey,
  maxCost: 100, tokenPriceCeiling: 0.0001, executeTool: () => ({ ok: true }), ...extra });

test('답이 길이 한도에서 잘리면 이어서 쓰게 하고, 두 조각을 이어 붙여 돌려줌', async t => {
  const f = await server(t, n => n === 1
    ? { usage: { total_tokens: 10 }, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '앞부분 ' } }] }
    : { usage: { total_tokens: 10 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '뒷부분' } }] });
  const r = await runChatLoop(loopOpts(f.base));
  assert.strictEqual(r.text, '앞부분 뒷부분');
  assert.match(f.bodies[1].messages.at(-1).content, /이어서 써/);
});

test('잘린 도구 호출(깨진 인자)은 버리고 나눠서 다시 하라고 함 — PROVIDER_JSON으로 멈추지 않음', async t => {
  const f = await server(t, n => n === 1
    ? { usage: { total_tokens: 10 }, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: '{"path":"out/a.md","content":"잘린' } }] } }] }
    : { usage: { total_tokens: 10 }, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] });
  const r = await runChatLoop(loopOpts(f.base));
  assert.strictEqual(r.text, 'ok');
  assert.match(f.bodies[1].messages.at(-1).content, /나눠/);
});

test('토큰 한도는 미리 잡은 어림값이 아니라 실제로 쓴 토큰으로 셈', async t => {
  // 한 번 부를 때 어림값(보낸 글 + 답 한도 1000)이 크지만 실제는 5토큰 — 어림값만 쌓였다면 3번째 전에 PROVIDER_BUDGET
  const f = await server(t, n => n < 6
    ? { usage: { total_tokens: 5 }, choices: [{ message: { role: 'assistant', content: null,
        tool_calls: [{ id: 'c' + n, type: 'function', function: { name: 'list_dir', arguments: JSON.stringify({ path: 'd' + n }) } }] } }] }
    : { usage: { total_tokens: 5 }, choices: [{ message: { role: 'assistant', content: 'done' } }] });
  const r = await runChatLoop(loopOpts(f.base, { limits: { tokens: 4000, outputTokens: 1000, steps: 10 } }));
  assert.strictEqual(r.text, 'done');
  assert.strictEqual(r.reservedTokens, 30);
});

test('기본 한도는 넉넉하게, 기본 비용 상한도', () => {
  const { apiMaxCost } = require('../core/api-limits');
  assert.ok(API_LIMIT_DEFAULTS.outputTokens >= 16000 && API_LIMIT_DEFAULTS.steps >= 40);
  assert.ok(apiMaxCost({}) >= 1e9, '"다 풀어": 돈 상한은 회사 콘솔'); assert.strictEqual(apiMaxCost({ maxCost: 5 }), 5);
});

test('API 일꾼: 빈 답 + 바뀐 파일 없음은 완료가 아니라 WORKER_EMPTY', async () => {
  const fs = require('node:fs'), os = require('node:os');
  const { createMediatedWorker } = require('../core/workers/mediated');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-empty-'));
  try {
    const mk = text => createMediatedWorker({ readMessage: async () => ({ text: '해 줘', from: '방장', room: 'main' }),
      permissions: { canWrite: () => true, canRead: () => true }, chat: { model: 'm' }, runLoop: async () => ({ text }) });
    await assert.rejects(mk('  ')({ messageId: 1, folder: root }), { code: 'WORKER_EMPTY' });
    const ok = await mk('했어')({ messageId: 1, folder: root });
    assert.strictEqual(ok.summary, '했어');
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

// ── 교차 검토 P1 네 건 ──
test('P1-3: 새 글도 도구 호출도 없는 잘림이 두 번 이어지면 PROVIDER_TRUNCATED(40번 재요청 안 함)', async t => {
  const f = await server(t, () => ({ usage: { total_tokens: 10 }, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: null } }] }));
  await assert.rejects(runChatLoop(loopOpts(f.base, { limits: { steps: 40 } })), { code: 'PROVIDER_TRUNCATED' });
  assert.strictEqual(f.bodies.length, 2);
});

test('P1-2: 잘린 도구 호출 뒤에는 같은 파일 조각 쓰기가 아니라 다른 파일로 나누라고 함', async t => {
  const f = await server(t, n => n === 1
    ? { usage: { total_tokens: 10 }, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: null } }] }
    : { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'ok' } }] });
  await runChatLoop(loopOpts(f.base));
  const ask = f.bodies[1].messages.at(-1).content;
  assert.match(ask, /같은 파일에 조각을 나눠 쓰지 마/); assert.match(ask, /-1\.md/);
});

test('P1-1: 마무리 답이 ⛔로 시작하거나 마무리 답마저 잘리면 incomplete', async t => {
  for (const last of [{ content: '⛔ 한도로 멈춤 — 4개까지', finish: 'stop' }, { content: '중간까지', finish: 'length' }]) {
    let seenWrap = false;
    const f = await server(t, n => {
      const b = f.bodies.at(-1);
      if (b.tool_choice === 'none') { seenWrap = true; return { usage: { total_tokens: 10 }, choices: [{ finish_reason: last.finish, message: { role: 'assistant', content: last.content } }] }; }
      return { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: null,
        tool_calls: [{ id: 'c' + n, type: 'function', function: { name: 'list_dir', arguments: JSON.stringify({ path: 'd' + n }) } }] } }] };
    });
    const r = await runChatLoop(loopOpts(f.base, { wrapUp: 'answer now', limits: { steps: 3 } }));
    assert.ok(seenWrap); assert.strictEqual(r.incomplete, true, last.content);
  }
  const ok = await server(t, () => ({ usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'done' } }] }));
  assert.strictEqual((await runChatLoop(loopOpts(ok.base, { wrapUp: 'answer now' }))).incomplete, false);
});

test('P1-1: API 일꾼 incomplete 답은 첫 줄 ⛔ 표시 + review, 부분 답은 남김', async () => {
  const fs = require('node:fs'), os = require('node:os');
  const { createMediatedWorker } = require('../core/workers/mediated');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-inc-'));
  try {
    const w = createMediatedWorker({ readMessage: async () => ({ text: '해 줘', from: '방장', room: 'main' }),
      permissions: { canWrite: () => true, canRead: () => true }, chat: { model: 'm' }, runLoop: async () => ({ text: '4개까지 했어', incomplete: true }) });
    const r = await w({ messageId: 1, folder: root });
    assert.match(r.summary, /^⛔ 한도로 멈춤/); assert.match(r.summary, /4개까지 했어/); assert.strictEqual(r.evidence.review, true);
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('P1-4: 비용 상한 0.5달러여도 첫 요청은 도구를 켠 채로, 답 길이를 줄여 보냄', async t => {
  const f = await server(t, n => n === 1
    ? { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: 'a.md' }) } }] } }] }
    : { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'read it' } }] });
  const r = await runChatLoop(loopOpts(f.base, { maxCost: 0.5, tokenPriceCeiling: 0.00002, wrapUp: 'answer now',
    limits: { outputTokens: 16000, tokens: 1000000, steps: 40 } }));
  assert.strictEqual(r.text, 'read it');
  assert.ok(!f.bodies[0].tool_choice, '첫 요청부터 도구가 꺼지면 안 됨');
  assert.ok(f.bodies[0].max_tokens < 16000 && f.bodies[0].max_tokens >= 256);
});

test('교차 검토 P1-2: 빈 잘림 두 번 전에 받은 글·한 일이 있으면 예외 대신 incomplete로 돌려줌', async t => {
  const f = await server(t, n => n === 1
    ? { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'a.md', content: 'x' }) } }] } }] }
    : n === 2 ? { usage: { total_tokens: 10 }, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '절반까지 ' } }] }
    : { usage: { total_tokens: 10 }, choices: [{ finish_reason: 'length', message: { role: 'assistant', content: null } }] });
  const r = await runChatLoop(loopOpts(f.base));
  assert.strictEqual(r.incomplete, true); assert.strictEqual(r.text, '절반까지 ');
  assert.strictEqual(f.bodies.length, 4);
});

test('교차 검토 P1-3: 방장이 적은 답 길이가 256보다 작아도 그대로 지킴', async t => {
  for (const n of [32, 255]) {
    const f = await server(t, () => ({ usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
    await runChatLoop(loopOpts(f.base, { limits: { outputTokens: n } }));
    assert.strictEqual(f.bodies[0].max_tokens, n);
  }
});

test('1.12.4: 400 @reasoning_effort면 none → minimal → low 순서로 다시(gpt-6.x는 none을 안 받음)', async t => {
  const f = await server(t, () => {
    const b = f.bodies.at(-1);
    if (b.reasoning_effort !== 'minimal') return { __status: 400, error: { param: 'reasoning_effort', code: 'unsupported_value' } };
    return { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'ok' } }] };
  });
  const r = await runChatLoop(loopOpts(f.base, { provider: 'openai' }));
  assert.strictEqual(r.text, 'ok');
  assert.deepStrictEqual(f.bodies.map(b => b.reasoning_effort), [undefined, 'none', 'minimal']);
});

test('1.12.4: 방장이 정한 reasoningEffort로 처음부터 보냄', async t => {
  const f = await server(t, () => ({ usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
  await runChatLoop(loopOpts(f.base, { provider: 'openai', reasoningEffort: 'low' }));
  assert.strictEqual(f.bodies[0].reasoning_effort, 'low');
});

test('교차 검토 P1-1: 생각 단계 거절된 시도는 예약을 돌려줘서 low까지 감', async t => {
  const f = await server(t, () => {
    const b = f.bodies.at(-1);
    if (b.reasoning_effort !== 'low') return { __status: 400, error: { param: 'reasoning_effort', code: 'unsupported_value' } };
    return { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'ok' } }] };
  });
  // 한 번 예약(본문+답 1000)이 예산의 3분의 1을 넘게: 돌려주지 않으면 세 번째 시도 전에 PROVIDER_BUDGET
  const r = await runChatLoop(loopOpts(f.base, { provider: 'openai', prompt: 'x'.repeat(4000), maxCost: 0.5, tokenPriceCeiling: 0.0001, limits: { outputTokens: 1000 } }));
  assert.strictEqual(r.text, 'ok');
  assert.deepStrictEqual(f.bodies.map(b => b.reasoning_effort), [undefined, 'none', 'minimal', 'low']);
});

test('교차 검토 P1-2: 마무리 요청을 생각 단계만 바꿔 다시 보낼 때 tool_choice none 유지', async t => {
  const f = await server(t, () => {
    const b = f.bodies.at(-1);
    if (b.reasoning_effort !== 'low') return { __status: 400, error: { param: 'reasoning_effort', code: 'unsupported_value' } };
    return { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'wrapped' } }] };
  });
  const r = await runChatLoop(loopOpts(f.base, { provider: 'openai', wrapUp: 'answer now', limits: { steps: 1 } }));
  assert.strictEqual(r.text, 'wrapped');
  for (const b of f.bodies) assert.strictEqual(b.tool_choice, 'none');
});
