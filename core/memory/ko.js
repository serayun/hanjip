'use strict';
// 한국어 검색 처리. 세라랩 0.8.0 retrieval.py(strip_ko_particles · extract_query_features)의 규칙을 그대로 옮겼다.
// 낱말 목록은 원본에서 뽑은 것(순서가 뜻이 있음: 긴 조사부터 뗀다). 고치려면 test/memory-ko.test.js의 기준과 같이.
const PARTICLES = ['에서부터', '으로부터', '이라고는', '이라서', '이어서', '에서는', '으로는', '에게서', '한테서', '이라고', '이라며', '이라면', '이라도', '같은데', '인가요', '할까요', '했는지', '했었지', '했잖아', '했는데', '했던', '했지', '했어', '할까', '인가', '일까', '이란', '라는', '에서', '으로', '에게', '한테', '보다', '처럼', '만큼', '까지', '부터', '이나', '거나', '라도', '마저', '조차', '대해', '관해', '위한', '위해', '대한', '관한', '이고', '이며', '이면', '이지', '이야', '잖아', '은', '는', '이', '가', '을', '를', '의', '에', '로', '와', '과', '도', '만', '랑', '며', '고'];
const STOP = new Set(['거', '것', '그거', '나는', '내가', '대해', '말해줘', '무엇', '무엇을', '뭐야', '뭔가', '알려줘', '어디', '어떤', '어떻게', '언제', '엄마', '엄마가', '없는', '없어', '왜', '우리', '우리가', '이거', '이야기', '있는', '있던', '있어', '저거', '지금', '찾아줘']);
const GENERIC = new Set(['결과', '경우', '계속', '고유', '고유값', '과거', '관련', '구분', '구조', '기록', '기반', '기준', '나눈', '내용', '누구', '대한', '대해', '대화', '데이터', '만든', '메시지', '몇개', '무엇', '무엇인가요', '문서', '문제', '바꾼', '방법', '방식', '보여', '부분', '사용', '사이트', '상태', '생각', '설명', '설정', '설정값', '알려', '어디', '어떤', '어떻게', '언제', '얼마', '오류', '유도', '이야기', '이유', '인가', '인가요', '인터넷', '있어', '적힌', '전체', '정리', '정했', '제외', '제한', '증명', '지금', '찾아', '초기', '최근', '컴퓨터', '포함', '프로그램', '했어', '했지', '현재', '확인', '후보']);

const EDGE = /^[\s"'?!.,:;()[\]{}<>~`“”‘’·—-]+|[\s"'?!.,:;()[\]{}<>~`“”‘’·—-]+$/g;
const CJK = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

// 조사·어미 떼기(어간이 두 글자 이상 남을 때만)
function stripParticles(token) {
  const t = String(token).replace(EDGE, '');
  if ([...t].length < 2) return t;
  for (const suf of PARTICLES) {
    if (t.endsWith(suf) && [...t].length - [...suf].length >= 2) {
      const stem = t.slice(0, t.length - suf.length);
      if (/[가-힣A-Za-z0-9]/.test(stem)) return stem;
    }
  }
  return t;
}

// 검색어에서 낱말·어간·식별자(오류 코드·버전·숫자)를 뽑는다
function features(query) {
  const q = String(query || '');
  const raw = q.replace(/["'?!.,:;()[\]{}<>~`“”‘’]/g, ' ').split(/\s+/).map(s => s.trim()).filter(Boolean);
  const stems = [], ids = [], seenS = new Set(), seenI = new Set();
  const len = s => [...s].length;
  for (const tok of raw) {
    const stem = stripParticles(tok);
    for (const cand of [stem, tok]) { const low = cand.toLowerCase(); if (len(low) >= 2 && !STOP.has(low) && !seenS.has(low)) { seenS.add(low); stems.push(cand); } }
    for (const sub of stem.match(/[A-Za-z]+[0-9_-]*|[0-9]+(?:,[0-9]{3})+|[0-9]{2,}|[가-힣]{2,}/g) || []) {
      const clean = stripParticles(sub), low = clean.toLowerCase();
      if (len(low) >= 2 && !STOP.has(low) && !seenS.has(low)) { seenS.add(low); stems.push(clean); }
      if (/^[0-9]+(?:,[0-9]{3})+$/.test(clean)) { const plain = clean.replace(/,/g, ''); if (!seenS.has(plain)) { seenS.add(plain); stems.push(plain); } }
    }
    if (/[A-Za-z0-9]/.test(stem)) {
      const id = stem.replace(/^[.,:]+|[.,:]+$/g, '');
      if (len(id) >= 2 && !/^\d{1,2}[가-힣]{1,2}$/.test(id) && !seenI.has(id.toLowerCase())) { seenI.add(id.toLowerCase()); ids.push(id); }
      if (/\d,\d{3}/.test(id)) { const plain = id.replace(/[^0-9]/g, ''); if (plain.length >= 3 && !seenI.has(plain)) { seenI.add(plain); ids.push(plain); } }
    }
  }
  const specific = [], seen = new Set();
  for (const term of [...ids, ...stems]) { const low = term.toLowerCase(); if (len(low) >= 2 && !GENERIC.has(low) && !STOP.has(low) && !seen.has(low)) { seen.add(low); specific.push(term); } }
  const tq = q.trim();
  return { raw_tokens: raw, stems, specific_stems: specific, identifiers: ids, is_quoted: tq.length >= 2 && tq.startsWith('"') && tq.endsWith('"') };
}

// 색인·검색 공통 낱말 쪼개기: 한글·한자·가나는 두 글자씩(조사가 붙어도, 낱말 가운데여도 찾게), 그 밖은 낱말 그대로(소문자)
function grams(text) {
  const out = [];
  for (const word of String(text || '').toLowerCase().match(/[\p{L}\p{N}_]+/gu) || []) {
    let run = [], cjk = null;
    const flush = () => {
      if (!run.length) return;
      if (cjk) { if (run.length === 1) out.push(run[0]); else for (let i = 0; i < run.length - 1; i++) out.push(run[i] + run[i + 1]); }
      else out.push(run.join(''));
      run = [];
    };
    for (const ch of word) { const c = CJK.test(ch); if (cjk !== null && c !== cjk) flush(); cjk = c; run.push(ch); }
    flush();
  }
  return out;
}
const indexText = text => grams(text).join(' ');

// 검색할 낱말: 따옴표로 감싸면 그 문장 그대로, 아니면 뜻 있는 낱말(없으면 전부)
function queryTerms(query) {
  const f = features(query);
  if (f.is_quoted) { const p = String(query).trim().slice(1, -1).trim(); return p ? [p] : []; }
  const src = f.specific_stems.length ? f.specific_stems : [...f.identifiers, ...f.stems, ...f.raw_tokens];
  const seen = new Set(), out = [];
  for (const t of src) { const low = String(t).toLowerCase().replace(/["'*(){}[\]:^~\\]/g, ' ').trim(); if (low && !seen.has(low)) { seen.add(low); out.push(low); } }
  return out.slice(0, 24);
}
// FTS5 MATCH 식: 낱말마다 (두 글자 묶음의 이어진 구) — 영문·숫자 한 낱말은 접두 검색도. 낱말끼리는 OR.
function matchExpr(terms) {
  const clauses = [];
  for (const t of terms) {
    const g = grams(t); if (!g.length) continue;
    const phrase = '"' + g.map(x => x.replace(/"/g, '""')).join(' ') + '"';
    clauses.push(g.length === 1 && /^[a-z0-9_]+$/.test(g[0]) && g[0].length >= 2 ? phrase + ' OR ' + phrase + '*' : phrase);
  }
  return clauses.join(' OR ');
}

module.exports = { stripParticles, features, grams, indexText, queryTerms, matchExpr };
