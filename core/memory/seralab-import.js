'use strict';
// 세라랩(Python 0.8.0) Vault에서 기억을 가져온다. 규칙은 hub plans/seralab-next-migration.md.
//   - 원본은 읽기 전용으로만 열고, VACUUM INTO로 뜬 복사본만 읽는다(세라랩이 켜져 있어도 일관된 복사).
//   - 먼저 분석(무엇을 몇 개 가져오고 무엇을 왜 건너뛰는지) → 방장이 승인하면 가져오기. 원본을 고치는 기능은 없다.
//   - 가져온 기억은 방장 전용(audience=owner). 같은 것을 다시 가져오면 건너뛴다(겹치지 않음).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const fail = code => Object.assign(new Error(code), { code });
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const MAGIC = Buffer.from('SQLite format 3\u0000');
const MAX_FILE = 4 * 1024 * 1024 * 1024;
const KIND = { memory: 'note', note: 'note', summary: 'note', fact: 'fact', decision: 'decision', handoff: 'handoff', loop: 'question' };
const OWNER_SRC = new Set(['direct_user_statement', 'system_observation']);

function sqlite() { return require('node:sqlite'); }
// 원본 확인: 절대 경로의 진짜 파일(링크 아님)이고 SQLite 파일이어야 한다
function checkSource(file, io = fs) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) throw fail('IMPORT_PATH');
  let st; try { st = io.lstatSync(file); } catch { throw fail('IMPORT_MISSING'); }
  if (!st.isFile() || st.isSymbolicLink()) throw fail('IMPORT_PATH');
  if (st.size > MAX_FILE) throw fail('IMPORT_BIG');
  const fd = io.openSync(file, 'r'); const head = Buffer.alloc(16);
  try { io.readSync(fd, head, 0, 16, 0); } finally { io.closeSync(fd); }
  if (!head.equals(MAGIC)) throw fail('IMPORT_NOT_SQLITE');
  return st.size;
}
// 일관된 복사본 뜨기(원본은 읽기 전용)
function snapshot(src, dest, io = fs) {
  checkSource(src, io);
  io.mkdirSync(path.dirname(dest), { recursive: true });
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(src, { readOnly: true });
  try { db.prepare('VACUUM INTO ?').run(dest); /* 경로는 묶음 값으로(외부 점검 KISA-01) */ } catch { throw fail('IMPORT_COPY'); } finally { db.close(); }
  return dest;
}
const open = file => { const { DatabaseSync } = sqlite(); return new DatabaseSync(file, { readOnly: true }); };
const tables = db => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')").all().map(r => r.name));
const count = (db, t) => db.prepare(`SELECT count(*) n FROM "${t}"`).get().n;
const parse = s => { try { const j = JSON.parse(s); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };
const day = v => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

// 세라랩 작업 기록 한 줄 → 한집 기억(건너뛸 땐 { skip: 이유 })
function mapRecord(row, { now, secretKind }) {
  const b = parse(row.body); if (!b) return { skip: 'bad-json' };
  if (b.deleted) return { skip: 'deleted' };
  const kind = KIND[row.kind]; if (!kind) return { skip: 'kind' };
  const title = String(b.title || row.title || '').trim();
  let text = '';
  if (row.kind === 'decision') {
    text = [`결정: ${b.decision || title}`, b.rationale ? `이유: ${b.rationale}` : '', b.alternatives_considered ? `다른 안: ${b.alternatives_considered}` : '', b.risks ? `위험: ${b.risks}` : ''].filter(Boolean).join('\n');
  } else {
    text = String(b.text ?? b.body ?? b.content ?? b.summary ?? '').trim();
    if (!text && ['loop', 'handoff'].includes(row.kind) && title && title !== row.kind) text = title;
    if (row.kind === 'loop' && b.resolution) text += `\n처리: ${b.resolution}`;
  }
  if (!text.trim()) return { skip: 'empty' };
  if (secretKind(text) || secretKind(title)) return { skip: 'secret' };
  const until = day(b.effective_until);
  let state = 'current';
  const life = b.lifecycle || 'current';
  if (['superseded', 'corrected', 'historical'].includes(life)) state = life;
  else if (life === 'uncertain') state = 'candidate';
  if (row.kind === 'decision' && b.status === 'superseded') state = 'superseded';
  if (row.kind === 'loop' && ['completed', 'cancelled', 'superseded'].includes(b.state)) state = 'historical';
  if (state === 'current' && until && until <= now) state = 'historical';
  const observed = day(b.observed_at) || day(b.timestamp) || day(b.created_at) || now;
  const extra = {}; for (const k of ['confidence', 'source_refs', 'source_type', 'lifecycle', 'tier', 'status', 'type', 'state', 'priority', 'due', 'tags', 'pin']) if (b[k] !== undefined && b[k] !== null) extra[k] = b[k];
  return { rec: {
    id: 'sl-' + row.id, kind, title: title === row.kind ? '' : title, text, fact_key: b.fact_key || null, scope: b.project_id || row.project_id || '', state,
    pin: !!b.pin, audience: 'owner', needs_review: state === 'candidate', observed_at: observed, effective_from: day(b.effective_from) || observed, effective_until: until,
    recorded_at: day(b.created_at) || observed, caller: OWNER_SRC.has(b.source_type || 'direct_user_statement') ? 'owner' : 'member', by: 'SeraLab',
    supersedes: b.supersedes ? 'sl-' + b.supersedes : null, superseded_by: b.superseded_by ? 'sl-' + b.superseded_by : null },
    origin: { kind: 'seralab-record', origin_id: row.id, content_sha256: sha(row.body), locator: JSON.stringify({ file: 'sera.sqlite', table: 'records', kind: row.kind, revision: row.revision, extra }).slice(0, 4000) } };
}
const snapOf = rec => ({ kind: rec.kind, title: rec.title, body: rec.text, fact_key: rec.fact_key, scope: rec.scope, state: rec.state, pin: rec.pin ? 1 : 0, audience: 'owner', needs_review: rec.needs_review ? 1 : 0,
  observed_at: rec.observed_at, effective_from: rec.effective_from, effective_until: rec.effective_until, supersedes: rec.supersedes, superseded_by: rec.superseded_by });

// 세 파일을 읽어 가져올 것 목록을 만든다(쓰기 없음)
function plan(files, { now = new Date().toISOString(), secretKind = () => null } = {}) {
  const items = [], report = { files: {}, skip: {}, kinds: {} };
  const skip = why => { report.skip[why] = (report.skip[why] || 0) + 1; };
  if (files.sera) {
    const db = open(files.sera);
    try {
      const t = tables(db); if (!t.has('records') || !t.has('revisions')) throw fail('IMPORT_SHAPE');
      const versions = t.has('schema_version') ? db.prepare('SELECT version FROM schema_version ORDER BY version').all().map(r => r.version) : [];
      const info = { schema_versions: versions, records: count(db, 'records'), revisions: count(db, 'revisions'), take: 0 };
      for (const name of ['messages', 'conversations', 'chunks', 'corrections', 'projects']) if (t.has(name)) info[name] = count(db, name);
      const revs = db.prepare('SELECT revision, body, created_at FROM revisions WHERE item_id=? AND entity=? ORDER BY revision');
      const corr = t.has('corrections') ? db.prepare('SELECT body, created_at FROM corrections WHERE item_id=?') : null;
      for (const row of db.prepare('SELECT id, kind, project_id, title, body, revision FROM records ORDER BY id').all()) {
        const m = mapRecord(row, { now, secretKind });
        if (m.skip) { skip(m.skip); continue; }
        const history = [];
        for (const v of revs.all(row.id, row.kind)) {
          const hm = mapRecord({ ...row, body: v.body }, { now: '9999', secretKind: () => null });
          const b = parse(v.body) || {};
          history.push({ revision: v.revision, recorded_at: day(v.created_at) || m.rec.recorded_at, reason: 'seralab-revision',
            snapshot: hm.rec ? snapOf(hm.rec) : { ...snapOf(m.rec), body: '', title: '', state: b.deleted ? 'withdrawn' : m.rec.state } });
        }
        for (const c of corr ? corr.all(row.id) : []) {
          const cb = parse(c.body) || {};
          history.push({ revision: row.revision, recorded_at: day(cb.timestamp) || day(c.created_at) || m.rec.recorded_at, reason: ('정정: ' + [cb.correction, cb.reason].filter(Boolean).join(' / ')).slice(0, 300), snapshot: snapOf(m.rec) });
        }
        items.push({ ...m, history }); info.take++; report.kinds[m.rec.kind] = (report.kinds[m.rec.kind] || 0) + 1;
      }
      report.files.sera = info;
    } finally { db.close(); }
  }
  if (files.memory) {
    const db = open(files.memory);
    try {
      const t = tables(db); if (!t.has('memories') || !t.has('sources')) throw fail('IMPORT_SHAPE');
      const info = { user_version: db.prepare('PRAGMA user_version').get().user_version, memories: count(db, 'memories'), sources: count(db, 'sources'), take: 0 };
      const withdrawn = new Set(t.has('inbox_heads') ? db.prepare('SELECT memory_id FROM inbox_heads WHERE withdrawn=1').all().map(r => r.memory_id) : []);
      for (const row of db.prepare('SELECT id, source_id, body FROM memories ORDER BY id').all()) {
        const b = parse(row.body); if (!b) { skip('bad-json'); continue; }
        const text = String(b.text || '').trim(); if (!text) { skip('empty'); continue; }
        if (secretKind(text)) { skip('secret'); continue; }
        const observed = day(b.recorded_at) || day(b.extracted_at) || now, until = day(b.valid_to);
        let state = b.suppressed || withdrawn.has(row.id) ? 'withdrawn' : b.verification === 'conflict' ? 'candidate' : 'current';
        if (state === 'current' && until && until <= now) state = 'historical';
        const kind = ['fact', 'decision', 'note'].includes(b.kind) ? b.kind : 'fact';
        const rec = { id: 'slm-' + row.id.slice(0, 24), kind, title: '', text, fact_key: b.fact_key || null, scope: b.project_id || '', state, audience: 'owner', needs_review: state === 'candidate',
          observed_at: observed, effective_from: day(b.valid_from) || observed, effective_until: until, recorded_at: observed, caller: b.evidence === 'user_statement' ? 'owner' : 'member', by: 'SeraLab',
          supersedes: b.supersedes ? 'slm-' + String(b.supersedes).slice(0, 24) : null };
        items.push({ rec, history: [], origin: { kind: 'seralab-memory', origin_id: row.id, content_sha256: sha(row.body),
          locator: JSON.stringify({ file: 'memory.sqlite', table: 'memories', source_id: row.source_id, locator: b.locator || '', extractor: b.extractor || '', verification: b.verification || '' }).slice(0, 4000) } });
        info.take++; report.kinds[kind] = (report.kinds[kind] || 0) + 1;
      }
      report.files.memory = info;
    } finally { db.close(); }
  }
  if (files.continuity) {
    const db = open(files.continuity);
    try {
      const t = tables(db); if (!t.has('snapshots') || !t.has('heads')) throw fail('IMPORT_SHAPE');
      const info = { snapshots: count(db, 'snapshots'), take: 0 };
      const heads = new Map(db.prepare('SELECT source_id, snapshot_id FROM heads').all().map(r => [r.source_id, r.snapshot_id]));
      for (const row of db.prepare('SELECT id, source_id, revision, project_id, payload, imported_at FROM snapshots ORDER BY id').all()) {
        const b = parse(row.payload); if (!b) { skip('bad-json'); continue; }
        const brief = (Array.isArray(b.brief_items) ? b.brief_items : []).filter(x => x && x.approved && x.text).map(x => `- ${x.text}`);
        const text = [String(b.text || '').trim(), ...brief].filter(Boolean).join('\n'); if (!text) { skip('empty'); continue; }
        if (secretKind(text)) { skip('secret'); continue; }
        const observed = day(b.source_observed_at) || day(row.imported_at) || now;
        const oid = `${row.source_id}@${row.revision}`;
        const rec = { id: 'slc-' + sha(oid).slice(0, 24), kind: 'handoff', title: `${row.source_id} ${row.revision}`, text, fact_key: 'handoff:' + row.source_id, scope: row.project_id || b.project_id || '',
          state: heads.get(row.source_id) === row.id ? 'current' : 'superseded', audience: 'owner', observed_at: observed, effective_from: observed, effective_until: null, recorded_at: day(row.imported_at) || observed, caller: 'owner', by: 'SeraLab',
          supersedes: b.supersedes ? 'slc-' + sha(`${row.source_id}@${b.supersedes}`).slice(0, 24) : null };
        items.push({ rec, history: [], origin: { kind: 'seralab-continuity', origin_id: oid, content_sha256: sha(row.payload), locator: JSON.stringify({ file: 'continuity.sqlite', table: 'snapshots', source_url: b.source_url || '', conflicts: b.conflicts || [] }).slice(0, 4000) } });
        info.take++; report.kinds.handoff = (report.kinds.handoff || 0) + 1;
      }
      report.files.continuity = info;
    } finally { db.close(); }
  }
  report.take = items.length;
  return { items, report };
}

// 분석: 원본에서 복사본을 떠 놓고(작업 폴더), 무엇을 가져올지 센다. 아직 아무것도 안 넣는다.
function prepare({ sera, memory, continuity } = {}, { workDir, engine, now = () => Date.now(), secretKind = () => null, io = fs } = {}) {
  if (!sera && !memory && !continuity) throw fail('IMPORT_PATH');
  const token = new Date(now()).toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
  const dir = path.join(workDir, token); const files = {};
  for (const [k, src] of Object.entries({ sera, memory, continuity })) if (src) files[k] = snapshot(src, path.join(dir, k + '.sqlite'), io);
  const { items, report } = plan(files, { now: new Date(now()).toISOString(), secretKind });
  let fresh = 0, same = 0, changed = 0;
  for (const it of items) { const h = engine.hasOrigin(it.origin.kind, it.origin.origin_id); if (!h) fresh++; else if (h.sha256 === it.origin.content_sha256) same++; else changed++; }
  return { token, report: { ...report, fresh, same, changed } };
}
// 가져오기: 분석 때 뜬 복사본에서. 같은 것은 건너뛰고, 원본이 바뀐 것은 새 판으로.
function apply(token, { workDir, engine, actor, now = () => Date.now(), secretKind = () => null, io = fs } = {}) {
  if (!/^[0-9TZ-]{20,40}-[a-f0-9]{6}$/.test(String(token || ''))) throw fail('IMPORT_TOKEN');
  const dir = path.join(workDir, token); const files = {};
  for (const k of ['sera', 'memory', 'continuity']) { const f = path.join(dir, k + '.sqlite'); if (io.existsSync(f)) files[k] = f; }
  if (!Object.keys(files).length) throw fail('IMPORT_TOKEN');
  const { items } = plan(files, { now: new Date(now()).toISOString(), secretKind });
  const out = { added: 0, same: 0, changed: 0, failed: 0 };
  for (const it of items) {
    const h = engine.hasOrigin(it.origin.kind, it.origin.origin_id);
    try {
      if (!h) {
        const r = engine.save(it.rec, actor, { origin: it.origin, importing: true });
        if (it.history.length) engine.importHistory(r.id, it.history, actor);
        out.added++;
      } else if (h.sha256 === it.origin.content_sha256 || !h.record) out.same++;
      else { const s = snapOf(it.rec); engine.reimport(h.record, { title: s.title, body: s.body, fact_key: s.fact_key, scope: s.scope, state: s.state, pin: s.pin, observed_at: s.observed_at, effective_from: s.effective_from, effective_until: s.effective_until }, it.origin.content_sha256, actor); out.changed++; }
    } catch { out.failed++; }
  }
  try { io.rmSync(dir, { recursive: true, force: true }); } catch { /* 복사본 정리 실패는 넘김 */ }
  return out;
}

module.exports = { prepare, apply, plan, snapshot, checkSource, mapRecord };
