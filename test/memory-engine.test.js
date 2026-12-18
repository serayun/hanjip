'use strict';
// 깊은 기억 엔진(core/memory/engine.js): 저장·검색·시간 모델·쓰기 신뢰 등급·삭제·백업. 합성 데이터만.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createEngine } = require('../core/memory/engine');
const { secretKind } = require('../shared/secret-guard');

const YUN = { name: '방장', caller: 'owner' }, DIA = { name: '디아', caller: 'member' }, SERA = { name: '세라', caller: 'member' }, BOT = { name: '리나', caller: 'bot' };
function world(t, opts = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mem-')));
  let clock = Date.parse('2026-11-19T00:00:00Z');
  const e = createEngine({ dir, secretKind, now: () => clock, ...opts });
  t.after(() => { e.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  return { e, dir, tick: (ms = 60e3) => { clock += ms; return new Date(clock).toISOString(); }, at: () => new Date(clock).toISOString() };
}

test('찾기: 조사가 붙어도·낱말 가운데여도·영문 접두로도 찾고, 따옴표는 그 문장만', t => {
  const { e } = world(t);
  e.save({ text: '한집에서 세라랩 기억을 옮기기로 했다', scope: '한집' }, YUN);
  e.save({ text: 'RTX5080 드라이버는 최신으로 유지', scope: 'PC' }, YUN);
  e.save({ text: '공개일은 정하지 않는다', kind: 'decision' }, YUN);
  assert.equal(e.search({ q: '세라랩' })[0].text, '한집에서 세라랩 기억을 옮기기로 했다');
  assert.equal(e.search({ q: '한집이 기억은 어떻게 하기로 했지?' })[0].scope, '한집');
  assert.equal(e.search({ q: 'rtx' })[0].scope, 'PC');
  assert.equal(e.search({ q: '"공개일은 정하지"' }).length, 1);
  assert.equal(e.search({ q: '"공개일은 정했다"' }).length, 0);
  assert.equal(e.search({ q: '없는말xyz' }).length, 0);
  assert.equal(e.search({ q: '', limit: 2 }).length, 2, '검색어 없으면 최근 것');
  assert.equal(e.search({ q: '기억', kinds: ['decision'] }).length, 0);
});

test('지금 맞는 사실: 새로 본 것이 옛것을 잇고, 유효 기간이 지나면 빠짐. 열쇠 없는 기억은 사실 계산에 안 들어감', t => {
  const { e, tick } = world(t);
  const a = e.save({ kind: 'fact', fact_key: 'release.channel', scope: '한집', text: 'zip으로 배포', observed_at: '2026-10-01T00:00:00Z' }, YUN);
  tick();
  const b = e.save({ kind: 'fact', fact_key: 'release.channel', scope: '한집', text: '설치 파일로 배포', observed_at: '2026-11-01T00:00:00Z' }, YUN);
  e.save({ kind: 'fact', fact_key: 'hall.port', scope: '한집', text: '8730 포트', observed_at: '2026-10-05T00:00:00Z', effective_until: '2026-10-20T00:00:00Z' }, YUN);
  e.save({ kind: 'note', scope: '한집', text: '열쇠 없는 메모' }, YUN);
  assert.equal(e.get(a.id).state, 'superseded'); assert.equal(e.get(a.id).superseded_by, b.id); assert.equal(e.get(b.id).supersedes, a.id);
  assert.deepEqual(e.facts({ scope: '한집' }).map(f => [f.fact_key, f.text]), [['release.channel', '설치 파일로 배포']]);
  assert.equal(e.current('한집', 'hall.port', { at: '2026-10-10T00:00:00Z' }).text, '8730 포트', '그 무렵엔 맞던 사실');
  assert.equal(e.current('한집', 'release.channel', { at: '2026-10-10T00:00:00Z' }), null, '지금 기준으론 옛 판이 이미 이어져서(그때 알던 것은 asOf로)');
  // 더 옛날에 본 것을 나중에 넣어도 지금 사실을 못 밀어낸다
  tick(); e.save({ kind: 'fact', fact_key: 'release.channel', scope: '한집', text: '아주 옛 방식', observed_at: '2026-09-01T00:00:00Z' }, YUN);
  assert.equal(e.current('한집', 'release.channel').text, '설치 파일로 배포');
});

test('그때 알던 것(asOf): 정정 전 시점으로 돌아가면 옛 사실이 나오고, 이력은 지워지지 않음', t => {
  const { e, tick } = world(t);
  const a = e.save({ kind: 'fact', fact_key: 'memory.store', text: '기억은 JSON 파일', observed_at: '2026-11-15T00:00:00Z' }, YUN);
  const before = tick();
  tick();
  const { old, replacement } = e.correct(a.id, { reason: '출처·이력이 필요', replacement: { text: '기억은 SQLite', observed_at: '2026-11-19T00:00:00Z' } }, YUN);
  assert.equal(old.state, 'corrected'); assert.equal(replacement.supersedes, a.id);
  assert.equal(e.current('', 'memory.store').text, '기억은 SQLite');
  assert.equal(e.current('', 'memory.store', { asOf: before }).text, '기억은 JSON 파일');
  assert.deepEqual(e.knownAt('2026-11-01T00:00:00Z'), [], '기록 전 시점엔 아무것도 모름');
  const h = e.get(a.id).history;
  assert.deepEqual(h.map(x => x.state), ['current', 'superseded', 'corrected']); assert.equal(h.at(-1).reason, '출처·이력이 필요');
  assert.throws(() => e.correct(a.id, {}, DIA), x => x.code === 'MEMORY_FORBIDDEN');
});

test('쓰기 신뢰 등급: 식구·봇 글은 후보, 방장이 승인해야 다른 식구에게 보임. 남의 기억은 못 고치고 이의만', t => {
  const { e } = world(t);
  const c = e.save({ kind: 'fact', fact_key: 'x', text: '디아가 본 사실' }, DIA);
  const b = e.save({ text: '봇이 부른 일에서 나온 메모' }, BOT);
  assert.equal(c.state, 'candidate'); assert.equal(b.state, 'candidate'); assert.equal(b.needs_review, true);
  assert.deepEqual(e.facts({}), [], '후보는 지금 맞는 사실이 아님');
  assert.equal(e.search({ q: '사실' }, SERA).length, 0, '다른 식구에겐 안 보임');
  assert.equal(e.search({ q: '사실' }, DIA).length, 1, '쓴 본인은 봄');
  assert.throws(() => e.revise(c.id, { text: '세라가 바꿈' }, SERA), x => x.code === 'MEMORY_FORBIDDEN');
  assert.throws(() => e.withdraw(c.id, SERA), x => x.code === 'MEMORY_FORBIDDEN');
  assert.throws(() => e.approve(c.id, DIA), x => x.code === 'MEMORY_FORBIDDEN');
  assert.equal(e.revise(c.id, { text: '디아가 고친 사실' }, DIA).text, '디아가 고친 사실');
  e.approve(c.id, YUN);
  assert.equal(e.search({ q: '사실' }, SERA).length, 1);
  assert.throws(() => e.revise(c.id, { text: '승인 뒤 몰래 바꿈' }, DIA), x => x.code === 'MEMORY_FORBIDDEN', '승인된 뒤엔 쓴 본인도 못 바꿈');
  e.object(c.id, '이건 11월 기준으로는 틀려', SERA);
  assert.equal(e.get(c.id).objections[0].by, '세라'); assert.equal(e.get(c.id).needs_review, true);
  assert.throws(() => e.forget(c.id, DIA), x => x.code === 'MEMORY_FORBIDDEN');
  assert.throws(() => e.revise(c.id, { pin: true }, DIA), x => x.code === 'MEMORY_FORBIDDEN');
});

test('오염 막기: 하루 후보 상한, 같은 내용 거절, 열쇠처럼 보이면 거절, 빈 글 거절', t => {
  const { e } = world(t, { dailyCap: 3 });
  for (let i = 0; i < 3; i++) e.save({ text: '후보 ' + i }, DIA);
  assert.throws(() => e.save({ text: '후보 넘침' }, DIA), x => x.code === 'MEMORY_LIMIT');
  e.save({ text: '세라는 아직 됨' }, SERA); e.save({ text: '방장은 상한 없음' }, YUN);
  assert.throws(() => e.save({ text: '방장은  상한 없음' }, YUN), x => x.code === 'MEMORY_DUP');
  assert.throws(() => e.save({ text: 'api_key = ' + 'sk-' + 'abcdefghijklmnopqrstuvwxyz'.repeat(2) }, YUN), x => x.code === 'MEMORY_SECRET');
  assert.throws(() => e.save({ text: '   ' }, YUN), x => x.code === 'MEMORY_EMPTY');
  assert.throws(() => e.save({ text: 'x', effective_from: '2026-11-02', effective_until: '2026-11-01' }, YUN), x => x.code === 'MEMORY_TIME');
});

test('보이는 범위: 방장 전용·숨긴 범위는 식구에게 안 나감. 철회는 되돌릴 수 있음', t => {
  const { e } = world(t);
  const p = e.save({ text: '방장만 보는 개인 기억', audience: 'owner' }, YUN);
  const s = e.save({ text: '비밀 프로젝트 기억', scope: '비밀방' }, YUN);
  const g = e.save({ text: '모두 보는 가족 기억' }, YUN);
  e.setScopePrivate('비밀방', true, YUN);
  assert.deepEqual(e.search({ q: '기억' }, DIA).map(x => x.id), [g.id]);
  assert.deepEqual(e.search({ q: '기억', scope: '비밀방' }, DIA).map(x => x.id).sort(), [g.id, s.id].sort(), '그 방 안에서는 보임');
  assert.throws(() => e.get(p.id, DIA), x => x.code === 'MEMORY_NONE');
  assert.equal(e.visibleTo(p.id, DIA), null);
  assert.throws(() => e.setScopePrivate('비밀방', false, DIA), x => x.code === 'MEMORY_FORBIDDEN');
  e.withdraw(g.id, YUN); assert.equal(e.search({ q: '가족' }).length, 0);
  e.restore(g.id, YUN); assert.equal(e.search({ q: '가족' }).length, 1);
});

test('지우기(완전 삭제): 본문·이력 본문·색인에서 사라지고 흔적만. 이력·감사 기록은 지울 수 없음', t => {
  const { e, dir } = world(t);
  const a = e.save({ text: '지울 비밀스러운 이야기 quokka', title: '지울 것' }, YUN);
  e.revise(a.id, { text: '지울 비밀스러운 이야기 quokka 둘째 판' }, YUN);
  e.forget(a.id, YUN);
  assert.equal(e.search({ q: 'quokka' }).length, 0); assert.throws(() => e.get(a.id), x => x.code === 'MEMORY_NONE');
  assert.equal(e.counts().deleted, 1); assert.equal(e.counts().total, 0);
  e.close();
  const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(path.join(dir, 'hanjip-memory.sqlite'));
  const dump = JSON.stringify([db.prepare('SELECT * FROM records').all(), db.prepare('SELECT * FROM revisions').all(), db.prepare('SELECT * FROM records_fts').all(), db.prepare('SELECT * FROM audit').all()]);
  assert.doesNotMatch(dump, /quokka|비밀스러운|지울 것/);
  assert.ok(db.prepare("SELECT count(*) n FROM audit WHERE action='forget'").get().n === 1);
  assert.throws(() => db.exec('DELETE FROM revisions'), /APPEND_ONLY/); assert.throws(() => db.exec("UPDATE audit SET action='x'"), /APPEND_ONLY/);
  db.close();
});

test('지난 작업 이어가기: 그 범위의 마지막 인계·결정·열린 질문·사실', t => {
  const { e, tick } = world(t);
  e.save({ kind: 'handoff', fact_key: 'handoff:한집', scope: '한집', text: '0.31 병합' }, YUN); tick();
  e.save({ kind: 'handoff', fact_key: 'handoff:한집', scope: '한집', text: '0.32 병합. 다음은 기억 플러그인' }, YUN);
  e.save({ kind: 'decision', scope: '한집', text: 'Antigravity는 앱으로만' }, YUN);
  e.save({ kind: 'question', scope: '한집', text: '옛 연결 주소를 닫을까?' }, YUN);
  e.save({ kind: 'decision', scope: 'Purrlight', text: '잠정 보류' }, YUN);
  const h = e.handoff('한집');
  assert.equal(h.handoff.text, '0.32 병합. 다음은 기억 플러그인');
  assert.deepEqual(h.decisions.map(x => x.text), ['Antigravity는 앱으로만']); assert.equal(h.questions.length, 1);
  assert.deepEqual(e.scopes().map(s => s.name).sort(), ['Purrlight', '한집']);
});

test('백업 → 빈 폴더 복원: 해시·무결성 확인, 지금 파일은 남김. 해시가 다르면 거절하고 그대로', t => {
  const { e, dir } = world(t);
  const a = e.save({ text: '백업 전 기억' }, YUN);
  const b = e.backup();
  e.save({ text: '백업 뒤 기억' }, YUN);
  assert.equal(e.counts().total, 2);
  // 빈 폴더에 실제로 복원
  const dir2 = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mem2-')));
  const e2 = createEngine({ dir: dir2, secretKind });
  t.after(() => { e2.close(); fs.rmSync(dir2, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });   // 윈도는 열린 파일을 못 지운다 — 닫고 지운다
  e2.restoreBackup(b.file);
  assert.deepEqual(e2.search({}).map(x => x.text), ['백업 전 기억']); assert.equal(e2.get(a.id).history.length, 1);
  e2.save({ text: '복원 뒤에도 쓸 수 있음' }, YUN);
  // 같은 자리 복원: 지금 파일이 before-restore로 남는다
  const r = e.restoreBackup(b.file);
  assert.ok(fs.existsSync(r.kept)); assert.equal(e.counts().total, 1);
  // 손상된 백업
  fs.appendFileSync(b.file, 'x');
  assert.throws(() => e.restoreBackup(b.file), x => x.code === 'MEMORY_BACKUP_HASH');
  assert.equal(e.counts().total, 1, '거절해도 지금 기억은 그대로');
  assert.throws(() => e.restoreBackup(path.join(dir, 'none.sqlite')), x => x.code === 'MEMORY_BACKUP');
});

test('내보내기: 기억 하나가 .md 하나(속성칸) + 전체 JSON. 지운 건 안 나감', t => {
  const { e, dir } = world(t);
  e.save({ kind: 'decision', title: '배포', text: '설치 파일로', scope: '한집', fact_key: 'release' }, YUN);
  const g = e.save({ text: '지운 것' }, YUN); e.forget(g.id, YUN);
  const out = path.join(dir, 'export'); const r = e.exportAll(out);
  assert.equal(r.n, 1);
  const md = fs.readdirSync(out).filter(f => f.endsWith('.md') && f !== 'MEMORY.md'); assert.equal(md.length, 1);
  const text = fs.readFileSync(path.join(out, md[0]), 'utf8');
  assert.match(text, /^---\nid: "/); assert.match(text, /kind: "decision"/); assert.match(text, /scope: "한집"/); assert.match(text, /\n---\n설치 파일로\n$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'memory.json'), 'utf8')).records.length, 1);
  // 1.9 한눈에 읽는 판: 범위별 MEMORY.md + 쓴 사람별 파일, 지운 건 없음
  const all = fs.readFileSync(path.join(out, 'MEMORY.md'), 'utf8');
  assert.match(all, /^# Memory\n/); assert.match(all, /\n## 한집\n\n- \*\*배포\*\* — 설치 파일로 _\(decision/); assert.doesNotMatch(all, /지운 것/);
  const by = fs.readdirSync(path.join(out, 'by-writer')); assert.equal(by.length, 1); assert.match(by[0], /\.md$/);
});

test('내보내기: 이름이 정리 뒤 같아져도 쓴 사람별 파일을 덮어쓰지 않음(교차 검토)', t => {
  const { e, dir } = world(t);
  e.save({ text: '하나' }, { name: 'A/B', caller: 'member' }); e.save({ text: '둘' }, { name: 'A_B', caller: 'member' });
  const out = path.join(dir, 'export2'); e.exportAll(out);
  const by = fs.readdirSync(path.join(out, 'by-writer')).sort(); assert.equal(by.length, 2, by.join());
  const all = by.map(f => fs.readFileSync(path.join(out, 'by-writer', f), 'utf8')).join('\n');
  assert.match(all, /하나/); assert.match(all, /둘/);
});

test('파일 지키기: 깨진 파일·남의 파일·더 새 판 파일은 열지 않고 건드리지도 않음', t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mem3-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const file = path.join(dir, 'hanjip-memory.sqlite');
  fs.writeFileSync(file, 'this is not sqlite at all, just text '.repeat(200));
  const before = fs.readFileSync(file);
  assert.throws(() => createEngine({ dir, secretKind }), x => ['MEMORY_CORRUPT', 'ERR_SQLITE_ERROR'].includes(x.code));
  assert.deepEqual(fs.readFileSync(file), before);
  fs.rmSync(file);
  const { DatabaseSync } = require('node:sqlite');
  let db = new DatabaseSync(file); db.exec('CREATE TABLE other(x)'); db.close();
  assert.throws(() => createEngine({ dir, secretKind }), x => x.code === 'MEMORY_UNKNOWN_FILE');
  fs.rmSync(file);
  createEngine({ dir, secretKind }).close();
  db = new DatabaseSync(file); db.exec('PRAGMA user_version=99'); db.close();
  assert.throws(() => createEngine({ dir, secretKind }), x => x.code === 'MEMORY_NEWER');
});

test('벡터(선택): 넣고 찾기, 본문이 바뀌면 그 벡터는 버림', t => {
  const { e } = world(t);
  const a = e.save({ text: '고양이' }, YUN), b = e.save({ text: '자동차' }, YUN);
  assert.equal(e.vectorsPending('m1').length, 2);
  e.vectorPut(a.id, 'm1', [1, 0, 0], '고양이'); e.vectorPut(b.id, 'm1', [0, 1, 0], '자동차');
  assert.equal(e.vectorSearch('m1', [0.9, 0.1, 0])[0].id, a.id); assert.equal(e.vectorsPending('m1').length, 0);
  e.revise(a.id, { text: '강아지' }, YUN);
  assert.deepEqual(e.vectorsPending('m1').map(x => x.id), [a.id]);
  assert.throws(() => e.vectorPut(a.id, 'm1', [NaN]), x => x.code === 'MEMORY_VECTOR');
});
