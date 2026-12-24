'use strict';
const rmRetry = require('./rm-retry');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { EventEmitter } = require('node:events');
const { createWarmPool } = require('../core/workers/warm');
const { createCliWorker } = require('../core/workers/cli-agent');
const { createGitEvidence } = require('../core/workers/git-evidence');

const FAKE = path.join(__dirname, 'fake-agy-stream.js');
const DANGER = /dangerously|skip-permissions|bypass|danger-full-access|full-auto|yolo/i;

function fakeChild() {
  const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.lines = []; c.killed = false;
  c.stdin = { write: l => { c.lines.push(JSON.parse(l)); }, on() {} };
  c.reply = (o) => c.stdout.emit('data', JSON.stringify(o) + '\n');
  return c;
}

test('대기형 풀: 같은 방은 한 번만 켜고, 말은 차례대로, 대화 번호 기억, 조용하면 끔', async () => {
  let launches = 0; const kids = []; const killed = [];
  const pool = createWarmPool({ idleMs: 50, kill: c => killed.push(c) });
  const launch = () => { launches++; const c = fakeChild(); kids.push(c); return c; };
  const a = pool.send('방1', launch, '하나'); const b = pool.send('방1', launch, '둘');
  assert.equal(launches, 1); const c = kids[0];
  assert.equal(c.lines.length, 1, '앞 답이 오기 전엔 다음 말을 안 넣음');
  assert.deepEqual(c.lines[0], { event: 'user', message: { role: 'user', content: '하나' } });
  c.reply({ event: 'init', conversation_id: 'conv-1' });
  c.stdout.emit('data', '{"event":"step_update"}\n{"event":"res'); c.stdout.emit('data', 'ult","result":{"status":"SUCCESS","response":"1"}}\n');
  const ra = await a; assert.equal(ra.result.response, '1'); assert.equal(ra.conversation, 'conv-1');
  assert.equal(c.lines.length, 2); c.reply({ event: 'result', result: { status: 'SUCCESS', response: '2' } });
  assert.equal((await b).result.response, '2');
  assert.equal(pool.size(), 1);
  await new Promise(r => setTimeout(r, 120));
  assert.equal(pool.size(), 0); assert.deepEqual(killed, [c]);
});

test('대기형 풀: 프로그램이 끝나면 기다리던 말은 실패(WARM_EXIT), 취소는 PROVIDER_CANCELLED', async () => {
  const pool = createWarmPool({ kill: () => {} });
  let c; const p = pool.send('k', () => (c = fakeChild()), '안녕');
  c.emit('close', 1);
  await assert.rejects(p, { code: 'WARM_EXIT' }); assert.equal(pool.size(), 0);
  const ac = new AbortController(); const q = pool.send('k', () => fakeChild(), '안녕', { signal: ac.signal });
  ac.abort(); await assert.rejects(q, { code: 'PROVIDER_CANCELLED' }); assert.equal(pool.size(), 0);
});

function setup(t, { warmOk = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'warm-')));
  const tmp = path.join(dir, 'tmp'); fs.mkdirSync(tmp);
  const folder = path.join(dir, 'chat-리나');
  const texts = { 1: '안녕 리나', 2: '아까 뭐랬지', 3: '끊겨 봐', 4: '실패해 봐' };
  const logs = [];
  const run = createCliWorker({ kind: 'agy', name: '리나', exe: FAKE, evidence: createGitEvidence(), tmpDir: tmp, policyDir: path.join(dir, 'local'),
    readMessage: id => texts[id] ? { from: '방장', text: texts[id] } : null, isChat: () => true, warmOk: () => warmOk, log: m => logs.push(m) });
  t.after(async () => { run.closeWarm(); await rmRetry(dir); });
  const go = id => run({ messageId: id, folder, signal: new AbortController().signal });
  const starts = () => { try { return fs.readFileSync(path.join(folder, 'stream-starts.txt'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
  return { folder, go, starts, logs, run };
}

test('agy 1:1 대기형: 한 번 켜서 두 말 연속, 명령줄엔 방장 글 없음·위험 옵션 없음, 대화 번호 저장', async t => {
  const s = setup(t);
  const a = await s.go(1); const b = await s.go(2);
  assert.match(a.summary, /^1번째: 안녕 리나$/); assert.match(b.summary, /^2번째: 아까 뭐랬지$/);
  assert.equal(a.evidence.review, false); assert.equal(b.evidence.tokens, 20);
  const st = s.starts(); assert.equal(st.length, 1, '한 번만 켬');
  const args = st[0];
  assert.deepEqual(args.slice(0, 7), ['-p=', '--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'accept-edits']);
  assert.ok(!args.some(x => DANGER.test(x))); assert.ok(!args.some(x => x.includes('안녕 리나')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.folder, '.hanjip', 'chat-session-family.json'), 'utf8')).id, 'conv-abc123');
  // 꺼졌다 다시 켜면 지난 대화 번호로 이어서
  s.run.closeWarm(); await new Promise(r => setTimeout(r, 200));
  await s.go(2);
  const st2 = s.starts(); assert.equal(st2.length, 2);
  assert.deepEqual(st2[1].slice(-2), ['--conversation', 'conv-abc123']);
});

test('agy 대기형이 끊기면 한 번 켜는 방식으로 다시(답은 그대로 옴)', async t => {
  const s = setup(t);
  const r = await s.go(3);
  assert.equal(r.summary, 'hello.txt 만들었어'); assert.equal(r.evidence.review, false);
  assert.ok(s.logs.some(l => /대기형 대화 끊김/.test(l)));
  const f = setup(t);
  const r2 = await f.go(4);
  assert.equal(r2.evidence.review, true, '대기형 실패 → 한 번 켜기도 실패면 확인 필요');
  assert.ok(f.logs.some(l => /대기형 답 실패/.test(l)));
});

test('대기형이 아니면(가족 전체방·작업) 지금처럼 한 번 켜기', async t => {
  const s = setup(t, { warmOk: false });
  const r = await s.go(1);
  assert.equal(r.summary, 'hello.txt 만들었어'); assert.equal(s.starts().length, 0);
});

test('디아(Claude Code) 1:1 대기형: 한 번 켜서 이어서, 방장 일과 같은 권한, 가족방 새 글은 이어진 턴에만 붙임', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'warmc-')));
  const folder = path.join(dir, 'chat-디아'); const texts = { 1: '안녕 디아', 2: '아까 뭐랬지' }; const seen = [];
  const run = createCliWorker({ kind: 'claude-code', name: '디아', exe: path.join(__dirname, 'fake-claude-stream.js'), evidence: createGitEvidence(), tmpDir: dir,
    readMessage: id => texts[id] ? { from: '방장', text: texts[id] } : null, isChat: () => true, warmOk: () => true, probe: () => '',
    turnContext: async (id, f, running) => { seen.push(running); return running ? '## 그사이 가족방 새 글\n- 방장: 11/18 공개' : ''; } });
  t.after(async () => { run.closeWarm(); await rmRetry(dir); });
  const a = await run({ messageId: 1, folder, signal: new AbortController().signal });
  const b = await run({ messageId: 2, folder, signal: new AbortController().signal });
  assert.equal(a.summary, '1번째: 안녕 디아'); assert.equal(b.summary, '2번째: 아까 뭐랬지'); assert.equal(b.evidence.costUsd, 0.01);
  assert.deepEqual(seen, [false, true]);
  const st = fs.readFileSync(path.join(folder, 'stream-starts.txt'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(st.length, 1);
  const args = st[0];
  assert.ok(args.includes('--verbose') && args[args.indexOf('--permission-mode') + 1] === 'acceptEdits');
  assert.ok(args[args.indexOf('--allowedTools') + 1].includes('Bash'), '대기형도 같은 권한');
  assert.ok(!args.some(x => DANGER.test(x)));
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, '.hanjip', 'chat-session-family.json'), 'utf8')).id, 'sess-claude-1');
});

test('대기형 풀: 줄 대화를 못 알아듣고 조용하면 첫 줄 시간 초과로 닫음(→ 예전 방식으로)', async () => {
  const killed = []; const pool = createWarmPool({ firstMs: 50, kill: c => killed.push(c) });
  const hold = setTimeout(() => {}, 1000);   // 시간 초과 타이머는 unref라서 시험 동안 이벤트 루프를 붙잡아 둠
  let c; const p = pool.send('k', () => (c = fakeChild()), '안녕');
  await assert.rejects(p, { code: 'WARM_CLOSED' }); assert.deepEqual(killed, [c]); assert.equal(pool.size(), 0);
  clearTimeout(hold);
});

test('대기형 풀: 지금 하는 일(1.4.6, 교차 검토) — 답이 오기 전 사건을 onEvent로 넘김, 다음 말엔 안 섞임', async () => {
  const pool = createWarmPool({ proto: 'claude', kill: () => {} });
  let c; const seen = [];
  const p = pool.send('k', () => (c = fakeChild()), '안녕', { onEvent: m => seen.push(m.type) });
  c.reply({ type: 'system', subtype: 'init', session_id: 's1' });
  c.reply({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'a.txt' } }] } });
  c.reply({ type: 'result', is_error: false, result: '끝' });
  assert.equal((await p).result.result, '끝');
  assert.deepEqual(seen, ['system', 'assistant', 'result']);
  const q = pool.send('k', () => c, '또', {}); c.reply({ type: 'assistant', message: { content: [] } }); c.reply({ type: 'result', result: '둘' });
  await q; assert.equal(seen.length, 3, 'onEvent 없는 말의 사건은 앞 말로 안 감');
});
