'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { execFileSync } = require('node:child_process');
const { gpuOpts, createExec, runArgs, signalArgs, memberDir, memberUser, ensureUserArgs, WRAP } = require('../core/workroom/exec.js');

function fakeChild() {
  const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; return c;
}
function setup(opts = {}) {
  const local = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-ex-'));
  const children = [], signals = [];
  const spawnFn = (file, args) => { const c = fakeChild(); c.args = args; children.push(c); return c; };
  const execFn = (file, args, o, cb) => { signals.push(args); if (file === 'nvidia-smi') return opts.gpu ? cb(null, opts.gpu()) : cb(new Error('none'), ''); cb(null, ''); };
  const ex = createExec({ local, platform: 'win32', spawnFn, execFn, slots: () => opts.slots ?? 2, isReady: () => opts.ready ?? true, ...(opts.now ? { now: opts.now } : {}), ...(opts.liveCheck ? { liveCheck: opts.liveCheck } : {}), ...(opts.isStopped ? { isStopped: opts.isStopped } : {}) });
  return { ex, children, signals, local };
}

test('감싸개: 자기 칸에서 새 세션으로 돌고 첫 줄에 묶음 번호', { skip: process.platform === 'win32' ? '작업실(리눅스) 안에서만 도는 명령' : false }, () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-cwd-'));
  const out = execFileSync('bash', ['-c', WRAP, 'x', cwd + '/a b', 'echo "$PWD"; echo 둘째'], { encoding: 'utf8' });
  const lines = out.trim().split('\n');
  assert.match(lines[0], /^__HJPG \d+$/);
  assert.strictEqual(lines[1], cwd + '/a b', '따옴표·공백 있는 폴더도 그대로');
  assert.strictEqual(lines[2], '둘째');
  assert.deepStrictEqual(runArgs('/home/hj-dia/work', 'ls', 'hj-dia').slice(0, 6), ['-d', 'Hanjip-Room', '-u', 'hj-dia', '-e', 'bash'], '멤버 사용자로, -e로 기본 셸을 안 거침');
  assert.deepStrictEqual(signalArgs('STOP', 42), ['-d', 'Hanjip-Room', '-u', 'root', '-e', 'kill', '-STOP', '--', '-42'], '묶음 전체에 신호');
});

test('실행: 칸은 work 아래만, 작업실 준비 전·칸 꽉 참이면 거절', () => {
  const { ex } = setup();
  assert.strictEqual(ex.run({ member: '디아', command: 'ls', cwd: '/etc' }).error, 'WORKROOM_CWD');
  assert.strictEqual(ex.run({ member: '디아', command: 'ls', cwd: memberDir('디아') + '/../../etc' }).error, 'WORKROOM_CWD');
  assert.strictEqual(ex.run({ member: '디아', command: 'ls', cwd: memberDir('세라') }).error, 'WORKROOM_CWD', '남의 집에서는 못 돌림');
  assert.ok(ex.run({ member: '디아', command: 'ls', cwd: '/mnt/work/proj' }).ok, '읽기 전용 원본은 됨');
  assert.strictEqual(ex.run({ member: '디아', command: '' }).error, 'WORKROOM_CMD');
  assert.match(memberDir('디아'), /^\/home\/hj-m-[0-9a-f]{12}\/work$/); assert.notStrictEqual(memberDir('디아'), memberDir('세라'), '한글 이름끼리 안 겹침'); assert.strictEqual(memberDir('genie'), '/home/hj-genie/work');
  // 교차 검토: 대소문자·띄어쓰기·점이 다르면 다른 사용자
  for (const [a, b] of [['Demo', 'demo'], ['Demo-App', 'Demo App'], ['my.app', 'my-app'], ['m-x', 'M-x']]) assert.notStrictEqual(memberUser(a), memberUser(b), `${a} / ${b}`);
  assert.strictEqual(setup({ ready: false }).ex.run({ member: 'a', command: 'ls' }).error, 'WORKROOM_NOT_READY');
  const s = setup({ slots: 1 });
  assert.ok(s.ex.run({ member: 'a', command: 'sleep 9' }).ok);
  const full = s.ex.run({ member: 'b', command: 'ls' });
  assert.strictEqual(full.error, 'WORKROOM_SLOTS'); assert.strictEqual(full.running.length, 0, '남의 실행은 안 보여 줌');
  assert.strictEqual(s.ex.run({ member: 'a', command: 'ls' }).running.length, 1, '내 실행은 보여 줌');
  assert.strictEqual(createExec({ local: os.tmpdir(), platform: 'linux' }).run({ member: 'a', command: 'ls' }).error, 'WORKROOM_PLATFORM');
});

test('출력·끝남·기다리기, 멈추기·잇기·끄기는 묶음 번호로', async () => {
  const { ex, children, signals, local } = setup();
  const r = ex.run({ member: '세라', command: 'npm test' }); await new Promise(r => setImmediate(r));
  assert.ok(signals.some(a => a.includes('useradd -m -s /bin/bash "$u"') || String(a).includes('useradd')), '멤버 사용자를 먼저 만듦');
  assert.deepStrictEqual(children[0].args.slice(2, 4), ['-u', memberUser('세라')]);
  assert.ok(r.ok && r.cwd === memberDir('세라'));
  const c = children[0];
  c.stdout.emit('data', Buffer.from('__HJPG 77\n첫 줄\n'));
  assert.strictEqual(ex.read(r.id).out, '첫 줄\n', '묶음 번호 줄은 화면에 안 보임');
  assert.ok((await ex.pause(r.id)).ok); assert.strictEqual(ex.read(r.id).status, 'paused');
  assert.deepStrictEqual(signals.at(-1).slice(-3), ['-STOP', '--', '-77']);
  assert.ok((await ex.resume(r.id)).ok); assert.strictEqual(ex.read(r.id).status, 'running');
  const waiting = ex.wait(r.id, 5);
  c.stderr.emit('data', Buffer.from('경고 하나\n')); c.emit('close', 0);
  const w = await waiting;
  assert.deepStrictEqual([w.status, w.exit], ['done', 0]); assert.match(w.out, /경고 하나/);
  assert.match(fs.readFileSync(path.join(local, 'workroom', 'runs', r.id + '.log'), 'utf8'), /첫 줄/);
  // 끄기
  const r2 = ex.run({ member: 'genie', command: 'sleep 100' }); await new Promise(r => setImmediate(r));
  children[1].stdout.emit('data', Buffer.from('__HJPG 88\n'));
  assert.ok((await ex.stop(r2.id)).ok);
  assert.deepStrictEqual(signals.at(-1).slice(-3), ['-TERM', '--', '-88']);
  children[1].emit('close', 143);
  assert.strictEqual(ex.read(r2.id).status, 'stopped');
  assert.strictEqual((await ex.pause(r2.id)).error, 'WORKROOM_RUN_ENDED');
  assert.strictEqual(ex.list()[0].id, r2.id, '최근 것이 위');
});

test('멤버 사용자 만들기: sudo 없이, 집 폴더 700', () => {
  const s = ensureUserArgs('지니').at(-3);
  assert.ok(s.includes('useradd -m') && s.includes('gpasswd -d "$u" sudo') && s.includes('chmod 700'));
  assert.match(ensureUserArgs('지니').at(-1), /^hj-m-[0-9a-f]{12}$/);
  assert.ok(memberUser('a'.repeat(60)).length <= 32, '리눅스 사용자 이름 길이');
});

const tick = () => new Promise(r => setTimeout(r, 20));
test('실행 직전 살아 있는 확인이 실패하면 띄우지 않음(교차 검토)', async () => {
  const { ex, children } = setup({ liveCheck: async () => ({ ok: false, error: 'WORKROOM_FENCE' }) });
  const r = ex.run({ member: '디아', command: 'ls' }); assert.ok(r.ok);
  const w = await ex.wait(r.id, 1);
  assert.strictEqual(w.status, 'failed'); assert.match(w.out, /울타리/); assert.strictEqual(children.length, 0, 'wsl을 띄우지 않음');
});

test('칸이 꽉 찼을 때 남의 명령은 안 보여 줌 · 명령과 출력의 비밀값은 가림(교차 검토)', async () => {
  const { ex, children, local } = setup({ slots: 1 });
  const key = 'sk-ant-' + 'a'.repeat(30);
  const a = ex.run({ member: '세라', command: `curl -H "x-api-key: ${key}" https://x` }); await tick();
  const full = ex.run({ member: '디아', command: 'ls' });
  assert.strictEqual(full.error, 'WORKROOM_SLOTS'); assert.deepStrictEqual(full.running, [], '남의 실행은 목록에 없음');
  assert.ok(!ex.read(a.id).command.includes(key), '명령 기록에 열쇠 없음');
  const c = children[0];
  c.stdout.emit('data', Buffer.from('__HJPG 7\nhello\ntoken=' + key.slice(0, 12)));
  c.stdout.emit('data', Buffer.from(key.slice(12) + '\nbye\n'));
  c.emit('close', 0);
  const out = ex.read(a.id).out;
  assert.ok(!out.includes(key), '화면 출력에 열쇠 없음'); assert.match(out, /\[가림:anthropic\]/); assert.match(out, /bye/);
  const file = fs.readFileSync(path.join(local, 'workroom', 'runs', a.id + '.log'), 'utf8');
  assert.ok(!file.includes(key), '조각 경계에 걸친 열쇠도 파일에 없음'); assert.match(file, /hello/);
});

test('지우기 전 잠금: 새 실행 막고, 다 끝나야 통과 · 못 끄면 잠금 풂', async () => {
  const { ex, children } = setup();
  ex.run({ member: '디아', command: 'sleep 99' }); await tick();
  children[0].stdout.emit('data', Buffer.from('__HJPG 9\n'));
  const p = ex.quiesce({ waitMs: 2000, step: 20 });
  assert.strictEqual(ex.run({ member: '세라', command: 'ls' }).error, 'WORKROOM_BUSY', '잠긴 동안 새 실행 안 됨');
  setTimeout(() => children[0].emit('close', null), 60);
  assert.ok((await p).ok); assert.ok(ex.locked(), '통과하면 잠금 유지(지우기가 풂)');
  ex.unlock();
  const { ex: ex2 } = setup();
  ex2.run({ member: '디아', command: 'sleep 99' }); await tick();
  const q = await ex2.quiesce({ waitMs: 60, step: 20 });
  assert.strictEqual(q.error, 'WORKROOM_STOP'); assert.ok(!ex2.locked(), '못 끄면 잠금 풂');
});

test('GPU 줄: 고를 수 있는 차례·VRAM 값만, 사람 차례는 방장 버튼만', () => {
  assert.deepStrictEqual(gpuOpts(true), { name: 'test', prio: 3, vramMB: 4096, cpuOk: false, cpuAfterMs: 600000 });
  assert.strictEqual(gpuOpts({ priority: 'person' }), null);
  assert.strictEqual(gpuOpts({ priority: 'vip' }), null);
  assert.strictEqual(gpuOpts({ vramGB: -1 }), null);
  assert.strictEqual(gpuOpts({ priority: 'publish', vramGB: 12 }).vramMB, 12288);
});

test('GPU 줄: 한 번에 하나, 차례는 공개 직전 → 제작 → 시험 → 밤, 방장이 앞으로 당김', async () => {
  let used = 2000; const { ex, children } = setup({ slots: 4, gpu: () => `10, ${used}, 16303\n` });
  const night = ex.run({ member: 'a', command: 'night', gpu: { priority: 'night' } });
  await tick(); await tick();
  assert.strictEqual(children.length, 1, '빈 GPU면 바로 시작'); assert.strictEqual(ex.read(night.id).status, 'running');
  const test1 = ex.run({ member: 'b', command: 't', gpu: true });
  const prod = ex.run({ member: 'c', command: 'p', gpu: { priority: 'production' } });
  const pub = ex.run({ member: 'd', command: 'u', gpu: { priority: 'publish' } });
  const cpuJob = ex.run({ member: 'e', command: 'ls' }); assert.ok(cpuJob.ok, 'GPU 안 쓰는 일은 줄 안 섬');
  await tick();
  assert.strictEqual(ex.read(pub.id).status, 'queued'); assert.strictEqual(ex.read(pub.id).wait.pos, 1); assert.strictEqual(ex.read(test1.id).wait.pos, 3);
  assert.ok(ex.bump(test1.id).ok); assert.strictEqual(ex.read(test1.id).wait.pos, 1, '방장이 당기면 맨 앞');
  const order = [];
  for (let i = 0; i < 3; i++) {
    const cur = children.find(c => !c.closed && c.args.at(-1) !== 'ls');
    cur.closed = true; cur.emit('close', 0); await tick(); await tick();
    order.push(children.at(-1).args.at(-1));
  }
  assert.deepStrictEqual(order, ['t', 'u', 'p']);
  assert.strictEqual(ex.read(prod.id).status, 'running');
});

test('GPU 줄: VRAM이 모자라면 기다리고, GPU가 없으면 cpu_ok일 때만 CPU로(경고 한 줄)', async () => {
  let used = 15000; const s1 = setup({ gpu: () => `90, ${used}, 16303\n` });
  const r = s1.ex.run({ member: 'a', command: 'render', gpu: { vramGB: 8 } }); await tick(); await tick();
  assert.strictEqual(s1.children.length, 0); assert.strictEqual(s1.ex.read(r.id).wait.why, 'vram');
  assert.ok((await s1.ex.stop(r.id)).ok); assert.strictEqual(s1.ex.read(r.id).status, 'stopped', '줄에 선 일도 끌 수 있음');
  const s2 = setup({});
  const no = s2.ex.run({ member: 'a', command: 'train', gpu: true }); await tick(); await tick();
  assert.strictEqual(s2.ex.read(no.id).status, 'failed'); assert.match(s2.ex.read(no.id).out, /GPU를 찾지 못했어요/);
  const ok = s2.ex.run({ member: 'a', command: 'train', gpu: { cpuOk: true } }); await tick(); await tick();
  assert.strictEqual(s2.ex.read(ok.id).status, 'running'); assert.match(s2.children[0].args.at(-1), /^export CUDA_VISIBLE_DEVICES=; echo .*CPU로.*; train$/);
  assert.strictEqual(s2.ex.read(ok.id).gpu.cpu, true);
});

test('출력 가리기: 여러 줄 비밀키 본문은 조각으로 와도 화면·파일에 안 남음, 붙은 열쇠 둘 다 가림(교차 검토)', async () => {
  const { ex, children, local } = setup();
  const r = ex.run({ member: 'a', command: 'cat key' }); await new Promise(x => setTimeout(x, 20));
  const c = children[0]; const h = 'c'.repeat(64), k = 'd'.repeat(64);
  const B = '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----', E = '-----END OPENSSH ' + 'PRIVATE KEY-----'; // 가짜(시험용) — 비밀 찾기 도구가 진짜로 오인하지 않게 나눠 씀
  c.stdout.emit('data', Buffer.from('__HJPG 5\nstart\n' + B + '\nb3BlbnNzaC1rZXktdjEAAAAA'));
  assert.ok(!ex.read(r.id).out.includes('b3BlbnNz'), '줄이 안 끝난 본문도 화면에 안 보임');
  c.stdout.emit('data', Buffer.from('BBBB\nAAAAC3NzaC1lZDI1NTE5\n' + E + '\n' + h + ' ' + k + '\nend\n'));
  c.emit('close', 0);
  const out = ex.read(r.id).out, file = fs.readFileSync(path.join(local, 'workroom', 'runs', r.id + '.log'), 'utf8');
  for (const t of [out, file]) { assert.ok(!/b3BlbnNz|AAAAC3Nza/.test(t)); assert.ok(!t.includes(h) && !t.includes(k)); assert.match(t, /start\n\[가림:private-key\]\n/); assert.match(t, /end\n$/); }
});

test('칸 일 문(guard): 잠겼거나 울타리 실패면 거절, 도는 동안은 지우기 잠금이 기다림(교차 검토)', async () => {
  let live = { ok: true }; const s = setup({ liveCheck: async () => live });
  assert.strictEqual((await s.ex.guard(async () => ({ ok: true }))).ok, true);
  live = { ok: false }; assert.strictEqual((await s.ex.guard(async () => ({ ok: true }))).error, 'WORKROOM_FENCE');
  live = { ok: true };
  let release; const slow = s.ex.guard(() => new Promise(r => { release = () => r({ ok: true }); }));
  await tick();
  const q = s.ex.quiesce({ waitMs: 2000, step: 20 });
  assert.strictEqual((await s.ex.guard(async () => ({ ok: true }))).error, 'WORKROOM_BUSY', '잠긴 동안 새 칸 일 안 됨');
  let done = false; q.then(() => { done = true; }); await tick(); await tick();
  assert.strictEqual(done, false, '칸 일이 끝나기 전엔 잠금이 끝났다고 안 함');
  release(); await slow; assert.ok((await q).ok);
  s.ex.unlock();
  const s2 = setup({}); s2.ex.guard(() => new Promise(() => {})); await tick();
  assert.strictEqual((await s2.ex.quiesce({ waitMs: 60, step: 20 })).error, 'WORKROOM_STOP', '안 끝나면 실패 + 잠금 풂'); assert.ok(!s2.ex.locked());
});

test('GPU 줄 고침(교차 검토): GPU를 묻는 사이 끈 일은 안 뜸 · 줄이 길어도 도는 일은 목록에', async () => {
  // GPU를 묻는 동안(느린 nvidia-smi) 끄기
  let hold; const local = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-ex-')); const children = [];
  const execFn = (file, args, o, cb) => { if (file === 'nvidia-smi') { hold = () => cb(null, '10, 1000, 16303\n'); return; } cb(null, ''); };
  const ex = createExec({ local, platform: 'win32', spawnFn: (f, a) => { const c = fakeChild(); c.args = a; children.push(c); return c; }, execFn, slots: () => 4 });
  const r = ex.run({ member: 'a', command: 'render', gpu: true }); await tick();
  assert.ok((await ex.stop(r.id)).ok); hold(); await tick(); await tick();
  assert.strictEqual(children.length, 0, '끈 일은 시작 안 함'); assert.strictEqual(ex.read(r.id).status, 'stopped');
  const s2 = setup({ slots: 4, gpu: () => '0, 1000, 16303\n' });
  const a = s2.ex.run({ member: 'a', command: 'a', gpu: { vramGB: 1 } }); await tick(); await tick();
  const many = []; for (let i = 0; i < 55; i++) many.push(s2.ex.run({ member: 'b', command: 'q' + i, gpu: true }));
  await tick();
  assert.ok(s2.ex.list().some(x => x.id === a.id && x.status === 'running'), '도는 일은 목록에 남음');
  assert.ok(s2.ex.list().length >= 56, '줄 선 일도 다 보임');
});

test('GPU 줄: CPU로 대신 도는 일은 GPU 줄을 막지 않음(지니 #6491)', async () => {
  let t = 0; const s = setup({ slots: 4, now: () => t, gpu: () => '0, 15500, 16303\n' });
  const cpu = s.ex.run({ member: 'a', command: 'slow', gpu: { cpuOk: true, vramGB: 4 } }); await tick(); await tick();
  assert.strictEqual(s.ex.read(cpu.id).status, 'queued');
  t = 11 * 60e3; s.ex.bump(cpu.id); await tick(); await tick();   // 10분 넘게 기다림 → CPU로
  assert.strictEqual(s.ex.read(cpu.id).gpu.cpu, true); assert.strictEqual(s.ex.read(cpu.id).status, 'running');
  const g = s.ex.run({ member: 'b', command: 'gpu-job', gpu: { vramGB: 0 } }); await tick(); await tick();
  assert.strictEqual(s.ex.read(g.id).status, 'running', 'GPU가 비었으니 바로');
});

test('GPU 줄 마무리(교차 검토): 메모리 숫자가 [N/A]면 기다림 · 이상한 차례 이름 거절', async () => {
  const s = setup({ gpu: () => '[N/A], [N/A], 16303\n' });
  const r = s.ex.run({ member: 'a', command: 'r', gpu: true }); await tick(); await tick();
  assert.strictEqual(s.ex.read(r.id).status, 'queued'); assert.strictEqual(s.children.length, 0);
  for (const p of ['constructor', 'toString', '__proto__']) assert.strictEqual(gpuOpts({ priority: p }), null, p);
});

test('비상정지(카운슬 P1): 걸려 있으면 새 실행·칸 일·다시 잇기 거절, 줄 선 일은 안 띄움, 풀면 다시', async () => {
  let stopped = true;
  const { ex, children } = setup({ isStopped: () => stopped });
  assert.strictEqual(ex.run({ member: '디아', command: 'ls' }).error, 'WORKROOM_STOPPED');
  assert.strictEqual((await ex.guard(async () => ({ ok: true }))).error, 'WORKROOM_STOPPED');
  assert.strictEqual((await ex.resume('x')).error, 'WORKROOM_STOPPED');
  assert.strictEqual(children.length, 0);
  stopped = false;
  const r = ex.run({ member: '디아', command: 'ls' }); assert.ok(r.ok);
  await new Promise(res => setTimeout(res, 20));
  assert.strictEqual(children.length, 1, '풀면 다시 돈다');
  // 판단이 실패하면(파일을 못 읽음) 멈춘 쪽으로
  const t = setup({ isStopped: () => { throw new Error('EACCES'); } });
  assert.strictEqual(t.ex.run({ member: '디아', command: 'ls' }).error, 'WORKROOM_STOPPED');
});

test('울타리 확인 도중 비상정지를 누르면 칸 일(합치기 등)은 안 함(세라 카운슬 2회차)', async () => {
  let stopped = false;
  const { ex } = setup({ isStopped: () => stopped, liveCheck: async () => { stopped = true; return { ok: true }; } });
  let ran = false;
  assert.strictEqual((await ex.guard(async () => { ran = true; return { ok: true }; })).error, 'WORKROOM_STOPPED');
  assert.strictEqual(ran, false);
});

test('여유 RAM이 2GB 밑이면 새 일반 실행을 시작하지 않음(세라 12-19)', async () => {
  const { createExec } = require('../core/workroom/exec.js');
  const ex = createExec({ local: require('os').tmpdir(), platform: 'win32', freeRamGB: () => 1.5, spawnFn: () => { throw new Error('띄우면 안 됨'); } });
  const r = await ex.run({ member: '디아', command: 'echo hi' });
  assert.equal(r.ok, false); assert.equal(r.error, 'WORKROOM_LOW_RAM');
});
