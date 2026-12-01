'use strict';
// 플러그인(결정: 전부 무료, 본체를 가볍게 하려고 분리). plugins/<id>/plugin.json 이 설명서, 켜기·끄기는 prefs.packs.
// 지금은 한집이 직접 만든 것만(서명·사용자 플러그인 칸은 다음).
const fs = require('node:fs');
const path = require('node:path');
const ID = /^[a-z][a-z0-9-]{1,30}$/;

function createPacks({ root, prefs, io = fs } = {}) {
  const dir = path.join(root, 'plugins');
  const list = () => {
    let names = []; try { names = io.readdirSync(dir); } catch { return []; }
    return names.filter(n => ID.test(n)).map(n => {
      try { const m = JSON.parse(io.readFileSync(path.join(dir, n, 'plugin.json'), 'utf8')); return m && m.id === n ? m : null; } catch { return null; }
    }).filter(Boolean).map(m => ({ id: m.id, name: String(m.name || m.id), desc: String(m.desc || ''), uses: Array.isArray(m.uses) ? m.uses.map(String) : [],
      skill: typeof m.skill === 'string' ? m.skill : '', on: isOn(m.id, m.default !== false) }));
  };
  function isOn(id, dflt) {
    // 폴더가 없는 플러그인(예: 공개판의 sns)은 설정에 켜짐으로 남아 있어도 꺼짐
    const f = path.join(dir, String(id), 'plugin.json');
    if (!ID.test(String(id)) || !(io.existsSync ? io.existsSync(f) : fs.existsSync(f))) return false;
    const v = prefs?.get?.()?.packs?.[id];
    if (typeof v === 'boolean') return v;
    if (dflt !== undefined) return dflt;
    try { return JSON.parse(io.readFileSync(path.join(dir, id, 'plugin.json'), 'utf8')).default !== false; } catch { return false; }
  }
  return { list, isOn: id => isOn(id) };
}

module.exports = { createPacks, PACK_ID: ID };
