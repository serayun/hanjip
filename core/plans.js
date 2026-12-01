'use strict';
// 기획실("예정한 것 누르면 자세한 설명이 나오게, 날짜도 표기"): 앞으로 할 일·기획을 날짜와 함께 한 곳에.
// - 원본은 이 PC의 .local/data/plans.json (Git에 안 올라감). 한집은 읽어서 보여 주기만 하고, 고치는 건 디아·방장이 파일로.
// - 파일이 없거나 깨져 있으면 빈 목록(화면은 "아직 없어요"). 한 항목·전체 크기에 상한을 둔다.
const fs = require('node:fs');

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
  return { list };
}

module.exports = { createPlans, STATUS };
