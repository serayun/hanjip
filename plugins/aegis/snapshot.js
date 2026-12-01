'use strict';
// 한집 아이기스 1단계: 점검할 코드의 읽기 전용 사본(스냅샷).
// - 점검 대상은 공격자일 수 있다고 본다: 심볼릭 링크·정션은 따라가지 않고(lstat), 사본 밖으로 나가는 경로는 없다.
// - 대상 코드는 절대 실행하지 않는다(git 훅·필터·설치 스크립트 포함). 여기서는 파일을 읽고 복사만 한다.
// - 글자 파일만, 크기·개수 상한. 바이너리(0 바이트 포함)·의존성 폴더·빌드 결과는 뺀다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SKIP_DIRS = new Set(['.git', 'node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'coverage', '.next', '.nuxt',
  '.venv', 'venv', 'env', '__pycache__', '.mypy_cache', '.pytest_cache', 'target', 'bin', 'obj', '.gradle', '.idea', '.vs', '.hanjip', '.local', '.cache']);
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.json', '.html', '.htm', '.css', '.vue', '.svelte', '.py', '.rb', '.go', '.rs',
  '.java', '.kt', '.cs', '.php', '.sh', '.bash', '.ps1', '.bat', '.cmd', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf', '.env', '.md', '.txt',
  '.sql', '.xml', '.gradle', '.properties', '.c', '.h', '.cpp', '.hpp', '.swift', '.dart', '.lua', '.gd', '.dockerfile']);
const TEXT_NAMES = new Set(['Dockerfile', 'Makefile', 'Procfile', '.gitattributes', '.gitignore', '.npmrc', '.env', 'CLAUDE.md', 'AGENTS.md', 'GEMINI.md']);
const LIMITS = { files: 4000, fileBytes: 512 * 1024, totalBytes: 40 * 1024 * 1024, depth: 24 };

const isText = name => TEXT_EXT.has(path.extname(name).toLowerCase()) || TEXT_NAMES.has(name) || /^\.env(\.|$)/.test(name);

// src 폴더를 dest에 복사하고 목록(manifest)을 돌려준다. dest는 비어 있는 새 폴더여야 한다.
function makeSnapshot(src, dest, { io = fs, limits = {} } = {}) {
  const L = { ...LIMITS, ...limits };
  const root = io.realpathSync(src);
  if (!io.statSync(root).isDirectory()) throw Object.assign(new Error('not a folder'), { code: 'AEGIS_SOURCE' });
  io.mkdirSync(dest, { recursive: true });
  if (io.readdirSync(dest).length) throw Object.assign(new Error('dest not empty'), { code: 'AEGIS_DEST' });
  const files = [], skipped = { links: 0, binary: 0, big: 0, dirs: 0, over: 0 };
  let total = 0;
  const walk = (rel, depth) => {
    if (depth > L.depth) { skipped.dirs++; return; }
    let names; try { names = io.readdirSync(path.join(root, rel)); } catch { return; }
    names.sort();
    for (const name of names) {
      const r = rel ? rel + '/' + name : name, abs = path.join(root, r);
      let st; try { st = io.lstatSync(abs); } catch { continue; }
      if (st.isSymbolicLink()) { skipped.links++; continue; }          // 링크·정션은 안 따라감
      if (st.isDirectory()) { if (SKIP_DIRS.has(name)) skipped.dirs++; else walk(r, depth + 1); continue; }
      if (!st.isFile()) continue;
      if (!isText(name)) continue;
      if (files.length >= L.files) { skipped.over++; continue; }
      if (st.size > L.fileBytes) { skipped.big++; continue; }
      if (total + st.size > L.totalBytes) { skipped.over++; continue; }
      const buf = io.readFileSync(abs);
      if (buf.includes(0)) { skipped.binary++; continue; }
      const out = path.join(dest, ...r.split('/'));
      io.mkdirSync(path.dirname(out), { recursive: true });
      io.writeFileSync(out, buf, { flag: 'wx' });
      total += buf.length;
      const text = buf.toString('utf8');
      files.push({ path: r, size: buf.length, lines: text.split(/\r?\n/).length, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
    }
  };
  walk('', 0);
  return { root: dest, files, totalBytes: total, skipped };
}

// 사본 안의 상대 경로만 받는다(.. · 절대 경로 · 드라이브 문자 거절). 결과는 사본 안의 절대 경로.
function inside(root, rel) {
  const r = String(rel || '').replace(/\\/g, '/').replace(/^\.\/+/, '');
  if (!r || r.startsWith('/') || /^[A-Za-z]:/.test(r) || r.split('/').some(p => p === '..' || p === '')) return null;
  const abs = path.resolve(root, ...r.split('/'));
  const base = path.resolve(root) + path.sep;
  return abs.startsWith(base) ? abs : null;
}

module.exports = { makeSnapshot, inside, isText, SKIP_DIRS, LIMITS };
