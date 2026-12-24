'use strict';
// 결정 관문(1.8, 범고래 gate에서 배움): 멤버가 방장 결정이 필요할 때 선택지를 단 질문을 올리면,
// 방장이 고를 때까지 "방장이 필요해" 목록에 남고, 고르면 결정·시각·버전이 기록되고 그 멤버에게 답이 간다.
// - 버전(ver): 질문+선택지+덧말의 지문. 승인은 그때의 내용에만 묶인다(경계 문구 "행동·대상·버전").
// - 돈·공개·삭제·열쇠 같은 잠긴 일은 관문으로 열리지 않는다 — 관문은 결정을 기록할 뿐, 권한을 바꾸지 않음.
// - 원본은 이 PC의 data/gates.json. 오래된 결정은 200개까지만 남김.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const fail = code => Object.assign(new Error(code), { code });
const MAX_KEEP = 2000, MAX_OPEN = 500;
const clean = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, n);

function createGates({ file, io = fs, now = () => Date.now() } = {}) {
  if (!file) throw fail('GATES_CONFIG');
  let data = null;
  const load = () => {
    if (data) return data;
    try { const j = JSON.parse(io.readFileSync(file, 'utf8')); data = { next: Number.isSafeInteger(j.next) ? j.next : 1, list: Array.isArray(j.list) ? j.list : [] }; }
    catch { data = { next: 1, list: [] }; }
    return data;
  };
  const save = () => { io.mkdirSync(path.dirname(file), { recursive: true }); io.writeFileSync(file + '.tmp', JSON.stringify(data, null, 1)); io.renameSync(file + '.tmp', file); };
  const ver = g => crypto.createHash('sha256').update(JSON.stringify([g.question, g.options, g.detail])).digest('hex').slice(0, 12);

  // kind: 'login'은 웹투게더의 사람 차례, 'handtask'는 웹투게더 일 맡기기 — 둘 다 서버 안에서만 붙임(멤버가 글자로 흉내 못 냄, 교차 검토). meta: 그 종류에 딸린 작은 값.
  function open({ by, question, options, detail = '', room = '', kind = '', meta = null } = {}) {
    const d = load();
    question = clean(question, 300); detail = clean(detail, 1500);
    const opts = (Array.isArray(options) ? options : []).map(o => clean(o, 80)).filter(Boolean);
    if (!question) throw fail('GATE_TEXT');
    if (opts.length < 2 || opts.length > 5 || new Set(opts).size !== opts.length) throw fail('GATE_OPTIONS');
    if (d.list.filter(g => !g.decided).length >= MAX_OPEN) throw fail('GATE_FULL');
    if (kind && kind !== 'login' && kind !== 'handtask') throw fail('GATE_KIND');
    const g = { id: d.next++, by: clean(by, 40), room: clean(room, 80), question, options: opts, detail, at: new Date(now()).toISOString(), ...(kind ? { kind, meta: JSON.parse(JSON.stringify(meta || {})) } : {}) };
    g.ver = ver(g);
    d.list.push(g);
    if (d.list.length > MAX_KEEP) d.list = [...d.list.filter(x => !x.decided), ...d.list.filter(x => x.decided).slice(-(MAX_KEEP - MAX_OPEN))];
    save();
    return { ...g };
  }
  // choice: 선택지 중 하나(글자 그대로). note: 방장 덧말(선택). ver가 다르면(그사이 내용이 바뀜) 거절.
  function decide(id, { choice, note = '', ver: v } = {}) {
    const d = load(), g = d.list.find(x => x.id === Number(id));
    if (!g) throw fail('GATE_NONE');
    if (g.decided) throw fail('GATE_DONE');
    if (v && v !== g.ver) throw fail('GATE_CHANGED');
    if (!g.options.includes(choice)) throw fail('GATE_OPTIONS');
    g.decided = { choice, note: clean(note, 500), at: new Date(now()).toISOString(), ver: g.ver };
    save();
    return { ...g };
  }
  function cancel(id) {
    const d = load(), g = d.list.find(x => x.id === Number(id));
    if (!g) throw fail('GATE_NONE');
    if (g.decided) throw fail('GATE_DONE');
    g.decided = { choice: '', cancelled: true, at: new Date(now()).toISOString(), ver: g.ver };
    save(); return { ...g };
  }
  const list = ({ all = false } = {}) => load().list.filter(g => all || !g.decided).map(g => ({ ...g }));
  return { open, decide, cancel, list };
}

module.exports = { createGates };
