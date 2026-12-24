'use strict';
// 부른 멤버에게 건네는 "이 방 최근 글"의 길이(12-24). 글마다 500자에서 말없이 자르던 탓에, 바로 앞 글을 검토해 달라고 해도
// 멤버가 뒷부분을 못 봤다. 바로 앞 글은 길게, 그 앞 둘은 조금 길게, 나머지는 예전처럼 짧게 — 잘랐으면 잘랐다고 적는다.
const LONG = [6000, 1500, 1500], SHORT = 500, CUT = '…(뒤 줄임)';
const clip = (text, max) => { const s = [...String(text || '')]; return s.length > max ? s.slice(0, max).join('') + CUT : s.join(''); };
// newestFirst: 새 글부터. 돌려주는 것은 오래된 글부터. chars는 짧은 몫(글마다 500자)만 센다 — 긴 앞 글이 다른 글을 밀어내지 않게.
function pickRecent(newestFirst, { count = 10, chars = 3000 } = {}) {
  const out = []; let total = 0;
  for (const m of newestFirst) {
    if (out.length >= count) break;
    const size = Math.min(String(m.text || '').length, SHORT); if (total + size > chars) break;
    out.unshift({ ...m, text: clip(m.text, LONG[out.length] || SHORT) }); total += size;
  }
  return out;
}
module.exports = { pickRecent, clip, CUT };
