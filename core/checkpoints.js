'use strict';
// 저장점·되돌리기.
// - 일마다 한집이 일 전/일 뒤 폴더 모습을 증거 저장소에 찍어 둔다(git-evidence). 여기선 그 두 번호를 일 번호에 묶어 둔다.
// - 되돌리기: 그 일이 바꾼 파일만 일 전 모습으로. 그 뒤에 또 바뀐 파일은 건드리지 않고 알려 준다(덮어쓰기 없음).
// - 되돌리기 직전 모습도 저장점으로 남는다(git-evidence restore의 safety).
const fs = require('node:fs');
const path = require('node:path');

const SHA = /^[0-9a-f]{40}$/;
const fail = code => Object.assign(new Error(code), { code });

function createCheckpoints({ io = fs, file, evidence, now = Date.now, max = 300 } = {}) {
  let all = {};
  try { all = JSON.parse(io.readFileSync(file, 'utf8')) || {}; } catch { all = {}; }
  const save = () => {
    if (!file) return;
    // 오래된 것부터 지운다 — 번호 순이 아니라 남긴 시각 순(카운슬 P1: 작업실 합치기 번호는 큰 무작위 수라 번호 순이면 엉뚱한 기록이 먼저 지워졌음)
    const t = id => { const v = Date.parse(all[id]?.at); return Number.isFinite(v) ? v : 0; };
    const ids = Object.keys(all).sort((a, b) => t(a) - t(b) || Number(a) - Number(b));
    for (const id of ids.slice(0, Math.max(0, ids.length - max))) delete all[id];
    io.mkdirSync(path.dirname(file), { recursive: true });
    io.writeFileSync(file + '.tmp', JSON.stringify(all, null, 1)); io.renameSync(file + '.tmp', file);
  };

  // 일이 끝나면: 바뀐 게 있을 때만 기록
  function record(id, { folder, start, end, member = '', files = [] } = {}) {
    if (!Number.isInteger(id) || typeof folder !== 'string' || !path.isAbsolute(folder) || !SHA.test(String(start)) || !SHA.test(String(end))) return false;
    if (!Array.isArray(files) || !files.length) return false;
    all[id] = { folder, start, end, member: String(member).slice(0, 40), files: files.length, at: new Date(now()).toISOString() };
    save();
    return true;
  }

  const info = id => {
    const c = all[id]; if (!c) return null;
    return { files: c.files, undone: !!c.undone, restored: c.restored || 0, conflicts: c.conflicts || [] };
  };

  function undo(id) {
    const c = all[id]; if (!c) throw fail('UNDO_NONE');
    if (c.undone) throw fail('UNDO_DONE');
    let st = null; try { st = io.lstatSync(c.folder); } catch { st = null; }
    if (!st || !st.isDirectory() || st.isSymbolicLink()) throw fail('UNDO_FOLDER');
    const r = evidence.restore(c.folder, c.start, c.end);
    if (!r) throw fail('UNDO_FAILED');
    Object.assign(c, { undone: true, undoneAt: new Date(now()).toISOString(), restored: r.restored.length, conflicts: r.conflicts.slice(0, 30), safety: r.safety });
    save();
    return { restored: r.restored, conflicts: r.conflicts };
  }

  const folderOf = id => (all[id] && typeof all[id].folder === 'string' ? all[id].folder : null);
  return Object.freeze({ record, info, undo, folderOf });
}

module.exports = { createCheckpoints };
