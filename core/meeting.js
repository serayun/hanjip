'use strict';
// 모임 중 진행자 깨우기(12-15 카운슬, 방장 "디아는 왜 말이 없지?" "디아 네 연결부터가 지금 문제"):
// 모임이 열려 있는 동안 방장이 @ 없이 가족방에 쓴 글은 그 모임 진행자에게 간 것으로 본다.
// 모임은 진행자가 "…모임 열게 / 카운슬 시작할게"처럼 연 글로 열리고, "[합의로 종료]"나 방장의 "모임 끝" 글로 닫힌다.
// 열린 지 오래(기본 4시간)면 닫힌 것으로 본다 — 잊힌 모임이 다음 날 방장 글을 가로채지 않게.
// 이 파일은 판단만 한다(누구를 깨울지). 실제 깨우기·상한·방장만 규칙은 dispatcher가 그대로 지킨다.

const OPEN = /(모임|카운슬|회의|council|meeting)[^\n]{0,16}?(열게|열어|엽니다|시작할게|시작합니다|시작해|open)/i;
const CLOSE = /\[합의로 종료\]|\[agreed close\]/i;
const OWNER_CLOSE = /(모임|카운슬|회의)\s*(끝|종료|마칠게|닫아|닫자)/;

// messages: 가족방 글(오래된 것 → 새것), id: 지금 방장 글 번호, owner: 방장 이름, bots: 깨울 수 있는 식구 이름들
function chairOf(messages, id, { owner, bots = [], now = Date.now(), maxHours = 4 } = {}) {
  if (!Array.isArray(messages) || !owner) return null;
  const at = messages.findIndex(m => m && m.id === id);
  if (at < 0) return null;
  const me = messages[at];
  // 방장이 모두에게 쓴 글만(귓속말·격리방·누구를 부른 글은 원래대로)
  if (me.from !== owner || me.room === 'cage' || (Array.isArray(me.to) && me.to.length) || (Array.isArray(me.mentions) && me.mentions.length)) return null;
  if (OWNER_CLOSE.test(String(me.text || ''))) return null;
  const limit = (Date.parse(me.ts) || now) - maxHours * 3600 * 1000;
  for (let i = at - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.room === 'cage' || (Array.isArray(m.to) && m.to.length)) continue;
    if (Date.parse(m.ts) < limit) return null;
    const text = String(m.text || '');
    if (CLOSE.test(text)) return null;
    if (m.from === owner && OWNER_CLOSE.test(text)) return null;
    if (m.from !== owner && OPEN.test(text.split('\n').slice(0, 3).join('\n'))) return bots.includes(m.from) ? m.from : null;
  }
  return null;
}

module.exports = { chairOf, OPEN, CLOSE };
