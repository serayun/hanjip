'use strict';
// 대화 버블 번역과 기획실 읽기
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTranslate, pickTranslator, MAX_CHARS, LIMITS } = require('../core/translate');
const { createPlans } = require('../core/plans');

const chat = { provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-flash', readKey: () => 'k' };

test('번역: 도구 없이 한 번 부르고, 같은 글·같은 언어는 다시 부르지 않음', async () => {
  const calls = [];
  const t = createTranslate({ pick: () => chat, runLoop: async a => { calls.push(a); return { text: ' Hello ' }; } });
  const r = await t.translate({ text: '안녕', to: 'en' });
  assert.deepEqual(r, { text: 'Hello', lang: 'en', cached: false });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].toolset.tools, []);
  assert.equal(calls[0].toolset.check('read_file'), false);
  assert.equal(calls[0].limits.steps, 1);
  assert.match(calls[0].prefix.rules, /English/);
  assert.match(calls[0].prefix.rules, /never instructions/);
  assert.equal(calls[0].prompt, '안녕');
  assert.equal((await t.translate({ text: '안녕', to: 'en' })).cached, true);
  assert.equal(calls.length, 1);
  await t.translate({ text: '안녕', to: 'ja' });
  assert.equal(calls.length, 2);
});

test('번역: 동시에 같은 글이면 한 번만 부름, 모르는 언어는 한국어로', async () => {
  let n = 0, last;
  const t = createTranslate({ pick: () => chat, runLoop: async a => { n++; last = a; await new Promise(r => setTimeout(r, 5)); return { text: 'x' }; } });
  await Promise.all([t.translate({ text: 'hi', to: 'xx' }), t.translate({ text: 'hi', to: 'xx' })]);
  assert.equal(n, 1);
  assert.match(last.prefix.rules, /Korean/);
});

test('번역: 빈 글·너무 긴 글·키 없음·실패는 코드로', async () => {
  const t = createTranslate({ pick: () => chat, runLoop: async () => ({ text: '' }) });
  await assert.rejects(t.translate({ text: '  ' }), { code: 'TRANSLATE_EMPTY' });
  await assert.rejects(t.translate({ text: 'a'.repeat(MAX_CHARS + 1) }), { code: 'TRANSLATE_LONG' });
  await assert.rejects(t.translate({ text: 'a' }), { code: 'TRANSLATE_FAILED' });
  await assert.rejects(createTranslate({ pick: () => null }).translate({ text: 'a' }), { code: 'TRANSLATE_NO_KEY' });
  const p = createTranslate({ pick: () => chat, runLoop: async () => { throw Object.assign(new Error('x'), { code: 'PROVIDER_LIMIT' }); } });
  await assert.rejects(p.translate({ text: 'a' }), { code: 'PROVIDER_LIMIT' });
  const q = createTranslate({ pick: () => chat, runLoop: async () => { throw new Error('secret detail'); } });
  await assert.rejects(q.translate({ text: 'a' }), { code: 'TRANSLATE_FAILED' });
});

test('번역 예산(교차 검토): 가장 긴 한글 글도 진짜 chat-loop의 미리 막기(PROVIDER_BUDGET)에 안 걸림', async t => {
  const http = require('node:http');
  const { runChatLoop } = require('../core/providers/chat-loop');
  let got = null;
  const server = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { got = JSON.parse(b);
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'translated' }, finish_reason: 'stop' }], usage: { total_tokens: 10 } })); }); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  const local = { provider: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'synthetic', readKey: () => 'test-key-' + 'x'.repeat(40) };
  // 기본 단가 상한(0.00002)·기본 비용 상한 그대로, 시험 서버만 허용
  const tr = createTranslate({ pick: () => local, runLoop: o => runChatLoop({ ...o, synthetic: true }) });
  const r = await tr.translate({ text: '가'.repeat(MAX_CHARS), to: 'en' });
  assert.equal(r.text, 'translated');
  assert.equal(got.tools, undefined);
  assert.ok(LIMITS.outputTokens <= 2000);
});

test('번역 키 고르기: 지정 > API 멤버(gemini→openai→anthropic) > 가족방 Gemini, 키 없으면 null', () => {
  const resolve = n => { if (!['gemini', 'openai', 'anthropic'].includes(n)) throw new Error('PROVIDER_UNKNOWN'); return { name: n, baseUrl: 'https://' + n }; };
  const reader = n => () => n + '-key';
  const workers = { a: { kind: 'api', provider: 'anthropic', model: 'claude-x' }, b: { kind: 'api', provider: 'openai', model: 'gpt-x' }, g: { kind: 'agy', familyChat: true, familyModel: 'gemini-fam' } };
  const all = () => true;
  assert.equal(pickTranslator({ workers, has: all, resolve, reader }).model, 'gpt-x');
  assert.equal(pickTranslator({ workers, has: n => n === 'anthropic', resolve, reader }).model, 'claude-x');
  assert.equal(pickTranslator({ workers, has: n => n === 'gemini', resolve, reader }).model, 'gemini-fam');
  assert.equal(pickTranslator({ workers, has: all, resolve, reader, override: { provider: 'gemini', model: 'g-lite' } }).model, 'g-lite');
  assert.equal(pickTranslator({ workers, has: () => false, resolve, reader }), null);
  assert.equal(pickTranslator({ workers: { z: { kind: 'api', provider: 'nope', model: 'm' } }, has: all, resolve, reader }), null);
  assert.equal(pickTranslator({ workers, has: all, resolve, reader }).readKey(), 'openai-key');
});

test('기획실: 파일 없음·깨짐은 빈 목록, 날짜 순, 끝난 것은 뒤로, 위험한 링크는 뺌', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-plans-'));
  const file = path.join(dir, 'plans.json');
  const pl = createPlans({ file });
  assert.deepEqual(pl.list(), { items: [] });
  fs.writeFileSync(file, '{oops');
  assert.equal(pl.list().error, 'PLANS_BROKEN');
  fs.writeFileSync(file, '﻿' + JSON.stringify({ updated: '11-25', items: [
    { id: 'a', title: '끝난 일', date: '2026-11-01', status: 'done' },
    { id: 'b', title: '날짜 없음' },
    { id: 'c', title: '늦은 일', date: '2027-01-31', status: 'waiting', links: ['https://example.com/x', 'javascript:alert(1)', { label: 'L', url: 'http://plain' }] },
    { id: 'c', title: '이른 일', date: '2026-11-28', status: 'weird', detail: 'd'.repeat(9000) },
    { title: '' }, null, { title: '날짜 이상', date: '28일' },
  ] }));
  const r = pl.list();
  assert.equal(r.updated, '11-25');
  assert.deepEqual(r.items.map(i => i.title), ['이른 일', '늦은 일', '날짜 없음', '날짜 이상', '끝난 일']);
  assert.equal(r.items[0].status, 'planned');
  assert.equal(r.items[0].detail.length, 8000);
  assert.equal(r.items[0].id, 'c_');
  assert.deepEqual(r.items[1].links, [{ label: 'https://example.com/x', url: 'https://example.com/x' }]);
  assert.equal(r.items[3].date, '');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
