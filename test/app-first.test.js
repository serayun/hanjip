'use strict';
// 앱 몸 먼저 + 식구 기억장
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppFirst, MAX_MIN } = require('../core/app-first');
const { memoryBlock, noteOtherBody, dirFor } = require('../core/member-memory');

const fakeTimer = () => { const q = []; return { q, setTimer: (fn, ms) => { q.push({ fn, ms }); return { unref() {} }; } }; };

test('appFirst: 분이 없으면 붙잡지 않음', () => {
  const t = fakeTimer();
  const af = createAppFirst({ minutes: () => 0, answered: () => false, setTimer: t.setTimer });
  assert.strictEqual(af.hold('디아', 1, () => {}), false);
  assert.strictEqual(t.q.length, 0);
});

test('appFirst: 앱 몸이 그 글에 답장하면 CLI 안 깨움', () => {
  const t = fakeTimer(); let woke = 0, answered = false;
  const af = createAppFirst({ minutes: () => 3, answered: (n, id) => answered && id === 10, setTimer: t.setTimer });
  assert.strictEqual(af.hold('디아', 10, () => { woke++; }), true);
  assert.strictEqual(t.q[0].ms, 3 * 60e3);
  answered = true; t.q[0].fn();
  assert.strictEqual(woke, 0); assert.strictEqual(af.status('디아', 10), 'app'); assert.strictEqual(af.locked('디아', 10), false);
});

test('appFirst: 접수되면 잠그고, CLI 답이 실제로 올라간 뒤에만 기록', () => {
  const t = fakeTimer(); let noted = 0, af;
  af = createAppFirst({ minutes: () => 3, answered: () => false, onAnswered: () => { noted++; }, setTimer: t.setTimer });
  assert.strictEqual(af.hold('디아', 12, () => af.settle('디아', 12, true)), true);
  assert.strictEqual(af.hold('디아', 12, () => {}), true); assert.strictEqual(t.q.length, 1, '같은 부름은 한 번만');
  t.q[0].fn();
  assert.strictEqual(af.status('디아', 12), 'cli'); assert.strictEqual(af.locked('디아', 12), true); assert.strictEqual(af.isFallback('디아', 12), true);
  assert.strictEqual(noted, 0, '접수만으로는 기록 안 함');
  af.ended('디아', 12, true); assert.strictEqual(af.status('디아', 12), 'cli');
  af.cliAnswered('디아', 12);
  assert.strictEqual(noted, 1); assert.strictEqual(af.status('디아', 12), 'answered');
});

test('appFirst: 접수 안 되거나(상한·거절) 답 없이 끝나면 앱 답장 길을 돌려줌', () => {
  const t = fakeTimer(); let af;
  af = createAppFirst({ minutes: () => 3, answered: () => false, setTimer: t.setTimer });
  af.hold('디아', 20, () => af.settle('디아', 20, false)); t.q.shift().fn();
  assert.strictEqual(af.status('디아', 20), 'open'); assert.strictEqual(af.locked('디아', 20), false);
  af.hold('디아', 21, () => {}); t.q.shift().fn();
  assert.strictEqual(af.status('디아', 21), 'open', 'proceed가 접수 결과를 안 알리면 막지 않음');
  af.hold('디아', 22, () => af.settle('디아', 22, true)); t.q.shift().fn();
  af.ended('디아', 22, false);
  assert.strictEqual(af.status('디아', 22), 'open'); assert.strictEqual(af.locked('디아', 22), false);
});

test('appFirst: 30분을 넘지 않음, 확인·깨우기 실패해도 멈추지 않음', () => {
  const t = fakeTimer(); let woke = 0;
  const af = createAppFirst({ minutes: () => 999, answered: () => { throw new Error('x'); }, setTimer: t.setTimer });
  af.hold('디아', 14, () => { woke++; throw new Error('boom'); });
  assert.strictEqual(t.q[0].ms, MAX_MIN * 60e3);
  t.q[0].fn();
  assert.strictEqual(woke, 1); assert.strictEqual(af.status('디아', 14), 'open');
});

test('기억장: 없으면 빈 글(대신일 땐 확정 금지 안내는 늘), 일기는 싣지 않음', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mem-'));
  try {
    assert.strictEqual(memoryBlock({ workRoot: root, name: '디아' }), '');
    const fb0 = memoryBlock({ workRoot: root, name: '디아', fallback: true });
    assert.match(fb0, /\(CLI 대신\)/); assert.match(fb0, /새 결정은 네가 확정하지 말고/);
    const dir = dirFor(root, '디아'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'MEMORY.md'), '# 디아 기억장\n- 아뜰리에가 메인\n');
    fs.writeFileSync(path.join(dir, 'DIARY.md'), '오늘은 돌고래');
    const b = memoryBlock({ workRoot: root, name: '디아' });
    assert.match(b, /아뜰리에가 메인/);
    assert.doesNotMatch(b, /돌고래/, '일기는 자동으로 안 실음');
    assert.doesNotMatch(b, /CLI 대신/);
    assert.match(memoryBlock({ workRoot: root, name: '디아', fallback: true }), /새 결정은 네가 확정하지 말고/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('기억장: 이름에 경로 문자가 있으면 안 읽음', () => {
  assert.strictEqual(dirFor('/x', '../a'), null);
  assert.strictEqual(dirFor('/x', 'a/b'), null);
  assert.strictEqual(memoryBlock({ workRoot: '/x', name: '..' }), '');
});

test('다른 몸이 한 일: 기억장이 있을 때만 한 줄, 제어 문자 제거', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mem-'));
  try {
    assert.strictEqual(noteOtherBody({ workRoot: root, name: '세라', line: 'a' }), false);
    const dir = dirFor(root, '세라'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'MEMORY.md'), '## 다른 몸이 한 일\n');
    assert.strictEqual(noteOtherBody({ workRoot: root, name: '세라', line: '가족방 #5\n방장의 부름', now: new Date(2026, 10, 30, 10, 20) }), true);
    const s = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8');
    assert.match(s, /- 2026-11-30 10:20 · CLI 몸 · 가족방 #5 방장의 부름\n$/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('설정: appFirst는 CLI 식구만 0~30, 앱으로만과 같이 못 씀', () => {
  const { validateConfig } = require('../settings');
  const base = { owner: '방장', workRoot: path.resolve('/w'), workers: {} };
  const w = x => ({ ...base, workers: { 디아: { kind: 'claude-code', exe: '', ...x } } });
  assert.doesNotThrow(() => validateConfig(w({ appFirst: 3 })));
  assert.doesNotThrow(() => validateConfig(w({ appFirst: 0, appOnly: true })));
  for (const bad of [{ appFirst: 31 }, { appFirst: -1 }, { appFirst: 1.5 }, { appFirst: '3' }, { appFirst: 3, appOnly: true }])
    assert.throws(() => validateConfig(w(bad)), e => e.code === 'CONFIG_FAMILYCHAT');
  assert.throws(() => validateConfig({ ...base, workers: { 지니: { kind: 'agy', appFirst: 3 } } }), e => e.code === 'CONFIG_FAMILYCHAT');
});

test('가족방 도구: CLI 몸이 맡은 부름엔 앱 몸이 같은 글에 또 답하지 못함(한집 안 창구는 됨)', async () => {
  const { createTools } = require('../hall/tools');
  const sent = [];
  const store = { state: { tasks: [] }, touch() {}, addMessage: (m, a) => { sent.push(a); return { id: 99 }; }, markRead() {} };
  const tools = createTools(store, () => [], { replyGuard: (n, id) => (n === '디아' && id === 5 ? 'CLI 몸이 맡았어요' : null) });
  await assert.rejects(tools.call({ name: '디아', role: 'bot' }, 'send_message', { text: 'hi', reply_to: 5 }), /CLI 몸이 맡았어요/);
  assert.match(await tools.call({ name: '디아', role: 'bot' }, 'send_message', { text: 'hi' }), /보냄: #99/);
  assert.match(await tools.call({ name: '디아', role: 'bot' }, 'send_message', { text: 'hi', reply_to: 5 }, { internal: true }), /보냄/);
  assert.match(await tools.call({ name: '세라', role: 'bot' }, 'send_message', { text: 'hi', reply_to: 5 }), /보냄/);
  assert.strictEqual(sent.length, 3);
});
