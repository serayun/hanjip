'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

// Real Git evidence for a job folder, made by the HOST (not the model): before the job the host commits a
// baseline, after the job it commits what the tools wrote. startSha/endSha are those two commits.
//
// Boundary (교차 검토): the model can write .gitignore / .gitattributes, so we never use `git add`.
// - Files are listed by Node (no .gitignore / excludes), read as raw bytes and stored with
//   `hash-object --no-filters` (no clean/smudge filters, no attributes, no CRLF conversion).
// - The tree is built with plumbing (update-index --index-info → write-tree → commit-tree): no hooks.
// - Git runs with system/global config switched off and no inherited GIT_* environment.
// - After the job, every file the tools reported as changed must be in the end commit with exactly
//   the bytes on disk; anything missing or different is returned as `missing` → the job needs review.
// If git is missing, the folder is unusual (links, odd names, too big) or anything fails → undefined,
// and the report honestly stays "needs review".
const LIMITS = { files: 5000, bytes: 200 * 1024 * 1024 };
// 큰 파일(영상·게임 에셋 등, ): 저장점에 안 넣고 건너뜀 → 되돌리기 안 됨(목록만 알려 줌). 전체가 실패하지 않게.
const BIG = 50 * 1024 * 1024;
// 커밋 글에 남기는 큰 파일 목록 상한. 넘으면 '불완전' 표시 → 되돌리기 때 새 파일 삭제를 아예 안 함(교차 검토)
const BIG_LIST_MAX = 2000;
const CONFIG = ['-c', 'user.name=hanjip', '-c', 'user.email=hanjip@localhost', '-c', 'core.hooksPath=',
  '-c', 'commit.gpgsign=false', '-c', 'core.fsmonitor=false', '-c', 'core.attributesFile=', '-c', 'core.excludesFile=',
  '-c', 'diff.external=', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false'];

const blobSha = bytes => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
// .hanjip = 한집이 프로젝트 폴더에 남기는 보고서 모음(식구가 쓴 게 아님)
const skipped = (rel, name) => name === '.git' || name.startsWith('.mediated-') || rel === 'report.md' || rel === '.hanjip';
// 다시 만들 수 있는 폴더는 저장점에서 뺀다(카운슬 2회차: node_modules·유니티 Library 하나로 5,000개를 넘어 저장점이 통째로 안 생겼음 →
// 되돌리기·작업실 합치기가 다 막힘). 어디서나 빼는 이름 + 그 엔진 표시가 뿌리에 있을 때만 뿌리에서 빼는 이름. 따라가지 않고(링크여도) 건너뛴다.
// 뺀 폴더 안에서 바뀐 것은 되돌릴 수 없다 — before()가 목록(regen)을 돌려줘서 결과에 한 줄로 알린다.
const REGEN_ANY = new Set(['node_modules', '.venv', '__pycache__', '.next', '.nuxt', '.turbo', '.parcel-cache', '.gradle', '.dart_tool']);
function regenRoot(folder, io) {
  let names = []; try { names = io.readdirSync(folder); } catch { return new Set(); }
  const has = n => names.includes(n), out = new Set();
  if (has('Assets') && has('ProjectSettings')) for (const d of ['Library', 'Temp', 'Logs', 'obj']) out.add(d);   // 유니티
  if (has('project.godot')) out.add('.godot');                                                                  // 고도
  if (names.some(n => /\.uproject$/i.test(n))) for (const d of ['Intermediate', 'Saved', 'DerivedDataCache', 'Binaries']) out.add(d); // 언리얼
  return out;
}

function cleanEnv(base, indexFile) {
  const env = {};
  for (const [k, v] of Object.entries(base || {})) if (!/^GIT_/i.test(k)) env[k] = v;
  // GIT_CONFIG_GLOBAL=/dev/null: Git for Windows maps /dev/null to NUL.
  return { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...(indexFile ? { GIT_INDEX_FILE: indexFile } : {}) };
}

// gitDirFor(folder): GitHub에 연결된 프로젝트처럼 폴더의 .git이 진짜 저장소면, 증거는 <폴더>/.hanjip/evidence.git(따로)에.
// 한집(호스트)만 정한다 — 폴더 안 파일로 바뀌지 않게.
function createGitEvidence({ git = 'git', run = execFileSync, io = fs, env = process.env, gitDirFor = () => null, bigListMax = BIG_LIST_MAX } = {}) {
  const dirOf = folder => { let d = null; try { d = gitDirFor(folder); } catch { d = null; } return d ? path.join(folder, '.hanjip', 'evidence.git') : path.join(folder, '.git'); };
  // Always name the repository explicitly: no discovery upwards, no GIT_DIR from the environment.
  const exec = (cwd, args, { input, indexFile } = {}) => String(run(git, [...CONFIG,
    ...(args[0] === 'init' ? [] : ['--git-dir=' + dirOf(cwd), '--work-tree=' + cwd]), ...args], { cwd, encoding: 'utf8',
    windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], input, timeout: 20000,
    shell: false, env: cleanEnv(env, indexFile) })).trim();

  // Plain files only, listed by us. Links, devices, odd names or too much data → no evidence at all.
  let lastBig = [], allBig = [], bigCut = false, lastRegen = [];
  function list(folder) {
    const out = []; let total = 0; lastBig = []; allBig = []; bigCut = false; lastRegen = [];
    const root = regenRoot(folder, io);
    const walk = rel => {
      for (const entry of io.readdirSync(rel ? path.join(folder, rel) : folder, { withFileTypes: true })) {
        const r = rel ? rel + '/' + entry.name : entry.name;
        if (skipped(r, entry.name)) continue;
        if ((entry.isDirectory() || entry.isSymbolicLink()) && (REGEN_ANY.has(entry.name) || (!rel && root.has(entry.name)))) { if (lastRegen.length < 50) lastRegen.push(r); continue; }
        if (/[\n\r\t\\\0]/.test(entry.name) || entry.isSymbolicLink()) throw new Error('odd entry');
        if (entry.isDirectory()) { walk(r); continue; }
        if (!entry.isFile()) throw new Error('odd entry');
        const st = io.lstatSync(path.join(folder, r));
        if (st.size > BIG) { if (lastBig.length < 50) lastBig.push(r); if (allBig.length < bigListMax) allBig.push(r); else bigCut = true; continue; }
        total += st.size;
        if (out.length >= LIMITS.files || total > LIMITS.bytes) throw new Error('too big');
        out.push({ rel: r, exec: (st.mode & 0o111) !== 0 });
      }
    };
    walk('');
    return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  }

  // The evidence repository must be a plain .git directory INSIDE the job folder: no symlinks or hardlinks anywhere in it,
  // no `gitdir:` file, no commondir/alternates redirect, no object or ref store elsewhere (교차 검토).
  function ownGitDir(folder) {
    const dotGit = dirOf(folder);
    const st = io.lstatSync(dotGit);
    if (!st.isDirectory() || st.isSymbolicLink()) return false;
    if (io.realpathSync(dotGit) !== path.join(io.realpathSync(folder), path.relative(folder, dotGit))) return false;
    for (const redirect of ['commondir', 'gitdir', path.join('objects', 'info', 'alternates'), path.join('objects', 'info', 'http-alternates')])
      if (io.existsSync(path.join(dotGit, redirect))) return false;
    let count = 0;
    const walk = dir => {
      for (const entry of io.readdirSync(dir, { withFileTypes: true })) {
        if (++count > 200000 || entry.isSymbolicLink()) throw new Error('odd git dir');
        if (entry.isDirectory()) walk(path.join(dir, entry.name));
        else if (!entry.isFile() || io.lstatSync(path.join(dir, entry.name)).nlink !== 1) throw new Error('odd git dir'); // hardlink = shared with elsewhere
      }
    };
    walk(dotGit);
    for (const need of ['objects', 'refs']) if (!io.lstatSync(path.join(dotGit, need)).isDirectory()) return false;
    return io.lstatSync(path.join(dotGit, 'HEAD')).isFile();
  }

  function commit(folder, label) {
    const st = io.lstatSync(folder);
    if (!st.isDirectory() || st.isSymbolicLink()) return undefined;
    const dotGit = dirOf(folder), separate = dotGit !== path.join(folder, '.git');
    let existing = null;
    try { existing = io.lstatSync(dotGit); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    if (!existing) {
      if (separate) { const h = path.dirname(dotGit); io.mkdirSync(h, { recursive: true }); if (io.lstatSync(h).isSymbolicLink()) return undefined; exec(folder, ['init', '-q', '--bare', '--', dotGit]); }
      else exec(folder, ['init', '-q', '--', folder]);
    }
    if (!ownGitDir(folder)) return undefined;
    const files = list(folder);
    const shas = files.length ? exec(folder, ['hash-object', '-w', '--no-filters', '--stdin-paths'],
      { input: files.map(f => f.rel).join('\n') + '\n' }).split('\n') : [];
    if (shas.length !== files.length || !shas.every(s => /^[0-9a-f]{40}$/.test(s))) return undefined;
    const indexFile = path.join(dotGit, 'hanjip-index');
    io.rmSync(indexFile, { force: true });
    try {
      if (files.length) exec(folder, ['update-index', '--add', '--index-info'], { indexFile,
        input: files.map((f, i) => `${f.exec ? '100755' : '100644'} ${shas[i]}\t${f.rel}`).join('\n') + '\n' });
      const tree = exec(folder, ['write-tree'], { indexFile });
      let parent = '';
      try { parent = exec(folder, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']); } catch { parent = ''; }
      // 건너뛴 큰 파일 목록을 커밋 글에 남김 → 되돌리기 때 "저장 안 된 파일"을 "새 파일"로 착각해 지우지 않게(교차 검토 ③)
      const sha = exec(folder, ['commit-tree', tree, ...(/^[0-9a-f]{40}$/.test(parent) ? ['-p', parent] : []), '-m', label, '-m', bigCut ? 'hanjip-big: incomplete' : 'hanjip-big: ' + JSON.stringify(allBig)]);
      if (!/^[0-9a-f]{40}$/.test(sha)) return undefined;
      exec(folder, ['update-ref', 'HEAD', sha]);
      return sha;
    } finally { io.rmSync(indexFile, { force: true }); }
  }

  // Every reported file must sit in the end commit with exactly the bytes now on disk.
  function missingFrom(folder, sha, reported) {
    const tree = new Map();
    for (const entry of exec(folder, ['ls-tree', '-r', '-z', '--full-tree', sha]).split('\0').filter(Boolean)) {
      const tab = entry.indexOf('\t');
      tree.set(entry.slice(tab + 1), entry.slice(0, tab).split(' ')[2]);
    }
    const missing = [];
    for (const rel of reported) {
      const abs = path.resolve(folder, String(rel)), key = path.relative(folder, abs).split(path.sep).join('/');
      let bytes;
      try { bytes = io.readFileSync(abs); } catch { bytes = null; }
      if (!bytes || tree.get(key) !== blobSha(bytes)) missing.push(rel);
    }
    return missing;
  }

  function numstat(folder, from, to) {
    try {
      let added = 0, deleted = 0;
      for (const line of exec(folder, ['diff', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', from, to]).split('\n').filter(Boolean)) {
        const [a, d] = line.split('\t'); added += Number(a) || 0; deleted += Number(d) || 0;
      }
      return { added, deleted };
    } catch { return {}; }
  }

  // Files that differ between two host commits (for workers that don't report files themselves, e.g. CLI).
  function changed(folder, from, to) {
    try {
      return exec(folder, ['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', from, to]).split('\0').filter(Boolean);
    } catch { return undefined; }
  }

  const treeOf = (folder, sha) => {
    const tree = new Map();
    for (const entry of exec(folder, ['ls-tree', '-r', '-z', '--full-tree', sha]).split('\0').filter(Boolean)) {
      const tab = entry.indexOf('\t'); const [mode, , blob] = entry.slice(0, tab).split(' ');
      tree.set(entry.slice(tab + 1), { blob, mode });
    }
    return tree;
  };
  const blobBytes = (folder, blob) => run(git, [...CONFIG, '--git-dir=' + dirOf(folder), 'cat-file', 'blob', blob],
    { cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000, shell: false, env: cleanEnv(env), maxBuffer: BIG + 1024 * 1024 });
  // 경로 중간에 링크가 있으면 손대지 않음(폴더 밖으로 새지 않게)
  const safePath = (folder, rel) => {
    if (typeof rel !== 'string' || !rel || rel.startsWith('/') || /[\0\\]/.test(rel) || rel.split('/').some(x => !x || x === '.' || x === '..')) return null;
    const parts = rel.split('/'); let cur = folder;
    for (let i = 0; i < parts.length; i++) {
      cur = path.join(cur, parts[i]);
      let st = null; try { st = io.lstatSync(cur); } catch { st = null; }
      if (st?.isSymbolicLink()) return null;
      if (!st) return path.join(folder, ...parts);   // 없는 중간 폴더부터는 새로 만들 자리 — 끊긴 경로를 돌려주지 않음(교차 검토 ①)
      if (i < parts.length - 1 && !st.isDirectory()) return null;
    }
    return cur;
  };

  // 되돌리기: from(일 전) → to(일 뒤)에서 바뀐 파일을 일 전 모습으로. 그 뒤에 또 바뀐 파일(사람·다른 식구)은
  // 덮어쓰지 않고 conflicts로 돌려줌. 시작 전에 지금 모습을 저장점으로 한 번 더 찍어 둔다(되돌리기도 되돌릴 수 있게).
  function restore(folder, from, to) {
    if (!/^[0-9a-f]{40}$/.test(String(from)) || !/^[0-9a-f]{40}$/.test(String(to))) return undefined;
    const files = changed(folder, from, to); if (!files) return undefined;
    const A = treeOf(folder, from), B = treeOf(folder, to);
    // 일 전 저장점에서 건너뛴 큰 파일들. 표시가 없는 옛 저장점이면 모름(null) → "새 파일 지우기"는 하지 않음
    let bigFrom = null;
    try { const m = /^hanjip-big: (\[.*\])$/m.exec(exec(folder, ['log', '-1', '--format=%B', from])); bigFrom = m ? new Set(JSON.parse(m[1])) : null; } catch { bigFrom = null; }
    let safety; try { safety = commit(folder, 'hanjip: before undo'); } catch { safety = undefined; }
    if (!safety) return undefined; // 링크·이상한 파일·너무 큼 → 저장점을 못 찍으면 아무것도 안 바꿈
    const restored = [], conflicts = [];
    for (const rel of files) {
      const abs = safePath(folder, rel); if (!abs) { conflicts.push(rel); continue; }
      let cur = null; try { const st = io.lstatSync(abs); cur = st.isFile() ? blobSha(io.readFileSync(abs)) : 'odd'; } catch { cur = null; }
      if (cur !== (B.get(rel)?.blob || null)) { conflicts.push(rel); continue; }
      try {
        const was = A.get(rel);
        if (was) {
          io.mkdirSync(path.dirname(abs), { recursive: true });
          // 새 임시 파일에 쓰고 이름 바꾸기: 그 자리가 하드링크여도 바깥 파일 내용은 안 바뀜(교차 검토 ②)
          const tmp = path.join(path.dirname(abs), `.hanjip-undo-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
          try { io.writeFileSync(tmp, blobBytes(folder, was.blob), { flag: 'wx' }); io.renameSync(tmp, abs); }
          catch (e) { io.rmSync(tmp, { force: true }); throw e; }
        } else if (bigFrom && !bigFrom.has(rel)) io.rmSync(abs, { force: true }); // 그 일이 새로 만든 파일(저장점에 남아 있어 다시 살릴 수 있음)
        else { conflicts.push(rel); continue; } // 일 전엔 큰 파일이라 저장 안 됨(또는 옛 저장점이라 모름) → 지우지 않고 "복원 불가"로
        restored.push(rel);
      } catch { conflicts.push(rel); }
    }
    return { restored, conflicts, safety };
  }

  return {
    changed, restore,
    // 일 전 저장점 + 지난 저장점 뒤에 바깥(사람·앱·pull)에서 바뀐 파일(outside) + 건너뛴 큰 파일(big)
    before: folder => {
      try {
        let parent = ''; try { if (io.existsSync(dirOf(folder))) parent = exec(folder, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']); } catch { parent = ''; }
        const sha = commit(folder, 'hanjip: before job'); if (!sha) return undefined;
        const outside = /^[0-9a-f]{40}$/.test(parent) && parent !== sha ? (changed(folder, parent, sha) || []) : [];
        return { sha, outside, big: lastBig.slice(), regen: lastRegen.slice() };
      } catch { return undefined; }
    },
    after: (folder, start, reported = []) => {
      try {
        const sha = commit(folder, 'hanjip: after job');
        if (!sha) return undefined;
        return { sha, missing: missingFrom(folder, sha, Array.isArray(reported) ? reported : []), ...(start ? numstat(folder, start, sha) : {}) };
      } catch { return undefined; }
    },
  };
}

module.exports = { createGitEvidence, blobSha };
