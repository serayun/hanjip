'use strict';
// 가짜 값(시험용) — 비밀 검사기가 진짜 키로 오인하지 않게 조각으로 만듦
const FAKE_KEY = ['synthetic', 'fixture', 'value'].join('-');
// 앱 식구 깨우기(방장·제이미 11-26): @부름 → 웹훅에 신호만(글 내용 없음), https만, 1분에 한 번으로 묶음
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppWake, wakeKeyName, checkWakeUrl } = require('../core/app-wake');

const store = (urls) => ({ has: n => n in urls, read: n => { if (!(n in urls)) throw new Error('x'); return urls[n]; } });
const members = () => [{ id: 'jamie', name: '제이미' }, { id: 'bot-1', name: '다른' }];

test('주소 검사와 열쇠 이름', () => {
  assert.equal(wakeKeyName('jamie'), 'wake-jamie');
  assert.equal(wakeKeyName('bot-6ad95c'), 'wake-bot-6ad95c');
  assert.throws(() => wakeKeyName(''), { code: 'WAKE_ID' });
  assert.throws(() => checkWakeUrl('http://example.com/hook/123456'), { code: 'WAKE_URL' });
  assert.throws(() => checkWakeUrl('https://user:pw@example.com/hook'), { code: 'WAKE_URL' });
  assert.throws(() => checkWakeUrl('https://x.y'), { code: 'WAKE_URL' });
  assert.equal(checkWakeUrl(' https://hooks.example.com/abc/123456 '), 'https://hooks.example.com/abc/123456');
});

test('@부르면 신호만 보내고 글 내용은 안 보냄', async () => {
  const sent = [];
  const w = createAppWake({ store: store({ 'wake-jamie': 'https://hooks.example.com/abc/123456' }), fetch: async (u, o) => { sent.push({ u, o }); return { ok: true, status: 200 }; }, now: () => 1e12 });
  const out = w.onMessage({ type: 'message', id: 42, from: '방장', room: 'hall', text: '비밀 글 내용', mentions: ['제이미'] }, members);
  await Promise.all(out);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].u, 'https://hooks.example.com/abc/123456');
  assert.equal(sent[0].o.redirect, 'error');
  const b = JSON.parse(sent[0].o.body);
  assert.deepEqual(Object.keys(b).sort(), ['at', 'event', 'from', 'member', 'message_id', 'room', 'text']);
  assert.equal(b.text, '');
  assert.equal(sent[0].o.headers.authorization, undefined);
  assert.equal(b.message_id, 42); assert.equal(b.member, '제이미');
  assert.ok(!sent[0].o.body.includes('비밀'));
});

test('안 불렀거나, 자기가 쓴 글이거나, 주소가 없으면 안 보냄', async () => {
  const sent = [];
  const w = createAppWake({ store: store({ 'wake-jamie': 'https://hooks.example.com/abc/123456' }), fetch: async () => { sent.push(1); return { ok: true }; } });
  w.onMessage({ type: 'message', id: 1, from: '방장', mentions: [] }, members);
  w.onMessage({ type: 'message', id: 2, from: '제이미', mentions: ['제이미'] }, members);
  w.onMessage({ type: 'message', id: 3, from: '방장', mentions: ['다른'] }, members);
  w.onMessage({ type: 'task', id: 4, mentions: ['제이미'] }, members);
  await new Promise(r => setImmediate(r));
  assert.equal(sent.length, 0);
});

test('1분 안에 여러 번 부르면 한 번 + 묶어서 한 번', async () => {
  const sent = []; let t = 1e12; const timers = [];
  const w = createAppWake({ store: store({ 'wake-jamie': 'https://hooks.example.com/abc/123456' }), fetch: async (u, o) => { sent.push(JSON.parse(o.body).message_id); return { ok: true }; },
    now: () => t, setTimer: (fn, ms) => { if (ms > 8000) timers.push(fn); return 0; } });
  await Promise.all(w.onMessage({ type: 'message', id: 1, from: '방장', to: ['제이미'] }, members));
  w.onMessage({ type: 'message', id: 2, from: '방장', mentions: ['제이미'] }, members);
  w.onMessage({ type: 'message', id: 3, from: '방장', mentions: ['제이미'] }, members);
  assert.deepEqual(sent, [1]); assert.equal(timers.length, 1);
  t += 60000; timers[0](); await new Promise(r => setImmediate(r));
  assert.deepEqual(sent, [1, 3]);
});

test('보내기 실패해도 던지지 않음', async () => {
  const logs = [];
  const w = createAppWake({ store: store({ 'wake-jamie': 'https://hooks.example.com/abc/123456' }), fetch: async () => { throw new Error('down'); }, log: m => logs.push(m) });
  const [p] = w.onMessage({ type: 'message', id: 1, from: '방장', mentions: ['제이미'] }, members);
  assert.equal(await p, false);
  assert.ok(logs.some(l => l.includes('못 보냈어요')) && !logs.some(l => l.includes('hooks.example.com')));
});

test('열쇠가 있으면 Bearer + HMAC 서명', async () => {
  const crypto = require('node:crypto'); const sent = [];
  const w = createAppWake({ store: store({ 'wake-jamie': 'https://hooks.example.com/abc/123456', 'wake-jamie-key': FAKE_KEY }), fetch: async (u, o) => { sent.push(o); return { ok: true }; } });
  await Promise.all(w.onMessage({ type: 'message', id: 7, from: '방장', mentions: ['제이미'] }, members));
  assert.equal(sent[0].headers.authorization, 'Bearer ' + FAKE_KEY);
  assert.equal(sent[0].headers['x-hub-signature-256'], 'sha256=' + crypto.createHmac('sha256', FAKE_KEY).update(sent[0].body).digest('hex'));
});

test('주소를 바꾸면 이전 열쇠는 지워짐(교차 검토), 잘못된 열쇠면 아무것도 안 바뀜', () => {
  const { saveWake } = require('../core/app-wake');
  const m = new Map(); const st = { has: k => m.has(k), read: k => m.get(k), setValue: (k, v) => { m.set(k, v); }, remove: k => m.delete(k) };
  assert.deepEqual(saveWake(st, 'jamie', 'https://hooks.example.com/abc/123456', FAKE_KEY), { saved: true, secret: true });
  assert.equal(m.get('wake-jamie-key'), FAKE_KEY);
  assert.deepEqual(saveWake(st, 'jamie', 'https://other.example.com/new/hook99', ''), { saved: true, secret: false });
  assert.equal(m.has('wake-jamie-key'), false);
  assert.equal(m.get('wake-jamie'), 'https://other.example.com/new/hook99');
  saveWake(st, 'jamie', 'https://hooks.example.com/abc/123456', FAKE_KEY);
  assert.throws(() => saveWake(st, 'jamie', 'https://evil.example.com/x/123456789', 'short'), { code: 'WAKE_KEY' });
  assert.equal(m.get('wake-jamie'), 'https://hooks.example.com/abc/123456');
  assert.throws(() => saveWake(st, 'jamie', 'http://plain.example.com/x/12345', FAKE_KEY), { code: 'WAKE_URL' });
  assert.equal(m.get('wake-jamie-key'), FAKE_KEY);
  assert.deepEqual(saveWake(st, 'jamie', '', ''), { removed: true });
  assert.equal(m.size, 0);
});

test('이전 열쇠를 못 지우면 주소도 안 바꿈(교차 검토)', () => {
  const { saveWake } = require('../core/app-wake');
  const m = new Map([['wake-jamie', 'https://hooks.example.com/abc/123456'], ['wake-jamie-key', FAKE_KEY]]);
  const st = { has: k => m.has(k), read: k => m.get(k), setValue: (k, v) => { m.set(k, v); }, remove: () => { throw Object.assign(new Error('KEY_REMOVE'), { code: 'KEY_REMOVE' }); } };
  assert.throws(() => saveWake(st, 'jamie', 'https://other.example.com/new/hook99', ''), { code: 'KEY_REMOVE' });
  assert.equal(m.get('wake-jamie'), 'https://hooks.example.com/abc/123456');
  assert.throws(() => saveWake(st, 'jamie', '', ''), { code: 'KEY_REMOVE' });
});
