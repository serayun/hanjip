'use strict';
// 한집 프로세스 켜기·끄기·자동 시작 (더블클릭용). 사용: node process.cjs start | boot | stop | window | autostart-on | autostart-off
// boot(1.1.1): 윈도를 켤 때 쓰는 시작 — 한집을 켜고, 설정(openOnBoot)이 꺼져 있지 않으면 창도 연다. 재부팅 뒤 창이 안 떠서 안 켜진 줄 알던 문제.
// start: 창 없이 숨어서 켠다("창 없애줘"). 기록은 .local/hanjip.log, 상태는 한집 화면.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { localDir } = require('../core/localdir');
const { openUrl } = require('../core/gate');
const { findBrowser } = require('../core/browser');
const ROOT = path.resolve(__dirname, '..');

const readPrefs = local => { try { const v = JSON.parse(fs.readFileSync(path.join(local, 'prefs.json'), 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };

function main(argv = process.argv.slice(2), { env = process.env, out = console.log, root = ROOT, run = execFileSync, node = process.execPath, spawn = require('node:child_process').spawn, posix = false, bootWindow = {},
  readProc = f => (fs.existsSync('/proc/self/cmdline') ? fs.readFileSync(f, 'utf8') : undefined) } = {}) {
  const local = localDir(root, { env }), pidFile = path.join(local, 'hanjip.pid');
  const startup = path.join(env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'hanjip.cmd');
  if (argv[0] === 'stop' && posix) {
    // 맥·리눅스(실험판): pid 파일의 한집에 끝내기 신호를 보낸다(한집이 하던 일의 프로그램도 같이 끝냄)
    let pid = 0; try { pid = Number(fs.readFileSync(pidFile, 'utf8')); } catch { pid = 0; }
    if (!Number.isSafeInteger(pid) || pid <= 0) { out('한집이 켜져 있지 않아요.'); return 0; }
    // 오래된 pid 파일이 다른 프로그램을 가리킬 수 있다(교차 검토 지적) → 그 pid가 정말 이 폴더의 한집(app.js)일 때만 끝낸다
    // 인자 경계는 OS에서 확인한다: 리눅스는 /proc/<pid>/cmdline(인자마다 NUL), 그 밖(맥)은 실행 파일 이름(ps comm)이 node이고 args가 "<argv0> <정확한 경로>"일 때만.
    // ps args 한 줄만으로는 `vim /tmp/node <경로>`와 구분되지 않는다(교차 검토 지적) → 확인 못 하면 끝내지 않는다.
    const ours = (() => {
      const app = path.posix.join(root, 'app.js');
      try { const raw = readProc(`/proc/${pid}/cmdline`); if (typeof raw === 'string') { const a = raw.split('\0'); if (a[a.length - 1] === '') a.pop(); return a.length === 2 && path.basename(a[0]) === 'node' && a[1] === app; } } catch { /* /proc 없음 → 아래 */ }
      try {
        const comm = String(run('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
        const args = String(run('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).trim();
        if (path.basename(comm) !== 'node') return false;
        const sp = args.indexOf(' '); return sp > 0 && path.basename(args.slice(0, sp)) === 'node' && args.slice(sp + 1) === app;
      } catch { return false; }
    })();
    if (!ours) { try { fs.unlinkSync(pidFile); } catch { /* 무시 */ } out('한집이 켜져 있지 않아요.'); return 0; }
    try { process.kill(pid, 'SIGTERM'); } catch { /* 이미 꺼짐 */ }
    try { fs.unlinkSync(pidFile); } catch { /* 무시 */ }
    out('한집을 껐어요.'); return 0;
  }
  if (argv[0] === 'stop') {
    const sys = path.join(env.SystemRoot || 'C:\\Windows', 'System32');
    const pids = new Set(), listenerPids = new Set();
    try { const p = Number(fs.readFileSync(pidFile, 'utf8')); if (Number.isSafeInteger(p) && p > 0) pids.add(p); } catch { /* 없음 */ }
    // pid 파일이 틀렸을 때를 위해: 한집 화면 자리(포트)를 잡고 있는 프로세스도 찾는다
    let port = 8740;
    try { port = Number(JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8')).port) || 8740; } catch { /* 기본값 */ }
    try {
      for (const line of String(run(path.join(sys, 'netstat.exe'), ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true })).split(/\r?\n/)) {
        const m = line.trim().split(/\s+/);
        if (m[1] === `127.0.0.1:${port}` && m[3] === 'LISTENING' && /^\d+$/.test(m[4])) { pids.add(Number(m[4])); listenerPids.add(Number(m[4])); }
      }
    } catch { /* netstat 없음 */ }
    // 1.0(교차 검토 P1): pid 파일의 옛 번호나 그 자리(포트)를 다른 프로그램이 쓰고 있을 수 있다 → 끝내기 전에 '같은 한집'인지 확인한다.
    //   ① 실행 파일이 node이고 첫 인자가 정확히 이 폴더의 app.js(옵션이 앞에 끼어 있으면 거절 — 그 파일을 인자로 받은 편집기 등은 한집이 아님)
    //   ② 그리고 근거 하나: 지금 한집 자리(포트)를 잡고 있는 번호이거나, 한집이 켤 때 적어 둔 시작 시각과 그 프로세스의 시작 시각이 맞음
    // 확인하지 못하면(물어볼 수 없음·모양이 다름) 건드리지 않는다 — 남의 저장 안 된 작업을 날리지 않게.
    let started = null; try { started = JSON.parse(fs.readFileSync(path.join(local, 'hanjip.started'), 'utf8')); } catch { started = null; }
    const psExe = path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const psRun = q => String(run(psExe, ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + q], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
    // ①단계: 명령줄과 시작 시각(틱 — 번호가 재사용되면 반드시 달라지는 값)을 읽어 확인
    //   순서가 중요하다(교차 검토 지적): 먼저 손잡이를 열고 시작 시각을 읽은 다음, 손잡이를 쥔 채로 명령줄을 읽는다 — 쥐고 있는 동안은 번호가 다른 프로그램에 넘어가지 않으니
    //   명령줄과 시작 시각이 반드시 같은 프로세스의 것이다. 읽은 뒤에도 그 프로세스가 살아 있을 때만 답을 낸다.
    const identify = pid => {
      try {
        const n = Number(pid);
        const info = JSON.parse(psRun(`$ErrorActionPreference='Stop'; $g=Get-Process -Id ${n}; $h=$g.Handle; if(-not $h -or $h -eq [IntPtr]::Zero){throw 'nohandle'}; $s=$g.StartTime.ToUniversalTime(); $c=Get-CimInstance Win32_Process -Filter 'ProcessId=${n}'; if($c -and -not $g.HasExited){@{c=$c.CommandLine;k=[string]$s.Ticks;t=$s.ToString('o')}|ConvertTo-Json -Compress}; $g.Dispose()`));
        if (!isHanjipCommand(info.c, root) || !/^\d{15,20}$/.test(String(info.k))) return null;
        if (listenerPids.has(pid)) return String(info.k);
        const t = Date.parse(info.t);
        return !!started && started.pid === pid && Number.isFinite(t) && Number.isFinite(started.at) && Math.abs(t - started.at) < 5000 ? String(info.k) : null;
      } catch { return 'unknown'; }   // 물어보지 못함(접근 거부·이미 꺼짐) — '한집이 아님'과 구분
    };
    // ②단계: 그 프로세스를 손잡이로 붙잡고(붙잡힌 동안 윈도는 그 번호를 다른 프로그램에 주지 않는다) 시작 시각이 ①과 같을 때만, 붙잡은 채로 나무째 끝낸다.
    //   ①과 ② 사이에 번호가 다른 프로그램에 넘어갔으면 시각이 달라 아무것도 하지 않는다(교차 검토 지적).
    //   손잡이를 못 열면(접근 거부 — PowerShell은 속성 읽기 실패를 조용히 빈 값으로 넘긴다) 끝내지 않고, taskkill이 실패하면 '껐다'고 하지 않는다.
    const endSame = (pid, ticks) => {
      try {
        const n = Number(pid), tk = path.join(sys, 'taskkill.exe').replace(/'/g, "''");
        return psRun(`$ErrorActionPreference='Stop'; $g=Get-Process -Id ${n}; $h=$g.Handle; if(-not $h -or $h -eq [IntPtr]::Zero){throw 'nohandle'}; if([string]$g.StartTime.ToUniversalTime().Ticks -eq '${ticks}'){ & '${tk}' /PID ${n} /T /F | Out-Null; if($LASTEXITCODE -eq 0){'ended'}else{'failed'} } else { 'changed' }; $g.Dispose()`);
      } catch { return 'failed'; }
    };
    let ended = 0, failed = 0;
    for (const pid of pids) { const ticks = identify(pid); if (!ticks) continue;
      // 한집 자리(포트)를 잡은 번호인데 무엇인지 확인하지 못했으면 '꺼져 있다'고 하지 않는다(pid 파일의 옛 번호를 못 물어본 것은 이미 꺼진 것으로 봄)
      if (ticks === 'unknown') { if (listenerPids.has(pid)) failed++; continue; }
      const r = endSame(pid, ticks); if (r === 'ended') ended++; else if (r !== 'changed') failed++; }   // changed = 그사이 한집이 스스로 꺼지고 번호가 넘어감
    // 한집을 찾았는데 끝내지 못했으면(접근 거부 등) 껐다고 하지 않고 pid 파일도 그대로 둔다
    // 하나라도 못 끝냈으면(일부만 꺼진 경우 포함) 껐다고 하지 않는다
    if (failed) { out('한집을 끄지 못했어요. 작업 관리자에서 Node.js를 끝내거나 PC를 다시 켜 주세요.'); return 1; }
    if (!ended) { try { fs.unlinkSync(pidFile); } catch { /* 무시 */ } out('한집이 켜져 있지 않아요.'); return 0; }
    try { fs.unlinkSync(pidFile); } catch { /* 무시 */ }
    out('한집을 껐어요.'); return 0;
  }
  if (argv[0] === 'start') {
    const child = spawn(node, [path.join(root, 'app.js')], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
    child.unref(); out('한집을 켰어요(창 없이).'); return 0;
  }
  if (argv[0] === 'boot') {
    const child = spawn(node, [path.join(root, 'app.js')], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    if (readPrefs(local).openOnBoot === false) { out('한집을 켰어요(창 없이).'); return 0; }
    return openWindow({ env, out, root, run, spawn, posix, ...bootWindow });
  }
  if (argv[0] === 'autostart-on') {
    fs.mkdirSync(path.dirname(startup), { recursive: true });
    fs.writeFileSync(startup, `@echo off\r\ncd /d "${root}"\r\n"${node}" "${path.join(root, 'pc', 'process.cjs')}" boot\r\n`);
    out('윈도우를 켤 때 한집이 자동으로 시작돼요(시작 프로그램).'); return 0;
  }
  // 예전 판이 써 둔 시작 프로그램 파일(start = 창 없이)을 새 것(boot)으로 바꿔 줌. 자동 시작을 켜 둔 집에서만.
  // 파일 전체가 "이 한집 폴더가 예전에 만든 내용" 그대로일 때만(교차 검토) — 사람이 줄을 보탰거나 다른 한집 설치본을 가리키면 안 건드림. node 경로만 달라도 됨.
  if (argv[0] === 'autostart-refresh') {
    let cur = null; try { cur = fs.readFileSync(startup, 'utf8'); } catch { return 0; }
    const mine = /^@echo off\r\ncd \/d "([^"\r\n]+)"\r\n"[^"\r\n]+" "([^"\r\n]+)" start\r\n$/.exec(cur);
    if (!mine || mine[1] !== root || mine[2] !== path.join(root, 'pc', 'process.cjs')) return 0;
    fs.writeFileSync(startup, `@echo off\r\ncd /d "${root}"\r\n"${node}" "${path.join(root, 'pc', 'process.cjs')}" boot\r\n`);
    out('시작 프로그램을 새 방식으로 바꿨어요.'); return 0;
  }
  // 시작 메뉴 바로가기(0.36): %APPDATA%\...\Start Menu\Programs\Hanjip.lnk → 시작 파일. 경로는 환경 변수로 넘겨 명령 글자에 섞지 않음.
  if (argv[0] === 'shortcut-on' || argv[0] === 'shortcut-off') {
    const lnk = path.join(env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Hanjip.lnk');
    if (argv[0] === 'shortcut-off') { try { fs.unlinkSync(lnk); } catch { /* 없음 */ } out('시작 메뉴에서 뺐어요.'); return 0; }
    const bat = ['Hanjip-Start.bat', 'Hanjip-Start.bat'].map(b => path.join(root, b)).find(f => fs.existsSync(f));
    if (!bat || !env.APPDATA) { out('시작 파일을 못 찾았어요.'); return 1; }
    const ps = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const icon = path.join(root, 'ui', 'hanjip.ico');
    run(ps, ['-NoProfile', '-NonInteractive', '-Command',
      "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:HJ_LNK);$s.TargetPath=$env:HJ_BAT;$s.WorkingDirectory=$env:HJ_ROOT;$s.WindowStyle=7;$s.Description='Hanjip';if(Test-Path $env:HJ_ICO){$s.IconLocation=$env:HJ_ICO};$s.Save()"],
    { env: { ...env, HJ_LNK: lnk, HJ_BAT: bat, HJ_ROOT: root, HJ_ICO: icon }, windowsHide: true, stdio: 'ignore', timeout: 20000 });
    out('시작 메뉴에 한집을 넣었어요.'); return 0;
  }
  if (argv[0] === 'autostart-off') { try { fs.unlinkSync(startup); } catch { /* 없음 */ } out('자동 시작을 껐어요.'); return 0; }
  if (argv[0] === 'window') return openWindow({ env, out, root, run, spawn, posix });
  // 한집_창: 열려 있는 한집 창이 있으면(최근 몇 초 안에 화면이 살아 있음) 새 창을 또 띄우지 않는다. 없으면 바로 연다.
  // window-now(Hanjip-Window.bat): 사람이 창을 열라고 한 것이니 **항상 연다**(1.1.2). 예전엔 1.5초 동안 "이미 붙은 창"을 찾았는데,
  // 다른 탭·폰·AI의 브라우저가 한집 화면을 열어 두고 있으면 그걸 창으로 착각해 아무것도 안 열었음(19:22).
  if (argv[0] === 'window-now') return openWindow({ env, out, root, run, spawn, waitMs: 0, posix, ...bootWindow });
  // url(12-17 전용 창): 창을 띄우지 않고, 한집이 뜰 때까지 기다렸다가 입장권 주소 한 줄만 낸다. 전용 창 껍데기(desktop/)가 읽어 자기 창을 그리로 옮긴다.
  // 주소는 내 계정만 읽는 입장권 파일에서 — 이 명령의 출력은 껍데기만 받는다(로그에 남기지 않음).
  // url-proven(1.14.0): 전용 창이 부르는 이름. 이 이름이 없는 옛 판(확인 없이 주소를 내던 #148~#153 판 포함)은 '사용:'만 내고 2로 끝나 → 창이 입장권을 못 받는다(세라 1.14.0 검증 P1).
  if (argv[0] === 'url' || argv[0] === 'url-proven') return printUrl({ env, out, root, up: bootWindow.up });
  out('사용: boot · stop · window · window-now · url · autostart-on · autostart-off · shortcut-on · shortcut-off'); return 2;
}

// 기다림 60초(12-21 새 계정 시험): 새 윈도 계정에서 처음 켜면 한집 복사·백신 첫 검사·첫 준비가 겹쳐 20초를 넘겼다(방장: "20초를 기다려도" → 다시 켜니 됨).
// 정말 못 켠 경우만 기다림이 길어지고, 켜지는 대로 바로 주소를 낸다.
// 화면 자리는 매번 새로 읽는다(12-22): 다른 계정의 한집이 8740을 쓰고 있으면 이 한집은 켜지면서 8741로 옮기고 설정에 적는다.
// 처음 읽은 자리만 계속 보면 60초를 다 기다리고 "안 켜졌어요"가 되고, 다시 켜야만 열렸다.
const portOf = local => { try { return Number(JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8').replace(/^\uFEFF/, '')).port) || 8740; } catch { return 8740; } };
async function printUrl({ env = process.env, out = console.log, root = ROOT, up = isHanjip, waitMs = 60000 } = {}) {
  const local = localDir(root, { env });
  let port = portOf(local);
  const end = Date.now() + waitMs;
  for (;;) {
    // 아무 HTTP 응답이 아니라 "입장권을 아는 한집"이 답할 때만 주소를 낸다(교차 검토 P1 — 같은 포트에 다른 프로그램이 있으면 입장권을 안 넘김)
    port = portOf(local); if (await up(port, local)) { out(openUrl(local, port)); return 0; }
    if (Date.now() >= end) { out('한집이 아직 안 켜졌어요.'); return 1; }
    await new Promise(r => setTimeout(r, 400));
  }
}
// 진짜 한집인가: 새 임의값 n을 보내고, 한집이 입장권으로 만든 HMAC이 내가 입장권 파일로 만든 것과 같을 때만 true(core/gate.js prove)
function isHanjip(port, local, { get = require('node:http').get, io = fs } = {}) {
  const crypto = require('node:crypto');
  let t = ''; try { t = String(io.readFileSync(path.join(local, 'data', 'open-ticket'), 'utf8')).trim(); } catch { return Promise.resolve(false); }
  if (!/^[0-9a-f]{48}$/.test(t)) return Promise.resolve(false);
  const n = crypto.randomBytes(16).toString('hex');
  const want = crypto.createHmac('sha256', t).update('hanjip-proof:' + n).digest('hex');
  return new Promise(resolve => {
    const req = get({ host: '127.0.0.1', port, path: '/api/hanjip-proof?n=' + n, headers: { host: `127.0.0.1:${port}` }, timeout: 1500 }, res => {
      let body = ''; res.setEncoding('utf8');
      res.on('data', c => { if (body.length < 4096) body += c; });
      res.on('end', () => { try { const j = JSON.parse(body); resolve(res.statusCode === 200 && typeof j.proof === 'string' && j.proof.length === 64 && crypto.timingSafeEqual(Buffer.from(j.proof), Buffer.from(want))); } catch { resolve(false); } });
    });
    req.on('error', () => resolve(false)); req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

// 한집 창 열기: 이미 열린 창이 있으면(옛 창은 열쇠가 바뀌면 스스로 새로고침해 붙음) 새 창을 안 연다. 몇 초 기다려 본다.
// 명령줄이 "node <이 폴더>/app.js"와 정확히 같은 모양인지(1.0). 그 파일을 인자로 받은 다른 프로그램(편집기 등), 옵션이 앞에 낀 node, app.js.bak 같은 비슷한 이름은 한집이 아니다.
function splitWinArgs(line) {
  const out = []; let cur = '', q = false, has = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\') { let n = 0; while (line[i] === '\\') { n++; i++; } if (line[i] === '"') { cur += '\\'.repeat(Math.floor(n / 2)); if (n % 2) { cur += '"'; } else { q = !q; } has = true; } else { cur += '\\'.repeat(n); i--; has = true; } continue; }
    if (c === '"') { q = !q; has = true; continue; }
    if (!q && (c === ' ' || c === '\t')) { if (has) { out.push(cur); cur = ''; has = false; } continue; }
    cur += c; has = true;
  }
  if (has) out.push(cur);
  return out;
}
function isHanjipCommand(line, root, { posix = false } = {}) {
  if (typeof line !== 'string' || !line) return false;
  if (posix) {
    const app = path.posix.join(root, 'app.js');
    if (!line.endsWith(' ' + app)) return false;
    const exe = line.slice(0, -app.length - 1).trim();
    return /(^|\/)node$/.test(exe) && !/\s/.test(exe);   // 실행 파일 자리에 낱말이 하나뿐일 때만(`vim /tmp/node <경로>`는 아님)
  }
  const argv = splitWinArgs(line);
  if (argv.length !== 2) return false;   // node.exe + app.js, 그 밖의 인자·옵션이 있으면 한집이 켠 모양이 아님
  const norm = x => String(x).replace(/\//g, '\\').toLowerCase();
  return /(^|\\)node(\.exe)?$/.test(norm(argv[0])) && norm(argv[1]) === norm(path.win32.join(root, 'app.js'));
}

async function openWindow({ env = process.env, out = console.log, root = ROOT, run = execFileSync, spawn = require('node:child_process').spawn, waitMs = 7000, get = seen, exists = fs.existsSync, posix = false, up = isHanjip, upWaitMs = 20000 } = {}) {
  const local = localDir(root, { env });
  let port = portOf(local);
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    port = portOf(local); if (await get(port)) { out('이미 열린 한집 창이 새 한집에 붙었어요.'); return 0; }
    await new Promise(r => setTimeout(r, 700));
  }
  // 입장권은 "입장권을 아는 한집"이 답할 때만 싣는다(세라 1.14.0 검증 P1): 시작 BAT·창 BAT·부팅 창이 모두 이 길을 지난다.
  // 안 켜졌거나, 같은 포트에 다른 프로그램이 있거나, 확인을 모르는 옛 판이면 아무 창도 안 연다(입장권 0회).
  const upEnd = Date.now() + upWaitMs;
  for (;;) {
    port = portOf(local); if (await up(port, local)) break;
    if (Date.now() >= upEnd) { out('한집이 아직 안 켜졌어요. 잠시 뒤 다시 열어 주세요.'); return 1; }
    await new Promise(r => setTimeout(r, 400));
  }
  // 0.29: 일회용 입장권을 주소에 붙여 연다(입장권은 내 계정만 읽는 파일에 있음). 주소는 숫자·영문뿐이라 그대로 넘겨도 안전.
  const url = openUrl(local, port);
  if (posix) {
    for (const cmd of [process.platform === 'darwin' ? 'open' : 'xdg-open']) { try { spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref(); } catch { /* 창 못 엶 */ } }
    out('한집 창을 열었어요.'); return 0;
  }
  // 창을 띄울 브라우저는 고르게 하지 않는다("아예 없어도 되지 않나? 자동 선택되게"): 엣지 → 크롬 → 웨일 앱 창, 다 없으면 윈도 기본 브라우저.
  const edge = ['edge', 'chrome', 'whale'].map(n => findBrowser(n, { 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ...env }, exists)).find(Boolean) || '';
  try {
    if (edge) spawn(edge, [`--app=${url}`, '--window-size=1320,860'], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    else run(path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), ['/c', 'start', '""', url], { windowsHide: true, stdio: 'ignore' });
  } catch { /* 창 못 엶 */ }
  out('한집 창을 열었어요.'); return 0;
}
function seen(port) {
  return new Promise(resolve => {
    const req = require('node:http').get({ host: '127.0.0.1', port, path: '/api/window-seen', headers: { host: `127.0.0.1:${port}` }, timeout: 1500 }, res => {
      let b = ''; res.on('data', c => { b += c; }); res.on('end', () => { try { resolve(!!JSON.parse(b).seen); } catch { resolve(false); } });
    });
    req.on('error', () => resolve(false)); req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

// 맥·리눅스(실험판)에서 직접 부를 때만 posix 길(끝내기 신호·open/xdg-open)을 쓴다
if (require.main === module) Promise.resolve(main(undefined, { posix: process.platform !== 'win32' })).then(code => { process.exitCode = code; });
module.exports = { main, openWindow, printUrl, isHanjip, seen, isHanjipCommand, splitWinArgs };
