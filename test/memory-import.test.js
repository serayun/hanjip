'use strict';
// 세라랩 가져오기(core/memory/seralab-import.js): 세라랩 Python 원본으로 만든 합성 Vault(test/fixtures/seralab/*.sql)를
// 가져와서 원본이 뽑은 기준(golden.json)과 맞는지 본다. 운영 Vault는 쓰지 않는다. Python 없이 돈다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { createEngine } = require('../core/memory/engine');
const imp = require('../core/memory/seralab-import');
const { secretKind } = require('../shared/secret-guard');
const FX = path.join(__dirname, 'fixtures', 'seralab');
const golden = JSON.parse(fs.readFileSync(path.join(FX, 'golden.json'), 'utf8'));
const YUN = { name: '방장', caller: 'owner' };
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function world(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-imp-')));
  const { DatabaseSync } = require('node:sqlite');
  const vault = path.join(dir, 'vault'); fs.mkdirSync(path.join(vault, '07_INDEX'), { recursive: true });
  const src = { sera: path.join(vault, '07_INDEX', 'sera.sqlite'), memory: path.join(vault, 'memory.sqlite'), continuity: path.join(vault, 'continuity.sqlite') };
  for (const [k, f] of Object.entries(src)) { const db = new DatabaseSync(f); db.exec(fs.readFileSync(path.join(FX, k + '.sql'), 'utf8')); db.close(); }
  const e = createEngine({ dir: path.join(dir, 'mem'), secretKind });
  t.after(() => { e.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  return { dir, src, e, work: path.join(dir, 'mem', 'import') };
}

test('분석 → 가져오기: 수·원문 해시·ID·이력·지금 맞는 사실이 세라랩 원본 기준과 같고, 원본 파일은 안 바뀜', t => {
  const w = world(t);
  const before = Object.fromEntries(Object.entries(w.src).map(([k, f]) => [k, hash(f)]));
  const p = imp.prepare(w.src, { workDir: w.work, engine: w.e, secretKind });
  const r = p.report;
  assert.deepEqual(r.files.sera.schema_versions, golden.schema_versions);
  assert.equal(r.files.sera.records, golden.sera.records); assert.equal(r.files.sera.revisions, golden.sera.revisions); assert.equal(r.files.sera.messages, golden.sera.messages);
  assert.equal(r.files.memory.memories, golden.memory.memories); assert.equal(r.files.continuity.snapshots, golden.continuity.snapshots);
  const skipped = Object.values(r.skip).reduce((a, n) => a + n, 0);
  assert.equal(r.files.sera.take + r.files.memory.take + r.files.continuity.take, r.take);
  assert.equal(r.take + skipped, golden.sera.records + golden.memory.memories + golden.continuity.snapshots, '가져옴 + 건너뜀 = 원본 수');
  assert.equal(r.skip.deleted, 1, '지운 기록은 다시 살리지 않음'); assert.equal(r.fresh, r.take);
  assert.equal(w.e.counts().total, 0, '분석만으로는 아무것도 안 들어감');

  const out = imp.apply(p.token, { workDir: w.work, engine: w.e, actor: YUN, secretKind });
  assert.deepEqual(out, { added: r.take, same: 0, changed: 0, failed: 0 });
  assert.deepEqual(Object.fromEntries(Object.entries(w.src).map(([k, f]) => [k, hash(f)])), before, '원본 무변경');
  assert.ok(!fs.existsSync(path.join(w.work, p.token)), '복사본은 정리');

  // 원문 해시·ID: 가져온 세라랩 기록마다 원본 body의 sha256이 출처에 남는다
  const all = w.e.search({ limit: 200, states: ['candidate', 'current', 'superseded', 'corrected', 'historical', 'withdrawn'] }, YUN);
  const recs = all.filter(x => x.id.startsWith('sl-'));
  assert.equal(recs.length, r.files.sera.take);
  for (const x of recs) { const g = w.e.get(x.id, YUN); assert.equal(g.source.kind, 'seralab-record'); assert.equal(g.source.sha256, golden.sera.body_sha[g.source.origin_id], x.id); assert.equal(x.audience, 'owner'); }
  for (const x of all.filter(y => y.id.startsWith('slm-'))) { const g = w.e.get(x.id, YUN); assert.equal(g.source.sha256, golden.memory.body_sha[g.source.origin_id]); }
  // 지금 맞는 사실 = 세라랩 current_facts()
  assert.deepEqual(w.e.facts({}).filter(f => f.id.startsWith('sl-')).map(f => [f.scope, f.fact_key, f.id.slice(3)]).sort(), golden.sera.current_facts.map(x => [...x]).sort());
  // 살아 있는 기록(사실·인계·메모): 세라랩 active_records와 같음(빈 씨앗 기록은 빼고)
  const cur = kind => recs.filter(x => x.state === 'current' && x.kind === kind).map(x => x.id.slice(3)).sort();
  assert.deepEqual(cur('fact'), [...golden.sera.active.fact].sort()); assert.deepEqual(cur('handoff'), [...golden.sera.active.handoff].sort());
  const notes = cur('note'); for (const id of notes) assert.ok([...golden.sera.active.note, ...golden.sera.active.memory].includes(id));
  // 정정: 옛 사실은 corrected로 남고 새 사실이 잇는다. 정정 이유가 이력에 있다
  const fix = recs.find(x => x.state === 'corrected'); assert.ok(fix); assert.equal(w.e.get(fix.superseded_by, YUN).supersedes, fix.id);
  assert.ok(w.e.get(fix.id, YUN).history.some(h => /정정: zip이 아니라 설치 파일/.test(h.reason)));
  // 이력: 원본 판 수만큼(+가져오기 한 줄, 정정 이유 한 줄)
  assert.ok(w.e.get(fix.id, YUN).history.length >= 2 + 1);
  // 결정: 이어진 옛 결정은 superseded, 끝난 할 일은 지난 기억
  assert.equal(recs.filter(x => x.kind === 'decision' && x.state === 'superseded').length, 1); assert.equal(recs.filter(x => x.kind === 'decision' && x.state === 'current').length, 1);
  assert.match(recs.find(x => x.kind === 'decision' && x.state === 'current').text, /^결정: 기억은 SQLite로\n이유: /);
  assert.equal(recs.filter(x => x.kind === 'question' && x.state === 'historical').length, 1); assert.equal(recs.filter(x => x.kind === 'question' && x.state === 'current').length, 1);
  assert.ok(recs.some(x => x.pin));
  // 인계: 세라랩 head 판만 current
  const hand = all.filter(x => x.id.startsWith('slc-'));
  assert.deepEqual(hand.filter(x => x.state === 'current').map(x => x.title), Object.entries(golden.continuity.heads).map(([s, rev]) => `${s} ${rev}`)); assert.equal(hand.length, golden.continuity.snapshots);
  // 가져온 건 방장 전용: 식구에겐 안 보인다
  assert.equal(w.e.search({ q: '배포' }, { name: '디아', caller: 'member' }).length, 0); assert.ok(w.e.search({ q: '배포' }, YUN).length >= 1);
  // 그때 알던 것: 세라랩이 기록한 시각 기준으로 되짚을 수 있다(정정 전)
  assert.ok(w.e.knownAt(new Date().toISOString()).length >= r.take);
});

test('다시 가져오면 새로 생기는 것 0, 원본이 바뀐 기록만 새 판으로', t => {
  const w = world(t);
  const p1 = imp.prepare(w.src, { workDir: w.work, engine: w.e, secretKind }); const first = imp.apply(p1.token, { workDir: w.work, engine: w.e, actor: YUN, secretKind });
  const total = w.e.counts().total;
  const p2 = imp.prepare(w.src, { workDir: w.work, engine: w.e, secretKind });
  assert.equal(p2.report.fresh, 0); assert.equal(p2.report.same, first.added);
  assert.deepEqual(imp.apply(p2.token, { workDir: w.work, engine: w.e, actor: YUN, secretKind }), { added: 0, same: first.added, changed: 0, failed: 0 });
  assert.equal(w.e.counts().total, total);
  // 원본에서 한 기록이 바뀜(세라랩이 계속 쓰이는 경우)
  const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(w.src.sera);
  const row = db.prepare("SELECT id, body FROM records WHERE kind='handoff'").get(); const b = JSON.parse(row.body); b.text = '0.33.0 병합. 기억 플러그인 들어감.';
  db.prepare('UPDATE records SET body=? WHERE id=?').run(JSON.stringify(b), row.id); db.close();
  const p3 = imp.prepare(w.src, { workDir: w.work, engine: w.e, secretKind });
  assert.equal(p3.report.changed, 1);
  assert.equal(imp.apply(p3.token, { workDir: w.work, engine: w.e, actor: YUN, secretKind }).changed, 1);
  const g = w.e.get('sl-' + row.id, YUN); assert.equal(g.text, '0.33.0 병합. 기억 플러그인 들어감.'); assert.ok(g.history.some(h => /0\.32\.0 병합/.test(h.text)), '옛 판은 이력에');
  assert.equal(w.e.counts().total, total);
});

test('원본 지키기: 링크·없는 파일·SQLite 아닌 파일·모양 다른 파일은 거절, 비밀처럼 보이는 기록은 건너뜀', t => {
  const w = world(t);
  const opts = { workDir: w.work, engine: w.e, secretKind };
  assert.throws(() => imp.prepare({}, opts), x => x.code === 'IMPORT_PATH');
  assert.throws(() => imp.prepare({ sera: 'relative.sqlite' }, opts), x => x.code === 'IMPORT_PATH');
  assert.throws(() => imp.prepare({ sera: path.join(w.dir, 'none.sqlite') }, opts), x => x.code === 'IMPORT_MISSING');
  const txt = path.join(w.dir, 'note.sqlite'); fs.writeFileSync(txt, 'not a database at all');
  assert.throws(() => imp.prepare({ sera: txt }, opts), x => x.code === 'IMPORT_NOT_SQLITE');
  assert.throws(() => imp.prepare({ sera: w.src.memory }, opts), x => x.code === 'IMPORT_SHAPE', '다른 세라랩 파일을 잘못 넣음');
  if (process.platform !== 'win32') { const ln = path.join(w.dir, 'link.sqlite'); fs.symlinkSync(w.src.sera, ln); assert.throws(() => imp.prepare({ sera: ln }, opts), x => x.code === 'IMPORT_PATH'); }
  assert.throws(() => imp.apply('../../etc', opts), x => x.code === 'IMPORT_TOKEN');
  const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(w.src.sera);
  db.prepare("UPDATE records SET body=json_set(body,'$.text','password = hunter2hunter2') WHERE kind='note'").run();
  db.prepare("UPDATE records SET body='{broken' WHERE kind='handoff'").run(); db.close();
  const p = imp.prepare({ sera: w.src.sera }, opts);
  assert.equal(p.report.skip.secret, 1); assert.equal(p.report.skip['bad-json'], 1);
  imp.apply(p.token, { ...opts, actor: YUN });
  assert.equal(w.e.search({ q: 'hunter2hunter2' }, YUN).length, 0);
});
