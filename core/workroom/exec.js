'use strict';
const { redactSecrets } = require('../../shared/secret-guard.js');
// 공동 작업실 2단계: 멤버가 작업실 안에서 명령을 돌리고(설치·실행·시험), 사람은 옆 창에서 보고·멈추고·결과를 본다.
// 실행은 멤버마다 따로 둔 작업실 사용자(hj-<이름>, sudo 없음)로, 자기 집(/home/hj-<이름>/work) 또는 읽기 전용 원본(/mnt/work/…) 안에서만.
// 명령마다 새 세션(setsid)으로 띄워 '그 묶음 전체'를 멈추기·잇기·끄기 할 수 있게 한다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const room = require('./room.js');

const LIVE = new Set(['running', 'paused', 'queued']);
const QUEUE_MAX_MS = 6 * 3600e3;
// GPU 줄 차례(순서): 사람(방장만 앞으로 당김) → 공개 직전 → 제작 중 → 시험 렌더 → 밤 실험
const GPU_PRIO = { person: 0, publish: 1, production: 2, test: 3, night: 4 };
function gpuOpts(g) {
  const o = g === true ? {} : g;
  if (!o || typeof o !== 'object') return null;
  const name = o.priority === undefined ? 'test' : String(o.priority);
  if (!Object.hasOwn(GPU_PRIO, name) || name === 'person') return null; // 'constructor' 같은 이름도 거절(교차 검토) // 사람 차례는 방장 버튼으로만
  const vramGB = o.vramGB === undefined ? 4 : Number(o.vramGB);
  if (!Number.isFinite(vramGB) || vramGB < 0 || vramGB > 256) return null;
  return { name, prio: GPU_PRIO[name], vramMB: Math.round(vramGB * 1024), cpuOk: o.cpuOk === true, cpuAfterMs: 10 * 60e3 };
}
const KEEP = 256 * 1024;          // 화면에 들고 있는 출력(뒤쪽 256KB)
const FILE_MAX = 8 * 1024 * 1024; // 파일로 남기는 출력 상한
const CWD_OK = /^\/(home\/hj-[a-z0-9._-]+\/work|mnt\/work)(\/[A-Za-z0-9._-]+)*$/;
// 칸 이름: 영문·숫자는 그대로, 한글 이름은 겹치지 않게 짧은 지문(디아 → m-xxxxxx)
// 이름 → 작업실 안 이름. 서로 다른 이름은 절대 같은 이름이 되지 않게(교차 검토: Demo와 demo, Demo-App과 Demo App):
// 이미 그 모양(소문자·숫자·-, 23자까지, m-로 시작 안 함)이면 그대로, 아니면 m-<sha256 12자>(대소문자·띄어쓰기·한글·점이 다르면 다른 값).
const slug = s => { const raw = String(s ?? ''); return /^[a-z0-9][a-z0-9-]{0,22}$/.test(raw) && !raw.startsWith('m-') ? raw : 'm-' + crypto.createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 12); };
// 멤버마다 작업실 안 리눅스 사용자를 따로 둔다(hj-<이름>, 집 폴더 700) — 남의 칸은 파일 권한으로 안 보인다(설계 '식구 칸끼리 안 보이게').
const memberUser = name => 'hj-' + slug(name).slice(0, 24);
const memberDir = name => `/home/${memberUser(name)}/work`;
const ensureUserArgs = name => ['-d', room.NAME, '-u', 'root', '-e', 'bash', '-c', 'u="$1"; id -u "$u" >/dev/null 2>&1 || useradd -m -s /bin/bash "$u"; gpasswd -d "$u" sudo >/dev/null 2>&1 || true; chmod 700 "/home/$u"; mkdir -p "/home/$u/work"; chown "$u:$u" "/home/$u/work"', 'hanjip-user', memberUser(name)];

// 작업실 안에서 도는 감싸개: $1=폴더 $2=명령. 새 세션의 첫 줄에 묶음 번호를 알려 준다.
const WRAP = 'mkdir -p -- "$1" && cd -- "$1" && exec setsid --wait bash -c \'echo "__HJPG $$"; eval "$1"\' hanjip-cmd "$2"';
const runArgs = (cwd, command, user = room.USER) => ['-d', room.NAME, '-u', user, '-e', 'bash', '-c', WRAP, 'hanjip-run', cwd, command];
const signalArgs = (sig, pg) => ['-d', room.NAME, '-u', 'root', '-e', 'kill', `-${sig}`, '--', `-${pg}`];

function createExec({ local, slots = () => 2, isReady = () => true, isStopped = () => false, freeRamGB = () => Infinity, liveCheck = async () => ({ ok: true }), log = () => {}, spawnFn = spawn, execFn = execFile, now = Date.now, platform = process.platform } = {}) {
  const dir = path.join(local, 'workroom', 'runs');
  const runs = new Map(), users = new Set();
  // 비상정지(카운슬 12-19 세라 P1): 한집 비상정지가 걸려 있으면 작업실도 새 실행·칸 일·다시 이어 가기를 받지 않는다(도는 것은 /api/stop이 stopAll로 끔)
  const halted = () => { try { return isStopped() === true; } catch { return true; } };
  let locked = false, ops = 0; // 지우기 중엔 새 실행 잠금(교차 검토) · ops = 지금 도는 작업 칸 일(칸 만들기·보기·합치기)
  // 작업 칸 일도 실행과 같은 문을 지난다(교차 검토): 잠겼으면 거절 → 살아 있는 울타리 확인 → 도는 동안 지우기 잠금이 기다림
  async function guard(fn) {
    if (platform !== 'win32') return { ok: false, error: 'WORKROOM_PLATFORM' };
    if (locked) return { ok: false, error: 'WORKROOM_BUSY' };
    if (halted()) return { ok: false, error: 'WORKROOM_STOPPED' };
    if (!isReady()) return { ok: false, error: 'WORKROOM_NOT_READY' };
    ops++;
    try {
      let lc; try { lc = await liveCheck(); } catch { lc = { ok: false }; }
      if (!lc?.ok) return { ok: false, error: 'WORKROOM_FENCE' };
      if (locked) return { ok: false, error: 'WORKROOM_BUSY' };
      if (halted()) return { ok: false, error: 'WORKROOM_STOPPED' }; // 울타리 확인 도중 비상정지를 눌렀으면 여기서 멈춤(세라)
      return await fn();
    } finally { ops--; }
  }
  const ensureUser = name => new Promise(resolve => { try { execFn('wsl.exe', ensureUserArgs(name), { timeout: 60e3, windowsHide: true }, err => { if (!err) users.add(memberUser(name)); resolve(!err); }); } catch { resolve(false); } });
  const wsl = args => new Promise(resolve => { try { execFn('wsl.exe', args, { timeout: 30e3, windowsHide: true }, err => resolve(err ? (typeof err.code === 'number' ? err.code : 1) : 0)); } catch { resolve(1); } });
  const BEGIN = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/, END = /-----END (?:[A-Z]+ )?PRIVATE KEY-----/;
  const safeLine = (r, line) => {
    if (r.keyOpen) { const m = END.exec(line); if (!m) return ''; r.keyOpen = false; return redactSecrets(line.slice(m.index + m[0].length)); }
    const b = line.search(BEGIN);
    if (b >= 0 && !END.test(line.slice(b))) { r.keyOpen = true; return redactSecrets(line.slice(0, b)) + '[가림:private-key]\n'; }
    return redactSecrets(line);
  };
  const emit = (r, line) => { const t = safeLine(r, line); if (!t) return; r.out = (r.out + t).slice(-KEEP); if (r.bytes <= FILE_MAX) { try { fs.appendFileSync(r.file, t); } catch { /* 파일은 덤 */ } } };
  // 아직 줄이 안 끝난 끝부분: 가려서 보이되, 잘려 들어오는 중인 긴 토큰은 숨김
  const liveOut = r => r.out + (r.keyOpen || !r.pend ? '' : redactSecrets(r.pend).replace(/[A-Za-z0-9_\-+/=.]{8,}$/, '…'));
  const view = (r, withOut = false) => ({ id: r.id, member: r.member, command: r.command, cwd: r.cwd, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt || null, exit: r.exit ?? null, bytes: r.bytes, ...(r.gpu ? { gpu: { priority: r.gpu.name, vramGB: r.gpu.vramMB / 1024, cpuOk: r.gpu.cpuOk, cpu: !!r.cpuFallback }, wait: r.status === 'queued' ? { pos: queuePos(r.id), why: r.waitWhy || 'turn' } : null } : {}), ...(withOut ? { out: liveOut(r) } : { tail: liveOut(r).slice(-600) }) });
  const running = () => [...runs.values()].filter(r => r.status === 'running' || r.status === 'paused');

  // ---------- GPU 줄(5단계) ----------
  let seq = 0, pumping = false, retry = null;
  const queued = () => [...runs.values()].filter(r => r.status === 'queued').sort((a, b) => a.gpu.prio - b.gpu.prio || a.seq - b.seq);
  const queuePos = id => queued().findIndex(r => r.id === id) + 1;
  async function pump() {
    if (pumping) return; pumping = true;
    try {
      for (;;) {
        const q = queued(); if (!q.length || locked || halted()) break;
        const r = q[0];
        if (now() - Date.parse(r.startedAt) > QUEUE_MAX_MS) { r.fail('GPU 줄에서 6시간을 기다려도 차례가 안 와서 그만뒀어요.\n'); continue; }
        // CPU로 대신 도는 일은 GPU를 안 씀(지니 #6491)
        const gpuBusy = () => running().some(x => x.gpu && !x.cpuFallback);
        if (gpuBusy()) { r.waitWhy = 'gpu-busy'; break; }        // 무거운 GPU 일은 하나씩
        if (running().length >= (Number(slots()) || 1)) { r.waitWhy = 'slots'; break; }
        const st = await stats({ fresh: true }); // 앞 일이 막 끝났으면 옛 VRAM 숫자를 쓰지 않게(지니 #6491)
        // GPU를 묻는 사이 바뀐 것을 다시 본다(교차 검토): 꺼졌나·잠겼나·아직 맨 앞인가·GPU·칸이 비었나
        if (r.status !== 'queued' || locked || halted() || queued()[0] !== r) continue;
        if (gpuBusy()) { r.waitWhy = 'gpu-busy'; break; }
        if (running().length >= (Number(slots()) || 1)) { r.waitWhy = 'slots'; break; }
        let real = r.realCmd;
        if (!st.gpu && st.gpuUnknown) { r.waitWhy = 'vram'; break; } // GPU는 있는데 메모리 숫자를 모르면 기다림
        if (!st.gpu) {
          if (!r.gpu.cpuOk) { r.fail('이 PC에서 GPU를 찾지 못했어요(nvidia-smi 없음). CPU로 돌려도 되면 cpu_ok를 켜고 다시 부탁해 주세요.\n'); continue; }
          r.cpuFallback = true;
        } else if (st.gpu.totalMB - st.gpu.usedMB < r.gpu.vramMB) {
          // 다른 프로그램(ComfyUI 등)이 VRAM을 쓰는 중 — 기다린다. cpu_ok면 오래 기다린 뒤 CPU로.
          if (r.gpu.cpuOk && now() - Date.parse(r.startedAt) > r.gpu.cpuAfterMs) r.cpuFallback = true;
          else { r.waitWhy = 'vram'; r.vramFree = st.gpu.totalMB - st.gpu.usedMB; break; }
        }
        r.waitWhy = null;
        if (r.cpuFallback) real = 'export CUDA_VISIBLE_DEVICES=; echo "[한집] GPU를 못 써서 CPU로 돌려요 — 많이 느릴 수 있어요"; ' + real;
        await r.launch(real);
      }
    } finally {
      pumping = false;
      clearTimeout(retry);
      if (queued().length) { retry = setTimeout(pump, 15e3); retry.unref?.(); }
    }
  }
  // 방장이 줄 맨 앞으로(사람 차례)
  function bump(id) { const r = runs.get(id); if (!r || r.status !== 'queued') return { ok: false, error: 'WORKROOM_RUN_NONE' }; r.gpu.prio = 0; r.gpu.name = 'person'; r.seq = -(++seq); pump(); return { ok: true }; }

  function run({ member, command, cwd, timeoutS = 1800, gpu = null } = {}) {
    if (platform !== 'win32') return { ok: false, error: 'WORKROOM_PLATFORM' };
    if (locked) return { ok: false, error: 'WORKROOM_BUSY' };
    if (halted()) return { ok: false, error: 'WORKROOM_STOPPED' };
    if (!isReady()) return { ok: false, error: 'WORKROOM_NOT_READY' };
    const cmd = String(command || '').trim();
    if (!cmd || cmd.length > 4000 || /[\0]/.test(cmd)) return { ok: false, error: 'WORKROOM_CMD' };
    const where = cwd ? String(cwd) : memberDir(member);
    if (!CWD_OK.test(where) || where.split('/').includes('..')) return { ok: false, error: 'WORKROOM_CWD' };
    // 내 집(/home/hj-나) 아래나 읽기 전용 원본(/mnt/work)만 — 남의 칸에서 돌리지 않는다
    if (!(where === memberDir(member) || where.startsWith(memberDir(member) + '/') || where.startsWith('/mnt/work'))) return { ok: false, error: 'WORKROOM_CWD' };
    const g = gpu ? gpuOpts(gpu) : null;
    if (gpu && !g) return { ok: false, error: 'WORKROOM_GPU_ARGS' };
    const n = Number(slots()) || 1;
    // 여유 RAM이 2GB 밑이면 새 일반 실행은 시작하지 않는다(세라 12-19 종합 평가: canStart가 실행 경로에 안 걸려 있었음). GPU 일은 원래 줄을 선다.
    if (!g && Number(freeRamGB()) < 2) return { ok: false, error: 'WORKROOM_LOW_RAM' };
    if (!g && running().length >= n) return { ok: false, error: 'WORKROOM_SLOTS', running: running().filter(r => r.member === String(member || '?').slice(0, 40)).map(r => view(r)) }; // 남의 명령은 안 보여 줌
    const id = 'run-' + crypto.randomBytes(5).toString('hex');
    fs.mkdirSync(dir, { recursive: true });
    const r = { id, member: String(member || '?').slice(0, 40), command: redactSecrets(cmd), cwd: where, status: g ? 'queued' : 'running', startedAt: new Date(now()).toISOString(), out: '', bytes: 0, pg: 0, file: path.join(dir, id + '.log'), waiters: [], seq: ++seq, gpu: g, timeoutS };
    runs.set(id, r);
    const user = memberUser(member);
    const start = (real = cmd) => {
    r.status = 'running';
    let child;
    try { child = spawnFn('wsl.exe', runArgs(where, real, user), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch { r.status = 'failed'; r.exit = -1; for (const w of r.waiters.splice(0)) w(); pump(); return; }
    r.child = child;
    const add = chunk => {
      let s = chunk.toString('utf8');
      if (!r.pg && !r.noPg) { // 첫 줄의 묶음 번호(__HJPG)는 화면에 안 보임
        r.head = (r.head || '') + s; const m = /^__HJPG (\d+)\r?\n/.exec(r.head);
        if (m) { r.pg = Number(m[1]); s = r.head.slice(m[0].length); r.head = ''; }
        else if (r.head.length < 64 && !r.head.includes('\n')) return;
        else { s = r.head; r.head = ''; r.noPg = true; }
      }
      r.bytes += Buffer.byteLength(s);
      // 비밀값은 줄 단위로 가린 뒤에만 화면·파일에 남긴다(교차 검토: 조각 경계·여러 줄 비밀키 본문)
      r.pend = (r.pend || '') + s;
      for (let i; (i = r.pend.indexOf('\n')) >= 0 || r.pend.length > 65536;) { const line = i >= 0 ? r.pend.slice(0, i + 1) : r.pend; r.pend = i >= 0 ? r.pend.slice(i + 1) : ''; emit(r, line); }
    };
    child.stdout.setEncoding?.('utf8'); child.stderr.setEncoding?.('utf8');   // 조각 경계에 걸린 한글이 깨지지 않게(#106). 두 길은 따로 이어 읽는다
    child.stdout.on('data', add); child.stderr.on('data', add);
    const limit = Math.min(Math.max(Number(timeoutS) || 1800, 5), 6 * 3600);
    r.timer = setTimeout(() => { r.timedOut = true; stop(id); }, limit * 1000); r.timer.unref?.();
    child.on('close', code => {
      clearTimeout(r.timer);
      if (r.pend) { emit(r, r.pend); r.pend = ''; }
      r.exit = typeof code === 'number' ? code : null;
      r.status = r.stopped ? 'stopped' : r.timedOut ? 'timeout' : code === 0 ? 'done' : 'failed';
      r.endedAt = new Date(now()).toISOString();
      for (const w of r.waiters.splice(0)) w();
      log(`작업실 ${r.member}: ${r.status} (${r.command.slice(0, 60)})`);
      pump();
    });
    child.on('error', () => { r.status = 'failed'; r.exit = -1; for (const w of r.waiters.splice(0)) w(); pump(); });
    };
    const fail = msg => { r.status = 'failed'; r.exit = -1; r.out = msg; r.endedAt = new Date(now()).toISOString(); for (const w of r.waiters.splice(0)) w(); pump(); };
    // 띄우기 전에: 살아 있는 울타리 확인(교차 검토) → 그 멤버의 리눅스 사용자(없으면 한 번 만듦) → 그사이 잠겼는지 다시 봄
    r.launch = async (real = cmd) => {
      r.status = 'running'; // 띄우는 중에도 칸을 차지(줄 펌프가 두 번 띄우지 않게)
      let lc; try { lc = await liveCheck(); } catch { lc = { ok: false }; }
      if (!lc?.ok) return fail('작업실 울타리 확인에 실패해서 실행하지 않았어요. 방장 화면에서 [울타리 다시 확인]을 눌러 주세요.\n');
      if (!users.has(user) && !(await ensureUser(member))) return fail('작업실에 멤버 사용자를 만들지 못했어요.\n');
      if (locked) return fail('작업실을 정리하는 중이라 실행하지 않았어요.\n');
      if (halted()) return fail('비상정지 중이라 실행하지 않았어요.\n');
      start(real);
    };
    r.fail = fail; r.realCmd = cmd;
    // GPU 무거운 일은 줄로(5단계): 한 번에 하나, 순서는 사람 → 공개 직전 → 제작 → 시험 렌더 → 밤 실험
    if (g) { pump(); return { ok: true, id, cwd: where, queued: queuePos(id) }; }
    r.launch();
    return { ok: true, id, cwd: where };
  }

  // 끝날 때까지(또는 최대 seconds초) 기다렸다 지금 상태와 출력을 돌려준다
  function wait(id, seconds = 20) {
    const r = runs.get(id); if (!r) return Promise.resolve({ ok: false, error: 'WORKROOM_RUN_NONE' });
    if (!LIVE.has(r.status)) return Promise.resolve({ ok: true, ...view(r, true) });
    return new Promise(resolve => {
      const t = setTimeout(done, Math.min(Math.max(Number(seconds) || 0, 0), 25) * 1000);
      function done() { clearTimeout(t); const i = r.waiters.indexOf(done); if (i >= 0) r.waiters.splice(i, 1); resolve({ ok: true, ...view(r, true) }); }
      r.waiters.push(done);
    });
  }

  async function signal(id, sig) {
    const r = runs.get(id); if (!r) return { ok: false, error: 'WORKROOM_RUN_NONE' };
    if (r.status !== 'running' && r.status !== 'paused') return { ok: false, error: 'WORKROOM_RUN_ENDED' };
    if (!r.pg) return { ok: false, error: 'WORKROOM_RUN_STARTING' };
    const code = await wsl(signalArgs(sig, r.pg));
    return code === 0 ? { ok: true } : { ok: false, error: 'WORKROOM_SIGNAL' };
  }
  async function stop(id) {
    const r = runs.get(id); if (!r) return { ok: false, error: 'WORKROOM_RUN_NONE' };
    if (r.status === 'queued') { r.status = 'stopped'; r.endedAt = new Date(now()).toISOString(); for (const w of r.waiters.splice(0)) w(); pump(); return { ok: true }; }
    r.stopped = !r.timedOut;
    if (r.status === 'paused') await signal(id, 'CONT');
    const a = await signal(id, 'TERM');
    setTimeout(() => { if (r.status === 'running' || r.status === 'paused') { signal(id, 'KILL'); try { r.child?.kill(); } catch { /* 이미 끝남 */ } } }, 5000).unref?.();
    return a.ok || r.status !== 'running' ? { ok: true } : a;
  }
  async function pause(id) { const a = await signal(id, 'STOP'); if (a.ok) runs.get(id).status = 'paused'; return a; }
  async function resume(id) { if (halted()) return { ok: false, error: 'WORKROOM_STOPPED' }; const a = await signal(id, 'CONT'); if (a.ok) runs.get(id).status = 'running'; return a; }
  async function stopAll() { for (const r of [...runs.values()].filter(x => x.status === 'queued')) await stop(r.id); for (const r of running()) await stop(r.id); }
  // 지우기 전: 새 실행을 잠그고 → 전부 끄고 → 정말 다 끝났는지 기다린다. 못 끄면 잠금을 풀고 실패.
  async function quiesce({ waitMs = 12000, step = 250 } = {}) {
    locked = true; users.clear(); // 작업실이 지워지면 만들어 둔 멤버 사용자도 없어짐 — 다음에 다시 만들게
    await stopAll();
    for (let t = 0; (running().length || ops) && t < waitMs; t += step) await new Promise(r => setTimeout(r, step));
    if (running().length || ops) { locked = false; return { ok: false, error: 'WORKROOM_STOP', left: running().length + ops }; }
    return { ok: true };
  }
  const unlock = () => { locked = false; };

  // 작업실 자원(옆 창 머리줄): 메모리·부하·디스크, GPU는 윈도 쪽 nvidia-smi. 실패하면 빈 값.
  const STATS = "awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}END{print \"mem\",t,a}' /proc/meminfo; awk '{print \"load\",$1}' /proc/loadavg; echo cpu $(nproc); df -Pk /home | awk 'NR==2{print \"disk\",$2,$4}'";
  const capture = (file, args) => new Promise(resolve => { try { execFn(file, args, { timeout: 15e3, windowsHide: true, encoding: 'utf8' }, (err, out) => resolve(err ? '' : String(out || ''))); } catch { resolve(''); } });
  let statCache = null, statAt = 0;
  async function stats({ fresh = false } = {}) {
    if (!fresh && statCache && now() - statAt < 4000) return statCache;
    const [a, g] = await Promise.all([capture('wsl.exe', ['-d', room.NAME, '-e', 'bash', '-c', STATS]), capture('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'])]);
    const o = {};
    for (const l of a.split(/\r?\n/)) { const [k, x, y] = l.trim().split(/\s+/); if (k === 'mem') { o.memTotalMB = Math.round(x / 1024); o.memFreeMB = Math.round(y / 1024); } else if (k === 'load') o.load = Number(x); else if (k === 'cpu') o.cpus = Number(x); else if (k === 'disk') { o.diskTotalGB = Math.round(x / 1048576); o.diskFreeGB = Math.round(y / 1048576); } }
    const gl = g.split(/\r?\n/).find(l => l.trim()); if (gl) { const [u, m, t] = gl.split(',').map(x => Number(x.trim())); if (Number.isFinite(t) && Number.isFinite(m)) o.gpu = { util: Number.isFinite(u) ? u : null, usedMB: m, totalMB: t }; else o.gpuUnknown = true; } // [N/A]면 '모름'(교차 검토)
    statCache = o; statAt = now(); return o;
  }
  // 도는 일·멈춘 일·줄 선 일은 항상, 끝난 일은 최근 것부터 채워 50개까지(교차 검토: 줄이 길면 도는 일이 목록에서 사라짐)
  const list = () => { const by = (a, b) => (a.startedAt < b.startedAt ? 1 : -1); const all = [...runs.values()]; const live = all.filter(r => LIVE.has(r.status)).sort(by); return [...live, ...all.filter(r => !LIVE.has(r.status)).sort(by).slice(0, Math.max(0, 50 - live.length))].map(r => view(r)); };
  const read = id => { const r = runs.get(id); return r ? { ok: true, ...view(r, true) } : { ok: false, error: 'WORKROOM_RUN_NONE' }; };
  return { ensureUser, stats, run, wait, stop, pause, resume, bump, queue: () => queued().map(r => view(r)), stopAll, quiesce, unlock, guard, locked: () => locked, list, read, running: () => running().map(r => view(r)) };
}

module.exports = { slug, memberUser, ensureUserArgs, createExec, runArgs, signalArgs, memberDir, CWD_OK, WRAP, GPU_PRIO, gpuOpts };
