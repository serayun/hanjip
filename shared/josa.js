'use strict';
// 이름 뒤 조사 바로잡기: 안내문은 "${owner}이 할 일"처럼 적혀 있는데, 방장 기본 이름이 "나"라 "나이 할 일"로 보였다(12-22 진짜 시험).
const PAIR = { 이: 0, 가: 0, 을: 1, 를: 1, 은: 2, 는: 2, 과: 3, 와: 3 }, WITH = ['이', '을', '은', '과'], NONE = ['가', '를', '는', '와'], BOTH = ['이(가)', '을(를)', '은(는)', '와(과)'];
const quote = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function fixJosa(text, name) {
  name = String(name || ''); if (!name) return String(text);
  const c = name.charCodeAt(name.length - 1), ko = c >= 0xac00 && c <= 0xd7a3, tail = ko && (c - 0xac00) % 28 > 0;
  // 이름 바로 뒤가 조사이고 그 뒤가 낱말 끝일 때만. 앞에 한글이 붙은 말(하나는)은 이름이 아니다
  return String(text).replace(new RegExp(`(?<![\\p{L}\\p{N}])${quote(name)}(이\\(가\\)|[이가을를은는과와])(?![\\p{L}\\p{N}(])`, 'gu'), (_, j) => { const k = PAIR[j[0]];
    if (name === '나' && k === 0) return '내가'; return name + (!ko ? BOTH[k] : tail ? WITH[k] : NONE[k]); });
}
module.exports = { fixJosa };
