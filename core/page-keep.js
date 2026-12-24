'use strict';
// 고치기 전 모습 하나 간직하기(12-22 카운슬, 루나 #6935 "잘못 말하면 망가지나?"): 끝까지 만들기에서 더 고치기 전에 프로젝트 파일을 베껴 두고, 마음에 안 들면 되돌린다.
// Git이 없는 PC에서도 된다. 되돌리기는 지우지 않는다 — 고친 모습도 같은 자리에 간직해서 한 번 더 누르면 다시 고친 모습으로.
const fs = require('node:fs'), path = require('node:path');
// 한집·멤버가 일마다 쓰는 기록·안내 파일은 되돌릴 것이 아니다
const SKIP = new Set(['node_modules', '진행기록.md', 'CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'HANJIP_REQUEST.md', 'report.md']);
const MAX_FILES = 2000, MAX_BYTES = 100 * 1024 * 1024;

function list(dir) {
  const out = []; let bytes = 0;
  const walk = rel => { for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP.has(e.name) || e.isSymbolicLink()) continue; const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(r); else if (e.isFile()) { bytes += fs.statSync(path.join(dir, r)).size; out.push(r); if (out.length > MAX_FILES || bytes > MAX_BYTES) throw Object.assign(new Error('KEEP_BIG'), { code: 'KEEP_BIG' }); } } };
  walk(''); return out;
}
const copy = (from, to, files) => { for (const f of files) { fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true }); fs.copyFileSync(path.join(from, f), path.join(to, f)); } };
// 간직하기: 새 자리에 다 베낀 뒤에만 바꿔 끼운다. 너무 크거나 못 읽으면 false(되돌리기 단추를 안 보여 준다)
function keep(folder, dir) {
  const next = dir + '.new'; try { fs.rmSync(next, { recursive: true, force: true }); fs.mkdirSync(next, { recursive: true }); copy(folder, next, list(folder)); fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(next, dir); return true; }
  catch { try { fs.rmSync(next, { recursive: true, force: true }); } catch { /* 다음에 */ } return false; }
}
// 바꿔 끼우기: 지금 모습 ↔ 간직한 모습. 지금 모습을 다 베낀 뒤에야 폴더에 손댄다
function swap(folder, dir) {
  const now = dir + '.now'; fs.rmSync(now, { recursive: true, force: true }); fs.mkdirSync(now, { recursive: true });
  const cur = list(folder), old = list(dir); copy(folder, now, cur);
  try { copy(dir, folder, old); const had = new Set(old); for (const f of cur) if (!had.has(f)) fs.rmSync(path.join(folder, f), { force: true }); }
  catch (e) { copy(now, folder, cur); throw e; }   // 중간에 막히면(파일이 열려 있음 등) 지금 모습으로
  fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(now, dir); return { files: old.length };
}
module.exports = { keep, swap, list };
