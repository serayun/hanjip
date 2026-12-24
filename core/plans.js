'use strict';
// 기획실("예정한 것 누르면 자세한 설명이 나오게, 날짜도 표기"): 앞으로 할 일·기획을 날짜와 함께 한 곳에.
// - 원본은 이 PC의 .local/data/plans.json (Git에 안 올라감).
// - 방장이 "기획실에 적어 줘"라고 하면 멤버는 답 끝에 ```plans 칸으로 적고, 한집이 그 칸을 떼어 여기에 넣는다.
//   멤버는 더하고 고치기만 한다 — 지우기는 없음(안 할 일은 status dropped).
// - 파일이 없거나 깨져 있으면 빈 목록(화면은 "아직 없어요"). 한 항목·전체 크기에 상한을 둔다.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

const STATUS = new Set(['planned', 'doing', 'waiting', 'done', 'dropped']);
const MAX_ITEMS = 300, MAX_BYTES = 512 * 1024;
const DATE_RE = /^\d{4}-\d{2}(-\d{2})?$/;
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

function clean(x, i) {
  if (!x || typeof x !== 'object') return null;
  const title = str(x.title, 200); if (!title) return null;
  const date = DATE_RE.test(str(x.date, 10)) ? str(x.date, 10) : '';
  const links = (Array.isArray(x.links) ? x.links : []).map(l => (typeof l === 'string' ? { label: l, url: l } : l))
    .filter(l => l && /^https:\/\/[^\s]+$/.test(String(l.url || ''))).slice(0, 10)
    .map(l => ({ label: str(l.label, 120) || String(l.url).slice(0, 120), url: String(l.url).slice(0, 500) }));
  return {
    id: str(x.id, 60) || `p${i + 1}`, title, date, status: STATUS.has(x.status) ? x.status : 'planned',
    area: str(x.area, 40), who: str(x.who, 60), summary: str(x.summary, 300), detail: str(x.detail, 8000), links,
  };
}

// 날짜 있는 것은 빠른 날부터, 날짜 없는 것은 뒤로. 끝난·접은 것은 맨 뒤.
function order(a, b) {
  const end = s => (s === 'done' || s === 'dropped' ? 1 : 0);
  if (end(a.status) !== end(b.status)) return end(a.status) - end(b.status);
  if (!a.date !== !b.date) return a.date ? -1 : 1;
  return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
}

function createPlans({ file, io = fs } = {}) {
  if (!file) throw Object.assign(new Error('PLANS_CONFIG'), { code: 'PLANS_CONFIG' });
  function list() {
    let raw;
    try { const st = io.statSync(file); if (st.size > MAX_BYTES) return { items: [], error: 'PLANS_BIG' }; raw = io.readFileSync(file, 'utf8'); }
    catch { return { items: [] }; }
    let j; try { j = JSON.parse(raw.replace(/^﻿/, '')); } catch { return { items: [], error: 'PLANS_BROKEN' }; }
    const arr = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : [];
    const items = arr.slice(0, MAX_ITEMS).map(clean).filter(Boolean);
    const seen = new Set(); for (const it of items) { while (seen.has(it.id)) it.id += '_'; seen.add(it.id); }
    return { items: items.sort(order), updated: str(j?.updated, 40) };
  }
  // 더하거나(id 없음) 고치기(같은 id). 깨진 파일은 덮어쓰지 않는다.
  function add(rows, { now = new Date() } = {}) {
    const cur = list(); if (cur.error) throw Object.assign(new Error(cur.error), { code: cur.error });
    let raw = {}; try { raw = JSON.parse(io.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { raw = {}; }
    const items = (Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : []).slice(); let added = 0, changed = 0;
    for (const r of rows.slice(0, 40)) {
      const it = clean(r, 0); if (!it) continue; const id = str(r.id, 60), k = id ? items.findIndex(x => x && x.id === id) : items.findIndex(x => x && str(x.title, 200) === it.title && str(x.date, 10) === it.date);
      if (k >= 0) { const set = {}; for (const f of ['title', 'date', 'status', 'area', 'who', 'summary', 'detail', 'links']) if (r[f] !== undefined) set[f] = it[f]; items[k] = { ...items[k], ...set }; changed++; }
      else { if (items.length >= MAX_ITEMS) break; items.push({ ...it, id: 'p' + crypto.randomBytes(4).toString('hex') }); added++; }
    }
    if (added || changed) {
      const text = JSON.stringify({ ...(Array.isArray(raw) ? {} : raw), items, updated: '' }, null, 1); if (Buffer.byteLength(text) > MAX_BYTES) throw Object.assign(new Error('PLANS_BIG'), { code: 'PLANS_BIG' });
      io.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp'; io.writeFileSync(tmp, text, { mode: 0o600 }); io.renameSync(tmp, file);
    }
    return { added, changed };
  }
  return { list, add };
}

// 방장이 기획실에 적어 달라고 했나(다섯 언어 화면의 이름)
const asks = text => /기획실|企画室|规划室|策划室|planning room|\bplans tab\b|sala de planificación/i.test(String(text || ''));
function guide(items = [], { now = new Date(), after = false } = {}) {
  const day = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const have = items.filter(x => x.status !== 'done' && x.status !== 'dropped').slice(0, 20).map(x => `- id ${x.id} · ${x.date || '날짜 없음'} · ${x.title}`).join('\n');
  return `\n## 기획실에 적는 법 (${after ? '방장이 조금 전에 기획실 얘기를 함' : '이 글에서 부탁함'} · 오늘 ${day})\n기획실은 한집 오른쪽의 날짜순 계획 칸이야. 파일을 찾지 말고, 답 끝에 이 칸을 붙여. 한집이 떼어서 기획실에 넣고 넣은 수를 알려 줘.\n` +
    '```plans\n[{"date":"' + day + '","title":"짧은 제목","summary":"한 줄 설명","detail":"자세한 내용(없으면 빼)"}]\n```\n' +
    (after ? '- 이번 글이 계획을 더하거나 고치는 말일 때만 이 칸을 붙여. 아니면 기획실 얘기 없이 하던 일을 이어 해. 네가 방금 한 일을 기록하는 칸이 아니야.\n' : '') +
    `- 날짜는 YYYY-MM-DD(달만 알면 YYYY-MM). 고칠 때는 아래 id를 같이 적어. status는 planned·doing·waiting·done·dropped.\n${after ? '' : '- 묻기만 하고 끝내지 마. 이 글·지난 대화·만든 것에서 아는 일(예: 만든 것 써 보기)로 한두 개라도 바로 적고, 더 넣을 것은 한 줄로 물어봐. 없는 약속이나 일정은 지어내지 마. 방장이 날짜와 할 일을 말하면 그대로 다 적어. 답 본문은 한두 문장으로.\n'}${have ? `지금 기획실에 있는 것(자료):\n${have}\n` : '지금 기획실은 비어 있어.\n'}`;
}
// 답에서 ```plans 칸을 떼어 냄. 못 읽으면 null(답은 그대로 둠)
function take(text) {
  const m = /```plans\s*\n([\s\S]*?)```/.exec(String(text || '')); if (!m) return null;
  let rows; try { rows = JSON.parse(m[1]); } catch { return null; }
  rows = Array.isArray(rows) ? rows : Array.isArray(rows?.items) ? rows.items : null; if (!rows) return null;
  return { rows, text: (text.slice(0, m.index).trimEnd() + '\n' + text.slice(m.index + m[0].length).replace(/^\s*\n/, '\n')).trim() };
}

module.exports = { createPlans, STATUS, asks, guide, take };
