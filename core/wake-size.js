'use strict';
// 깨어날 때 짐 재기(기억 토대 0단계, "한집 기억 토대 계획 문서는 그대로 실행해보자").
// 식구가 일을 시작할 때 읽는 안내문을 칸(## 제목)마다 글자 수로 재서 한 줄씩 남긴다. 식구의 행동은 하나도 바꾸지 않는다.
// 남기는 건 숫자와 한집이 정한 칸 이름뿐(본문·방 이름·소제목은 안 남김).
const fs = require('node:fs');
const path = require('node:path');

// 남겨도 되는 칸 이름: 한집 코드가 정한 제목과 장부의 뼈대 제목만(교차 검토). 방 이름·소제목·작업 제목 같은 글은
// 기록에 남기지 않는다 — 모르는 제목은 새 칸을 만들지 않고 바로 앞 칸에 글자 수만 더한다. 제목 뒤 덧말(방 이름 등)은 버린다.
const KNOWN = ['이어짐', '한집 기억', '흐름 설명서 쓰는 법', '한집 지금 상황', '최근 커밋', '지난 대화', '적용된 스킬', '이번 일', '이 프로젝트의 지난 작업',
  '이 폴더의 지도', '이 방 지침', '우리 집 공통 지침', '시간 제한', '너의 기억장', '기본 설정', '그사이 앱 입구의 네가', '그사이 가족방 새 글',
  '나는', '다른 몸이 한 일', '지금 결정', '열린 고리', '가족', '최근 일', '바로 앞 글', '이번 일에 맞는 스킬'];
const nameOf = t => {
  if (/^\S+ 규칙( |$)/.test(t)) return '방장 규칙';
  if (/^\S+ 최근 글( |$)/.test(t)) return '방 최근 글';
  return KNOWN.find(k => t === k || t.startsWith(k + ' ') || t.startsWith(k + ':') || t.startsWith(k + '(')) || null;
};
const MAX_BYTES = 2 * 1024 * 1024;   // 넘으면 .1로 옮기고 새로 시작(옛 .1은 덮임)
const len = s => [...String(s || '')].length;

// 안내문 → { total, sections: [{ title, chars }] }. 아는 제목만 칸이 되고 같은 제목은 합친다. 첫 칸 앞은 '(머리)'.
function measure(text) {
  const s = String(text || '');
  const order = [], sums = new Map();
  let title = '(머리)';
  const add = (t, n) => { if (!sums.has(t)) { sums.set(t, 0); order.push(t); } sums.set(t, sums.get(t) + n); };
  const lines = s.split('\n');
  lines.forEach((line, i) => {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    const known = m ? nameOf(m[1]) : null;
    if (known) title = known;
    add(title, len(line) + (i < lines.length - 1 ? 1 : 0));   // 줄바꿈도 한 글자, 마지막 빈 조각은 0
  });
  const sections = order.map(t => ({ title: t, chars: sums.get(t) })).filter(x => x.chars > 0);
  return { total: len(s), sections };
}

// 일꾼이 넘긴 날것 → 한 줄 기록. guide는 안내문 원문, handoff·news는 프롬프트 앞에 붙는 지난 대화 길이(글자 수).
function entry({ name, kind, chat = false, resume = false, guide = '', handoff = 0, news = 0, at = Date.now() } = {}) {
  const g = measure(guide);
  const h = Number.isSafeInteger(handoff) && handoff > 0 ? handoff : 0;
  const n = Number.isSafeInteger(news) && news > 0 ? news : 0;
  // 실제로 붙는 쪽: 이어 가는 세션이면 소식(news), 새 세션이면 이어 붙이기(handoff)
  const extra = resume ? n : h;
  return { at: new Date(at).toISOString(), name: String(name || '').slice(0, 40), kind: String(kind || '').slice(0, 40), chat: !!chat, resume: !!resume,
    guide: g.total, handoff: h, news: n, carried: g.total + extra, sections: g.sections };
}

function record(file, e, { io = fs } = {}) {
  io.mkdirSync(path.dirname(file), { recursive: true });
  let size = 0; try { size = io.statSync(file).size; } catch { size = 0; }
  if (size > MAX_BYTES) { try { io.renameSync(file, file + '.1'); } catch { /* 못 옮기면 이어 씀 */ } }
  io.appendFileSync(file, JSON.stringify(e) + '\n');
}

// 기록 → 식구별 요약 { 이름: { count, last, max, avg, lastSections } }
function summarize(lines) {
  const by = new Map();
  for (const raw of lines) {
    let e = null; try { e = JSON.parse(raw); } catch { continue; }
    if (!e || typeof e.name !== 'string' || !Number.isFinite(e.carried)) continue;
    const s = by.get(e.name) || { count: 0, sum: 0, max: 0, last: null };
    s.count++; s.sum += e.carried; s.max = Math.max(s.max, e.carried); s.last = e;
    by.set(e.name, s);
  }
  const out = {};
  for (const [n, s] of by) out[n] = { count: s.count, avg: Math.round(s.sum / s.count), max: s.max, last: s.last.carried, guide: s.last.guide,
    handoff: s.last.handoff, news: s.last.news, at: s.last.at, sections: [...(s.last.sections || [])].sort((a, b) => b.chars - a.chars) };
  return out;
}

module.exports = { measure, entry, record, summarize, MAX_BYTES };
