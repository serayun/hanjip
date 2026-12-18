'use strict';
// 하루 횟수 세기(멤버별) — 파일에 적어 같은 날 다시 켜도 이어 센다. 저장이 안 되거나 기존 기록을 못 읽으면 false(못 센 유료 호출은 하지 않기).
// 쓰는 곳: 플랜이 막혔을 때의 API 비상 경로(교차 검토).
const path = require('node:path');

function createDayCount({ file, io = require('node:fs'), now = () => new Date(), limit }) {
  // 파일이 처음부터 없을 때(ENOENT)만 0부터. 있는데 못 읽거나 깨졌으면 null — 원본은 그대로 두고 호출을 막는다(교차 검토: 깨진 기록을 0으로 보면 상한이 풀림).
  const read = () => {
    let raw; try { raw = io.readFileSync(file, 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { d: '0000-00-00', n: {} } : null; }
    // 날짜는 YYYY-MM-DD, 횟수는 0 이상의 안전한 정수여야 한다 — 하나라도 어긋나면 망가진 기록으로 본다
    try {
      const v = JSON.parse(raw);
      if (!v || typeof v.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.d) || !v.n || typeof v.n !== 'object' || Array.isArray(v.n)) return null;
      for (const k of Object.keys(v.n)) if (!Number.isSafeInteger(v.n[k]) || v.n[k] < 0) return null;
      return v;
    } catch { return null; }
  };
  return {
    charge(name) {
      const d = now().toISOString().slice(0, 10); let v = read(); if (!v) return false; if (v.d !== d) v = { d, n: {} };
      const used = v.n[name] || 0, cap = Number(limit()) || 0;
      if (cap > 0 && used >= cap) return false;
      v.n[name] = used + 1;
      try { io.mkdirSync(path.dirname(file), { recursive: true }); io.writeFileSync(file + '.tmp', JSON.stringify(v)); io.renameSync(file + '.tmp', file); } catch { return false; }
      return true;
    },
    used(name) { const v = read(); return v && v.d === now().toISOString().slice(0, 10) ? Number(v.n[name]) || 0 : 0; },
  };
}
module.exports = { createDayCount };
