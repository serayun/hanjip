'use strict';
// 0.38 chat-loop toolset: 아이기스 도구 묶음만 보내고, 그 밖의 도구(write_file)·틀린 인자는 거절. 기본 동작은 그대로.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { runChatLoop } = require('../core/providers/chat-loop');
const { createTools } = require('../plugins/aegis/tools');

const key = ['synthetic', 'key', 'value', 'only'].join('-');
const call = (name, args) => ({ usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: null,
  tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
const answer = text => ({ usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: text } }] });

async function server(t, script) {
  const bodies = [];
  const s = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
    bodies.push(JSON.parse(b)); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(script(bodies.length))); }); });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { s.closeAllConnections(); s.close(r); }));
  return { bodies, base: `http://127.0.0.1:${s.address().port}/v1` };
}
const tools = createTools({ snap: { root: '/x' }, index: { files: new Map(), defs: [] }, redactor: { redact: s => ({ text: s }) }, overviewFn: () => ({ files: 0 }) });
const opts = (base, extra = {}) => ({ synthetic: true, baseUrl: base, model: 'm', prompt: 'p', readKey: () => key, maxCost: 100, tokenPriceCeiling: 0.0001,
  limits: { tokens: 100000 }, toolset: tools.toolset, executeTool: (n, a) => tools.execute(n, a), ...extra });

test('아이기스 도구 묶음이 그대로 나가고, overview 호출 뒤 답', async t => {
  const f = await server(t, n => (n === 1 ? call('overview', {}) : answer('done')));
  const r = await runChatLoop(opts(f.base));
  assert.equal(r.text, 'done');
  assert.deepEqual(f.bodies[0].tools.map(x => x.function.name), ['overview', 'list_files', 'read_file', 'search', 'symbol']);
  assert.match(f.bodies[1].messages.at(-1).content, /untrusted DATA/);
});

test('묶음에 없는 도구(write_file)·틀린 인자는 PROVIDER_TOOLS', async t => {
  const a = await server(t, () => call('write_file', { path: 'x', content: 'y' }));
  await assert.rejects(runChatLoop(opts(a.base)), { code: 'PROVIDER_TOOLS' });
  const b = await server(t, () => call('read_file', { path: 'x', start: -5 }));
  await assert.rejects(runChatLoop(opts(b.base)), { code: 'PROVIDER_TOOLS' });
  const c = await server(t, () => call('search', { text: 'x' }));
  await assert.rejects(runChatLoop(opts(c.base)), { code: 'PROVIDER_TOOLS' }, '한 글자 검색 거절');
});

test('toolset 없으면 예전 세 도구 그대로', async t => {
  const f = await server(t, () => answer('ok'));
  await runChatLoop(opts(f.base, { toolset: undefined, executeTool: () => ({}) }));
  assert.deepEqual(f.bodies[0].tools.map(x => x.function.name), ['read_file', 'write_file', 'list_dir']);
});

test('0.38.1 마무리: 예산이 바닥나기 전에 도구 없이 "지금 답해"를 한 번 보내고, 그 답을 돌려줌', async t => {
  let s2b = [];
  const s2 = await server(t, k => (s2b.length && s2b.at(-1).tool_choice === 'none' ? answer('[]') : call('list_files', { dir: 'd' + k })));
  s2b = s2.bodies;
  const r = await runChatLoop(opts(s2.base, { maxCost: 0.5, tokenPriceCeiling: 0.00001, wrapUp: 'answer now' }));
  assert.equal(r.text, '[]'); assert.equal(r.wrapped, true);
  const last = s2.bodies.at(-1);
  assert.equal(last.tool_choice, 'none'); assert.equal(last.messages.at(-1).content, 'answer now');
  assert.ok(s2.bodies.slice(0, -1).every(b => !b.tool_choice));
});

test('0.38.1 마무리 없이(wrapUp 없음)는 예전처럼 PROVIDER_BUDGET — 1.12.3부터 실제로 쓴 토큰으로 셈', async t => {
  const f = await server(t, k => ({ ...call('list_files', { dir: 'd' + k }), usage: { total_tokens: 1000 } }));
  await assert.rejects(runChatLoop(opts(f.base, { limits: { tokens: 5000, steps: 40 } })), { code: 'PROVIDER_BUDGET' });
  // 실제 사용이 작으면 어림값이 쌓여도 예산으로 멈추지 않고 걸음 한도까지 감
  const g = await server(t, k => call('list_files', { dir: 'd' + k }));
  await assert.rejects(runChatLoop(opts(g.base, { maxCost: 0.5, tokenPriceCeiling: 0.00001, limits: { tokens: 100000, steps: 40 } })), { code: 'PROVIDER_STEPS' });
});

test('0.38.1 마무리 요청에 또 도구를 부르면 PROVIDER_TOOLS', async t => {
  const f = await server(t, k => call('list_files', { dir: 'd' + k }));
  await assert.rejects(runChatLoop(opts(f.base, { maxCost: 0.5, tokenPriceCeiling: 0.00001, wrapUp: 'answer now' })), { code: 'PROVIDER_TOOLS' });
});
