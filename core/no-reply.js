'use strict';
// 조용한 무응답 기록(1.15 처음 10분): 방장이 @이름으로 직접 불렀는데 그 멤버가 일도 안 잡고 아무 글도 안 남긴 경우.
// 남기는 것은 시각·멤버 이름·이유 코드뿐 — 글 내용·키·방 이름은 남기지 않는다(세라 12-18).
const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 512 * 1024;
const WHY = /^[a-z][a-z0-9-]{0,31}$/;

function record(file, { member, why }, { io = fs, now = () => new Date() } = {}) {
  if (!file || typeof member !== 'string' || !member || member.length > 40) return false;
  const line = JSON.stringify({ at: now().toISOString(), member, why: WHY.test(String(why)) ? why : 'silent' }) + '\n';
  try {
    io.mkdirSync(path.dirname(file), { recursive: true });
    try { if (io.statSync(file).size > MAX_BYTES) io.renameSync(file, file + '.1'); } catch { /* 처음 */ }
    io.appendFileSync(file, line);
    return true;
  } catch { return false; }
}

// 최근 days일 동안 몇 번, 누구에게, 무슨 이유로
function tally(file, { days = 7, io = fs, now = () => Date.now() } = {}) {
  const since = now() - days * 864e5, out = { total: 0, byMember: {}, byWhy: {} };
  let text = ''; try { text = String(io.readFileSync(file, 'utf8')); } catch { return out; }
  for (const l of text.split('\n')) {
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (!e || Date.parse(e.at) < since) continue;
    out.total++; out.byMember[e.member] = (out.byMember[e.member] || 0) + 1; out.byWhy[e.why] = (out.byWhy[e.why] || 0) + 1;
  }
  return out;
}

module.exports = { record, tally };
