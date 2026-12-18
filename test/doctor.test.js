'use strict';
// 1.0 설치 점검(pc/doctor.cjs): AI가 읽는 단계 값, 첫 멤버 더하기, 비밀이 결과에 없음.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { check, first, main } = require('../pc/doctor.cjs');

function home(t, cfg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-doctor-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  if (cfg) fs.writeFileSync(path.join(dir, 'hanjip.json'), JSON.stringify(cfg));
  return { env: { HANJIP_LOCAL: dir }, dir };
}

test('단계 값: Node 낮음 → 안 켜짐 → 멤버 없음 → 끝', async t => {
  const h = home(t, { owner: 'Alex', port: 18999, workers: {}, memberKeyMarker: 'do-not-print' });
  const off = async () => null, on = async (port, p) => (p === '/health' ? { ok: true } : { seen: false, members: 0 });
  const a = await check({ env: h.env, get: off, nodeVersion: '20.1.0', findCli: () => '' });
  assert.equal(a.ok, false); assert.equal(a.steps.node, false); assert.match(a.next, /Node\.js 22/);
  const b = await check({ env: h.env, get: off, findCli: () => '' });
  assert.equal(b.steps.node, true); assert.equal(b.steps.started, false); assert.match(b.next, /Start Hanjip/);
  const c = await check({ env: h.env, get: on, findCli: k => (k === 'codex' ? '/usr/bin/codex' : '') });
  assert.equal(c.steps.started, true); assert.equal(c.steps.member, false); assert.equal(c.door, true); assert.equal(c.port, 18999);
  assert.equal(c.programs.codex.found, true); assert.equal(c.programs['claude-code'].found, false); assert.match(c.next, /doctor\.cjs first/);
  assert.ok(!JSON.stringify(c).includes('do-not-print') && !JSON.stringify(c).includes('/usr/bin/codex'), '설정의 다른 값·프로그램 경로는 안 찍음');
  fs.writeFileSync(path.join(h.dir, 'hanjip.json'), JSON.stringify({ owner: 'Alex', workers: { Claude: { kind: 'claude-code', exe: '/x' } } }));
  // 설정엔 멤버가 있는데 켜진 한집은 아직 0명 → 끝난 게 아님, 다시 켜라고 안내(교차 검토 P1)
  const stale = async (port, p) => (p === '/health' ? { ok: true } : { seen: false, members: 0 });
  const d0 = await check({ env: h.env, get: stale, findCli: () => '' });
  assert.equal(d0.ok, false); assert.equal(d0.needsRestart, true); assert.match(d0.next, /Restart it/);
  // 예전 판이 켜져 있어 멤버 수를 못 받으면 ok가 아님(교차 검토 P1)
  const old = async (port, p) => (p === '/health' ? { ok: true } : { seen: false });
  const d1 = await check({ env: h.env, get: old, findCli: () => '' });
  assert.equal(d1.ok, false); assert.equal(d1.needsRestart, true);
  const fresh = async (port, p) => (p === '/health' ? { ok: true } : { seen: false, members: 1 });
  const d = await check({ env: h.env, get: fresh, findCli: () => '' });
  assert.equal(d.ok, true); assert.equal(d.liveMembers, 1); assert.match(d.next, /@Claude hello/);
  assert.ok(!JSON.stringify(d).includes(h.dir), '데이터 폴더 전체 경로는 안 찍음');
});

test('첫 멤버: 종류 검사, 아직 안 켰으면 안내, 이미 있으면 거절, 프로그램 없으면 설치 안내', async t => {
  const none = home(t, null);
  assert.equal((await first(['--member', 'agy'], { env: none.env })).error, 'MEMBER_KIND');
  assert.equal((await first(['--member', 'codex'], { env: none.env })).error, 'NOT_STARTED_YET');
  const has = home(t, { owner: 'A', workers: { X: { kind: 'codex' } } });
  assert.equal((await first(['--member', 'codex'], { env: has.env })).error, 'ALREADY_HAS_MEMBERS');
  const empty = home(t, { owner: 'A', workers: {} });
  const calls = [];
  // 한집이 꺼져 있으면: 저장만, 다시 켜지 않음
  const ok = await first(['--member', 'claude-code', '--owner', 'Alex'], { env: empty.env, get: async () => null, createSettings: () => ({ addMember: o => calls.push(o) }) });
  assert.deepEqual(calls, [{ name: 'Claude', kind: 'claude-code', owner: 'Alex' }]); assert.equal(ok.ok, true); assert.equal(ok.restarted, false);
  // 켜져 있으면: 끄고 → 켜고 → 새 한집이 멤버를 안다고 답해야 ok
  const tools = []; let up = true, n = 0;
  const get = async () => (up ? { seen: false, members: n } : null);
  const processTool = async a => { tools.push(a[0]); if (a[0] === 'stop') up = false; if (a[0] === 'start') { up = true; n = 1; } return 0; };
  const re = await first(['--member', 'claude-code'], { env: empty.env, get, processTool, sleep: async () => {}, createSettings: () => ({ addMember() {} }) });
  assert.deepEqual(tools, ['stop', 'start']); assert.equal(re.ok, true); assert.equal(re.restarted, true); assert.equal(re.liveMembers, 1);
  // 그 자리에 다른 프로그램이 JSON 오류로 답하면 한집이 아님 → 끄지 않는다(교차 검토 P1)
  const touched = [];
  const other = await first(['--member', 'claude-code'], { env: empty.env, get: async () => ({ error: 'not found' }), processTool: async a => { touched.push(a[0]); return 0; }, sleep: async () => {}, createSettings: () => ({ addMember() {} }) });
  assert.deepEqual(touched, []); assert.equal(other.restarted, false);
  // 끄기가 실패하면 다시 켜지 않고 그렇다고 알림
  { const t2 = []; const r = await first(['--member', 'claude-code'], { env: empty.env, get: async () => ({ seen: false, members: 0 }), processTool: async a => { t2.push(a[0]); return a[0] === 'stop' ? 1 : 0; }, sleep: async () => {}, createSettings: () => ({ addMember() {} }) });
    assert.deepEqual(t2, ['stop']); assert.equal(r.error, 'STOP_FAILED'); }
  // 다시 켰는데도 멤버를 모르면 ok가 아님
  up = true; n = 0;
  const bad = await first(['--member', 'claude-code'], { env: empty.env, get, processTool: async a => { if (a[0] === 'stop') up = false; if (a[0] === 'start') up = true; return 0; }, sleep: async () => {}, waitMs: 30, createSettings: () => ({ addMember() {} }) });
  assert.equal(bad.ok, false); assert.equal(bad.error, 'RESTART_NOT_CONFIRMED');
  const no = await first(['--member', 'codex', '--name', 'Cody'], { env: empty.env, createSettings: () => ({ addMember: () => { throw Object.assign(new Error('x'), { code: 'MEMBER_NO_CLI' }); } }) });
  assert.equal(no.error, 'MEMBER_NO_CLI'); assert.match(no.hint, /@openai\/codex/);
});

test('main: JSON 한 덩어리, 안 됐으면 종료 값 1', async t => {
  const h = home(t, null); let s = '';
  const code = await main([], { env: h.env, get: async () => null, findCli: () => '', out: x => { s += x; } });
  assert.equal(code, 1); assert.equal(JSON.parse(s).ok, false);
});

// 1.0(교차 검토 P1): 윈도 끄기는 "같은 한집"으로 확인된 프로세스만 — 재사용된 옛 pid, 그 자리를 쓰는 다른 프로그램, app.js를 인자로 받은 편집기는 건드리지 않는다
test('윈도 stop: node + 정확히 이 폴더의 app.js, 그리고 자리 주인이거나 시작 시각이 맞을 때만 끝냄', t => {
  const { main: proc, isHanjipCommand } = require('../pc/process.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-stop-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const root = 'C:\\Hanjip', OK = '"C:\\Program Files\\nodejs\\node.exe" C:\\Hanjip\\app.js', T0 = Date.parse('2026-11-21T10:00:00.000Z');
  // 명령줄 모양
  for (const [line, want] of [[OK, true], ['node.exe "c:\\hanjip\\APP.JS"', true], ['code.exe C:\\Hanjip\\app.js', false], ['"C:\\Program Files\\Editor\\editor.exe" "C:\\Hanjip\\app.js"', false],
    ['node.exe C:\\Hanjip\\app.js.bak', false], ['node.exe -e "x" C:\\Hanjip\\app.js', false], ['node.exe --inspect C:\\Hanjip\\app.js', false], ['node.exe C:\\Hanjip\\app.js extra', false],
    ['node.exe D:\\Other\\app.js', false], ['node.exe C:\\Hanjip\\other.js C:\\Hanjip\\app.js', false], ['', false]]) assert.equal(isHanjipCommand(line, root), want, line);
  for (const [line, want] of [['/usr/bin/node /home/a/Hanjip/app.js', true], ['node /home/a/Hanjip/app.js', true], ['vim /home/a/Hanjip/app.js', false], ['node -r x /home/a/Hanjip/app.js', false],
    ['node /home/a/Hanjip/app.js.bak', false], ['node /home/a/Other/app.js', false], ['vim /tmp/node /home/a/Hanjip/app.js', false]]) assert.equal(isHanjipCommand(line, '/home/a/Hanjip', { posix: true }), want, line);
  const setup = (pid, started) => { fs.writeFileSync(path.join(dir, 'hanjip.pid'), String(pid)); fs.writeFileSync(path.join(dir, 'hanjip.json'), JSON.stringify({ port: 8740 }));
    if (started) fs.writeFileSync(path.join(dir, 'hanjip.started'), JSON.stringify(started)); else fs.rmSync(path.join(dir, 'hanjip.started'), { force: true }); };
  const world = (procs, listener) => { const killed = [], asked = new Set(); const run = (exe, args) => {
    if (/netstat/i.test(exe)) return listener ? `  TCP    127.0.0.1:8740    0.0.0.0:0    LISTENING    ${listener}\r\n` : '';
    if (/powershell/i.test(exe)) {
      const q = args.join(' '), pid = /Get-Process -Id (\d+)/.exec(q)[1];
      const cur = (procs.swap && procs.swap[pid] && asked.has(pid)) ? procs.swap[pid] : procs[pid];   // swap: ①확인 뒤 번호가 다른 프로그램에 넘어간 경우
      if (!cur) throw new Error('no such process');
      const ticks = String(621355968000000000n + BigInt(cur[1] ?? T0) * 10000n);
      if (/taskkill/i.test(q)) { const want = /-eq '(\d+)'/.exec(q)[1]; if (want !== ticks) return 'changed'; killed.push(Number(pid)); return 'ended'; }
      asked.add(pid); return JSON.stringify({ c: cur[0], k: ticks, t: new Date(cur[1] ?? T0).toISOString() });
    }
    throw new Error('unexpected ' + exe); };
    return { killed, run }; };
  const go = w => proc(['stop'], { env: { HANJIP_LOCAL: dir, SystemRoot: 'C:\\Windows' }, out: () => {}, root, run: w.run });
  // ① 옛 pid(4321)를 편집기가 재사용(app.js를 열어 둠), 자리도 다른 프로그램 → 아무것도 안 끝냄, pid 파일 정리
  setup(4321, { pid: 4321, at: T0 }); let w = world({ 4321: ['code.exe C:\\Hanjip\\app.js'], 555: ['python -m http.server 8740'] }, 555);
  assert.equal(go(w), 0); assert.deepEqual(w.killed, []); assert.equal(fs.existsSync(path.join(dir, 'hanjip.pid')), false);
  // ② 자리 주인이 진짜 한집 → 끝냄(시작 시각 파일이 없어도)
  setup(777, null); w = world({ 777: [OK] }, 777); assert.equal(go(w), 0); assert.deepEqual(w.killed, [777]);
  // ③ 자리는 안 잡았지만(멈춘 한집) 명령줄이 맞고 시작 시각이 적어 둔 것과 같음 → 끝냄
  setup(888, { pid: 888, at: T0 + 900 }); w = world({ 888: [OK, T0] }, null); assert.equal(go(w), 0); assert.deepEqual(w.killed, [888]);
  // ④ 명령줄은 한집 모양인데 근거가 없음(자리 주인 아님 + 시작 시각 없음·다름·다른 번호의 기록) → 안 끝냄
  setup(999, null); w = world({ 999: [OK] }, null); assert.equal(go(w), 0); assert.deepEqual(w.killed, []);
  setup(999, { pid: 999, at: T0 - 3600e3 }); w = world({ 999: [OK, T0] }, null); assert.equal(go(w), 0); assert.deepEqual(w.killed, []);
  setup(999, { pid: 111, at: T0 }); w = world({ 999: [OK, T0] }, null); assert.equal(go(w), 0); assert.deepEqual(w.killed, []);
  // ⑤ 자리(포트)를 잡은 번호를 물어볼 수 없으면(권한 없음) 안 끝내고, '꺼져 있다'고도 하지 않음(종료 값 1, pid 파일 그대로). 자리를 안 잡은 옛 번호를 못 물어본 건 이미 꺼진 것.
  setup(999, { pid: 999, at: T0 }); w = world({}, 999); assert.equal(go(w), 1); assert.deepEqual(w.killed, []); assert.equal(fs.existsSync(path.join(dir, 'hanjip.pid')), true);
  setup(999, { pid: 999, at: T0 }); w = world({}, null); assert.equal(go(w), 0); assert.deepEqual(w.killed, []);
  // 둘 중 하나만 끝남(옛 번호의 한집은 끝났는데 자리 주인은 확인 못 함) → 껐다고 하지 않음
  setup(888, { pid: 888, at: T0 }); w = world({ 888: [OK, T0] }, 555); assert.equal(go(w), 1); assert.deepEqual(w.killed, [888]);
  setup(4321, { pid: 4321, at: T0 }); w = world({ 4321: ['notepad.exe'], 888: [OK] }, 888); assert.equal(go(w), 0); assert.deepEqual(w.killed, [888]);
  // ⑦ 끄기 명령이 실패하면(접근 거부 등) '껐다'고 하지 않고 pid 파일을 정리한 뒤 '켜져 있지 않아요'가 아니라… 끝낸 것이 0건임을 그대로 반영
  setup(777, null); { const says = []; const base = world({ 777: [OK] }, 777);
    const run = (exe, args) => (/powershell/i.test(exe) && /taskkill/i.test(args.join(' ')) ? 'failed' : base.run(exe, args));
    const code = proc(['stop'], { env: { HANJIP_LOCAL: dir, SystemRoot: 'C:\\Windows' }, out: x => says.push(x), root, run });
    assert.equal(code, 1); assert.match(says.join(' '), /끄지 못했어요/); assert.equal(fs.existsSync(path.join(dir, 'hanjip.pid')), true, 'pid 파일은 그대로'); }
  // 스크립트 모양: 두 단계 모두 손잡이를 못 열면 멈추고, taskkill 결과를 확인한다
  { const seen = []; const base = world({ 777: [OK] }, 777); setup(777, null);
    proc(['stop'], { env: { HANJIP_LOCAL: dir, SystemRoot: 'C:\\Windows' }, out: () => {}, root, run: (exe, args) => { if (/powershell/i.test(exe)) seen.push(args.join(' ')); return base.run(exe, args); } });
    assert.equal(seen.length, 2); for (const q of seen) { assert.match(q, /\$ErrorActionPreference='Stop'/); assert.match(q, /\$h=\$g\.Handle; if\(-not \$h -or \$h -eq \[IntPtr\]::Zero\)\{throw/); }
    assert.match(seen[1], /\$LASTEXITCODE -eq 0/); }
  // ⑥ 확인한 직후 그 번호가 다른 프로그램(편집기)에 넘어감 → 붙잡고 보니 시작 시각이 다름 → 안 끝냄
  setup(777, { pid: 777, at: T0 }); w = world({ 777: [OK, T0], swap: { 777: ['code.exe C:\\Hanjip\\app.js', T0 + 60000] } }, 777);
  assert.equal(go(w), 0); assert.deepEqual(w.killed, []);
});

test('윈도 stop(진짜 윈도에서만): 이 폴더의 app.js가 아닌 살아 있는 프로세스는 pid 파일에 있어도 살아남고, 진짜 것은 끝남', { skip: process.platform !== 'win32' }, async t => {
  const { main: proc } = require('../pc/process.cjs');
  const { spawn } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-stopw-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const root = path.join(dir, 'Hanjip'); fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'app.js'), 'setInterval(() => {}, 1000);\n');
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); t.after(() => { try { other.kill(); } catch { /* 이미 꺼짐 */ } });
  const oursAt = Date.now();
  const ours = spawn(process.execPath, [path.join(root, 'app.js')], { stdio: 'ignore' }); t.after(() => { try { ours.kill(); } catch { /* 이미 꺼짐 */ } });
  await new Promise(r => setTimeout(r, 800));
  const env = { ...process.env, HANJIP_LOCAL: dir };
  fs.writeFileSync(path.join(dir, 'hanjip.json'), JSON.stringify({ port: 18999 }));
  fs.writeFileSync(path.join(dir, 'hanjip.pid'), String(other.pid));
  assert.equal(proc(['stop'], { env, out: () => {}, root }), 0);
  await new Promise(r => setTimeout(r, 500));
  assert.equal(alive(other.pid), true, '다른 프로그램은 살아 있어야 함');
  // app.js를 '인자'로 받은 다른 프로그램(여기선 node -e … <경로>)도 한집이 아님
  const reader = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', path.join(root, 'app.js')], { stdio: 'ignore' }); t.after(() => { try { reader.kill(); } catch { /* 이미 꺼짐 */ } });
  await new Promise(r => setTimeout(r, 500));
  fs.writeFileSync(path.join(dir, 'hanjip.pid'), String(reader.pid)); fs.writeFileSync(path.join(dir, 'hanjip.started'), JSON.stringify({ pid: reader.pid, at: Date.now() - 500 }));
  assert.equal(proc(['stop'], { env, out: () => {}, root }), 0);
  await new Promise(r => setTimeout(r, 500));
  assert.equal(alive(reader.pid), true, 'app.js를 인자로 받은 프로그램은 살아 있어야 함');
  // 진짜 한집 모양인데 시작 시각 기록이 없으면(자리도 안 잡음) 안 끝냄 → 기록이 맞으면 끝냄
  fs.writeFileSync(path.join(dir, 'hanjip.pid'), String(ours.pid)); fs.rmSync(path.join(dir, 'hanjip.started'), { force: true });
  assert.equal(proc(['stop'], { env, out: () => {}, root }), 0);
  await new Promise(r => setTimeout(r, 500));
  assert.equal(alive(ours.pid), true, '근거 없이 끝내지 않음');
  fs.writeFileSync(path.join(dir, 'hanjip.pid'), String(ours.pid)); fs.writeFileSync(path.join(dir, 'hanjip.started'), JSON.stringify({ pid: ours.pid, at: oursAt }));
  assert.equal(proc(['stop'], { env, out: () => {}, root }), 0);
  for (let i = 0; i < 40 && alive(ours.pid); i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(alive(ours.pid), false, '진짜 한집은 끝나야 함');
});

test('맥·리눅스 stop: 인자 경계를 OS에서 확인 — /proc의 argv가 정확히 [node, 이 폴더 app.js]일 때만, 없으면 comm=node + args로', t => {
  const { main: proc } = require('../pc/process.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-stopx-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const root = '/home/a/Hanjip', app = '/home/a/Hanjip/app.js';
  const killed = []; const realKill = process.kill; process.kill = (pid, sig) => { if (sig === 'SIGTERM') { killed.push(pid); return true; } return realKill.call(process, pid, sig); }; t.after(() => { process.kill = realKill; });
  const go = (o) => { fs.writeFileSync(path.join(dir, 'hanjip.pid'), '4242'); killed.length = 0; proc(['stop'], { env: { HANJIP_LOCAL: dir }, out: () => {}, root, posix: true, ...o }); return [...killed]; };
  const noPs = () => { throw new Error('ps 안 씀'); };
  // 리눅스(/proc 있음)
  assert.deepEqual(go({ readProc: () => `node\0${app}\0`, run: noPs }), [4242]);
  assert.deepEqual(go({ readProc: () => `/usr/bin/node\0${app}\0`, run: noPs }), [4242]);
  assert.deepEqual(go({ readProc: () => `vim\0/tmp/node\0${app}\0`, run: noPs }), [], '편집기가 인자로 받은 것');
  assert.deepEqual(go({ readProc: () => `node\0-r\0x\0${app}\0`, run: noPs }), []);
  assert.deepEqual(go({ readProc: () => `node\0${app}.bak\0`, run: noPs }), []);
  // 맥(/proc 없음): comm과 args
  const ps = (comm, args) => (exe, a) => (a.includes('comm=') ? comm + '\n' : args + '\n');
  assert.deepEqual(go({ readProc: () => undefined, run: ps('/opt/homebrew/bin/node', `node ${app}`) }), [4242]);
  assert.deepEqual(go({ readProc: () => undefined, run: ps('vim', `vim /tmp/node ${app}`) }), [], 'vim /tmp/node <경로>');
  assert.deepEqual(go({ readProc: () => undefined, run: ps('node', `node /tmp/x ${app}`) }), []);
  assert.deepEqual(go({ readProc: () => undefined, run: () => { throw new Error('없음'); } }), []);
});
