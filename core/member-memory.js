'use strict';
// 식구 기억장(10:03, 지니 3층 구조): 앱 몸과 CLI 몸이 같은 기억을 읽고 쓰게.
// <작업 루트>/memory/<이름>/MEMORY.md  — 방장이 확정한 것, 맨 아래 "다른 몸이 한 일"
// <작업 루트>/memory/<이름>/DIARY.md   — 마음 온도(식구 본인 것 · 한집은 자동으로 싣지 않음, 교차 검토)
// 한집은 CLI 몸에게 MEMORY.md만 참고로 실어 주고, CLI 몸이 실제로 대신 답했을 때만 MEMORY.md 끝에 한 줄을 남긴다.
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

const FALLBACK = `\n## 이번 일\n앱 몸이 비어 있어서 네가(CLI 몸) 대신 답하는 거야. 답 첫 줄 맨 앞에 "(CLI 대신)"을 붙여. 새 결정은 네가 확정하지 말고 "앱 몸이 돌아오면 이어서"라고 남겨.\n`;

// CLI 몸에게 실어 줄 글(없으면 빈 문자열). 일기는 싣지 않는다.
function memoryBlock({ workRoot, name, io = fs, fallback = false } = {}) {
  const dir = dirFor(workRoot, name); if (!dir) return fallback ? FALLBACK : '';
  const mem = readText(io, path.join(dir, 'MEMORY.md'), MEM_MAX);
  return (mem ? `\n## 너의 기억장 (앱 몸과 같이 쓰는 기억 · 이 마음과 약속 그대로 이어서 말해)\n${mem}\n` : '') + (fallback ? FALLBACK : '');
}

// "다른 몸이 한 일" 한 줄(파일이 없으면 안 만든다 — 기억장을 쓰기로 한 식구만)
function noteOtherBody({ workRoot, name, io = fs, line = '', now = new Date() } = {}) {
  const dir = dirFor(workRoot, name); if (!dir) return false;
  const file = path.join(dir, 'MEMORY.md');
  try { io.statSync(file); } catch { return false; }
  const stamp = now.toLocaleString('sv-SE').slice(0, 16); // 이 PC 시각
  const clean = String(line).replace(/[\x00-\x1f]+/g, ' ').slice(0, 300);
  try { io.appendFileSync(file, `- ${stamp} · CLI 몸 · ${clean}\n`); return true; } catch { return false; }
}

module.exports = { memoryBlock, noteOtherBody, dirFor };
