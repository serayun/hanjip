'use strict';
// 한집 스킬 내보내기(1.2 — 11-22 카운슬 결정 9항): 한집 원본 skills/<이름>.md 한 장에서, 다른 도구가 읽는 모양(<이름>/SKILL.md)을 만든다.
// 사용: node pc/skills-export.cjs --to <폴더> [--only handoff,debugging]
//   <폴더>/.agents/skills/<이름>/SKILL.md  — Codex·Antigravity가 읽는 자리
//   <폴더>/.claude/skills/<이름>/SKILL.md  — Claude Code가 읽는 자리
// 원본은 한집 skills/ 하나뿐. 내보낸 것은 사본이라 한집이 새로워져도 저절로 안 바뀐다 → 다시 내보내면 된다.
// 이 스크립트가 만든 파일(MARK가 있는 것)만 덮어쓰고, 사람이 둔 같은 이름의 스킬은 건드리지 않는다.
// 남은 틈(알고 둠): 확인과 쓰기 사이에 누가 폴더를 링크로 바꿔치기하는 것까지는 Node 기본 기능으로 완전히 못 막는다 — 믿을 수 있는 내 폴더에만 내보낼 것.
// "내보냄"은 "그 도구에서 실제로 불림"과 다르다 — 불리는지는 도구에서 따로 확인해야 한다.
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const MARK = '<!-- hanjip-skills-export: 한집 skills/에서 내보낸 사본. 고치려면 원본을 고치고 다시 내보내세요. -->';
const ID = /^[a-z][a-z0-9-]{0,59}$/;
const TARGETS = Object.freeze(['.agents/skills', '.claude/skills']);
const FOOT = '\n\n## 한집 없이 쓸 때\n한집·가족방·우체통을 말하는 대목은 지금 쓰는 도구에서 할 수 있는 같은 일로 바꿔서 한다. 할 수 없으면 건너뛰지 말고 답에 "못 한 것"으로 적는다. 돈·공개·되돌릴 수 없는 삭제·열쇠는 이 도구에서 초안과 검토까지만 하고 사람에게 넘긴다.\n';
const fail = code => Object.assign(new Error(code), { code });

// 설명은 200자 안(여러 도구의 상한 가운데 가장 짧은 쪽), 한 줄
function describe(entry, id) {
  const text = [entry?.name, entry?.description].filter(s => typeof s === 'string' && s.trim()).join(' — ').replace(/\s+/g, ' ').trim() || id;
  return text.length > 200 ? text.slice(0, 199) + '…' : text;
}
function render(id, body, entry) {
  return `---\nname: ${id}\ndescription: ${JSON.stringify(describe(entry, id))}\n---\n${MARK}\n\n${String(body).replace(/\r\n/g, '\n').trimEnd()}${FOOT}`;
}

// to 아래로 segs를 한 칸씩 만든다. 이미 있는 칸이 진짜 폴더가 아니거나(링크·정션·파일) 실제 경로가 to 밖이면 null
function safeDir(io, realTo, to, segs) {
  let cur = to;
  for (const seg of segs) {
    cur = path.join(cur, seg);
    let st = null; try { st = io.lstatSync(cur); } catch (e) { if (e?.code !== 'ENOENT') return null; }
    if (st) { if (st.isSymbolicLink() || !st.isDirectory()) return null; }
    else { try { io.mkdirSync(cur); } catch { return null; } }
    let real = ''; try { real = io.realpathSync(cur); } catch { return null; }
    if (real !== realTo && !real.startsWith(realTo + path.sep)) return null;
  }
  return cur;
}

function exportSkills({ root = ROOT, to, only = null, io = fs } = {}) {
  if (typeof to !== 'string' || !path.isAbsolute(to)) throw fail('EXPORT_TO');
  try { if (!io.statSync(to).isDirectory()) throw 0; } catch { throw fail('EXPORT_TO'); }
  const realTo = io.realpathSync(to);
  const dir = path.join(root, 'skills');
  let index = {}; try { index = JSON.parse(io.readFileSync(path.join(dir, 'index.json'), 'utf8')); } catch { index = {}; }
  const all = io.readdirSync(dir).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).filter(id => ID.test(id) && index[id]).sort();
  const want = only ? only.map(String) : all;
  const written = [], skipped = [];
  for (const id of want) {
    if (!ID.test(id) || !all.includes(id)) { skipped.push({ id, why: 'unknown' }); continue; }
    const text = render(id, io.readFileSync(path.join(dir, id + '.md'), 'utf8'), index[id]);
    for (const t of TARGETS) {
      const segs = [...t.split('/'), id], file = path.join(to, ...segs, 'SKILL.md');
      // 폴더를 한 칸씩 내려가며 만든다 — 중간에 링크·정션이 있으면 --to 밖으로 새니까 그 자리는 건너뜀(교차 검토)
      const dir = safeDir(io, realTo, to, segs);
      if (!dir) { skipped.push({ id, file, why: 'link' }); continue; }
      let st = null; try { st = io.lstatSync(file); } catch (e) { if (e?.code !== 'ENOENT') { skipped.push({ id, file, why: 'unreadable' }); continue; } }
      if (!st) {
        // 새 파일: 그사이 누가 만들었으면 덮어쓰지 않게 배타적으로
        try {
          const real = io.realpathSync(dir); if (real !== realTo && !real.startsWith(realTo + path.sep)) throw 0;
          io.writeFileSync(file, text, { flag: 'wx' }); written.push(file);
        } catch { skipped.push({ id, file, why: 'not-ours' }); }
        continue;
      }
      // 하드링크(이름이 둘 이상인 파일)는 다른 곳의 파일과 한 몸이라 안 건드림(교차 검토)
      if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1) { skipped.push({ id, file, why: 'link' }); continue; }
      // 있는 파일: 읽어서 우리가 만든 사본임을 확인했을 때만 고침. 못 읽으면 안 건드림
      let cur = null; try { cur = io.readFileSync(file, 'utf8'); } catch { skipped.push({ id, file, why: 'unreadable' }); continue; }
      if (!cur.includes(MARK)) { skipped.push({ id, file, why: 'not-ours' }); continue; }
      // 고칠 때는 옆에 새 파일을 만들어 이름을 바꿔 끼움 — 있던 파일 안에 덮어쓰지 않음. 바로 앞에서 폴더가 아직 --to 안인지 한 번 더 봄.
      const tmp = file + '.hanjip-tmp';
      try {
        const real = io.realpathSync(dir); if (real !== realTo && !real.startsWith(realTo + path.sep)) throw 0;
        try { io.unlinkSync(tmp); } catch { /* 없음 */ }
        io.writeFileSync(tmp, text, { flag: 'wx' });
        io.renameSync(tmp, file);
        written.push(file);
      } catch { try { io.unlinkSync(tmp); } catch { /* 없음 */ } skipped.push({ id, file, why: 'link' }); }
    }
  }
  return { written, skipped };
}

function main(argv = process.argv.slice(2), { out = console.log, root = ROOT } = {}) {
  const at = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const to = at('--to'), only = at('--only');
  if (!to) { out('사용: node pc/skills-export.cjs --to <폴더> [--only 이름,이름]'); return 2; }
  try {
    const r = exportSkills({ root, to: path.resolve(to), only: only ? only.split(',').map(s => s.trim()).filter(Boolean) : null });
    out(`내보냄 ${r.written.length}개 파일` + (r.skipped.length ? ` · 건너뜀 ${r.skipped.length}개(${r.skipped.map(s => s.id + ':' + s.why).join(', ')})` : ''));
    out('내보낸 것은 사본이에요. 그 도구에서 실제로 불리는지는 따로 확인해 주세요.');
    return 0;
  } catch (e) { out(e.code === 'EXPORT_TO' ? '폴더를 찾지 못했어요: ' + to : '내보내기 실패: ' + (e.code || e.message)); return 1; }
}

if (require.main === module) process.exitCode = main();
module.exports = { exportSkills, render, describe, main, MARK, TARGETS };
