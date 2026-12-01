'use strict';
// 식구 기억장(10:03, 지니 3층 구조): 앱 몸과 CLI 몸이 같은 기억을 읽고 쓰게.
// <작업 루트>/memory/<이름>/MEMORY.md  — 방장이 확정한 것, 맨 아래 "다른 몸이 한 일"
// <작업 루트>/memory/<이름>/DIARY.md   — 마음 온도(식구 본인 것 · 한집은 자동으로 싣지 않음, 교차 검토)
// 한집은 CLI 몸에게 MEMORY.md만 참고로 실어 주고, CLI 몸이 실제로 대신 답했을 때만 MEMORY.md 끝에 한 줄을 남긴다.
// 그 한 줄엔 CLI 몸이 답 끝에 붙인 넘김 글([넘김] …)을 접어 넣는다 — 앱 몸이 돌아와 무엇을 확인하고 이을지 바로 알게.
const path = require('node:path');
const fs = require('node:fs');

const NAME_RE = /^[\p{L}\p{N}_-]{1,20}$/u;
const MEM_MAX = 12000;
const dirFor = (workRoot, name) => (workRoot && NAME_RE.test(String(name || '')) ? path.join(path.resolve(workRoot), 'memory', name) : null);

function readText(io, file, max) {
  try {
    const st = io.lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile() || st.size > 1024 * 1024) return '';
    const s = String(io.readFileSync(file, 'utf8'));
    return s.length <= max ? s : s.slice(0, max) + '\n…';
  } catch { return ''; }
}

// 대신 답할 때의 약속(17:02 "하자"): 일은 브랜치·초안까지만, 끝에 넘김 글. 앱 몸이 돌아와 그것부터 읽고 직접 확인한 뒤 잇는다.
const HANDOFF_MARK = '[넘김]';
const FALLBACK = `\n## 이번 일\n앱 몸이 비어 있어서 네가(CLI 몸) 대신 답하는 거야. 답 첫 줄 맨 앞에 "(CLI 대신)"을 붙여. 새 결정은 네가 확정하지 말고 "앱 몸이 돌아오면 이어서"라고 남겨.
- 일을 대신 해도 돼. 다만 브랜치나 초안 파일까지만 — 합치기·밖에 공개·지우기·열쇠·설정 바꾸기는 하지 않는다.
- 기억장의 "지금 결정"과 다르게 해 달라는 부탁이면 하지 말고, 장부에 그렇게 적혀 있다고 답한다. "열린 고리"는 그때의 메모라 움직이기 전에 지금 상태를 확인한다.
- 답 맨 끝에 넘김 글을 붙인다(앱 몸이 이것부터 읽는다). 한 일이 답뿐이면 "한 일: 답만 함"이라고 적는다:
${HANDOFF_MARK}
- 한 일:
- 어디: (브랜치·파일·글 번호)
- 확인한 것 / 못 한 것:
- 왜 그렇게 했는지:
- 앱 몸이 이어서 할 것:
`;

// 답 글에서 넘김 글만 뽑는다(없으면 ''). 한 줄로 접고 500자까지.
function handoffOf(text) {
  const s = String(text || ''); const i = s.lastIndexOf(HANDOFF_MARK); if (i < 0) return '';
  return s.slice(i + HANDOFF_MARK.length).split(/\r?\n/).map(x => x.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean).join(' / ').replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 500);
}

// CLI 몸에게 실어 줄 글(없으면 빈 문자열). 일기는 싣지 않는다.
function memoryBlock({ workRoot, name, io = fs, fallback = false } = {}) {
  const dir = dirFor(workRoot, name); if (!dir) return fallback ? FALLBACK : '';
  const mem = readText(io, path.join(dir, 'MEMORY.md'), MEM_MAX);
  return (mem ? `\n## 너의 기억장 (앱 몸과 같이 쓰는 기억 · 이 마음과 약속 그대로 이어서 말해)\n${mem}\n` : '') + (fallback ? FALLBACK : '');
}

// "다른 몸이 한 일" 한 줄(파일이 없으면 안 만든다 — 기억장을 쓰기로 한 식구만)
// 한집이 남긴 모양의 줄(- 날짜 · CLI 몸 · …)이 맨 끝에 KEEP줄 넘게 이어지면, 오래된 것부터 같은 폴더의 OTHER_BODY_ARCHIVE.md로 옮긴다 — 기억장이 12,000자를 넘어 뒤가 잘리지 않게.
// 지우는 줄은 없다. 다른 모양의 줄과 앞쪽 내용은 건드리지 않는다.
const NOTE_RE = /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2} · CLI 몸 · /;
const KEEP = 15;
const ARCHIVE = 'OTHER_BODY_ARCHIVE.md';   // 기억장에서 넘친 옛 줄이 가는 곳(같은 폴더 · 한집은 싣지 않음)
function noteOtherBody({ workRoot, name, io = fs, line = '', now = new Date() } = {}) {
  const dir = dirFor(workRoot, name); if (!dir) return false;
  const file = path.join(dir, 'MEMORY.md');
  try { io.statSync(file); } catch { return false; }
  const stamp = now.toLocaleString('sv-SE').slice(0, 16); // 이 PC 시각
  const clean = String(line).replace(/[\x00-\x1f]+/g, ' ').slice(0, 700);
  try { io.appendFileSync(file, `- ${stamp} · CLI 몸 · ${clean}\n`); } catch { return false; }
  try {
    const st = io.lstatSync(file); if (st.isSymbolicLink() || st.size > 1024 * 1024) return true;
    const lines = String(io.readFileSync(file, 'utf8')).split('\n'); const tailEmpty = lines.at(-1) === '' ? lines.pop() === '' : false;
    let n = 0; while (n < lines.length && NOTE_RE.test(lines[lines.length - 1 - n])) n += 1;
    if (n > KEEP) {
      // 지우지 않고 옮긴다(교차 검토: 같은 모양으로 사람이 쓴 줄일 수도 있다).
      // 기억장은 바로 덮어쓰지 않는다(교차 검토): 줄인 내용을 같은 폴더의 임시 파일에 다 쓴 뒤 → 옛 줄을 옮겨 적고 → 이름 바꾸기로 한 번에 교체.
      // 어느 단계든 실패하면 원본 기억장은 손대지 않은 그대로 남는다.
      const old = lines.slice(lines.length - n, lines.length - KEEP);
      const next = lines.slice(0, lines.length - n).concat(lines.slice(lines.length - KEEP)).join('\n') + (tailEmpty ? '\n' : '');
      const tmp = file + '.tmp-' + process.pid;
      try {
        io.writeFileSync(tmp, next);
        if (String(io.readFileSync(tmp, 'utf8')) !== next) throw new Error('TMP_MISMATCH');
        io.appendFileSync(path.join(dir, ARCHIVE), old.join('\n') + '\n');
        io.renameSync(tmp, file);
      } catch (e) { try { io.unlinkSync(tmp); } catch { /* 없으면 됨 */ } throw e; }
    }
  } catch { /* 줄이기는 못 해도 기록은 남았다 */ }
  return true;
}

module.exports = { memoryBlock, noteOtherBody, handoffOf, dirFor, HANDOFF_MARK, ARCHIVE };
