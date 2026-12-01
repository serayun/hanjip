'use strict';
// 기억 화면 길(/api/memory/x/…). 화면(이 PC 방장 창)만 부른다 — web.js가 쿠키·토큰·Host를 이미 확인한 뒤다.
// 여기서 하는 모든 쓰기는 방장이 한 것으로 기록한다.
const fs = require('node:fs');
const path = require('node:path');
const fail = code => Object.assign(new Error(code), { code });
const str = (v, max = 6000) => (v === undefined || v === null ? undefined : String(v).slice(0, max));
const arr = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

function createMemoryRoutes({ memory, dir, secretKind = () => null, log = () => {}, io = fs } = {}) {
  const backups = path.join(dir, 'backups'), work = path.join(dir, 'import');
  const eng = () => memory.need();
  const me = () => memory.OWNER();
  const listBackups = () => { try { return io.readdirSync(backups).filter(f => /^memory-[\w-]+\.sqlite$/.test(f)).sort().reverse().slice(0, 30).map(f => { let m = {}; try { m = JSON.parse(io.readFileSync(path.join(backups, f + '.json'), 'utf8')); } catch { m = {}; } return { file: f, made_at: m.made_at || '', total: m.counts?.total ?? null }; }); } catch { return []; } };

  async function get(p, q) {
    switch (p) {
      case '/api/memory/x/status': return memory.status();
      case '/api/memory/x/home': {
        const e = eng(), o = me();
        return { status: memory.status(), enabled: memory.enabled(),
          pinned: e.search({ limit: 200, states: ['current'] }, o).filter(r => r.pin).slice(0, 30),
          candidates: e.search({ limit: 50, states: ['candidate'] }, o),
          review: e.search({ limit: 200, states: ['current'] }, o).filter(r => r.needs_review).slice(0, 30),
          scopes: e.scopes(), backups: listBackups().slice(0, 5) };
      }
      case '/api/memory/x/search': return { items: await memory.searchDeep({ q: str(q('q'), 500) || '', scope: str(q('scope'), 60) || undefined, kinds: arr(q('kinds')), states: arr(q('states')), limit: Number(q('limit')) || 100 }, me()) };
      case '/api/memory/x/get': return { item: eng().get(String(q('id') || ''), me()) };
      case '/api/memory/x/handoff': return eng().handoff(str(q('scope'), 60) || '', me());
      case '/api/memory/x/facts': return { facts: eng().facts({ ...(q('scope') !== null ? { scope: str(q('scope'), 60) } : {}), ...(q('asOf') ? { asOf: q('asOf') } : {}) }) };
      case '/api/memory/x/audit': return { items: eng().auditLog(200) };
      case '/api/memory/x/backups': return { items: listBackups() };
      default: return undefined;
    }
  }
  async function post(p, j) {
    const e = eng(), o = me();
    switch (p) {
      case '/api/memory/x/save': { const r = e.save({ text: str(j.text), title: str(j.title, 200), kind: str(j.kind, 20), scope: str(j.scope, 60), fact_key: str(j.fact_key, 120), audience: j.audience === 'owner' ? 'owner' : 'all', pin: !!j.pin,
        observed_at: j.observed_at || undefined, effective_until: j.effective_until || undefined }, o); memory.indexSoon(); return { ok: true, item: r }; }
      case '/api/memory/x/revise': { const patch = {}; for (const k of ['text', 'title', 'fact_key', 'kind', 'scope', 'audience', 'observed_at', 'effective_from', 'effective_until', 'reason']) if (j[k] !== undefined) patch[k] = j[k] === null ? null : str(j[k]); if (j.pin !== undefined) patch.pin = !!j.pin;
        const r = e.revise(String(j.id || ''), patch, o); memory.indexSoon(); return { ok: true, item: r }; }
      case '/api/memory/x/correct': { const r = e.correct(String(j.id || ''), { reason: str(j.reason, 300) || '', replacement: j.text ? { text: str(j.text), ...(j.observed_at ? { observed_at: j.observed_at } : {}) } : null }, o); memory.indexSoon(); return { ok: true, ...r }; }
      case '/api/memory/x/approve': return { ok: true, item: e.approve(String(j.id || ''), o) };
      case '/api/memory/x/withdraw': return { ok: true, item: e.withdraw(String(j.id || ''), o) };
      case '/api/memory/x/restore': return { ok: true, item: e.restore(String(j.id || ''), o) };
      case '/api/memory/x/scope': return e.setScopePrivate(str(j.name, 60), !!j.private, o);
      case '/api/memory/x/backup': { const b = e.backup(backups); log('기억 백업 만듦'); return { ok: true, file: path.basename(b.file) }; }
      case '/api/memory/x/restore-backup': { const f = String(j.file || ''); if (!/^memory-[\w-]+\.sqlite$/.test(f)) throw fail('MEMORY_BACKUP'); if (j.confirm !== true) throw fail('MEMORY_CONFIRM'); const r = e.restoreBackup(path.join(backups, f)); log('기억을 백업에서 되돌림'); return { ok: true, kept: path.basename(r.kept) }; }
      case '/api/memory/x/export': { const out = path.join(dir, 'export', new Date().toISOString().replace(/[:.]/g, '-')); const r = e.exportAll(out); log(`기억 내보내기 ${r.n}개`); return { ok: true, dir: out, n: r.n }; }
      case '/api/memory/x/embed': return memory.setEmbed(j.off ? null : { url: str(j.url, 200), model: str(j.model, 100) });
      case '/api/memory/x/import/prepare': { const imp = require('./seralab-import'); const pick = k => (j[k] ? String(j[k]).trim() : '');
        let sera = pick('sera'); const vault = pick('vault');
        if (!sera && vault) sera = path.join(vault, '07_INDEX', 'sera.sqlite');
        const r = imp.prepare({ sera, memory: pick('memory'), continuity: pick('continuity') }, { workDir: work, engine: e, secretKind, io }); log(`세라랩 가져오기 분석: ${r.report.take}개 후보`); return { ok: true, ...r }; }
      case '/api/memory/x/import/apply': { if (j.confirm !== true) throw fail('MEMORY_CONFIRM'); const imp = require('./seralab-import');
        const before = e.backup(backups);                                   // 가져오기 전에 지금 기억을 백업
        const r = imp.apply(String(j.token || ''), { workDir: work, engine: e, actor: o, secretKind, io }); memory.indexSoon(); log(`세라랩에서 가져옴: 새로 ${r.added} · 같음 ${r.same} · 바뀜 ${r.changed} · 실패 ${r.failed}`); return { ok: true, ...r, backup: path.basename(before.file) }; }
      default: return undefined;
    }
  }
  return { get, post };
}
module.exports = { createMemoryRoutes };
