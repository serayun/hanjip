'use strict';

// Match whole handles, not prefixes, email addresses or longer Korean names.
function mentionTokens(text) {
  return String(text).matchAll(/(?<![\p{L}\p{M}\p{N}_@])@([\p{L}\p{M}\p{N}_-]+)(?![\p{L}\p{M}\p{N}_])/gu);
}
// 그룹 주소(1.9, 범고래 @idle에서 배움): @한가한식구 · @idle → 지금 일 없는 멤버 하나(한집이 정함).
// 고르는 함수는 한집 본체가 넣는다(누가 바쁜지는 본체만 앎). 못 고르면 아무도 안 부름.
const IDLE = new Set(['한가한식구', '한가한멤버', 'idle']);
let idlePicker = null;
function setIdlePicker(fn) { idlePicker = typeof fn === 'function' ? fn : null; }
function pickIdle(names) { if (!idlePicker) return null; try { const n = idlePicker([...names]); return names.includes(n) ? n : null; } catch { return null; } }
function extractMentions(text, members) {
  const names = new Set(members.filter(m => m.role !== 'owner').map(m => m.name)), all = new Set(members.map(m => m.name));
  const found = new Set();
  for (const [, name] of mentionTokens(text)) {
    if (name === 'everyone' || name === '모두' || name === 'all') for (const n of all) found.add(n);
    else if (IDLE.has(name)) { const n = pickIdle([...names].filter(x => !found.has(x))); if (n) found.add(n); }
    else if (all.has(name)) found.add(name);
  }
  return [...found];
}
module.exports = { extractMentions, setIdlePicker, pickIdle, IDLE };
