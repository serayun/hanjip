'use strict';
// 한집 아이기스(0.38): 한집으로 만든 결과물이나 다른 제품의 코드를 점검하는 플러그인.
// 흐름: 읽기 전용 스냅샷 → 색인 → 사전 검사(AI 없음) → 찾기(멤버 A) → 인용 대조 → 뒤집기(다른 회사 멤버 B) → 등급 → 리포트.
// 원칙: 대상 코드는 실행하지 않는다 · AI에게는 읽기 도구만 · 보내기 전에 비밀을 가린다 · 등급은 프로그램이 정한다 · 비용 상한.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { makeSnapshot } = require('./snapshot');
const { buildIndex, overview } = require('./codeindex');
const { createRedactor } = require('./redact');
const { prescan } = require('./prescan');
const { citeCheck, grade, merge, stableId } = require('./findings');
const { createTools } = require('./tools');
const { hunt, review } = require('./hunt');
const { toMarkdown, toSarif, counts, state } = require('./report');

const DEPTH = { quick: { ai: false, hunt: 0, review: 0 }, normal: { ai: true, hunt: 8, review: 8 }, deep: { ai: true, hunt: 15, review: 15 } };
const ID = /^[a-f0-9]{16}$/;
const fail = code => Object.assign(new Error(code), { code });

function createAegis({ dir, io = fs, now = () => Date.now(), log = () => {}, members = () => [], lang = () => 'ko', runLoop } = {}) {
  io.mkdirSync(dir, { recursive: true });
  let current = null;   // { id, abort, scan }
  const file = (id, name) => path.join(dir, id, name);
  const save = scan => { io.mkdirSync(path.join(dir, scan.id), { recursive: true }); io.writeFileSync(file(scan.id, 'scan.json'), JSON.stringify(scan, null, 1)); };
  const load = id => { if (!ID.test(String(id))) return null; try { return JSON.parse(io.readFileSync(file(id, 'scan.json'), 'utf8')); } catch { return null; } };
  const summary = s => ({ id: s.id, target: s.target, status: s.status, step: s.step, error: s.error || null, complete: s.status === 'running' ? null : state(s).complete, depth: s.depth, startedAt: s.startedAt, finishedAt: s.finishedAt || null,
    counts: counts(s.findings || []), cost: Number((s.cost || 0).toFixed(4)), hunter: s.hunter?.label || null, skeptic: s.skeptic?.label || null });

  function list() {
    let ids = []; try { ids = io.readdirSync(dir).filter(x => ID.test(x)); } catch { ids = []; }
    return ids.map(load).filter(Boolean).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, 50).map(summary);
  }

  function pick(name) { const m = members().find(x => x.name === name); return m && (m.chat || typeof m.cliRun === 'function') ? m : null; }

  function start({ folder, name, depth = 'normal', hunter, skeptic, budget = 3 } = {}) {
    if (current) throw fail('AEGIS_BUSY');
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw fail('AEGIS_SOURCE');
    const d = DEPTH[depth] ? depth : 'normal';
    const b = Math.max(0.1, Math.min(50, Number(budget) || 3));
    const H = DEPTH[d].ai ? pick(hunter) : null, K = DEPTH[d].ai && skeptic ? pick(skeptic) : null;
    if (DEPTH[d].ai && !H) throw fail('AEGIS_HUNTER');
    if (K && H && K.name === H.name) throw fail('AEGIS_SAME_MEMBER');
    const id = crypto.randomBytes(8).toString('hex');
    const scan = { id, version: 1, target: { name: String(name || path.basename(folder)).slice(0, 80) }, depth: d, budget: b, status: 'running', step: 'snapshot',
      startedAt: new Date(now()).toISOString(), hunter: H && { name: H.name, label: H.label, provider: H.provider, plan: !H.chat }, skeptic: K && { name: K.name, label: K.label, provider: K.provider, plan: !K.chat },
      crossVendor: !!(H && K && H.provider !== K.provider), snapshot: { files: 0 }, findings: [], dropped: [], threatModel: null, cost: 0, tokens: 0, notes: [] };
    save(scan);
    const ac = new AbortController();
    current = { id, abort: ac };
    run(scan, folder, H, K, ac.signal).catch(e => { scan.status = ac.signal.aborted ? 'cancelled' : 'failed'; scan.error = String(e?.code || 'AEGIS_FAILED'); })
      .finally(() => { scan.finishedAt = new Date(now()).toISOString(); scan.findings = merge(scan.findings); writeReports(scan); save(scan);
        for (const sub of ['snap', 'ro']) { try { io.rmSync(path.join(dir, id, sub), { recursive: true, force: true }); } catch { /* 다음에 */ } }
        current = null; log(`아이기스: ${scan.target.name} 점검 ${scan.status} (${counts(scan.findings).confirmed}건 확인)`); });
    return summary(scan);
  }

  async function run(scan, folder, H, K, signal) {
    const step = s => { scan.step = s; save(scan); if (signal.aborted) throw fail('AEGIS_CANCELLED'); };
    const snap = makeSnapshot(folder, path.join(dir, scan.id, 'snap'), { io });
    scan.snapshot = { files: snap.files.length, bytes: snap.totalBytes, skipped: snap.skipped };
    step('index');
    const index = buildIndex(snap, { io });
    step('prescan');
    const pre = prescan(index);
    scan.findings.push(...pre.findings);
    if (pre.guides.length) scan.notes.push({ kind: 'repo-guides', files: pre.guides });
    const D = DEPTH[scan.depth];
    if (!D.ai) { scan.status = 'done'; scan.step = 'done'; return; }
    step('hunt');
    const redactor = createRedactor();
    const ov = () => overview(index);
    const tools = createTools({ snap, index, redactor, overviewFn: ov });
    // 구독 멤버용: 비밀을 가린 사본(줄 수는 그대로라 인용 대조가 같다)
    const roDir = path.join(dir, scan.id, 'ro');
    const cliFor = m => {
      if (m.chat) return null;
      if (!io.existsSync(roDir)) for (const f of snap.files) { const to = path.join(roDir, f.path); io.mkdirSync(path.dirname(to), { recursive: true });
        io.writeFileSync(to, redactor.redact(index.files.get(f.path)?.raw.join('\n') ?? '').text, { flag: 'wx' }); }
      return { run: m.cliRun, cwd: roDir };
    };
    const L = lang();
    const hints = [...new Set(index.sinks.map(s => s.kind))].map(k => `${k} sinks exist (see overview)`);
    const hBudget = scan.budget * (K ? 0.6 : 1);
    const h = await hunt({ chat: H.chat, cli: cliFor(H), tools, lang: L, hints, guides: pre.guides, max: D.hunt, maxCost: hBudget, signal, runLoop });
    scan.cost += h.cost; scan.tokens += h.tokens; scan.threatModel = h.threatModel;
    if (signal.aborted) throw fail('AEGIS_CANCELLED');
    if (h.invalid > 0 && h.parsed) scan.notes.push({ kind: 'hunter-invalid-items', count: h.invalid });
    if (!h.parsed) scan.notes.push({ kind: 'hunter-unparsed', sample: redactor.redact(String(h.raw || '')).text.slice(0, 1500) });   // 내 PC 기록에만
    if (h.wrapped) scan.notes.push({ kind: 'hunter-wrapped-early' });
    const ai = h.findings.map(f => ({ ...f, id: stableId(f), cite: citeCheck(f, index) }));
    step('review');
    let left = scan.budget - scan.cost;
    let reviewed = 0;
    for (const f of ai) {
      if (signal.aborted) throw fail('AEGIS_CANCELLED');
      let sk = null;
      if (K && f.cite.ok && reviewed < D.review && (left > 0.05 || !K.chat)) {
        try {
          const r = await review({ chat: K.chat, cli: cliFor(K), tools, finding: f, lang: L, maxCost: Math.max(0.05, left / Math.max(1, Math.min(D.review, ai.length) - reviewed)), signal, runLoop });
          scan.cost += r.cost; scan.tokens += r.tokens; left = scan.budget - scan.cost; reviewed++;
          if (!r.parsed) scan.notes.push({ kind: 'review-failed', id: f.id, code: 'UNREADABLE' });
          sk = { verdict: r.verdict, reason: r.reason, guard: r.guard, guardOk: !!(r.guard && citeCheck({ steps: [{ ...r.guard, why: '' }] }, index).ok) };
        } catch (e) { if (signal.aborted) throw fail('AEGIS_CANCELLED');   // 반증 도중 멈춤은 '완료'가 아님
          scan.notes.push({ kind: 'review-failed', id: f.id, code: String(e?.code || '') }); }
        if (signal.aborted) throw fail('AEGIS_CANCELLED');
      }
      const g = grade(f, { cite: f.cite, skeptic: sk, crossVendor: scan.crossVendor });
      const out = { ...f, skeptic: sk, grade: g.grade, gradeWhy: g.why, citations: { ok: f.cite.ok, bad: f.cite.bad.map(b => ({ file: b.file, line: b.line, reason: b.reason })) } };
      delete out.cite;
      if (g.grade === 'refuted') scan.dropped.push(out); else scan.findings.push(out);
      save(scan);
    }
    if (signal.aborted) throw fail('AEGIS_CANCELLED');
    scan.status = 'done'; scan.step = 'done';
  }

  function writeReports(scan) {
    try {
      io.writeFileSync(file(scan.id, 'report.md'), toMarkdown(scan, { lang: lang() }));
      io.writeFileSync(file(scan.id, 'report.sarif'), JSON.stringify(toSarif(scan), null, 1));
    } catch { /* 리포트는 다음에 다시 */ }
  }

  return {
    list, start,
    get: id => { const s = load(id); return s ? { ...summary(s), findings: s.findings, dropped: s.dropped, threatModel: s.threatModel, notes: s.notes, snapshot: s.snapshot, crossVendor: s.crossVendor } : null; },
    cancel: id => { if (current && current.id === id) { current.abort.abort(); return true; } return false; },
    busy: () => (current ? current.id : null),
    report: (id, fmt) => { if (!ID.test(String(id))) return null; try { return io.readFileSync(file(id, fmt === 'sarif' ? 'report.sarif' : 'report.md'), 'utf8'); } catch { return null; } },
    DEPTH
  };
}

module.exports = { createAegis, DEPTH };
