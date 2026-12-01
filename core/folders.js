'use strict';
// 식구별 작업 권한 폴더(방장 결정 11-10, hub plans/hanjip-member-folders.md · 게시판 #35).
// 작업 위치(cwd)는 그대로 job 폴더. 여기서 고른 폴더만 각 CLI의 "폴더 추가" 옵션으로 연다.
// 검사: 절대 경로·실제 있는 폴더·'..' 없음·링크/junction은 실제 경로로 풀어서 다시 검사.
//       드라이브 루트·사용자 홈 전체·Windows 폴더는 거절. 금지 목록을 품은 상위 폴더는 경고(방장: C:\Work 통째로 허용).
const fs = require('node:fs');
const path = require('node:path');

const fail = (code, p) => Object.assign(new Error(), { code, path: p });
const norm = p => path.resolve(p).replace(/[\\/]+$/, '');
const same = (a, b, win) => (win ? a.toLowerCase() === b.toLowerCase() : a === b);
const inside = (child, parent, win) => { const c = win ? child.toLowerCase() : child, q = win ? parent.toLowerCase() : parent; return c === q || c.startsWith(q + path.sep); };

// 하나 검사 → { path(실제 경로), write, warn? } 또는 오류 코드
function checkOne(entry, { io = fs, platform = process.platform, home = '', windir = '', forbidden = [] } = {}) {
  const win = platform === 'win32';
  const raw = typeof entry === 'string' ? entry : entry?.path;
  const write = typeof entry === 'object' && entry ? entry.write !== false : true;
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 400) throw fail('FOLDER_PATH', raw);
  const p = raw.trim();
  if (!path.isAbsolute(p) || p.split(/[\\/]/).includes('..')) throw fail('FOLDER_PATH', p);
  let st; try { st = io.statSync(p); } catch { throw fail('FOLDER_MISSING', p); }
  if (!st.isDirectory()) throw fail('FOLDER_MISSING', p);
  let real; try { real = norm(io.realpathSync.native ? io.realpathSync.native(p) : io.realpathSync(p)); } catch { throw fail('FOLDER_MISSING', p); }
  // 비교 대상도 실제 경로로(윈도우 짧은 이름 RUNNER~1·junction·링크로 돌아오는 길 막기). 없는 경로는 그대로.
  const both = f => { const a = norm(f); let b = a; try { b = norm(io.realpathSync.native ? io.realpathSync.native(f) : io.realpathSync(f)); } catch { /* 없음 */ } return a === b ? [a] : [a, b]; };
  const homes = home ? both(home) : [], wins = windir ? both(windir) : [];
  for (const q of [norm(p), real]) {
    if (same(q, norm(path.parse(q).root), win) || q === '') throw fail('FOLDER_ROOT', p);
    if (homes.some(h => same(q, h, win))) throw fail('FOLDER_HOME', p);
    if (wins.some(w => inside(q, w, win))) throw fail('FOLDER_SYSTEM', p);
  }
  const fb = forbidden.filter(f => typeof f === 'string' && f).map(both);
  const holds = fb.filter(fs2 => fs2.some(f => inside(f, real, win)));
  const blocked = fb.find(fs2 => fs2.some(f => inside(real, f, win) || inside(norm(p), f, win)));
  if (blocked) throw fail('FOLDER_FORBIDDEN', p);
  return { path: real, write, ...(holds.length ? { warn: 'forbidden-inside' } : {}) };
}

// 목록 검사: 잘못된 건 빼고 이유를 돌려준다(한집은 켜지되 그 폴더만 안 열림)
function checkFolders(list, opts = {}) {
  const ok = [], errors = [];
  if (list !== undefined && !Array.isArray(list)) return { ok, errors: [{ code: 'FOLDER_LIST' }] };
  for (const e of (list || []).slice(0, 10)) {
    try { const r = checkOne(e, opts); if (!ok.some(x => same(x.path, r.path, opts.platform === 'win32'))) ok.push(r); }
    catch (err) { errors.push({ code: err.code || 'FOLDER_PATH', path: String(err.path ?? '') }); }
  }
  return { ok, errors };
}

// 금지 목록 감시: 실행 전후 파일 목록(이름·크기·시간)을 비교해 바뀐 것만 알려 준다. 값은 안 읽는다.
function snapshot(paths, { io = fs, maxFiles = 3000, depth = 4 } = {}) {
  const map = new Map();
  const walk = (p, d) => {
    if (map.size >= maxFiles) return;
    let st; try { st = io.lstatSync(p); } catch { return; }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) { if (d > depth) return; let names = []; try { names = io.readdirSync(p); } catch { return; } for (const n of names) walk(path.join(p, n), d + 1); return; }
    map.set(p, st.size + ':' + Math.floor(st.mtimeMs));
  };
  for (const p of paths) if (p) walk(p, 0);
  return map;
}
function changedBetween(a, b) {
  const out = [];
  for (const [k, v] of b) if (a.get(k) !== v) out.push(k);
  for (const k of a.keys()) if (!b.has(k)) out.push(k);
  return out;
}

module.exports = { checkOne, checkFolders, snapshot, changedBetween };
