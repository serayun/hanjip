'use strict';
// 공동 작업실 3단계: 멤버별 작업 칸. 원본 프로젝트 폴더는 작업실에 읽기 전용으로만 붙이고(/mnt/work/<프로젝트>),
// 멤버마다 작업실 안(빠른 리눅스 디스크)에 사본 칸을 만든다(/home/hj-<멤버>/work/<프로젝트>, 남은 못 봄).
// 칸은 git으로 "처음 모습(base)"을 기억 → 바뀐 것만 묶어(patch) 사람이 [합치기]를 누를 때 원본에 붙인다.
// 원본에 붙이기 전·뒤를 저장점(checkpoints)으로 남겨 되돌릴 수 있게. 두 멤버가 같은 파일을 고쳤으면 붙이기가 통째로 멈춘다(git apply).
const crypto = require('node:crypto');
const room = require('./room.js');
const { slug, memberDir, memberUser } = require('./exec.js');
const { redactSecrets } = require('../../shared/secret-guard.js');

const projSlug = name => slug(name); // 작업실 붙이기 이름 규칙(room.mountPlan)에도 맞음
const mountPoint = proj => `/mnt/work/${projSlug(proj)}`;
const cellPath = (proj, member) => `${memberDir(member)}/${projSlug(proj)}`;
const GIT = 'git -c user.name=hanjip -c user.email=hanjip@local -c core.autocrlf=false -c core.fileMode=false';
const IGNORE = ['node_modules/', '.venv/', 'venv/', '__pycache__/', '.next/', 'dist/', 'build/', '.cache/', '*.pyc',
  // 앱 개발(지니 카운슬 2회차): 그래들·다트·C++ 빌드 캐시, iOS 의존성, 만든 앱 묶음
  '.gradle/', '.dart_tool/', '.cxx/', 'Pods/', '*.apk', '*.aab'];
// 게임 엔진 프로젝트의 뿌리에만 있는 다시 만들 수 있는 폴더(디아 카운슬 2회차) — 그 엔진 표시가 뿌리에 있을 때만 뺀다(다른 프로젝트의 Library·Saved 같은 이름은 그대로)
const ENGINE_ROOT = [
  { test: '[ -d "$src/Assets" ] && [ -d "$src/ProjectSettings" ]', dirs: ['Library', 'Temp', 'Logs', 'obj'] },   // 유니티
  { test: '[ -f "$src/project.godot" ]', dirs: ['.godot'] },                                                   // 고도
  { test: 'ls "$src"/*.uproject >/dev/null 2>&1', dirs: ['Intermediate', 'Saved', 'DerivedDataCache', 'Binaries'] }, // 언리얼
];
// 비밀이 들어 있기 쉬운 파일은 사본에 복사하지도, 원본에 합치지도 않는다(교차 검토·지니 #6488)
const SECRET = ['.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', '*.kdbx', '*.jks', '*.keystore', 'key.properties', 'keystore.properties', 'local.properties', 'google-services.json', 'GoogleService-Info.plist', 'id_rsa*', 'id_ed25519*', 'id_ecdsa*', '.ssh/', '.aws/', '.gnupg/', '.local/', 'secrets/', 'credentials.json', '.npmrc', '.pypirc', '.netrc', '.git-credentials'];
const globRe = g => new RegExp('^' + g.replace(/\/$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$');
const SECRET_RE = SECRET.map(globRe);
const secretPath = p => String(p).split('/').some(part => SECRET_RE.some(re => re.test(part)));
// 묶음(patch)을 원본에 붙이기 전에 본다: 비밀 파일·.git 안·심볼릭 링크(120000)·하위 모듈(160000)이 있으면 하나도 안 붙인다
function checkPatch(buf) {
  const text = buf.toString('latin1'); const files = [], bad = [];
  for (const m of text.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)) files.push(m[2]);
  for (const f of files) if (secretPath(f) || f.split('/').includes('.git')) bad.push(f);
  if (bad.length) return { ok: false, error: 'WORKROOM_PATCH_SECRET', files: bad.slice(0, 20) };
  if (/^(?:new file mode|new mode|old mode|index [0-9a-f]+\.\.[0-9a-f]+) (?:120000|160000)$/m.test(text)) return { ok: false, error: 'WORKROOM_SYMLINK' };
  return { ok: true, files };
}

// 칸 만들기(사람 사용자로): 이미 있으면 그대로. 원본에서 .git·무거운 폴더는 빼고 복사 → git 처음 모습.
const createScript = () => [
  'set -e', 'src="$1"; cell="$2"',
  '[ -d "$cell/.git" ] && { echo "__CELL exists"; exit 0; }',
  '[ -d "$src" ] || { echo "__CELL nosrc"; exit 3; }',
  'mkdir -p "$cell"',
  'eng=""; engx=""',
  ...ENGINE_ROOT.map(e => `if ${e.test}; then ${e.dirs.map(d => `eng="$eng --exclude=./${d}"; engx="$engx /${d}/"`).join('; ')}; fi`),
  `tar -C "$src" ${[...IGNORE, ...SECRET].map(x => `--exclude='${x.replace(/\/$/, '')}'`).join(' ')} --exclude=.git $eng -cf - . | tar -C "$cell" -xf -`,
  'cd "$cell"', `${GIT} init -q`,
  `printf '%s\\n' ${[...IGNORE, ...SECRET].map(x => `'${x}'`).join(' ')} $engx > .git/info/exclude`,
  `${GIT} add -A && ${GIT} commit -qm "hanjip base" --allow-empty`,
  'git rev-parse HEAD > .git/hanjip-base', 'echo "__CELL made $(cat .git/hanjip-base)"',
].join('\n');

// 바뀐 것 보기: 처음 모습 대비 이름·상태(A/M/D)와, 붙일 묶음(patch). $1=칸, $2=1이면 patch, 2면 사람이 읽을 줄 단위(그림 같은 파일은 이름만)
const diffScript = () => [
  'set -e', 'cd "$1"', 'base=$(cat .git/hanjip-base)',
  `${GIT} add -A >/dev/null`,
  'if [ "$2" = 1 ]; then ' + `${GIT} diff --cached --binary "$base"; elif [ "$2" = 2 ]; then ${GIT} diff --cached --no-color --no-ext-diff "$base" | head -c 300000; else ${GIT} diff --cached --name-status "$base"; fi`,
].join('\n');

// 옛 칸 비켜 두기(지우지 않음): 있으면 <칸>.old-<시각>으로 이름만 바꿈. $1=칸
const asideScript = () => ['set -e', '[ -e "$1" ] || exit 0', 'mv -- "$1" "$1.old-$(date +%Y%m%d%H%M%S)"', 'echo "__CELL aside"'].join('\n');

// 합친 뒤: 지금 모습을 새 처음 모습으로
const rebaseScript = () => ['set -e', 'cd "$1"', `${GIT} add -A && ${GIT} commit -qm "hanjip merged" --allow-empty`, 'git rev-parse HEAD > .git/hanjip-base'].join('\n');

const userArgs = (member, script, ...rest) => ['-d', room.NAME, '-u', memberUser(member), '-e', 'bash', '-c', script, 'hanjip-cell', ...rest];

function parseStatus(text) {
  return String(text || '').split(/\r?\n/).map(l => l.match(/^([AMDRCT])\d*\t(.+?)(?:\t(.+))?$/)).filter(Boolean).map(m => ({ s: m[1], file: m[3] || m[2] }));
}

// run(args, { input, buffer }) → { code, out(Buffer|string), err }
function createCells({ run, mount, ensureUser = async () => true, projects = () => [], merge, guard = fn => fn(), stopped = () => false, file = null, io = require('node:fs'), now = Date.now }) {
  // 만든 칸 목록(옆 창에 보여 주려고). 파일이 없으면 기억만.
  let known = []; try { if (file) known = JSON.parse(io.readFileSync(file, 'utf8')) || []; } catch { known = []; }
  // 목록 저장: 임시 파일에 쓰고 이름 바꾸기. 못 쓰면 false — 합치기는 "되돌리기 번호를 못 남겼다"고 알린다(교차 검토 2바퀴: 다시 켜면 옛 번호로 돌아갔음)
  const remember = (row) => { known = [row, ...known.filter(k => !(k.project === row.project && k.member === row.member))].slice(0, 100); if (!file) return true;
    try { io.mkdirSync(require('node:path').dirname(file), { recursive: true }); io.writeFileSync(file + '.tmp', JSON.stringify(known, null, 1)); io.renameSync(file + '.tmp', file); return true; } catch { return false; } };
  const find = name => projects().find(p => p.name === String(name ?? '')); // 이름 그대로만 — 비슷한 이름으로 남의 원본에 합치지 않게
  // 칸은 프로젝트 이름이 아니라 그 원본 폴더에 묶는다(세라 카운슬 2회차: 보관한 프로젝트와 같은 이름으로 새로 만들면 옛 칸의 변경이 새 폴더로 합쳐졌음)
  const sameFolder = (a, b) => { const n = x => require('node:path').resolve(String(x || '')); return process.platform === 'win32' || /^[A-Za-z]:[\\/]/.test(String(a)) ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b); };
  const rowOf = (p, member) => known.find(k => k.project === p.name && k.member === member);
  const fresh = (p, member) => { const k = rowOf(p, member); return !!(k && k.folder && sameFolder(k.folder, p.folder)); };

  async function ensure({ member, project }) {
    const p = find(project); if (!p) return { ok: false, error: 'WORKROOM_PROJECT' };
    const m = await mount(p.folder, projSlug(p.name)); if (!m.ok) return { ok: false, error: m.error || 'WORKROOM_MOUNT' };
    if (!(await ensureUser(member))) return { ok: false, error: 'WORKROOM_CELL' };
    const cell = cellPath(p.name, member);
    // 이 칸이 지금 원본 폴더 것인지 모르면(다른 폴더의 같은 이름 프로젝트였거나 기록이 없음) 옛 칸은 옆으로 비켜 두고(지우지 않음) 새로 받는다
    const old = rowOf(p, member), same = fresh(p, member);
    if (!same) { const mv = await run(userArgs(member, asideScript(), cell), { timeout: 120e3 }); if (mv.code !== 0) return { ok: false, error: 'WORKROOM_CELL' }; }
    const r = await run(userArgs(member, createScript(), mountPoint(p.name), cell), { timeout: 600e3 });
    if (r.code !== 0) return { ok: false, error: /__CELL nosrc/.test(r.out) ? 'WORKROOM_MOUNT' : 'WORKROOM_CELL' };
    // 칸을 다시 받아도 지난 합치기 기록(되돌리기 번호)은 남긴다(카운슬 P1: 덮어써서 되돌리기 단추가 사라졌음) — 같은 원본 폴더일 때만
    remember({ project: p.name, member, cell, folder: p.folder, at: new Date(now()).toISOString(), ...(same && old?.merged ? { merged: old.merged } : {}) });
    return { ok: true, cell, project: p.name, made: /__CELL made/.test(r.out) };
  }

  // lines: 합치기 전에 줄 단위로도 보기(12-22). 화면으로 나가는 글이라 열쇠 모양은 가린다 — 합치는 내용 자체는 그대로
  async function changes({ member, project, lines = false }) {
    const p = find(project); if (!p) return { ok: false, error: 'WORKROOM_PROJECT' };
    if (!fresh(p, member)) return { ok: false, error: 'WORKROOM_CELL_STALE' };
    const cell = cellPath(p.name, member);
    const r = await run(userArgs(member, diffScript(), cell, '0'), { timeout: 120e3 });
    if (r.code !== 0) return { ok: false, error: 'WORKROOM_CELL_NONE' };
    const files = parseStatus(r.out); if (!lines || !files.length) return { ok: true, cell, files };
    const d = await run(userArgs(member, diffScript(), cell, '2'), { timeout: 120e3 }), full = d.code === 0 ? String(d.out || '') : '';
    return { ok: true, cell, files, diff: redactSecrets(full.slice(0, 200000)), more: full.length > 200000 };
  }

  // 합치기: 사람이 누른 것만. 묶음을 받아 원본(윈도 폴더)에 붙이고, 칸의 처음 모습을 새로.
  async function apply({ member, project }) {
    const p = find(project); if (!p) return { ok: false, error: 'WORKROOM_PROJECT' };
    if (!fresh(p, member)) return { ok: false, error: 'WORKROOM_CELL_STALE' }; // 다른 원본 폴더에서 받은 칸이면 절대 안 붙임
    const cell = cellPath(p.name, member);
    const d = await run(userArgs(member, diffScript(), cell, '1'), { timeout: 300e3, buffer: true });
    if (d.code !== 0) return { ok: false, error: 'WORKROOM_CELL_NONE' };
    const patch = Buffer.isBuffer(d.out) ? d.out : Buffer.from(String(d.out || ''));
    if (!patch.length) return { ok: true, files: 0, empty: true };
    if (patch.length > 50 * 1024 * 1024) return { ok: false, error: 'WORKROOM_PATCH_BIG' };
    const chk = checkPatch(patch); if (!chk.ok) return chk;
    const id = crypto.randomBytes(4).readUInt32BE(0) % 2e9 + 1e9;  // 저장점 번호(작업 번호와 안 겹치는 큰 수)
    const m = await merge({ folder: p.folder, patch, id, member });
    if (!m.ok) return m;
    await run(userArgs(member, rebaseScript(), cell), { timeout: 120e3 });
    const kept = remember({ ...(rowOf(p, member) || { project: p.name, member, cell, folder: p.folder }), merged: { at: new Date(now()).toISOString(), files: m.files, undoId: id } });
    return kept ? { ok: true, files: m.files, undoId: id } : { ok: true, files: m.files, undoId: id, warn: 'WORKROOM_CELLS_SAVE' };
  }

  const markUndone = undoId => { const k = known.find(x => x.merged?.undoId === Number(undoId)); if (k) remember({ ...k, merged: { ...k.merged, undone: true } }); };
  // 같은 칸(프로젝트+멤버)의 일은 하나씩(세라 카운슬 2회차: 다시 받기와 합치기가 겹치면 되돌리기 번호가 사라지거나 옛 번호로 돌아감)
  const tails = new Map();
  // 줄은 프로젝트 하나에 하나(교차 검토 2바퀴: 두 멤버가 프로젝트 교체 전후로 칸을 받으면 원본 연결이 엇갈렸음) — 원본 붙이기부터 복사·합치기까지.
  // 차례를 기다리는 사이 비상정지가 걸렸으면 하지 않는다.
  const one = (a, fn0) => { const fn = () => (stopped() ? { ok: false, error: 'WORKROOM_STOPPED' } : fn0()); const key = String(a?.project ?? ''); const prev = tails.get(key) || Promise.resolve(); let rel; const mine = new Promise(r => { rel = r; }); const tail = prev.then(() => mine); tails.set(key, tail);
    return prev.then(fn).finally(() => { rel(); if (tails.get(key) === tail) tails.delete(key); }); };
  return { ensure: a => guard(() => one(a, () => ensure(a))), changes: a => guard(() => one(a, () => changes(a))), apply: a => guard(() => one(a, () => apply(a))), markUndone, list: () => known.slice(), names: () => projects().map(p => p.name).slice(0, 20), cellPath, mountPoint };
}

// 원본에 붙이는 git 인자(윈도 git): 링크 안 만듦(지니 #6488) · 줄 끝 그대로 — 윈도 git 기본 autocrlf=true면 LF 파일이 통째로 CRLF로 바뀌었다(12-22 윈도 시험에서 발견)
const APPLY_GIT = Object.freeze(['-c', 'core.symlinks=false', '-c', 'core.autocrlf=false', 'apply']);

module.exports = { APPLY_GIT, ENGINE_ROOT, asideScript, createCells, cellPath, mountPoint, projSlug, parseStatus, createScript, diffScript, rebaseScript, IGNORE, SECRET, secretPath, checkPatch };
