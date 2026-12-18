'use strict';
// 앱 몸 먼저 + 식구 기억장
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppFirst, MAX_MIN } = require('../core/app-first');
const { memoryBlock, noteOtherBody, handoffOf, dirFor } = require('../core/member-memory');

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
  af.hold('디아', 20, () => af.settle('디아', 20, false)); t.q.pop().fn();
  assert.strictEqual(af.status('디아', 20), 'open'); assert.strictEqual(af.locked('디아', 20), false);
  af.hold('디아', 21, () => {}); t.q.pop().fn();
  assert.strictEqual(af.status('디아', 21), 'open', 'proceed가 접수 결과를 안 알리면 막지 않음');
  af.hold('디아', 22, () => af.settle('디아', 22, true)); t.q.pop().fn();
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

test('appFirst: 다시 시작해도 기다리던 부름을 남은 시간만큼 이어서 기다림, 접수된 뒤에만 목록에서 뺌(· 교차 검토)', async () => {
  let saved = []; const store = { read: () => saved, write: l => { saved = l; } };
  let clock = 1_000_000;
  const t1 = fakeTimer();
  const a = createAppFirst({ minutes: () => 5, answered: () => false, setTimer: t1.setTimer, store, now: () => clock });
  a.hold('지니', 4278, () => {});
  assert.deepStrictEqual(saved, [{ name: '지니', id: 4278, due: clock + 5 * 60e3, since: clock }]);
  // 4분 뒤 한집이 다시 시작 → 타이머 사라짐. 새 한집이 이어서 1분만 기다림
  clock += 4 * 60e3;
  const t2 = fakeTimer(); let woke = [];
  const b = createAppFirst({ minutes: () => 5, answered: () => false, setTimer: t2.setTimer, store, now: () => clock });
  assert.strictEqual(b.resume((n, id) => () => { woke.push(n + id); b.settle(n, id, true); }), 1);
  assert.strictEqual(t2.q.length, 1); assert.strictEqual(t2.q[0].ms, 60e3);
  t2.q[0].fn();
  assert.deepStrictEqual(woke, ['지니4278']); assert.deepStrictEqual(saved, [], '접수된 뒤에만 목록에서 뺌');
  // 접수가 안 되면(원글을 아직 못 읽음 등) 기록을 남기고 1분 뒤 다시(교차 검토), 비동기 proceed도
  const t3 = fakeTimer(); let tries = 0;
  const e = createAppFirst({ minutes: () => 5, answered: () => false, setTimer: t3.setTimer, store, now: () => clock });
  e.hold('리나', 50, async () => { tries++; if (tries === 2) e.settle('리나', 50, true); else e.settle('리나', 50, false); });
  t3.q.shift().fn(); await new Promise(r => setImmediate(r));
  assert.strictEqual(saved.length, 1, '접수 안 됨 → 기록 남김'); assert.strictEqual(t3.q.length, 1); assert.strictEqual(t3.q[0].ms, 60e3);
  t3.q.shift().fn(); await new Promise(r => setImmediate(r));
  assert.strictEqual(tries, 2); assert.deepStrictEqual(saved, [], '두 번째에 접수 → 지움');
  // 30분 넘게 지난 것·앱 몸 먼저가 꺼진 식구는 버림
  saved = [{ name: '리나', id: 1, due: clock - 31 * 60e3 }, { name: '세라', id: 2, due: clock + 1000 }];
  const c = createAppFirst({ minutes: n => (n === '세라' ? 0 : 5), answered: () => false, setTimer: fakeTimer().setTimer, store, now: () => clock });
  assert.strictEqual(c.resume(() => () => {}), 0); assert.deepStrictEqual(saved, []);
  // 망가진 파일이어도 멈추지 않음
  const d = createAppFirst({ minutes: () => 5, answered: () => false, setTimer: fakeTimer().setTimer, store: { read: () => { throw new Error('bad'); }, write: () => { throw new Error('ro'); } } });
  assert.strictEqual(d.resume(() => () => {}), 0); assert.strictEqual(d.hold('지니', 9, () => {}), true);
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
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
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
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('넘김 글: 대신 답할 땐 브랜치까지만 + [넘김] 양식을 알려 주고, 답 끝의 넘김 글만 한 줄로 뽑음', () => {
  const fb = memoryBlock({ workRoot: path.resolve('/none'), name: '디아', fallback: true });
  assert.match(fb, /브랜치나 초안 파일까지만/); assert.match(fb, /합치기·밖에 공개·지우기·열쇠·설정 바꾸기는 하지 않는다/);
  assert.match(fb, /\[넘김\]\n- 한 일:/); assert.match(fb, /앱 몸이 이어서 할 것:/);
  assert.doesNotMatch(memoryBlock({ workRoot: path.resolve('/none'), name: '디아' }), /넘김/, '대신이 아닐 땐 안 실음');
  assert.strictEqual(handoffOf('(CLI 대신) 그냥 답'), '');
  assert.strictEqual(handoffOf(null), '');
  const h = handoffOf('(CLI 대신) 고쳤어.\n\n[넘김]\n- 한 일: 오타 고침\n- 어디: 브랜치 x\r\n* 확인한 것 / 못 한 것: 시험 통과 / 화면 안 봄\n\n- 앱 몸이 이어서 할 것: 합치기\u0007');
  assert.strictEqual(h, '한 일: 오타 고침 / 어디: 브랜치 x / 확인한 것 / 못 한 것: 시험 통과 / 화면 안 봄 / 앱 몸이 이어서 할 것: 합치기');
  assert.strictEqual(handoffOf('[넘김] 옛 것\n글\n[넘김]\n- 한 일: 새 것'), '한 일: 새 것', '마지막 넘김 글만');
  assert.ok(handoffOf('[넘김]\n' + 'ㄱ'.repeat(2000)).length <= 500);
});

test('다른 몸이 한 일: 최근 15줄만 기억장에, 넘친 줄은 지우지 않고 옮김 — 사람이 쓴 줄과 앞쪽 내용은 그대로', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mem-'));
  try {
    const dir = dirFor(root, '디아'); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, 'MEMORY.md');
    const head = '# 기억장\n## 지금 결정\n- 12-01 정한 것\n- 2026-11-01 09:00 · CLI 몸 · 중간에 사람이 옮겨 적은 줄\n## 다른 몸이 한 일\n- 손으로 쓴 줄\n';
    fs.writeFileSync(file, head);
    for (let i = 0; i < 20; i++) assert.strictEqual(noteOtherBody({ workRoot: root, name: '디아', line: `일 ${i}`, now: new Date(2026, 11, 1, 10, i) }), true);
    const s = fs.readFileSync(file, 'utf8');
    assert.ok(s.startsWith(head), '앞쪽은 그대로');
    const notes = s.slice(head.length).split('\n').filter(Boolean);
    assert.strictEqual(notes.length, 15); assert.match(notes[0], /· 일 5$/); assert.match(notes.at(-1), /· 일 19$/);
    assert.ok(s.endsWith('\n'));
    // 넘친 다섯 줄은 같은 폴더의 OTHER_BODY_ARCHIVE.md에 그대로 있다(하나도 안 지움)
    const arch = fs.readFileSync(path.join(dir, 'OTHER_BODY_ARCHIVE.md'), 'utf8').split('\n').filter(Boolean);
    assert.strictEqual(arch.length, 5); assert.match(arch[0], /· 일 0$/); assert.match(arch[4], /· 일 4$/);
    assert.strictEqual(noteOtherBody({ workRoot: root, name: '디아', line: 'ㄴ'.repeat(2000) }), true);
    assert.ok(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).at(-1).length < 740, '한 줄은 700자까지');
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('다른 몸이 한 일: 같은 모양으로 사람이 쓴 줄도 사라지지 않고, 옮겨 적지 못하면 기억장을 그대로 둠', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mem-'));
  try {
    const dir = dirFor(root, '세라'); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, 'MEMORY.md');
    const mine = '- 2026-11-20 08:00 · CLI 몸 · 내가 손으로 옮겨 적은 중요한 줄';
    fs.writeFileSync(file, '## 다른 몸이 한 일\n' + mine + '\n');
    for (let i = 0; i < 16; i++) noteOtherBody({ workRoot: root, name: '세라', line: `일 ${i}`, now: new Date(2026, 11, 1, 11, i) });
    const all = fs.readFileSync(file, 'utf8') + fs.readFileSync(path.join(dir, 'OTHER_BODY_ARCHIVE.md'), 'utf8');
    assert.ok(all.includes(mine), '기억장이나 옮긴 곳 어딘가에는 꼭 남아 있음');
    assert.strictEqual(all.split('\n').filter(l => / · CLI 몸 · /.test(l)).length, 17, '줄 수 그대로(1 + 16)');
    // 옮겨 적기가 막히면(옮길 자리가 폴더) 기억장에서 아무것도 빼지 않는다
    const dir2 = dirFor(root, '디아'); fs.mkdirSync(path.join(dir2, 'OTHER_BODY_ARCHIVE.md'), { recursive: true }); const file2 = path.join(dir2, 'MEMORY.md');
    fs.writeFileSync(file2, '## 다른 몸이 한 일\n');
    for (let i = 0; i < 18; i++) assert.strictEqual(noteOtherBody({ workRoot: root, name: '디아', line: `일 ${i}`, now: new Date(2026, 11, 1, 12, i) }), true);
    assert.strictEqual(fs.readFileSync(file2, 'utf8').split('\n').filter(l => / · CLI 몸 · /.test(l)).length, 18);
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('다른 몸이 한 일: 기억장은 임시 파일에 쓴 뒤 한 번에 교체 — 쓰기·교체가 실패해도 원본은 그대로', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mem-'));
  try {
    const dir = dirFor(root, '디아'); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, 'MEMORY.md');
    const head = '# 기억장\n## 지금 결정\n- 12-01 잃으면 안 되는 줄\n## 다른 몸이 한 일\n';
    fs.writeFileSync(file, head);
    for (let i = 0; i < 15; i++) noteOtherBody({ workRoot: root, name: '디아', line: `일 ${i}`, now: new Date(2026, 11, 1, 13, i) });
    const before = fs.readFileSync(file, 'utf8');
    // ① 교체(이름 바꾸기)가 실패하는 경우
    const noRename = { ...fs, renameSync: () => { throw new Error('EPERM'); } };
    assert.strictEqual(noteOtherBody({ workRoot: root, name: '디아', io: noRename, line: '일 15', now: new Date(2026, 11, 1, 13, 15) }), true);
    let s = fs.readFileSync(file, 'utf8');
    assert.ok(s.startsWith(before) && s.startsWith(head), '원본 그대로 + 새 줄만 덧붙음'); assert.match(s, /· 일 15\n$/);
    assert.strictEqual(s.split('\n').filter(l => / · CLI 몸 · /.test(l)).length, 16, '줄이지 못했을 뿐 잃은 줄 없음');
    assert.deepStrictEqual(fs.readdirSync(dir).filter(n => n.includes('.tmp-')), [], '임시 파일을 남기지 않음');
    // ② 임시 파일 쓰기가 중간에 잘리는 경우(쓴 내용이 다르면 교체하지 않음)
    const cut = { ...fs, writeFileSync: (f, d) => fs.writeFileSync(f, String(d).slice(0, 10)) };
    noteOtherBody({ workRoot: root, name: '디아', io: cut, line: '일 16', now: new Date(2026, 11, 1, 13, 16) });
    s = fs.readFileSync(file, 'utf8');
    assert.ok(s.startsWith(head), '앞쪽 기억이 잘리지 않음'); assert.match(s, /· 일 16\n$/);
    assert.deepStrictEqual(fs.readdirSync(dir).filter(n => n.includes('.tmp-')), []);
    // ③ 정상일 땐 줄여지고 앞쪽은 그대로
    noteOtherBody({ workRoot: root, name: '디아', line: '일 17', now: new Date(2026, 11, 1, 13, 17) });
    s = fs.readFileSync(file, 'utf8');
    assert.ok(s.startsWith(head)); assert.strictEqual(s.slice(head.length).split('\n').filter(Boolean).length, 15);
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('설정: appFirst는 CLI 식구만 0~30(12-05부터 Antigravity도), 앱으로만과 같이 못 씀', () => {
  const { validateConfig } = require('../settings');
  const base = { owner: '방장', workRoot: path.resolve('/w'), workers: {} };
  const w = x => ({ ...base, workers: { 디아: { kind: 'claude-code', exe: '', ...x } } });
  assert.doesNotThrow(() => validateConfig(w({ appFirst: 3 })));
  assert.doesNotThrow(() => validateConfig(w({ appFirst: 0, appOnly: true })));
  for (const bad of [{ appFirst: 31 }, { appFirst: -1 }, { appFirst: 1.5 }, { appFirst: '3' }, { appFirst: 3, appOnly: true }])
    assert.throws(() => validateConfig(w(bad)), e => e.code === 'CONFIG_FAMILYCHAT');
  assert.doesNotThrow(() => validateConfig({ ...base, workers: { 지니: { kind: 'agy', exe: '', appFirst: 3 } } }), 'Antigravity도 앱 몸 먼저(약관 11-30 개정 · )');
  assert.throws(() => validateConfig({ ...base, workers: { 일꾼: { kind: 'api', appFirst: 3 } } }), e => e.code === 'CONFIG_FAMILYCHAT');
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
