'use strict';
// 공동 작업실 1단계: 이 PC를 읽기만 해서 본다(밖으로 보내지 않음). 설계: 프로젝트 문서 「한집_작업실_1단계_설계」.
// 읽는 것: RAM·CPU 수·디스크 여유·WSL 상태·GPU(nvidia-smi 있으면)·배터리. 하나가 실패해도 나머지는 계속.
const os = require('node:os');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

// wsl.exe 출력은 보통 UTF-16LE(가끔 UTF-8). 버퍼를 받아 글자로.
function decodeWsl(buf) {
  if (typeof buf === 'string') return buf.replace(/\u0000/g, '');
  if (!buf || !buf.length) return '';
  // UTF-8 글에는 0 바이트가 없다 → 0이 하나라도 있으면 UTF-16(한국어 안내가 길면 0 비율이 낮아 옛 셈이 틀렸음, 12-18)
  const utf16 = (buf[0] === 0xff && buf[1] === 0xfe) || buf.includes(0);
  const text = utf16 ? buf.toString('utf16le') : buf.toString('utf8');
  return text.replace(/^\uFEFF/, '').replace(/\u0000/g, '');
}

// `wsl -l -v` → [{ name, state, version, default }]
function parseWslList(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    const def = /^\s*\*/.test(line);
    const parts = line.replace(/^\s*\*?\s*/, '').split(/\s{2,}|\t+/).filter(Boolean);
    if (parts.length < 3) continue;
    const version = Number(parts[parts.length - 1]);
    if (!Number.isInteger(version)) continue; // 머리줄(NAME STATE VERSION, 이름 상태 버전)
    out.push({ name: parts.slice(0, parts.length - 2).join(' '), state: parts[parts.length - 2], version, default: def });
  }
  return out;
}

// 설치 상태 셈. 'ready' | 'needs-install' | 'needs-update' | 'unknown'
// `wsl --version`이 0으로 끝나면 WSL은 깔린 것(배포판이 없어도). 배포판이 없을 때 나오는 안내에도 "--install"이 들어 있을 수 있어
// 그 글자만 보고 "없음"으로 판정하지 않는다.
const NO_DISTRO = /no installed distributions|설치된 배포[^\n]{0,4}없|배포(판)?[이가] 설치되어 있지 않/i;
function wslState({ code, text, versionCode, versionText }) {
  const t = String(text || ''), v = String(versionText || '');
  if (versionCode === 0 && /WSL/i.test(v)) return /--update|업데이트해야|update is required/i.test(t) ? 'needs-update' : 'ready';
  if (code === 'ENOENT' && (versionCode === undefined || versionCode === 'ENOENT' || versionCode === 'SKIP')) return 'needs-install';
  if (NO_DISTRO.test(t)) return 'ready';
  if (/--update|업데이트해야|update is required/i.test(t)) return 'needs-update';
  if (code === 0) return 'ready';
  if (/--install|not installed|설치되어 있지 않|설치하려면/i.test(t)) return 'needs-install';
  return 'unknown';
}

// `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits` → [{ name, vramMB }]
function parseGpu(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
    const i = l.lastIndexOf(','); if (i < 0) return null;
    const vramMB = Number(l.slice(i + 1).trim());
    return Number.isFinite(vramMB) ? { name: l.slice(0, i).trim(), vramMB } : null;
  }).filter(Boolean);
}

function run(file, args, { exec = execFile, timeout = 8000 } = {}) {
  return new Promise(resolve => {
    try {
      exec(file, args, { timeout, windowsHide: true, encoding: 'buffer', maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
        const code = err ? (err.code === 'ENOENT' ? 'ENOENT' : (typeof err.code === 'number' ? err.code : 1)) : 0;
        resolve({ code, out: stdout || Buffer.alloc(0), err: stderr || Buffer.alloc(0) });
      });
    } catch { resolve({ code: 'ENOENT', out: Buffer.alloc(0), err: Buffer.alloc(0) }); }
  });
}

// 드라이브별 여유 공간(윈도: C:~Z: 중 있는 것, 그 밖: 데이터 폴더가 있는 곳)
function disks({ platform = process.platform, statfs = fs.statfsSync, home = os.homedir() } = {}) {
  const roots = platform === 'win32' ? 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(l => l + ':\\') : [home];
  const out = [];
  for (const r of roots) {
    try { const s = statfs(r); out.push({ root: r, freeGB: Math.floor(Number(s.bavail) * Number(s.bsize) / 2 ** 30), totalGB: Math.floor(Number(s.blocks) * Number(s.bsize) / 2 ** 30) }); } catch { /* 없는 드라이브 */ }
  }
  return out;
}

async function diagnose({ platform = process.platform, exec, statfs, home, now = Date.now } = {}) {
  const pc = {
    at: new Date(now()).toISOString(), platform,
    ramGB: Math.round(os.totalmem() / 2 ** 30), freeRamGB: Math.round(os.freemem() / 2 ** 30), cpus: os.cpus().length,
    disks: disks({ platform, statfs, home }), wsl: { state: platform === 'win32' ? 'unknown' : 'unsupported', distros: [] }, gpus: [], battery: null,
  };
  if (platform === 'win32') {
    const st = await run('wsl.exe', ['--status'], { exec });
    const text = decodeWsl(st.out) + decodeWsl(st.err);
    // WSL이 정말 없으면 윈도에 든 빈 wsl.exe가 "아무 키나 눌러 설치"를 60초 기다린다(방장 PC 12-18) — 그땐 --version을 부르지 않는다
    const plainlyMissing = st.code === 'ENOENT' || (!NO_DISTRO.test(text) && /not installed|설치되어 있지 않/i.test(text));
    const ver = plainlyMissing || st.code === 0 ? { code: 'SKIP', out: '', err: '' } : await run('wsl.exe', ['--version'], { exec });
    const versionText = decodeWsl(ver.out) + decodeWsl(ver.err);
    pc.wsl.state = wslState({ code: st.code, text, versionCode: ver.code, versionText });
    pc.wsl.raw = { status: [st.code, text.slice(0, 400)], version: [ver.code, versionText.slice(0, 200)] }; // 판정이 틀렸을 때 고치려고 남김(이 PC 안에만)
    if (pc.wsl.state === 'ready') { const l = await run('wsl.exe', ['-l', '-v'], { exec }); if (l.code === 0) pc.wsl.distros = parseWslList(decodeWsl(l.out)); }
    const b = await run('powershell.exe', ['-NoProfile', '-Command', '(Get-CimInstance Win32_Battery | Measure-Object).Count'], { exec });
    if (b.code === 0) pc.battery = Number(decodeWsl(b.out).trim()) > 0;
  }
  const g = await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { exec });
  if (g.code === 0) pc.gpus = parseGpu(decodeWsl(g.out));
  return pc;
}

module.exports = { diagnose, decodeWsl, parseWslList, wslState, parseGpu, disks, NO_DISTRO };
