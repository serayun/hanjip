'use strict';
// 앱 연결 전용 열쇠(0.30, Defense Factory 남은 지적: 앱 연결 주소에 멤버의 진짜 열쇠가 들어감).
// 식구 앱(Claude·ChatGPT·Antigravity)에 붙이는 주소에는 멤버 열쇠 대신 "이 연결에만 쓰는 열쇠"를 넣는다.
// - 멤버 열쇠와 따로: 연결 하나를 끊어도 멤버 열쇠(한집이 그 식구를 깨울 때 쓰는 것)는 그대로.
// - 파일엔 해시만(sha256) — 파일을 읽어도 주소를 다시 만들 수 없다.
// - 기한: 마지막으로 쓴 뒤 idleMs(기본 90일) 동안 안 쓰면 스스로 끊김. 쓰는 동안은 이어짐.
// - 가족방 MCP 길로만 통한다(문이 그렇게만 받음). 설정·열쇠·파일 길은 원래 이 문에 없음.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TOKEN = /^[a-f0-9]{64}$/;
const DAY = 86400e3;
const hash = t => crypto.createHash('sha256').update('hj-applink:' + String(t)).digest('hex');

function createAppLinks({ file, io = fs, now = Date.now, idleMs = 90 * DAY, maxPerMember = 3 } = {}) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw Object.assign(new Error(), { code: 'APPLINK_CONFIG' });
  let links = {};   // 해시 → { member, made, used }
  try { const j = JSON.parse(io.readFileSync(file, 'utf8')); if (j && typeof j.links === 'object' && j.links) links = j.links; } catch { links = {}; }
  const save = () => {
    try {
      io.mkdirSync(path.dirname(file), { recursive: true });
      io.writeFileSync(file + '.tmp', JSON.stringify({ links }, null, 1), { mode: 0o600 });
      io.renameSync(file + '.tmp', file);
    } catch { /* 메모리엔 있음 — 다음 저장 때 다시 */ }
  };
  const alive = l => l && typeof l.member === 'string' && now() - (Number(l.used) || Number(l.made) || 0) <= idleMs;
  const sweep = () => { let cut = false; for (const [h, l] of Object.entries(links)) if (!alive(l)) { delete links[h]; cut = true; } return cut; };

  return {
    // 새 연결 열쇠. 한 멤버에 maxPerMember개까지(넘으면 가장 오래 안 쓴 것부터 끊음)
    issue(memberId) {
      if (typeof memberId !== 'string' || !memberId) return null;
      sweep();
      const mine = Object.entries(links).filter(([, l]) => l.member === memberId).sort((a, b) => (a[1].used || a[1].made) - (b[1].used || b[1].made));
      while (mine.length >= maxPerMember) delete links[mine.shift()[0]];
      const token = crypto.randomBytes(32).toString('hex');
      links[hash(token)] = { member: memberId, made: now(), used: 0 };
      save();
      return token;
    },
    // 맞는 연결 열쇠면 멤버 id. 쓴 시각은 하루에 한 번만 파일에 적음(부를 때마다 쓰지 않게)
    find(token) {
      if (!TOKEN.test(String(token || ''))) return null;
      const h = hash(token), l = links[h];
      if (!l) return null;
      if (!alive(l)) { delete links[h]; save(); return null; }
      if (now() - (Number(l.used) || 0) >= DAY) { l.used = now(); save(); }
      return l.member;
    },
    revoke(memberId) {
      let n = 0;
      for (const [h, l] of Object.entries(links)) if (l.member === memberId) { delete links[h]; n++; }
      if (n) save();
      return n;
    },
    count(memberId) { if (sweep()) save(); return Object.values(links).filter(l => l.member === memberId).length; },
  };
}

module.exports = { createAppLinks };
