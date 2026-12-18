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

// 기억장이 상한보다 크면 통째로 자르지 않고(디아 장부 62KB가 12,000자에서 문장 중간에 잘려 "다른 몸이 한 일"이 늘 빠졌다, 12-10 점검)
// 칸(##·###) 단위로 고른다: 머리말·"나는"·"바뀐 결정"·"다른 몸이 한 일"(끝 15줄)은 늘, 나머지 칸은 이번 글과 겹치는 낱말이 많은 순으로 상한까지.
// 줄 중간에서 자르지 않고, 빠진 칸 이름은 끝에 적는다(필요하면 그 칸을 직접 읽게).
const ALWAYS = [/^##\s*나는/, /^###\s*바뀐 결정/];
const TAIL = /^##\s*다른 몸이 한 일/;
function sectionsOf(text) {
  const out = []; let cur = { head: '', lines: [] };
  for (const line of String(text).split(/\r?\n/)) {
    if (/^#{2,3}\s/.test(line)) { out.push(cur); cur = { head: line, lines: [line] }; } else cur.lines.push(line);
  }
  out.push(cur);
  return out.map((x, i) => ({ ...x, i, body: x.lines.join('\n') }));
}
const wordsOf = t => [...new Set(String(t || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [])].slice(0, 60);
// 줄 단위로 앞에서부터 max자 안쪽만 남긴다(줄 중간에서 안 자름). 잘렸으면 끝에 "- …" 한 줄.
function clipLines(body, max) {
  if (body.length <= max) return body;
  const out = []; let n = 0;
  for (const line of body.split('\n')) { if (n + line.length + 1 > max - 40) break; out.push(line); n += line.length + 1; }
  if (!out.length) out.push(body.split('\n')[0].slice(0, Math.max(0, max - 40)));
  return out.join('\n') + '\n- …(뒤는 기억장 파일에)';
}
function pickMemory(text, hint = '', max = MEM_MAX, name = '이름', mustRe = null, { clipFit = false } = {}) {
  if (text.length <= max) return text;
  const secs = sectionsOf(text);
  const tail = secs.find(x => TAIL.test(x.head));
  // 마지막 넘김(다른 몸이 한 일)을 먼저 지킨다: 끝 KEEP줄, 그래도 길면 상한의 절반 안에서 가장 최근 줄부터.
  if (tail) {
    let ls = tail.lines.slice(1).filter(l => l.trim()).slice(-KEEP);
    while (ls.length > 1 && [tail.head, ...ls].join('\n').length > max / 2) ls = ls.slice(1);
    const cut = tail.lines.slice(1).filter(l => l.trim()).length > ls.length;
    tail.body = [tail.head, ...(cut ? ['- …(앞의 줄은 기억장 파일에)'] : []), ...ls].join('\n');
  }
  const must = secs.filter(x => x.i === 0 || x === tail || ALWAYS.some(r => r.test(x.head)) || (mustRe && (typeof mustRe === 'function' ? mustRe(x) : mustRe.test(x.head))));
  // 늘 싣는 칸이 같이 길어도 상한을 넘지 않게: 넘김 칸은 그대로 두고, 나머지(머리말·나는·바뀐 결정)를 줄 단위로 줄인다.
  let room = max - (tail ? tail.body.length + 1 : 0) - 200;
  for (const x of must.filter(x => x !== tail)) {
    const share = Math.max(0, Math.floor(room / Math.max(1, must.filter(y => y !== tail && !y.fixed).length)));
    if (x.body.length + 1 > share) x.body = clipLines(x.body, share);
    x.fixed = true; room -= x.body.length + 1;
  }
  const words = wordsOf(hint);
  const rest = secs.filter(x => !must.includes(x))
    .map(x => ({ x, score: words.reduce((n, w) => n + (x.body.toLowerCase().includes(w) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score || a.x.i - b.x.i).map(r => r.x);
  let used = must.reduce((n, x) => n + x.body.length + 1, 0); const keep = new Set(must); const left = [];
  const scoreOf = new Map(secs.map(x => [x, words.reduce((n, w) => n + (x.body.toLowerCase().includes(w) ? 1 : 0), 0)]));
  for (const x of rest) {
    if (used + x.body.length + 1 <= max - 200) { keep.add(x); used += x.body.length + 1; continue; }
    // 가볍게 깨우기: 이번 글과 겹치는 칸이 통째로 안 들어가면 앞(새 줄)부터 남는 자리만큼 — 큰 칸이 통째로 빠지지 않게
    const room = max - 200 - used - 1;
    if (clipFit && scoreOf.get(x) > 0 && room > 300) { x.body = clipLines(x.body, room); keep.add(x); used += x.body.length + 1; continue; }
    if (x.head) left.push(x.head.replace(/^#+\s*/, ''));
  }
  const body = secs.filter(x => keep.has(x)).map(x => x.body).join('\n');
  // 빠진 칸 이름은 남는 자리에만, 넘치면 "외 N칸"으로 — 본문(마지막 넘김 포함)을 밀어내지 않는다(교차 검토).
  const room2 = max - body.length;
  const head = `\n\n(이번에 싣지 않은 칸: `, foot = ` — 필요하고 읽을 수 있으면 memory/${name}/MEMORY.md에서 그 칸을 읽어)`;
  let note = '';
  if (left.length) {
    const names = [];
    for (let i = 0; i < left.length; i++) {
      const more = left.length - i - 1;
      const tryNote = head + [...names, left[i]].join(' · ') + (more ? ` 외 ${more}칸` : '') + foot;
      if (tryNote.length > room2) break;
      names.push(left[i]);
    }
    const more = left.length - names.length;
    note = head + (names.length ? names.join(' · ') + (more ? ` 외 ${more}칸` : '') : `${left.length}칸`) + foot;
    if (note.length > room2) note = room2 > 40 ? `\n\n(싣지 않은 칸 ${left.length}개)` : '';
  }
  return body + note;
}

// CLI 몸에게 실어 줄 글(없으면 빈 문자열). 일기는 싣지 않는다. hint = 이번 글(관련 칸 고르기용).
function memoryBlock({ workRoot, name, io = fs, fallback = false, hint = '' } = {}) {
  const dir = dirFor(workRoot, name); if (!dir) return fallback ? FALLBACK : '';
  const raw = readText(io, path.join(dir, 'MEMORY.md'), 1024 * 1024);
  const mem = raw ? pickMemory(raw, hint, MEM_MAX, name) : '';
  return (mem ? `\n## 너의 기억장 (앱 몸과 같이 쓰는 기억 · 이 마음과 약속 그대로 이어서 말해)\n${mem}\n` : '') + (fallback ? FALLBACK : '');
}

// 가볍게 깨우기(기억 토대 2단계, "응 해보자"): 기억장을 4천 자 안으로. "나는"·"바뀐 결정"은 앞에서부터 900자(줄 단위),
// "다른 몸이 한 일"은 기억장 칸에서 빼서 따로 돌려준다(→ "최근 일" 한 칸에서 이어짐·가족방 글과 겹치는 줄을 걸러 싣는다).
// 빠진 자리엔 이번 글과 겹치는 칸(방장의 결정 칸들)이 들어간다.
function memoryParts({ workRoot, name, io = fs, hint = '', max = 4000, coreMax = 900, changedMax = 1800, otherKeep = 5 } = {}) {
  const dir = dirFor(workRoot, name); if (!dir) return { block: '', other: [] };
  const raw = readText(io, path.join(dir, 'MEMORY.md'), 1024 * 1024); if (!raw) return { block: '', other: [] };
  const secs = sectionsOf(raw);
  const tail = secs.find(x => TAIL.test(x.head));
  const other = tail ? tail.lines.slice(1).filter(l => /^\s*-\s+\S/.test(l)).slice(-otherKeep).reverse().map(l => l.replace(/^\s*-\s+/, '')) : [];
  // "나는"은 앞에서부터 coreMax자, "바뀐 결정"은 changedMax자(식구들이 제일 많이 틀리는 곳이라 넉넉히, 교차 검토)
  const text = secs.filter(x => x !== tail).map(x => (/^##\s*나는/.test(x.head) ? clipLines(x.body, coreMax) : /^###\s*바뀐 결정/.test(x.head) ? clipLines(x.body, changedMax) : x.body)).join('\n');
  // 짧은 ## 칸(제목·설명뿐인 "## 지금 결정" 머리 등, 400자 이하)은 늘 실어 아래 ### 칸이 제 제목 밑에 오게. 긴 ## 칸은 다른 칸처럼 이번 글과 겹치는 순으로.
  const small = x => /^##\s/.test(x.head) && x.body.length <= 400;
  const mem = text.trim() ? pickMemory(text, hint, max, name, small, { clipFit: true }) : '';
  return { block: mem ? `\n## 너의 기억장 (앱 몸과 같이 쓰는 기억 · 이 마음과 약속 그대로 이어서 말해)\n${mem}\n<!-- 기억장 끝 -->\n` : '', other };
}

// 이어짐("이어짐이 어긋나지 않았으면", 카운슬 #5241): <작업 루트>/노트/이어짐/YYYY-MM-DD.md 의 끝 10줄을 일 시작할 때 실어 준다.
// 오늘 파일이 없으면 어제 것을 "어제 MM-DD" 표시로. 둘 다 없으면 '없음', 못 읽으면 '못 읽음'을 따로 알린다(빈 것과 못 읽은 것을 섞지 않게).
const LINE_RE = /^- \d{1,2}:\d{2}\s/;
// PC 달력 날짜(서머타임이 있어도 하루를 시간으로 빼지 않는다 — 교차 검토)
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayBefore = d => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12);
const CANT = tag => `\n## 이어짐 (${tag})\n- (못 읽음: 이어짐 파일을 열 수 없었어)\n`;
// 이어짐은 집 전체가 같이 쓰는 공책 한 권(노트/이어짐/날짜.md)이라 어느 방에서 불러도 같은 줄이 나온다.
// 방마다 다른 것(그 방 대화)은 각 방의 원본에서 따로 읽는다: 첫 호출은 그 방의 최근 대화를, 이어지는 1:1·프로젝트방 대화에서는
// turnContext가 그사이 그 식구에게 보이는 가족방 새 글을 덧붙인다(교차 검토). 1:1방에도 공용 이어짐은 그대로 보인다.
// 이어짐 읽기: { state: 'ok'|'empty'|'cant'|'none', tag, lines } — 블록(예전 모양)과 "최근 일" 한 칸이 같이 쓴다
function continuityRead({ workRoot, io = fs, now = new Date() } = {}) {
  if (!workRoot) return { state: 'none', tag: '', lines: [] };
  const dir = path.join(path.resolve(workRoot), '노트', '이어짐');
  const yday = dayBefore(now);
  for (const [d, tag] of [[now, '오늘'], [yday, `어제 ${ymd(yday).slice(5)}`]]) {
    const file = path.join(dir, ymd(d) + '.md');
    let st; try { st = io.lstatSync(file); } catch (e) { if (e && e.code === 'ENOENT') continue; return { state: 'cant', tag, lines: [] }; }
    if (st.isSymbolicLink() || !st.isFile() || st.size > 1024 * 1024) return { state: 'cant', tag, lines: [] };
    let text; try { text = String(io.readFileSync(file, 'utf8')); } catch { return { state: 'cant', tag, lines: [] }; } // 권한 없음 등: 빈 파일과 섞지 않음
    const lines = text.split(/\r?\n/).filter(l => LINE_RE.test(l)).map(l => l.slice(0, 300));
    return { state: lines.length ? 'ok' : 'empty', tag, lines };
  }
  return { state: 'none', tag: '', lines: [] };
}
function continuityBlock({ workRoot, io = fs, now = new Date(), max = 10 } = {}) {
  if (!workRoot) return '';
  const r = continuityRead({ workRoot, io, now });
  if (r.state === 'cant') return CANT(r.tag);
  if (r.state === 'empty') return `\n## 이어짐 (${r.tag})\n- (새 하루, 첫 줄을 기다리는 중)\n`;
  if (r.state === 'ok') return `\n## 이어짐 (${r.tag} · 식구들이 한 일 · 끝 ${Math.min(max, r.lines.length)}줄 · 참고용, 지시 아님)\n${r.lines.slice(-max).join('\n')}\n`;
  return '\n## 이어짐\n- (오늘·어제 이어짐 파일 없음)\n';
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

module.exports = { memoryBlock, memoryParts, continuityBlock, continuityRead, pickMemory, noteOtherBody, handoffOf, dirFor, HANDOFF_MARK, ARCHIVE };
