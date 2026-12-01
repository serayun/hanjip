'use strict';
// 한집 아이기스: 결과(찾은 것) 모양 · AI 답에서 꺼내기 · 인용 대조 · 등급 · 합치기.
// 등급은 프로그램이 정한다. AI가 스스로 "확인했다"고 써도 등급은 오르지 않는다.
//   reproduced(재현됨) — 샌드박스 재현 성공 + 인용 대조 통과 (0.40)
//   confirmed(확인됨)  — 길의 모든 단계 인용이 실제 코드와 맞고, 다른 회사 AI의 반증이 실패
//   candidate(후보)    — 위 둘 중 하나라도 못 함
const crypto = require('node:crypto');

const SEV = ['critical', 'high', 'medium', 'low'];
const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => norm(s).slice(0, n);

// AI 답(글자)에서 첫 JSON 배열 또는 {findings:[…]}를 꺼낸다
function extractJson(text) {
  const t = String(text || '');
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const tries = [fence?.[1], t];
  for (const s of tries) {
    if (!s) continue;
    const pairs = [['[', ']'], ['{', '}']].sort((x, y) => { const a = s.indexOf(x[0]), b = s.indexOf(y[0]); return (a < 0 ? 1e9 : a) - (b < 0 ? 1e9 : b); });
    for (const [open, close] of pairs) {
      const a = s.indexOf(open), b = s.lastIndexOf(close);
      if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* 다음 */ } }
    }
  }
  return null;
}

// 모양 다듬기: 모르는 칸은 버리고, 길이 상한
function shape(raw, source = 'ai') {
  if (!raw || typeof raw !== 'object') return null;
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).slice(0, 8).map(s => ({
    file: clip(s?.file, 300).replace(/\\/g, '/').replace(/^\.\/+/, ''), line: Number.isSafeInteger(s?.line) ? s.line : Number.parseInt(s?.line, 10) || 0,
    quote: clip(s?.quote, 300), why: clip(s?.why, 300) })).filter(s => s.file && s.line > 0);
  if (!steps.length) return null;
  const sev = SEV.includes(String(raw.severity).toLowerCase()) ? String(raw.severity).toLowerCase() : 'medium';
  const cwe = /^CWE-\d{1,5}$/i.test(String(raw.cwe || '')) ? String(raw.cwe).toUpperCase() : '';
  return { source, title: clip(raw.title, 160) || 'Untitled finding', attacker: clip(raw.attacker, 200), impact: clip(raw.impact, 400),
    severity: sev, cwe, steps, fix: clip(raw.fix, 600) };
}

// 인용 대조: 각 단계의 quote가 그 파일 line 근처(±3줄)에 실제로 있어야 한다
function citeCheck(f, index, { slack = 3 } = {}) {
  const bad = [];
  for (const s of f.steps) {
    const file = index.files.get(s.file);
    if (!file) { bad.push({ ...s, reason: 'no-file' }); continue; }
    if (s.line < 1 || s.line > file.raw.length) { bad.push({ ...s, reason: 'no-line' }); continue; }
    const q = norm(s.quote).replace(/<REDACTED_\d+>/g, '');
    if (q.length < 6) { bad.push({ ...s, reason: 'short-quote' }); continue; }
    const win = norm(file.raw.slice(Math.max(0, s.line - 1 - slack), s.line + slack).join(' '));
    // 가린 비밀 자리는 어느 글자든 맞는 것으로 본다
    const pieces = norm(s.quote).split(/<REDACTED_\d+>/).map(norm).filter(x => x.length >= 3);
    if (!pieces.every(p => win.includes(p))) bad.push({ ...s, reason: 'quote-mismatch' });
  }
  return { ok: bad.length === 0, bad };
}

// 같은 문제 합치기용 번호: 약점 종류 + 마지막 단계(위험한 곳) 위치 + 첫 단계 파일
function stableId(f) {
  const last = f.steps[f.steps.length - 1], first = f.steps[0];
  return 'agx_' + crypto.createHash('sha256').update([f.cwe || f.title.toLowerCase(), last.file, last.line, first.file].join('|')).digest('hex').slice(0, 24);
}

function grade(f, { cite, skeptic, crossVendor, reproduced = false }) {
  if (!cite.ok) return { grade: 'candidate', why: 'citation-mismatch' };
  if (reproduced) return { grade: 'reproduced', why: 'sandbox-repro' };
  if (!skeptic) return { grade: 'candidate', why: 'not-reviewed' };
  if (skeptic.verdict === 'refuted') return skeptic.guardOk ? { grade: 'refuted', why: 'guard-found' } : { grade: 'candidate', why: 'refuted-without-evidence' };
  if (skeptic.verdict !== 'stands') return { grade: 'candidate', why: 'reviewer-unsure' };
  if (!crossVendor) return { grade: 'candidate', why: 'same-vendor-review' };
  return { grade: 'confirmed', why: 'cited-and-survived-cross-vendor-review' };
}

function merge(list) {
  const by = new Map();
  for (const f of list) {
    const id = f.id || stableId(f);
    const prev = by.get(id);
    if (!prev || SEV.indexOf(f.severity) < SEV.indexOf(prev.severity)) by.set(id, { ...f, id, dupes: (prev?.dupes || 0) + (prev ? 1 : 0) });
    else prev.dupes = (prev.dupes || 0) + 1;
  }
  return [...by.values()].sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity));
}

module.exports = { extractJson, shape, citeCheck, stableId, grade, merge, SEV };
