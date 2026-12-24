'use strict';
// 공동 작업실 실행 층: 받기 → 지문 → 만들기 → 울타리 → 다시 켜기 → 확인, 백업, 지우기.
// 명령은 room.js가 만들고 여기서는 순서·기록만. 한 번에 하나(busy). 실패하면 멈추고 이유를 남긴다(자동으로 지우지 않음).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { execFile } = require('node:child_process');
const room = require('./room.js');
const { diagnose, decodeWsl, parseWslList, NO_DISTRO } = require('./diagnose.js');
const { recommend } = require('./recommend.js');
const IMAGE = require('../../config/workroom.json').image;

// 윈도 PC 자신의 공인 IPv4(집·회사 안쪽 주소는 울타리가 이미 통째로 막음)
const LAN_RE = /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;
function publicIps(nets = os.networkInterfaces()) {
  const out = [];
  for (const list of Object.values(nets || {})) for (const n of list || []) if (n && !n.internal && (n.family === 'IPv4' || n.family === 4) && !LAN_RE.test(String(n.address))) out.push(String(n.address));
  return out;
}
function createWorkroom({ local, io = fs, exec = execFile, fetch = globalThis.fetch, platform = process.platform, log = () => {}, image = IMAGE, now = Date.now, hostIps = () => publicIps() } = {}) {
  const base = path.join(local, 'workroom');
  const paths = { base, disk: path.join(base, 'disk'), cache: path.join(base, 'cache'), backups: path.join(base, 'backups'), state: path.join(base, 'state.json'), pc: path.join(base, 'pc.json') };
  let busy = null, steps = [], lastError = null;

  const wsl = (args, { timeout = 10 * 60e3 } = {}) => new Promise(resolve => {
    try {
      exec('wsl.exe', args, { timeout, windowsHide: true, encoding: 'buffer', maxBuffer: 8 << 20 }, (err, out, er) => {
        const code = err ? (err.code === 'ENOENT' ? 'ENOENT' : (typeof err.code === 'number' ? err.code : 1)) : 0;
        resolve({ code, out: decodeWsl(out), err: decodeWsl(er) });
      });
    } catch { resolve({ code: 'ENOENT', out: '', err: '' }); }
  });
  const readState = () => { try { return JSON.parse(io.readFileSync(paths.state, 'utf8')); } catch { return null; } };
  // 저장이 실패하면 이 실행 동안은 '준비 끝'으로 보지 않는다(교차 검토: 옛 ready=true가 파일에 남는 길을 막음)
  let saveBroken = false;
  const writeState = s => { try { io.mkdirSync(base, { recursive: true }); io.writeFileSync(paths.state, JSON.stringify(s, null, 1)); if (s?.ready) saveBroken = false; return true; } catch { saveBroken = true; return false; } };
  const step = (id, status, extra = {}) => { const s = steps.find(x => x.id === id); if (s) Object.assign(s, { status, ...extra }); else steps.push({ id, status, ...extra }); log(`작업실 ${id}: ${status}`); };
  // 배포판이 하나도 없으면 wsl -l -v가 0이 아닌 코드로 "설치된 배포판이 없어요"를 낸다(방장 PC 12-18) — 그건 '빈 목록'으로 읽는다
  const list = async () => {
    const r = await wsl(['-l', '-v']);
    if (r.code === 0) return { listOk: true, distros: parseWslList(r.out) };
    if (NO_DISTRO.test(r.out + '\n' + r.err)) return { listOk: true, distros: [] };
    return { listOk: false, distros: [] };
  };

  async function status() {
    let pc = null; try { pc = await diagnose({ platform }); io.mkdirSync(base, { recursive: true }); io.writeFileSync(paths.pc, JSON.stringify(pc, null, 1)); } catch { /* 진단 실패해도 상태는 */ }
    const installRoot = platform === 'win32' ? path.win32.parse(path.win32.resolve(paths.disk)).root : null;
    return { pc, rec: pc ? recommend(pc, { installRoot }) : null, state: readState(), busy, steps, lastError, image: { name: image.name, bytes: image.bytes }, backups: listBackups() };
  }

  async function sha256File(f) {
    return new Promise((resolve, reject) => { const h = crypto.createHash('sha256'); io.createReadStream(f).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject); });
  }

  async function fetchImage() {
    io.mkdirSync(paths.cache, { recursive: true });
    const file = path.join(paths.cache, path.basename(new URL(image.url).pathname));
    if (io.existsSync(file) && await sha256File(file) === image.sha256) return file;
    const tmp = file + '.part';
    const res = await fetch(image.url);
    if (!res.ok || !res.body) throw Object.assign(new Error('DOWNLOAD'), { code: 'DOWNLOAD' });
    const h = crypto.createHash('sha256'), w = io.createWriteStream(tmp); let got = 0, werr = null;
    w.on('error', e => { werr = e; }); // 디스크가 꽉 차도 한집이 죽지 않게(교차 검토)
    const fail = () => Object.assign(new Error('DISK'), { code: werr && werr.code === 'ENOSPC' ? 'DISK' : 'DOWNLOAD' });
    try {
      for await (const chunk of res.body) {
        if (werr) throw fail();
        h.update(chunk); got += chunk.length;
        if (!w.write(chunk)) await new Promise(r => { const done = () => { w.off('drain', done); w.off('error', done); r(); }; w.once('drain', done); w.once('error', done); });
        step('download', 'running', { got, total: image.bytes });
      }
      if (werr) throw fail();
      await new Promise((r, j) => w.end(e => e || werr ? j(e || werr) : r()));
    } catch (e) { try { w.destroy(); } catch { /* 이미 닫힘 */ } throw e.code === 'DISK' || e.code === 'DOWNLOAD' ? e : Object.assign(new Error('DOWNLOAD'), { code: e.code === 'ENOSPC' || werr?.code === 'ENOSPC' ? 'DISK' : 'DOWNLOAD' }); }
    if (h.digest('hex') !== image.sha256) { try { io.renameSync(tmp, tmp + '.bad'); } catch { /* 남겨 둠 */ } throw Object.assign(new Error('SHA'), { code: 'SHA' }); }
    io.renameSync(tmp, file); return file;
  }

  async function verify(allowMounts = (readState()?.mounts || [])) {
    const u = await wsl(room.userArgs(room.userVerifyScript()), { timeout: 150e3 });
    const r = await wsl(room.rootArgs(room.rootVerifyScript()), { timeout: 60e3 });
    const v = room.parseVerify(u.out, r.out, { allowMounts });
    // 실패하면 무엇이 돌아왔는지 이 PC 안 상태 파일에 남긴다(12-18 방장 PC: 결과가 하나도 안 와서 원인을 못 봄)
    const tail = x => String(x || '').slice(-600);
    const debug = { user: { code: u.code, out: tail(u.out), err: tail(u.err) }, root: { code: r.code, out: tail(r.out), err: tail(r.err) } };
    if (u.code !== 0 || r.code !== 0) return { ok: false, debug, failed: [...new Set([...v.failed, u.code !== 0 ? 'run-user' : null, r.code !== 0 ? 'run-root' : null].filter(Boolean))] }; // 명령이 실패하면 출력이 좋아도 실패(세라)
    return v.ok ? v : { ...v, debug };
  }

  async function create() {
    if (busy) return { ok: false, error: 'WORKROOM_BUSY' };
    if (platform !== 'win32') return { ok: false, error: 'WORKROOM_PLATFORM' };
    busy = 'create'; steps = []; lastError = null;
    const fin = r => { lastError = r.ok ? null : r.error; return r; };
    const ig = importGuard('create', '만들기'); const undoImport = ig.undo;
    try {
      step('check', 'running');
      const l = await list(); const can = room.canCreate(l);
      if (!can.ok) { step('check', 'failed', { why: can.why }); return fin({ ok: false, error: can.why === 'exists' ? 'WORKROOM_EXISTS' : 'WORKROOM_LIST' }); }
      step('check', 'done');
      step('download', 'running'); const img = await fetchImage(); step('download', 'done');
      const id = 'room-' + crypto.randomBytes(6).toString('hex');
      // 상태(표식 번호)를 먼저 저장하고, 표식이 박히기 전에 실패하면 방금 들인 것만 해제한다(카운슬 P1: 이름만 남고 '한집 것 아님'이라 다시 만들기·지우기 둘 다 막히던 막다른 길)
      if (!writeState({ id, installDir: paths.disk, createdAt: new Date(now()).toISOString(), ready: false, failed: ['creating'] })) return fin({ ok: false, error: 'WORKROOM_STATE' });
      io.mkdirSync(paths.disk, { recursive: true });
      step('import', 'running'); const imp = await wsl(room.importArgs(paths.disk, img), { timeout: 20 * 60e3 });
      if (imp.code !== 0) { step('import', 'failed'); ig.set(true); await undoImport('들이기 실패'); return fin({ ok: false, error: 'WORKROOM_IMPORT', detail: (imp.err || imp.out).slice(0, 300) }); }
      ig.set(true); step('import', 'done');
      step('fence', 'running'); const init = await wsl(room.rootArgs(room.initScript({ id })), { timeout: 15 * 60e3 });
      if (init.code !== 0) { step('fence', 'failed'); await undoImport('표식·울타리'); return fin({ ok: false, error: 'WORKROOM_FENCE', detail: (init.err || init.out).slice(-300) }); }
      ig.set(false); // 표식이 박힌 우리 작업실 — 여기서부터 실패해도 [울타리 다시 확인]·[지우기]가 된다
      step('fence', 'done');
      step('restart', 'running'); const t = await wsl(room.terminateArgs(), { timeout: 60e3 });
      if (t.code !== 0) { step('restart', 'failed'); return fin({ ok: false, error: 'WORKROOM_FENCE' }); }
      step('restart', 'done');
      await wsl(room.rootArgs(room.refenceScript()), { timeout: 120e3 }); // 켜자마자 네트워크가 늦게 올라와도 규칙이 걸리게(12-18)
      step('verify', 'running'); const v = await verify();
      if (!v.ok) { step('verify', 'failed', { failed: v.failed }); writeState({ ...readState(), ready: false, failed: v.failed, debug: v.debug }); return fin({ ok: false, error: 'WORKROOM_VERIFY', failed: v.failed }); }
      step('verify', 'done');
      if (!writeState({ ...readState(), ready: true, failed: [] })) return fin({ ok: false, error: 'WORKROOM_STATE' }); // 저장 못 하면 성공이라 하지 않음
      return fin({ ok: true });
    } catch (e) { await undoImport('오류').catch(() => {}); const error = { SHA: 'WORKROOM_SHA', DOWNLOAD: 'WORKROOM_DOWNLOAD', DISK: 'WORKROOM_DISK' }[e.code] || 'WORKROOM_ERROR'; const cur = steps.find(x => x.status === 'running'); if (cur) cur.status = 'failed'; return fin({ ok: false, error }); }
    finally { busy = null; }
  }

  // 기본 개발 도구 깔기(세라 카운슬 2회차): 방장이 누를 때만. 도는 동안은 busy라 멤버 실행이 열리지 않는다(readyNow=false).
  async function devtools() {
    if (busy) return { ok: false, error: 'WORKROOM_BUSY' };
    if (platform !== 'win32') return { ok: false, error: 'WORKROOM_PLATFORM' };
    if (readState()?.ready !== true) return { ok: false, error: 'WORKROOM_NOT_READY' };
    busy = 'devtools'; steps = []; lastError = null;
    try {
      step('devtools', 'running');
      const r = await wsl(room.rootArgs(room.devtoolsScript()), { timeout: 30 * 60e3 });
      const v = /__DEV node=(v[0-9.]+) npm=([0-9.]+) py=([0-9.]+)/.exec(String(r.out || ''));
      if (r.code !== 0 || !v) { step('devtools', 'failed'); lastError = 'WORKROOM_DEVTOOLS'; return { ok: false, error: 'WORKROOM_DEVTOOLS', detail: String(r.err || r.out || '').slice(-300) }; }
      step('devtools', 'done');
      const devtools = { node: v[1], npm: v[2], python: v[3], at: new Date(now()).toISOString() };
      if (!writeState({ ...readState(), devtools })) { lastError = 'WORKROOM_STATE'; return { ok: false, error: 'WORKROOM_STATE' }; } // 저장 못 하면 성공이라 하지 않음(세라)
      return { ok: true, ...devtools };
    } catch { const cur = steps.find(x => x.status === 'running'); if (cur) cur.status = 'failed'; lastError = 'WORKROOM_DEVTOOLS'; return { ok: false, error: 'WORKROOM_DEVTOOLS' }; }
    finally { busy = null; }
  }

  // 울타리 다시 확인(작업실은 그대로): 방화벽 스크립트를 새로 쓰고 걸고 → 확인. 한집이 만든 작업실일 때만.
  async function recheck() {
    if (busy) return { ok: false, error: 'WORKROOM_BUSY' };
    const st = readState(); if (!st?.id) return { ok: false, error: 'WORKROOM_NOT_OURS' };
    busy = 'recheck'; steps = []; lastError = null;
    // 시작하자마자 '준비 끝'을 내린다(교차 검토): 방화벽 다시 걸기·표식 확인이 중간에 실패해도 예전 ready=true가 남지 않게
    writeState({ ...st, ready: false, failed: ['rechecking'] });
    try {
      step('check', 'running');
      const m = await wsl(room.rootArgs(`cat ${room.MARK}`), { timeout: 60e3 });
      if (m.code !== 0 || m.out.trim() !== st.id) { step('check', 'failed'); writeState({ ...readState(), ready: false, failed: ['mark'] }); lastError = 'WORKROOM_NOT_OURS'; return { ok: false, error: 'WORKROOM_NOT_OURS' }; }
      step('check', 'done');
      step('fence', 'running'); const f = await wsl(room.rootArgs(room.refenceScript()), { timeout: 120e3 });
      if (f.code !== 0) { step('fence', 'failed'); writeState({ ...readState(), ready: false, failed: ['fw'] }); lastError = 'WORKROOM_FENCE'; return { ok: false, error: 'WORKROOM_FENCE' }; }
      step('fence', 'done');
      step('verify', 'running'); const v = await verify();
      if (!v.ok) { step('verify', 'failed', { failed: v.failed }); writeState({ ...readState(), ready: false, failed: v.failed, debug: v.debug }); lastError = 'WORKROOM_VERIFY'; return { ok: false, error: 'WORKROOM_VERIFY', failed: v.failed }; }
      step('verify', 'done');
      if (!writeState({ ...readState(), ready: true, failed: [] })) { lastError = 'WORKROOM_STATE'; return { ok: false, error: 'WORKROOM_STATE' }; }
      return { ok: true };
    } finally { busy = null; }
  }

  async function checkBackup(file, code) {
    let bytes = 0; try { bytes = io.statSync(file).size; } catch { return { code, bytes: 0, file, tar: { ok: false } }; }
    const fd = io.openSync(file, 'r');
    try {
      const read = async (pos, len) => { const b = Buffer.alloc(len); const n = io.readSync(fd, b, 0, len, pos); return b.subarray(0, n); };
      const readAll = async () => { let n = 0, p = 0; const b = Buffer.alloc(1 << 20); for (;;) { const k = io.readSync(fd, b, 0, b.length, p); if (!k) return n; n += k; p += k; } };
      return { code, bytes, file, tar: await room.scanTar({ read, size: bytes, readAll }) };
    } finally { io.closeSync(fd); }
  }

  // 백업이 되살릴 수 있는 한집 백업인지(tar 안 wsl.conf·방화벽·표식) — 되살리기 전에도, 지우기 전에도 같은 검사(교차 검토)
  async function restorable(full, bytes) {
    const fd = io.openSync(full, 'r'); let got;
    try { got = await room.tarPick({ size: bytes, read: async (pos, len) => { const x = Buffer.alloc(len); const n = io.readSync(fd, x, 0, len, pos); return x.subarray(0, n); } }, ['etc/wsl.conf', 'etc/hanjip-fw.sh', room.MARK.replace(/^\//, '')]); }
    finally { io.closeSync(fd); }
    const mark = String(got[room.MARK.replace(/^\//, '')] || '').trim();
    return { ok: got['etc/wsl.conf'] === room.wslConf() && room.fwKnown(got['etc/hanjip-fw.sh'] || '') && /^room-[0-9a-f]{6,32}$/.test(mark), mark };
  }
  // 6단계 되살리기: 한집이 붙인 백업 목록(새것부터). 이름은 한집이 붙인 모양만.
  const BACKUP_NAME = /^room-\d{4}-\d{2}-\d{2}T[\d-]+Z\.tar$/;
  function listBackups() {
    try { return io.readdirSync(paths.backups).filter(f => BACKUP_NAME.test(f)).map(f => { const st = io.statSync(path.join(paths.backups, f)); return { file: f, bytes: st.size, at: st.mtime.toISOString() }; }).filter(b => b.bytes > 0).sort((a, b) => (a.file < b.file ? 1 : -1)).slice(0, 20); } catch { return []; }
  }
  // 작업실이 없을 때만 되살린다. 순서(교차 검토·지니 #6494):
  //  ① 이름·목록 ② tar 정상 ③ 들이기 전에 tar 안을 읽어 한집 것인지(wsl.conf가 한집 판 그대로·방화벽 스크립트가 아는 판·표식) — 켜는 순간 백업 속 [boot]가 돌기 때문
  //  ④ 새 표식 번호를 상태에 먼저 저장(실패하면 들이지 않음) ⑤ 들이기 ⑥ 표식·wsl.conf·방화벽을 지금 판으로 새로 씀 ⑦ 다시 켜기 → 울타리 → 확인
  //  ⑥까지 실패하면 방금 들인 것만 해제(백업 파일은 그대로). 같은 백업을 다시 되살려도 표식은 늘 새 번호 — 예전 지우기 확인창이 새 작업실을 못 지움.
  // 방금 들인 작업실만 해제하는 손잡이(만들기·되살리기 공통). 등록 이름·실제 설치 경로가 우리 disk 폴더인지 다시 대조한 뒤에만 해제하고, 안 되면 상태를 남김(교차 검토)
  function importGuard(tag, label) {
    let imported = false;
    const clearState = t => { try { io.renameSync(paths.state, paths.state + '.' + t + '-' + now()); } catch { /* 없으면 그만 */ } };
    const undo = async why => {
      if (!imported) return; imported = false;
      const l = await list(); const there = (l.distros || []).some(d => String(d.name).toLowerCase() === room.NAME.toLowerCase());
      if (!there && l.listOk !== false) { clearState(tag + '-failed'); return; }
      const bp = there ? await basePath() : null;
      if (!there || !bp || bp.length !== 1 || !samePath(bp[0], paths.disk)) { log(`작업실 ${label} 멈춤(${why}): 등록된 작업실을 확인하지 못해 해제하지 않음`); writeState({ ...(readState() || {}), ready: false, failed: [tag + '-check'] }); return; }
      const u = await wsl(room.unregisterArgs(), { timeout: 10 * 60e3 });
      if (u.code !== 0) { writeState({ ...(readState() || {}), ready: false, failed: [tag + '-undo'] }); log(`작업실 ${label} 멈춤(${why}): 해제 실패 — 상태를 남김`); return; }
      clearState(tag + '-failed'); log(`작업실 ${label} 멈춤(${why}): 방금 들인 작업실만 해제${tag === 'restore' ? ', 백업은 그대로' : ''}`);
    };
    return { undo, set: v => { imported = v; } };
  }

  async function restore({ file } = {}) {
    if (busy) return { ok: false, error: 'WORKROOM_BUSY' };
    if (platform !== 'win32') return { ok: false, error: 'WORKROOM_PLATFORM' };
    const name = String(file || ''); if (!BACKUP_NAME.test(name) || !listBackups().some(b => b.file === name)) return { ok: false, error: 'WORKROOM_BACKUP_NONE' };
    busy = 'restore'; steps = []; lastError = null;
    const fin = r => { lastError = r.ok ? null : r.error; return r; };
    const ig = importGuard('restore', '되살리기'); const undoImport = ig.undo;
    try {
      step('check', 'running');
      const l = await list(); const can = room.canCreate(l);
      if (!can.ok) { step('check', 'failed', { why: can.why }); return fin({ ok: false, error: can.why === 'exists' ? 'WORKROOM_EXISTS' : 'WORKROOM_LIST' }); }
      const full = path.join(paths.backups, name);
      const b = await checkBackup(full, 0);
      if (!(b.bytes > 0 && b.tar.ok)) { step('check', 'failed'); return fin({ ok: false, error: 'WORKROOM_RESTORE_BAD' }); }
      if (!(await restorable(full, b.bytes)).ok) { step('check', 'failed'); return fin({ ok: false, error: 'WORKROOM_RESTORE_NOT_OURS' }); }
      step('check', 'done');
      const id = 'room-' + crypto.randomBytes(6).toString('hex');
      if (!writeState({ id, installDir: paths.disk, createdAt: new Date(now()).toISOString(), restoredFrom: name, ready: false, failed: ['restoring'] })) return fin({ ok: false, error: 'WORKROOM_STATE' });
      io.mkdirSync(paths.disk, { recursive: true });
      step('import', 'running'); const imp = await wsl(room.importArgs(paths.disk, full), { timeout: 4 * 3600e3 });
      if (imp.code !== 0) { // 등록이 안 됐으면 상태를 치워 다시 시도할 수 있게(지니 #6500·교차 검토), 됐으면 방금 들인 것만 해제
        step('import', 'failed'); ig.set(true); await undoImport('들이기 실패');
        return fin({ ok: false, error: 'WORKROOM_IMPORT', detail: (imp.err || imp.out).slice(0, 300) }); }
      ig.set(true); step('import', 'done');
      step('fence', 'running');
      const re = await wsl(room.rootArgs(room.restoreScript({ id })), { timeout: 120e3 });
      if (re.code !== 0) { step('fence', 'failed'); await undoImport('표식·울타리'); return fin({ ok: false, error: 'WORKROOM_FENCE' }); }
      ig.set(false); // 여기부터는 새 표식이 박힌 우리 작업실 — 실패해도 [울타리 다시 확인]·[지우기]가 된다
      step('fence', 'done');
      step('restart', 'running'); const t = await wsl(room.terminateArgs(), { timeout: 60e3 });
      if (t.code !== 0) { step('restart', 'failed'); writeState({ ...readState(), ready: false, failed: ['fw'] }); return fin({ ok: false, error: 'WORKROOM_FENCE' }); }
      step('restart', 'done');
      await wsl(room.rootArgs(room.refenceScript()), { timeout: 120e3 });
      step('verify', 'running'); const v = await verify([]); // 되살린 직후엔 붙인 프로젝트 폴더가 없음
      if (!v.ok) { step('verify', 'failed', { failed: v.failed }); writeState({ ...readState(), ready: false, failed: v.failed, debug: v.debug }); return fin({ ok: false, error: 'WORKROOM_VERIFY', failed: v.failed }); }
      step('verify', 'done');
      if (!writeState({ ...readState(), ready: true, failed: [], mounts: [] })) return fin({ ok: false, error: 'WORKROOM_STATE' });
      return fin({ ok: true, file: name });
    } catch { const cur = steps.find(x => x.status === 'running'); if (cur) cur.status = 'failed'; await undoImport('오류').catch(() => {}); return fin({ ok: false, error: 'WORKROOM_ERROR' }); }
    finally { busy = null; }
  }

  async function backup() {
    if (busy) return { ok: false, error: 'WORKROOM_BUSY' };
    busy = 'backup'; steps = [];
    try { return await doBackup(); } finally { busy = null; }
  }
  async function doBackup() {
    {
      io.mkdirSync(paths.backups, { recursive: true });
      const file = path.join(paths.backups, `room-${new Date(now()).toISOString().replace(/[:.]/g, '-')}.tar`);
      step('export', 'running'); const r = await wsl(room.exportArgs(file), { timeout: 4 * 3600e3 });
      step('check', 'running'); const b = await checkBackup(file, r.code);
      const ok = b.code === 0 && b.bytes > 0 && b.tar.ok;
      step('check', ok ? 'done' : 'failed');
      if (r.code !== 0) step('export', 'failed'); else step('export', 'done');
      return { ok, file: path.basename(file), bytes: b.bytes, backup: b, error: ok ? undefined : 'WORKROOM_BACKUP' };
    }
  }

  // 실제 설치 경로(윈도 레지스트리 Lxss의 BasePath) — 지우기 직전 대조용
  async function basePath() {
    const ps = `Get-ChildItem 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss' | Get-ItemProperty | Where-Object { $_.DistributionName -eq '${room.NAME}' } | ForEach-Object { $_.BasePath }`;
    return new Promise(resolve => { try { exec('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 30e3, windowsHide: true, encoding: 'buffer' }, (err, out) => resolve(err ? null : decodeWsl(out).trim().split(/\r?\n/).filter(Boolean))); } catch { resolve(null); } });
  }
  const samePath = (a, b) => !!a && !!b && path.win32.resolve(String(a).replace(/^\\\\\?\\/, '')).toLowerCase() === path.win32.resolve(String(b)).toLowerCase();

  // 지금 등록된 Hanjip-Room이 확인창에서 고른 바로 그 작업실인지(id·표식·설치 경로)
  async function sameRoom(id) {
    const st = readState(); const l = await list();
    if (!l.listOk) return { ok: false, error: 'WORKROOM_LIST' };
    if (!st || st.id !== id) return { ok: false, error: 'WORKROOM_NOT_OURS', why: 'id' };
    const m = await wsl(room.rootArgs(`cat ${room.MARK}`), { timeout: 60e3 });
    const markId = m.code === 0 ? m.out.trim() : '';
    const bp = await basePath();
    if (!bp || bp.length !== 1 || !samePath(bp[0], st.installDir)) return { ok: false, error: 'WORKROOM_NOT_OURS', why: 'dir' };
    return { ok: true, st, distros: l.distros, markId };
  }

  // 지우기(교차 검토): 처음부터 끝까지 잠금. 확인창에서 고른 작업실 id를 받고, 백업 뒤 해제 직전에 id·표식·실제 설치 경로를 다시 대조.
  // quiesce/unlock(교차 검토): 대상이 맞는지 먼저 본 뒤에만 → 새 실행 잠금 → 전부 꺼진 것 확인 → 백업. 중간에 멈추면 잠금을 푼다.
  async function remove({ confirm, id, quiesce = async () => ({ ok: true }), unlock = () => {} } = {}) {
    if (confirm !== room.NAME || !id) return { ok: false, error: 'WORKROOM_CONFIRM' };
    if (busy) return { ok: false, error: 'WORKROOM_BUSY' };
    busy = 'remove'; steps = []; let held = false, gone = false;
    try {
      step('check', 'running');
      const a = await sameRoom(id); if (!a.ok) { step('check', 'failed'); return a; }
      const pre = room.canDelete({ distros: a.distros, markId: a.markId, savedId: a.st.id, installDir: a.st.installDir, dataDir: local, backup: { code: 0, bytes: 1, tar: { ok: true }, file: path.join(paths.backups, 'x') } });
      if (!pre.ok) { step('check', 'failed'); return { ok: false, error: 'WORKROOM_NOT_OURS', why: pre.why }; }
      step('check', 'done');
      step('stop', 'running'); const q = await quiesce();
      if (!q?.ok) { step('stop', 'failed'); unlock(); return { ok: false, error: 'WORKROOM_STOP' }; }
      step('stop', 'done'); held = true;
      const b = await doBackup(); if (!b.ok) return { ok: false, error: 'WORKROOM_BACKUP' };
      // 이 백업으로 정말 되살릴 수 있어야 지운다 — 되살리기와 같은 검사(교차 검토)
      step('check', 'running'); const rs = await restorable(path.join(paths.backups, b.file), b.bytes);
      if (!rs.ok || rs.mark !== a.st.id) { step('check', 'failed'); return { ok: false, error: 'WORKROOM_BACKUP', why: 'not-restorable' }; }
      step('check', 'done');
      step('recheck', 'running');
      const z = await sameRoom(id); if (!z.ok) { step('recheck', 'failed'); return z; }
      const can = room.canDelete({ distros: z.distros, markId: z.markId, savedId: z.st.id, installDir: z.st.installDir, dataDir: local, backup: b.backup });
      if (!can.ok) { step('recheck', 'failed'); return { ok: false, error: 'WORKROOM_NOT_OURS', why: can.why }; }
      step('recheck', 'done');
      step('remove', 'running');
      const u = await wsl(room.unregisterArgs(), { timeout: 10 * 60e3 });
      if (u.code !== 0) { step('remove', 'failed'); return { ok: false, error: 'WORKROOM_REMOVE' }; }
      step('remove', 'done');
      try { io.renameSync(paths.state, paths.state + '.removed-' + now()); } catch { /* 없으면 그만 */ }
      gone = true;
      return { ok: true, backup: b.file };
    } finally { busy = null; if (held) unlock(); } // 작업실이 없어지면 ready도 없어서 풀어도 실행 안 됨
  }

  // WSL 켜기: 관리자 확인 창이 뜬다(사람이 "예"). 다시 시작이 필요할 수 있음.
  // -Wait로 끝날 때까지 기다리고 종료 코드를 받는다(12-18 방장 PC: 창이 말없이 닫히고 설치가 안 됨 → 화면이 결과를 말하게).
  function enableWslArgs() { return ['-NoProfile', '-Command', "try { $p = Start-Process -FilePath wsl.exe -ArgumentList '--install','--no-distribution' -Verb RunAs -Wait -PassThru; exit $p.ExitCode } catch { exit 1223 }"]; }
  function enableWsl() {
    if (platform !== 'win32') return Promise.resolve({ ok: false, error: 'WORKROOM_PLATFORM' });
    if (busy) return Promise.resolve({ ok: false, error: 'WORKROOM_BUSY' });
    busy = 'enable';
    return new Promise(resolve => {
      try {
        exec('powershell.exe', enableWslArgs(), { timeout: 30 * 60e3, windowsHide: true }, err => {
          busy = null;
          const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
          if (code === 0) return resolve({ ok: true, restart: true });
          if (code === 1223) return resolve({ ok: false, error: 'WORKROOM_WSL_CANCEL' }); // 관리자 확인에서 "아니요"
          resolve({ ok: false, error: 'WORKROOM_WSL_FAIL', code });
        });
      } catch { busy = null; resolve({ ok: false, error: 'WORKROOM_WSL_FAIL' }); }
    });
  }

  // 3단계: 프로젝트 원본 폴더를 작업실에 읽기 전용으로 붙인다(/mnt/work/<이름>). 이미 붙어 있으면 그대로.
  // 붙인 목록은 상태에 남겨 울타리 확인이 '허용된 연결'로 대조한다(원본·읽기 전용까지).
  async function mount(winPath, name) {
    if (platform !== 'win32') return { ok: false, error: 'WORKROOM_PLATFORM' };
    const plan = room.mountPlan({ winPath, name, realpath: p => io.realpathSync.native ? io.realpathSync.native(p) : io.realpathSync(p) });
    if (!plan.ok) return { ok: false, error: plan.why === 'link' ? 'WORKROOM_MOUNT_LINK' : 'WORKROOM_MOUNT' };
    // 그 자리에 이미 붙어 있으면 실제 원본을 대조한다 — 같은 원본일 때만 그대로, 다르면(같은 이름의 예전 프로젝트) 떼고 새로 붙인다
    const who = await wsl(plan.whoArgs, { timeout: 30e3 });
    const cur = who.code === 0 ? room.mountSource(who.out) : '';
    if (cur && !room.sameWinPath(cur, plan.real)) {
      const u = await wsl(plan.umountArgs, { timeout: 60e3 });
      if (u.code !== 0) return { ok: false, error: 'WORKROOM_MOUNT_BUSY' };
      log(`작업실 연결 바꿈: ${plan.target} → 새 원본`);
    }
    if (!cur || !room.sameWinPath(cur, plan.real)) {
      const r = await wsl(plan.args, { timeout: 60e3 });
      if (r.code !== 0) return { ok: false, error: 'WORKROOM_MOUNT' };
    }
    const st = readState() || {};
    const mounts = (st.mounts || []).filter(m => m.target !== plan.target);
    if (!writeState({ ...st, mounts: [...mounts, { target: plan.target, source: winPath, writable: false }] })) return { ok: false, error: 'WORKROOM_STATE' };
    return { ok: true, target: plan.target };
  }
  // 칸 일(사람 사용자) — buffer: 묶음(patch)은 바이트 그대로
  const runUser = (args, { timeout = 120e3, buffer = false } = {}) => new Promise(resolve => {
    try {
      exec('wsl.exe', args, { timeout, windowsHide: true, encoding: 'buffer', maxBuffer: 64 << 20 }, (err, out, er) => {
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        resolve({ code, out: buffer ? (out || Buffer.alloc(0)) : decodeWsl(out), err: decodeWsl(er) });
      });
    } catch { resolve({ code: 1, out: buffer ? Buffer.alloc(0) : '', err: '' }); }
  });
  const readyNow = () => !busy && !saveBroken && readState()?.ready === true;
  // 실행 직전 살아 있는 확인(교차 검토): 저장된 ready만 믿지 않고 표식·사람 사용자 sudo 없음·방화벽 규칙·윈도 연결 끔을 root로 본다.
  // 기억 없이 매번 본다(카운슬 12-19: 60초 사이에 미러 모드로 바뀌거나 울타리가 풀릴 수 있음). 실패하면 바로 ready를 내린다.
  // 이때 윈도 PC 자신의 공인 IPv4도 막는 줄로 끼운다(주소는 바뀔 수 있어서 매번).
  async function liveCheck() {
    if (!readyNow()) return { ok: false, error: 'WORKROOM_NOT_READY' };
    const st = readState();
    let ips = []; try { ips = hostIps() || []; } catch { ips = []; }
    const r = await wsl(room.rootArgs(room.liveCheckScript(st.id, ips)), { timeout: 60e3 }); // 울타리를 지금 걸 때 네트워크를 최대 30초 기다림
    const ok = r.code === 0 && /^live=ok$/m.test(r.out);
    if (!ok) { const why = (String(r.out || '').match(/why=([a-z,]*)/) || [])[1] || (r.code !== 0 ? 'code ' + r.code : '?'); log(`작업실 실행 전 확인 실패: ${why}`); writeState({ ...readState(), ready: false, failed: ['live'], debug: { live: String(r.out || r.err || '').slice(-300) } }); return { ok: false, error: 'WORKROOM_FENCE', why }; }
    return { ok: true };
  }
  const slotsNow = () => { try { const pc = JSON.parse(io.readFileSync(paths.pc, 'utf8')); return recommend(pc).slots || 1; } catch { return 1; } };
  return { listBackups, restore, mount, runUser, readyNow, liveCheck, slotsNow, status, create, backup, remove, recheck, devtools, verify, enableWslArgs, enableWsl, paths, _checkBackup: checkBackup };
}

module.exports = { publicIps, createWorkroom, IMAGE };
