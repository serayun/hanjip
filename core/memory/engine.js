'use strict';
// 한집 기억 엔진(SeraLab Next, — 0.35부터 한집 본체). 세라랩(Python)의 기억 모델을 Node 기본 모듈로 다시 지었다.
//   - 저장: node:sqlite 한 파일(WAL). 검색: FTS5 + 한국어 두 글자 묶음(ko.js). 계정·키·모델 없이 돈다.
//   - 원본과 이력은 몰래 고치지 않는다: 고칠 때마다 revisions에 한 줄(지우기 금지 트리거), 한 일은 audit에.
//   - 시간 두 가지: 그 사실이 참이었던 때(observed_at·effective_*)와 한집이 알게 된 때(recorded_at). asOf로 "그때 알던 것"을 되짚는다.
//   - 쓰기 신뢰 등급: 방장 글은 바로 current, 식구·봇 글은 candidate(방장이 승인해야 식구에게 넘어감).
//   - 꺼낸 기억은 근거지 지시가 아니다 — 넘길 때 그렇게 적는 건 index.js 몫.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ko = require('./ko');

const SCHEMA_VERSION = 1;
const KINDS = new Set(['fact', 'decision', 'note', 'handoff', 'question', 'council']);
const STATES = new Set(['candidate', 'current', 'superseded', 'corrected', 'historical', 'withdrawn', 'deleted']);
const CALLERS = new Set(['owner', 'member', 'bot']);
const TRUST = { owner: 2, member: 1, bot: 0 };
const DEFAULT_STATES = new Set(['candidate', 'current', 'historical']);   // 찾기 기본: 이어진·정정된·철회한 것은 이력에서만
const MAX_BODY = 6000, MAX_TITLE = 200, MAX_SCOPE = 60, MAX_KEY = 120;
const fail = (code, extra) => Object.assign(new Error(code), { code, ...(extra || {}) });
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');

const SCHEMA = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sources(id TEXT PRIMARY KEY, kind TEXT NOT NULL, origin_id TEXT NOT NULL, locator TEXT, content_sha256 TEXT, imported_at TEXT NOT NULL, UNIQUE(kind, origin_id));
CREATE TABLE records(
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, fact_key TEXT, scope TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL, pin INTEGER NOT NULL DEFAULT 0, audience TEXT NOT NULL DEFAULT 'all', needs_review INTEGER NOT NULL DEFAULT 0,
  observed_at TEXT NOT NULL, effective_from TEXT, effective_until TEXT, recorded_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  written_by TEXT NOT NULL DEFAULT '', caller TEXT NOT NULL DEFAULT 'owner', job_id TEXT,
  supersedes TEXT, superseded_by TEXT, revision INTEGER NOT NULL DEFAULT 1, fingerprint TEXT, source_id TEXT);
CREATE INDEX records_key ON records(scope, fact_key);
CREATE INDEX records_state ON records(state);
CREATE INDEX records_fp ON records(fingerprint);
CREATE TABLE revisions(seq INTEGER PRIMARY KEY AUTOINCREMENT, record_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot TEXT NOT NULL, reason TEXT, actor TEXT, caller TEXT, recorded_at TEXT NOT NULL);
CREATE INDEX revisions_record ON revisions(record_id, seq);
CREATE TABLE objections(seq INTEGER PRIMARY KEY AUTOINCREMENT, record_id TEXT NOT NULL, actor TEXT NOT NULL, text TEXT NOT NULL, recorded_at TEXT NOT NULL);
CREATE TABLE audit(seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT, caller TEXT, action TEXT NOT NULL, record_id TEXT, detail TEXT);
CREATE TABLE scopes(name TEXT PRIMARY KEY, private INTEGER NOT NULL DEFAULT 0);
CREATE TABLE vectors(record_id TEXT NOT NULL, ns TEXT NOT NULL, dim INTEGER NOT NULL, vec BLOB NOT NULL, content_sha256 TEXT NOT NULL, PRIMARY KEY(record_id, ns));
CREATE VIRTUAL TABLE records_fts USING fts5(record_id UNINDEXED, terms, tokenize='unicode61');
CREATE TRIGGER revisions_keep BEFORE DELETE ON revisions BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY'); END;
CREATE TRIGGER audit_keep_d BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY'); END;
CREATE TRIGGER audit_keep_u BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'APPEND_ONLY'); END;
`;

// node:sqlite는 아직 '실험' 딱지가 붙어 경고를 한 번 찍는다 — 그 한 줄만 삼킨다(다른 경고는 그대로).
function loadSqlite() {
  const emit = process.emitWarning;
  process.emitWarning = function (w, ...rest) { if (/SQLite/i.test(String(w?.message || w))) return; return emit.call(process, w, ...rest); };
  try { return require('node:sqlite'); } catch { throw fail('MEMORY_NO_SQLITE'); } finally { process.emitWarning = emit; }
}

const iso = (v, fallback = null) => { if (v === null || v === undefined || v === '') return fallback; const d = new Date(v); if (Number.isNaN(d.getTime())) throw fail('MEMORY_TIME'); return d.toISOString(); };
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
const normActor = a => { const name = clean(a?.name, 40); const caller = CALLERS.has(a?.caller) ? a.caller : 'bot'; return { name, caller, job: a?.job ? clean(a.job, 80) : null }; };
const SNAP = ['kind', 'title', 'body', 'fact_key', 'scope', 'state', 'pin', 'audience', 'needs_review', 'observed_at', 'effective_from', 'effective_until', 'supersedes', 'superseded_by'];

function createEngine({ dir, now = Date.now, secretKind = () => null, log = () => {}, dailyCap = 50, io = fs } = {}) {
  if (!dir || !path.isAbsolute(dir)) throw fail('MEMORY_DIR');
  const { DatabaseSync } = loadSqlite();
  io.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'hanjip-memory.sqlite');
  let db = new DatabaseSync(file);
  const stamp = () => new Date(now()).toISOString();
  const st = new Map();
  const q = sql => { let s = st.get(sql); if (!s) { s = db.prepare(sql); st.set(sql, s); } return s; };
  // 묶음 쓰기(안에서 또 부르면 바깥 묶음에 합쳐진다)
  let depth = 0;
  const tx = fn => {
    if (depth) return fn();
    depth++; db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch { /* 이미 끝남 */ } throw e; } finally { depth--; }
  };

  function init() {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    const v = db.prepare('PRAGMA user_version').get().user_version;
    if (v === 0) {
      const has = db.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n;
      if (has) throw fail('MEMORY_UNKNOWN_FILE');           // 우리 파일이 아니면 손대지 않는다
      tx(() => { db.exec(SCHEMA); db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`); db.prepare('INSERT INTO meta VALUES(?,?)').run('created_at', stamp()); db.prepare('INSERT INTO meta VALUES(?,?)').run('enabled', '1'); });
    } else if (v > SCHEMA_VERSION) throw fail('MEMORY_NEWER');   // 더 새 한집이 만든 파일 — 내려 쓰지 않는다
    const chk = db.prepare('PRAGMA quick_check').get();
    if (Object.values(chk)[0] !== 'ok') throw fail('MEMORY_CORRUPT');
  }
  try { init(); } catch (e) { try { db.close(); } catch { /* 닫기 실패는 넘김 */ } throw e; }

  const audit = (actor, action, recordId, detail) => q('INSERT INTO audit(at,actor,caller,action,record_id,detail) VALUES(?,?,?,?,?,?)').run(stamp(), actor?.name || '', actor?.caller || '', action, recordId || null, detail ? JSON.stringify(detail) : null);
  const row = id => q('SELECT * FROM records WHERE id=?').get(String(id || ''));
  const need = id => { const r = row(id); if (!r || r.state === 'deleted') throw fail('MEMORY_NONE'); return r; };
  const snap = r => JSON.stringify(Object.fromEntries(SNAP.map(k => [k, r[k]])));
  const pushRev = (r, actor, reason) => q('INSERT INTO revisions(record_id,revision,snapshot,reason,actor,caller,recorded_at) VALUES(?,?,?,?,?,?,?)').run(r.id, r.revision, snap(r), reason || null, actor?.name || '', actor?.caller || '', stamp());
  function reindex(r) {
    q('DELETE FROM records_fts WHERE record_id=?').run(r.id);
    if (r.state !== 'deleted') q('INSERT INTO records_fts(record_id,terms) VALUES(?,?)').run(r.id, ko.indexText(`${r.title}\n${r.body}\n${r.fact_key || ''}\n${r.scope}`));
  }
  // 한 줄 고치기: 판 번호를 올리고, 이력·색인을 같이
  function update(r, patch, actor, reason) {
    const next = { ...r, ...patch, revision: r.revision + 1, updated_at: stamp() };
    q(`UPDATE records SET kind=?,title=?,body=?,fact_key=?,scope=?,state=?,pin=?,audience=?,needs_review=?,observed_at=?,effective_from=?,effective_until=?,supersedes=?,superseded_by=?,revision=?,updated_at=?,fingerprint=? WHERE id=?`)
      .run(next.kind, next.title, next.body, next.fact_key, next.scope, next.state, next.pin, next.audience, next.needs_review, next.observed_at, next.effective_from, next.effective_until, next.supersedes, next.superseded_by, next.revision, next.updated_at, next.fingerprint, r.id);
    pushRev(next, actor, reason); reindex(next);
    if (next.body !== r.body || next.title !== r.title) q('DELETE FROM vectors WHERE record_id=?').run(r.id);
    return next;
  }
  const fingerprint = (scope, body) => sha(scope + '\n' + body.replace(/\s+/g, ' ').toLowerCase());
  const pub = (r, extra) => ({ id: r.id, kind: r.kind, title: r.title, text: r.body, fact_key: r.fact_key || '', scope: r.scope, room: r.scope, state: r.state, pin: !!r.pin, audience: r.audience,
    needs_review: !!r.needs_review, at: r.recorded_at, observed_at: r.observed_at, effective_from: r.effective_from, effective_until: r.effective_until, updated_at: r.updated_at,
    by: r.written_by, caller: r.caller, supersedes: r.supersedes || '', superseded_by: r.superseded_by || '', revision: r.revision, ...(extra || {}) });

  // 같은 범위·같은 열쇠의 옛 current를 새 기억이 잇는다(더 새로 본 것만)
  function supersedeOlder(r, actor) {
    if (!r.fact_key) return r;
    const older = q("SELECT * FROM records WHERE scope=? AND fact_key=? AND state='current' AND id<>? AND observed_at<=? ORDER BY observed_at DESC, recorded_at DESC").all(r.scope, r.fact_key, r.id, r.observed_at);
    if (!older.length) return r;
    for (const o of older) update(o, { state: 'superseded', superseded_by: r.id, effective_until: o.effective_until || r.effective_from || r.observed_at }, actor, 'superseded');
    return r.supersedes ? r : update(r, { supersedes: older[0].id }, actor, 'links');
  }

  function checkText(body, title) {
    if (!body) throw fail('MEMORY_EMPTY');
    if (secretKind(body) || secretKind(title)) throw fail('MEMORY_SECRET');
  }

  // ---------- 쓰기 ----------
  function save(rec = {}, actorIn, { origin = null, trusted = false, importing = false } = {}) {
    const actor = normActor(actorIn);
    if (!importing && q("SELECT value FROM meta WHERE key='enabled'").get()?.value === '0') throw fail('MEMORY_OFF');
    const kind = KINDS.has(rec.kind) ? rec.kind : 'note';
    const body = clean(rec.text ?? rec.body, MAX_BODY), title = clean(rec.title, MAX_TITLE), scope = clean(rec.scope ?? rec.room, MAX_SCOPE);
    const key = clean(rec.fact_key, MAX_KEY) || null;
    checkText(body, title);
    const t = stamp(), observed = iso(rec.observed_at, t);
    const from = iso(rec.effective_from, observed), until = iso(rec.effective_until, null);
    if (until && until < from) throw fail('MEMORY_TIME');
    const isOwner = actor.caller === 'owner' || trusted;
    let state = isOwner ? 'current' : 'candidate';
    if (importing && STATES.has(rec.state) && rec.state !== 'deleted') state = rec.state;
    const fp = fingerprint(scope, body);
    return tx(() => {
      if (origin) { const s = q('SELECT id FROM sources WHERE kind=? AND origin_id=?').get(origin.kind, String(origin.origin_id)); if (s) throw fail('MEMORY_DUP'); }
      if (!importing && q("SELECT 1 x FROM records WHERE fingerprint=? AND state NOT IN ('deleted','withdrawn')").get(fp)) throw fail('MEMORY_DUP');
      if (!isOwner && !importing) {
        const day = t.slice(0, 10);
        const n = q("SELECT count(*) n FROM audit WHERE action='save' AND actor=? AND caller<>'owner' AND at>=?").get(actor.name, day + 'T00:00:00.000Z').n;
        if (n >= dailyCap) throw fail('MEMORY_LIMIT');
      }
      const id = rec.id && /^[A-Za-z0-9_-]{1,80}$/.test(rec.id) && !row(rec.id) ? rec.id : crypto.randomBytes(8).toString('hex');
      let sourceId = null;
      if (origin) {
        sourceId = crypto.randomBytes(8).toString('hex');
        q('INSERT INTO sources(id,kind,origin_id,locator,content_sha256,imported_at) VALUES(?,?,?,?,?,?)').run(sourceId, clean(origin.kind, 40), String(origin.origin_id).slice(0, 200), origin.locator ? String(origin.locator).slice(0, 4000) : null, origin.content_sha256 || sha(body), t);
      }
      const r = { id, kind, title, body, fact_key: key, scope, state, pin: rec.pin ? 1 : 0, audience: rec.audience === 'owner' ? 'owner' : 'all', needs_review: !isOwner && actor.caller === 'bot' ? 1 : (rec.needs_review ? 1 : 0),
        observed_at: observed, effective_from: from, effective_until: until, recorded_at: importing && rec.recorded_at ? iso(rec.recorded_at, t) : t, updated_at: t,
        written_by: clean(rec.by, 40) || actor.name, caller: importing && CALLERS.has(rec.caller) ? rec.caller : (trusted ? 'owner' : actor.caller), job_id: actor.job,
        supersedes: rec.supersedes || null, superseded_by: rec.superseded_by || null, revision: 1, fingerprint: fp, source_id: sourceId };
      q(`INSERT INTO records(id,kind,title,body,fact_key,scope,state,pin,audience,needs_review,observed_at,effective_from,effective_until,recorded_at,updated_at,written_by,caller,job_id,supersedes,superseded_by,revision,fingerprint,source_id)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(r.id, r.kind, r.title, r.body, r.fact_key, r.scope, r.state, r.pin, r.audience, r.needs_review, r.observed_at, r.effective_from, r.effective_until, r.recorded_at, r.updated_at, r.written_by, r.caller, r.job_id, r.supersedes, r.superseded_by, r.revision, r.fingerprint, r.source_id);
      if (scope) q('INSERT OR IGNORE INTO scopes(name) VALUES(?)').run(scope);
      pushRev(r, actor, importing ? 'import' : 'save'); reindex(r);
      audit(actor, importing ? 'import' : 'save', r.id, { kind, state });
      const out = state === 'current' && !importing ? supersedeOlder(r, actor) : r;
      return pub(out);
    });
  }
  const isWriter = (r, actor) => actor.caller !== 'owner' && r.written_by === actor.name && r.caller !== 'owner';

  // 고치기: 방장은 무엇이든, 쓴 본인은 아직 후보일 때만. 그 밖은 이의(object)로.
  function revise(id, patch = {}, actorIn) {
    const actor = normActor(actorIn);
    return tx(() => {
      const r = need(id);
      const owner = actor.caller === 'owner';
      if (!owner && !(isWriter(r, actor) && r.state === 'candidate')) throw fail('MEMORY_FORBIDDEN');
      const p = {};
      if (patch.text !== undefined || patch.body !== undefined) p.body = clean(patch.text ?? patch.body, MAX_BODY);
      if (patch.title !== undefined) p.title = clean(patch.title, MAX_TITLE);
      if (patch.fact_key !== undefined) p.fact_key = clean(patch.fact_key, MAX_KEY) || null;
      if (patch.kind !== undefined && KINDS.has(patch.kind)) p.kind = patch.kind;
      if (owner) {
        if (patch.scope !== undefined) p.scope = clean(patch.scope, MAX_SCOPE);
        if (patch.pin !== undefined) p.pin = patch.pin ? 1 : 0;
        if (patch.audience !== undefined) p.audience = patch.audience === 'owner' ? 'owner' : 'all';
        if (patch.observed_at !== undefined) p.observed_at = iso(patch.observed_at, r.observed_at);
        if (patch.effective_from !== undefined) p.effective_from = iso(patch.effective_from, null);
        if (patch.effective_until !== undefined) p.effective_until = iso(patch.effective_until, null);
      }
      const next = { ...r, ...p };
      checkText(next.body, next.title);
      if (next.effective_until && next.effective_from && next.effective_until < next.effective_from) throw fail('MEMORY_TIME');
      p.fingerprint = fingerprint(next.scope, next.body);
      if (p.scope) q('INSERT OR IGNORE INTO scopes(name) VALUES(?)').run(p.scope);
      const out = update(r, p, actor, clean(patch.reason, 300) || 'revise');
      audit(actor, 'revise', r.id, { fields: Object.keys(p).filter(k => k !== 'fingerprint') });
      return pub(out.state === 'current' ? supersedeOlder(out, actor) : out);
    });
  }
  // 정정(방장): 옛 기억은 corrected로 남기고, 새 기억이 잇는다
  function correct(id, { reason = '', replacement = null } = {}, actorIn) {
    const actor = normActor(actorIn);
    if (actor.caller !== 'owner') throw fail('MEMORY_FORBIDDEN');
    return tx(() => {
      const r0 = need(id);
      const fresh = replacement ? save({ kind: r0.kind, title: r0.title, fact_key: r0.fact_key, scope: r0.scope, audience: r0.audience, ...replacement, supersedes: r0.id }, actor) : null;
      const r = need(id);
      const t = stamp();
      const old = update(r, { state: 'corrected', effective_until: r.effective_until || t, superseded_by: fresh ? fresh.id : r.superseded_by }, actor, clean(reason, 300) || 'corrected');
      audit(actor, 'correct', r.id, { replaced_by: fresh ? fresh.id : null });
      return { old: pub(old), replacement: fresh ? pub(row(fresh.id)) : null };
    });
  }
  function setState(id, actorIn, { to, allow, reason, action, ownerOnly = false, extra = null }) {
    const actor = normActor(actorIn);
    return tx(() => {
      const r = need(id);
      if (actor.caller !== 'owner' && (ownerOnly || !isWriter(r, actor))) throw fail('MEMORY_FORBIDDEN');
      if (allow && !allow.includes(r.state)) throw fail('MEMORY_STATE');
      let out = update(r, { state: to, ...(extra ? extra(r) : {}) }, actor, reason);
      audit(actor, action, r.id, null);
      if (to === 'current') out = supersedeOlder(out, actor);
      return pub(out);
    });
  }
  const approve = (id, actor) => setState(id, actor, { to: 'current', allow: ['candidate'], reason: 'approved', action: 'approve', ownerOnly: true, extra: () => ({ needs_review: 0 }) });
  const withdraw = (id, actor) => setState(id, actor, { to: 'withdrawn', allow: ['candidate', 'current', 'historical'], reason: 'withdrawn', action: 'withdraw' });
  const restore = (id, actor) => setState(id, actor, { to: 'current', allow: ['withdrawn'], reason: 'restored', action: 'restore', ownerOnly: true });
  // 이의: 남의 기억은 못 고치고 의견만 남긴다
  function object(id, text, actorIn) {
    const actor = normActor(actorIn); const body = clean(text, 1000);
    if (!body) throw fail('MEMORY_EMPTY');
    if (secretKind(body)) throw fail('MEMORY_SECRET');
    return tx(() => {
      const r = need(id); if (!visible(r, actor)) throw fail('MEMORY_NONE');
      q('INSERT INTO objections(record_id,actor,text,recorded_at) VALUES(?,?,?,?)').run(r.id, actor.name, body, stamp());
      if (!r.needs_review) q('UPDATE records SET needs_review=1 WHERE id=?').run(r.id);
      audit(actor, 'object', r.id, null); return { ok: true };
    });
  }
  // 지우기(완전 삭제, 방장): 본문·이력 본문·색인·벡터를 비운다. 줄은 deleted로 남고, 감사 기록엔 내용 없이 흔적만.
  function forgetRow(r, actor) {
    q("UPDATE records SET title='', body='', fact_key=NULL, state='deleted', pin=0, fingerprint=NULL, revision=revision+1, updated_at=? WHERE id=?").run(stamp(), r.id);
    for (const v of q('SELECT seq, snapshot FROM revisions WHERE record_id=?').all(r.id)) {
      let s; try { s = JSON.parse(v.snapshot); } catch { s = {}; }
      q('UPDATE revisions SET snapshot=?, reason=NULL WHERE seq=?').run(JSON.stringify({ ...s, title: '', body: '', fact_key: null, erased: true }), v.seq);
    }
    q('DELETE FROM records_fts WHERE record_id=?').run(r.id); q('DELETE FROM vectors WHERE record_id=?').run(r.id); q('DELETE FROM objections WHERE record_id=?').run(r.id);
    if (r.source_id) q('UPDATE sources SET locator=NULL WHERE id=?').run(r.source_id);
    pushRev({ ...row(r.id) }, actor, 'forgotten'); audit(actor, 'forget', r.id, null);
  }
  function forget(id, actorIn) {
    const actor = normActor(actorIn); if (actor.caller !== 'owner') throw fail('MEMORY_FORBIDDEN');
    return tx(() => { forgetRow(need(id), actor); return { ok: true }; });
  }
  function forgetAll(actorIn) {
    const actor = normActor(actorIn); if (actor.caller !== 'owner') throw fail('MEMORY_FORBIDDEN');
    return tx(() => { const rows = q("SELECT * FROM records WHERE state<>'deleted'").all(); for (const r of rows) forgetRow(r, actor); audit(actor, 'forget-all', null, { n: rows.length }); return { ok: true, n: rows.length }; });
  }

  // ---------- 읽기 ----------
  let privCache = null;
  const privateScopes = () => privCache || (privCache = new Set(q('SELECT name FROM scopes WHERE private=1').all().map(x => x.name)));
  // 누가 볼 수 있나: 방장은 지운 것 빼고 전부. 그 밖은 audience=all 이고 (current 이거나 자기가 쓴 후보)
  function visible(r, actor, scope) {
    if (r.state === 'deleted') return false;
    if (actor.caller === 'owner') return true;
    if (r.audience !== 'all') return false;
    if (r.scope && privateScopes().has(r.scope) && r.scope !== scope) return false;
    return r.state === 'current' || (r.state === 'candidate' && r.written_by === actor.name);
  }
  const inEffect = (r, at) => (!r.effective_from || r.effective_from <= at) && (!r.effective_until || r.effective_until > at);

  function search({ q: query = '', scope, kinds, states, limit = 20, at } = {}, actorIn) {
    const actor = normActor(actorIn || { caller: 'owner' });
    const terms = ko.queryTerms(query);
    const lim = Math.max(1, Math.min(200, Number(limit) || 20));
    let rows;
    if (!terms.length) rows = q("SELECT *, 0 AS score FROM records WHERE state<>'deleted' ORDER BY pin DESC, recorded_at DESC LIMIT 2000").all();
    else {
      const expr = ko.matchExpr(terms);
      rows = expr ? q('SELECT r.*, bm25(records_fts) AS score FROM records_fts f JOIN records r ON r.id=f.record_id WHERE records_fts MATCH ? ORDER BY score LIMIT 500').all(expr) : [];
      // 한 글자 검색어처럼 색인으로 못 찾는 말은 부분 일치로
      const short = terms.filter(t => [...t].length === 1);
      if (short.length || !rows.length) {
        const have = new Set(rows.map(r => r.id));
        for (const t of (short.length ? short : terms)) for (const r of q("SELECT *, 0 AS score FROM records WHERE state<>'deleted' AND (lower(body) LIKE ? ESCAPE '\\' OR lower(title) LIKE ? ESCAPE '\\') LIMIT 200").all(...Array(2).fill('%' + t.replace(/[\\%_]/g, '\\$&') + '%'))) if (!have.has(r.id)) { have.add(r.id); rows.push(r); }
      }
    }
    const want = kinds && kinds.length ? new Set(kinds) : null, wantState = states && states.length ? new Set(states) : null;
    const out = [];
    for (const r of rows) {
      if (!visible(r, actor, scope)) continue;
      if (want && !want.has(r.kind)) continue;
      if (!(wantState || DEFAULT_STATES).has(r.state)) continue;
      if (at && !inEffect(r, at)) continue;
      const hay = (r.title + '\n' + r.body + '\n' + (r.fact_key || '')).toLowerCase();
      const hit = terms.filter(t => hay.includes(t)).length;
      out.push({ r, hit, same: scope && r.scope === scope ? 1 : 0 });
    }
    if (terms.length) out.sort((a, b) => b.hit - a.hit || b.same - a.same || b.r.pin - a.r.pin || a.r.score - b.r.score || (a.r.recorded_at < b.r.recorded_at ? 1 : -1));
    return out.slice(0, lim).map(x => pub(x.r, { hit: x.hit }));
  }
  function get(id, actorIn) {
    const actor = normActor(actorIn || { caller: 'owner' });
    const r = row(id); if (!r || !visible(r, actor, r.scope)) throw fail('MEMORY_NONE');
    const src = r.source_id ? q('SELECT kind, origin_id, locator, content_sha256, imported_at FROM sources WHERE id=?').get(r.source_id) : null;
    const revs = q('SELECT revision, snapshot, reason, actor, caller, recorded_at FROM revisions WHERE record_id=? ORDER BY recorded_at, seq').all(r.id).map(v => { let s; try { s = JSON.parse(v.snapshot); } catch { s = {}; } return { revision: v.revision, at: v.recorded_at, by: v.actor, caller: v.caller, reason: v.reason || '', state: s.state, title: s.title || '', text: s.body || '' }; });
    return { ...pub(r), source: src ? { kind: src.kind, origin_id: src.origin_id, sha256: src.content_sha256, imported_at: src.imported_at, ...(actor.caller === 'owner' ? { locator: src.locator || '' } : {}) } : null,
      history: actor.caller === 'owner' || r.written_by === actor.name ? revs : revs.slice(-1), objections: q('SELECT actor, text, recorded_at FROM objections WHERE record_id=? ORDER BY seq').all(r.id).map(o => ({ by: o.actor, text: o.text, at: o.recorded_at })) };
  }
  // 줄 세우기: 가장 새로 본 것 → 신뢰(방장 > 식구 > 봇) → 기록 시각
  const newest = (a, b) => (a.observed_at < b.observed_at ? 1 : a.observed_at > b.observed_at ? -1 : (TRUST[b.caller] ?? 0) - (TRUST[a.caller] ?? 0) || (a.recorded_at < b.recorded_at ? 1 : -1));
  // "그때 알던 것": asOf까지의 이력만으로 그 시점의 줄을 다시 만든다
  function knownAt(asOf) {
    const t = iso(asOf); const out = [];
    for (const v of q('SELECT r.id, r.recorded_at, r.written_by, r.caller, v.snapshot, v.revision FROM records r JOIN revisions v ON v.record_id=r.id WHERE v.seq=(SELECT seq FROM revisions WHERE record_id=r.id AND recorded_at<=? ORDER BY recorded_at DESC, seq DESC LIMIT 1) AND r.recorded_at<=?').all(t, t)) {
      let s; try { s = JSON.parse(v.snapshot); } catch { continue; }
      if (s.erased || s.state === 'deleted') continue;
      out.push({ id: v.id, recorded_at: v.recorded_at, written_by: v.written_by, caller: v.caller, revision: v.revision, ...s });
    }
    return out;
  }
  // 지금(또는 at 시점에) 맞는 사실. asOf를 주면 그때 한집이 알던 것 기준.
  function facts({ scope, at, asOf, includeOwnerOnly = true } = {}) {
    const when = iso(at, asOf ? iso(asOf) : stamp());
    const rows = asOf ? knownAt(asOf) : q("SELECT * FROM records WHERE state='current' AND fact_key IS NOT NULL").all();
    const groups = new Map();
    for (const r of rows) {
      if (r.state !== 'current' || !r.fact_key || !inEffect(r, when)) continue;
      if (scope !== undefined && r.scope !== scope) continue;
      if (!includeOwnerOnly && r.audience !== 'all') continue;
      const k = r.scope + '\u0000' + r.fact_key; const cur = groups.get(k);
      if (!cur || newest(r, cur) < 0) groups.set(k, r);
    }
    return [...groups.values()].sort((a, b) => (a.scope + a.fact_key < b.scope + b.fact_key ? -1 : 1)).map(r => ({ id: r.id, scope: r.scope, fact_key: r.fact_key, kind: r.kind, title: r.title, text: r.body, observed_at: r.observed_at, by: r.written_by }));
  }
  const current = (scope, key, opts = {}) => facts({ ...opts, scope }).find(f => f.fact_key === key) || null;
  // 지난 작업 이어가기: 그 범위의 마지막 인계·확정 결정·열린 질문
  function handoff(scope = '', actorIn) {
    const actor = normActor(actorIn || { caller: 'owner' });
    const rows = q("SELECT * FROM records WHERE state='current' AND scope=? ORDER BY observed_at DESC, recorded_at DESC").all(String(scope || '')).filter(r => visible(r, actor, scope));
    const pick = (kind, n) => rows.filter(r => r.kind === kind).slice(0, n).map(r => pub(r));
    return { scope: String(scope || ''), handoff: pick('handoff', 1)[0] || null, decisions: pick('decision', 10), questions: pick('question', 20), facts: facts({ scope: String(scope || ''), includeOwnerOnly: actor.caller === 'owner' }) };
  }
  function scopes() {
    const priv = privateScopes();
    return q("SELECT scope, count(*) n, max(recorded_at) last FROM records WHERE state NOT IN ('deleted','withdrawn') GROUP BY scope ORDER BY last DESC").all().map(s => ({ name: s.scope, count: s.n, last: s.last, private: priv.has(s.scope) }));
  }
  function setScopePrivate(name, on, actorIn) {
    const actor = normActor(actorIn); if (actor.caller !== 'owner') throw fail('MEMORY_FORBIDDEN');
    const n = clean(name, MAX_SCOPE); if (!n) throw fail('MEMORY_EMPTY');
    privCache = null;
    tx(() => { q('INSERT INTO scopes(name,private) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET private=excluded.private').run(n, on ? 1 : 0); audit(actor, 'scope-private', null, { on: !!on }); });
    return { ok: true };
  }
  function counts() {
    const by = Object.fromEntries(q('SELECT state, count(*) n FROM records GROUP BY state').all().map(x => [x.state, x.n]));
    return { total: Object.entries(by).filter(([k]) => k !== 'deleted').reduce((a, [, n]) => a + n, 0), ...by };
  }
  function health() {
    try { const r = db.prepare('PRAGMA integrity_check').get(); const ok = Object.values(r)[0] === 'ok'; return { ok, reason: ok ? '' : 'MEMORY_CORRUPT', counts: counts(), schema: SCHEMA_VERSION }; }
    catch { return { ok: false, reason: 'MEMORY_CORRUPT', counts: null, schema: SCHEMA_VERSION }; }
  }
  const getMeta = k => q('SELECT value FROM meta WHERE key=?').get(k)?.value ?? null;
  const setMeta = (k, v) => { q('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)); };
  const auditLog = (limit = 100) => q('SELECT seq, at, actor, caller, action, record_id FROM audit ORDER BY seq DESC LIMIT ?').all(Math.max(1, Math.min(1000, limit)));

  // ---------- 백업·복원·내보내기 ----------
  function backup(destDir = path.join(dir, 'backups')) {
    io.mkdirSync(destDir, { recursive: true });
    const name = 'memory-' + stamp().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(2).toString('hex') + '.sqlite';
    const dest = path.join(destDir, name);
    db.prepare('VACUUM INTO ?').run(dest);   // 경로는 묶음 값으로(문자열 이어 붙이기 없음, 외부 점검 KISA-01)
    const hash = crypto.createHash('sha256').update(io.readFileSync(dest)).digest('hex');
    io.writeFileSync(dest + '.json', JSON.stringify({ file: name, sha256: hash, made_at: stamp(), schema: SCHEMA_VERSION, counts: counts() }, null, 1));
    audit({ name: '', caller: 'owner' }, 'backup', null, { file: name });
    return { ok: true, file: dest, sha256: hash };
  }
  // 복원: 해시·무결성·버전을 확인한 뒤, 지금 파일은 before-restore로 남기고 바꾼다
  function restoreBackup(src) {
    if (!src || !path.isAbsolute(src)) throw fail('MEMORY_BACKUP');
    let manifest; try { manifest = JSON.parse(io.readFileSync(src + '.json', 'utf8')); } catch { throw fail('MEMORY_BACKUP'); }
    let buf; try { buf = io.readFileSync(src); } catch { throw fail('MEMORY_BACKUP'); }
    if (crypto.createHash('sha256').update(buf).digest('hex') !== manifest.sha256) throw fail('MEMORY_BACKUP_HASH');
    const probe = new DatabaseSync(src, { readOnly: true });
    try {
      if (Object.values(probe.prepare('PRAGMA integrity_check').get())[0] !== 'ok') throw fail('MEMORY_CORRUPT');
      const v = probe.prepare('PRAGMA user_version').get().user_version; if (v < 1 || v > SCHEMA_VERSION) throw fail('MEMORY_NEWER');
    } finally { probe.close(); }
    const keep = file + '.before-restore-' + stamp().replace(/[:.]/g, '-');
    st.clear(); privCache = null; db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close();
    try {
      io.renameSync(file, keep);
      for (const ext of ['-wal', '-shm']) { try { io.rmSync(file + ext, { force: true }); } catch { /* 없음 */ } }
      io.copyFileSync(src, file);
    } catch (e) { try { if (!io.existsSync(file)) io.renameSync(keep, file); } catch { /* 아래에서 다시 연다 */ } db = new DatabaseSync(file); init(); throw fail('MEMORY_BACKUP'); }
    db = new DatabaseSync(file); init();
    audit({ name: '', caller: 'owner' }, 'restore', null, { from: path.basename(src) });
    return { ok: true, kept: keep };
  }
  const oneLine = (t, n) => { const x = String(t ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
  const safeName = t => String(t).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '_').slice(0, 60) || '_';
  // 내보내기: 기억 하나 = .md 하나(속성칸에 출처·날짜·상태) + 전체 JSON. 앱에 갇히지 않게.
  function exportAll(destDir) {
    if (!destDir || !path.isAbsolute(destDir)) throw fail('MEMORY_DIR');
    io.mkdirSync(destDir, { recursive: true });
    const rows = q("SELECT * FROM records WHERE state<>'deleted' ORDER BY recorded_at").all();
    const y = v => v === null || v === undefined || v === '' ? '""' : JSON.stringify(String(v));
    for (const r of rows) {
      const src = r.source_id ? q('SELECT kind, origin_id FROM sources WHERE id=?').get(r.source_id) : null;
      const head = ['---', `id: ${y(r.id)}`, `kind: ${y(r.kind)}`, `title: ${y(r.title)}`, `scope: ${y(r.scope)}`, `fact_key: ${y(r.fact_key)}`, `state: ${y(r.state)}`, `pinned: ${r.pin ? 'true' : 'false'}`,
        `observed_at: ${y(r.observed_at)}`, `effective_from: ${y(r.effective_from)}`, `effective_until: ${y(r.effective_until)}`, `recorded_at: ${y(r.recorded_at)}`, `written_by: ${y(r.written_by)}`,
        `source: ${y(src ? src.kind + ':' + src.origin_id : '')}`, `revision: ${r.revision}`, '---', ''].join('\n');
      io.writeFileSync(path.join(destDir, `${r.recorded_at.slice(0, 10)}-${r.id}.md`), head + r.body + '\n');
    }
    // 1.9 사람이 한눈에 읽는 판(Orca의 MEMORY.md에서 배움): 지금 유효한 것·검토 대기만, 범위별로 한 파일 + 쓴 멤버별 파일
    const live = rows.filter(r => r.state === 'current' || r.state === 'candidate');
    const line = r => `- ${r.pin ? '📌 ' : ''}${r.title ? `**${oneLine(r.title, 80)}** — ` : ''}${oneLine(r.body, 300)} _(${r.state === 'candidate' ? 'to review' : r.kind}${r.written_by ? ' · ' + oneLine(r.written_by, 40) : ''} · ${String(r.recorded_at).slice(0, 10)})_`;
    const group = (list, key) => { const m = new Map(); for (const r of list) { const k = key(r) || '-'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m].sort((a, b) => a[0].localeCompare(b[0])); };
    const doc = (title, list) => [`# ${title}`, '', `${list.length} · ${stamp().slice(0, 10)}`, '', ...group(list, r => r.scope).flatMap(([k, rs]) => [`## ${k}`, '', ...rs.sort((a, b) => (b.pin - a.pin) || String(b.recorded_at).localeCompare(String(a.recorded_at))).map(line), ''])].join('\n');
    io.writeFileSync(path.join(destDir, 'MEMORY.md'), doc('Memory', live));
    const byDir = path.join(destDir, 'by-writer'); io.mkdirSync(byDir, { recursive: true });
    const used = new Set();  // A/B·A_B처럼 정리 뒤 같은 이름이면 덮어쓰지 않게 번호를 붙임(교차 검토)
    for (const [who, rs] of group(live, r => r.written_by)) {
      let name = safeName(who); for (let i = 2; used.has(name.toLowerCase()); i++) name = `${safeName(who)}-${i}`;
      used.add(name.toLowerCase()); io.writeFileSync(path.join(byDir, `${name}.md`), doc(who, rs));
    }
    io.writeFileSync(path.join(destDir, 'memory.json'), JSON.stringify({ exported_at: stamp(), schema: SCHEMA_VERSION, records: rows.map(r => ({ ...pub(r), history: get(r.id).history, source: get(r.id).source })) }, null, 1));
    audit({ name: '', caller: 'owner' }, 'export', null, { n: rows.length });
    return { ok: true, dir: destDir, n: rows.length };
  }

  // ---------- 벡터(선택) ----------
  const vectorsPending = (ns, limit = 16) => q("SELECT r.id, r.title, r.body FROM records r WHERE r.state NOT IN ('deleted','withdrawn') AND NOT EXISTS (SELECT 1 FROM vectors v WHERE v.record_id=r.id AND v.ns=?) LIMIT ?").all(ns, limit).map(r => ({ id: r.id, text: (r.title ? r.title + '\n' : '') + r.body }));
  function vectorPut(id, ns, vec, text) {
    const f = vec instanceof Float32Array ? vec : Float32Array.from(vec);
    if (!f.length || f.some(x => !Number.isFinite(x))) throw fail('MEMORY_VECTOR');
    q('INSERT OR REPLACE INTO vectors(record_id,ns,dim,vec,content_sha256) VALUES(?,?,?,?,?)').run(id, ns, f.length, Buffer.from(f.buffer, f.byteOffset, f.byteLength), sha(text || ''));
  }
  function vectorSearch(ns, qvec, limit = 30) {
    const qv = qvec instanceof Float32Array ? qvec : Float32Array.from(qvec);
    let qn = 0; for (const x of qv) qn += x * x; qn = Math.sqrt(qn) || 1;
    const out = [];
    for (const v of q('SELECT record_id, dim, vec FROM vectors WHERE ns=?').all(ns)) {
      if (v.dim !== qv.length) continue;
      const b = Buffer.from(v.vec); const f = new Float32Array(b.buffer, b.byteOffset, v.dim);
      let dot = 0, n = 0; for (let i = 0; i < f.length; i++) { dot += f[i] * qv[i]; n += f[i] * f[i]; }
      out.push({ id: v.record_id, sim: dot / (qn * (Math.sqrt(n) || 1)) });
    }
    return out.sort((a, b) => b.sim - a.sim).slice(0, limit);
  }
  const vectorCount = ns => q('SELECT count(*) n FROM vectors WHERE ns=?').get(ns).n;
  const vectorsClear = ns => q('DELETE FROM vectors WHERE ns<>?').run(ns);
  const visibleTo = (id, actorIn, scope) => { const r = row(id); return r && visible(r, normActor(actorIn || { caller: 'owner' }), scope) ? pub(r) : null; };
  const hasOrigin = (kind, originId) => { const s = q('SELECT id, content_sha256 FROM sources WHERE kind=? AND origin_id=?').get(kind, String(originId)); return s ? { sha256: s.content_sha256, record: q('SELECT id FROM records WHERE source_id=?').get(s.id)?.id || null } : null; };
  // 가져온 원본이 바뀌었을 때: 같은 기억에 새 판으로 쌓는다(가져오기 전용)
  function reimport(recordId, patch, hash, actorIn) {
    const actor = normActor(actorIn);
    return tx(() => { const r = row(recordId); if (!r || r.state === 'deleted') return null; const out = update(r, { ...patch, fingerprint: fingerprint(patch.scope ?? r.scope, patch.body ?? r.body) }, actor, 'reimport'); q('UPDATE sources SET content_sha256=? WHERE id=?').run(hash, r.source_id); audit(actor, 'reimport', r.id, null); return pub(out); });
  }
  // 가져오기 전용: 원본 판 이력을 그대로 옮긴다(첫 저장 뒤에 한 번)
  function importHistory(recordId, revs, actorIn) {
    const actor = normActor(actorIn);
    tx(() => { for (const v of revs) q('INSERT INTO revisions(record_id,revision,snapshot,reason,actor,caller,recorded_at) VALUES(?,?,?,?,?,?,?)').run(recordId, v.revision, JSON.stringify(v.snapshot), v.reason || 'import-history', actor.name, actor.caller, iso(v.recorded_at, stamp())); });
  }
  const link = (id, patch) => { const r = row(id); if (r) q('UPDATE records SET supersedes=?, superseded_by=? WHERE id=?').run(patch.supersedes ?? r.supersedes, patch.superseded_by ?? r.superseded_by, id); };

  function close() { try { st.clear(); db.close(); } catch { /* 이미 닫힘 */ } }
  return Object.freeze({ file, save, revise, correct, approve, withdraw, restore, object, forget, forgetAll, search, get, facts, current, knownAt, handoff, scopes, setScopePrivate,
    counts, health, getMeta, setMeta, auditLog, backup, restoreBackup, exportAll, vectorsPending, vectorPut, vectorSearch, vectorCount, vectorsClear, visibleTo, hasOrigin, reimport, importHistory, link, close });
}

module.exports = { createEngine, SCHEMA_VERSION, KINDS, STATES };
