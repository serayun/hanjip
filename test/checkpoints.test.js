'use strict';
const { linkDir } = require('./_link');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGitEvidence } = require('../core/workers/git-evidence');
const { createCheckpoints } = require('../core/checkpoints');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-cp-'));
const w = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const r = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

test('되돌리기: 그 일이 바꾼 파일만 일 전으로, 새로 만든 파일은 치움', () => {
  const dir = tmp(), ev = createGitEvidence();
  w(dir, 'a.txt', 'A1'); w(dir, 'sub/b.txt', 'B1');
  const before = ev.before(dir); assert.ok(before?.sha);
  w(dir, 'a.txt', 'A2'); w(dir, 'sub/새파일.txt', 'N'); fs.rmSync(path.join(dir, 'sub/b.txt'));
  const after = ev.after(dir, before.sha, []);
  const files = ev.changed(dir, before.sha, after.sha);
  const cps = createCheckpoints({ file: path.join(tmp(), 'cp.json'), evidence: ev });
  assert.equal(cps.record(7, { folder: dir, start: before.sha, end: after.sha, member: '디아', files }), true);
  assert.equal(cps.info(7).files, 3);
  const u = cps.undo(7);
  assert.deepEqual(u.conflicts, []);
  assert.equal(r(dir, 'a.txt'), 'A1');
  assert.equal(r(dir, 'sub/b.txt'), 'B1');
  assert.equal(fs.existsSync(path.join(dir, 'sub/새파일.txt')), false);
  assert.equal(cps.info(7).undone, true);
  assert.throws(() => cps.undo(7), { code: 'UNDO_DONE' });
});

test('되돌리기: 그 뒤에 사람이 또 고친 파일은 덮어쓰지 않음', () => {
  const dir = tmp(), ev = createGitEvidence();
  w(dir, 'a.txt', 'A1'); w(dir, 'b.txt', 'B1');
  const before = ev.before(dir);
  w(dir, 'a.txt', 'A2'); w(dir, 'b.txt', 'B2');
  const after = ev.after(dir, before.sha, []);
  w(dir, 'b.txt', '방장이 고침');
  const res = ev.restore(dir, before.sha, after.sha);
  assert.deepEqual(res.restored, ['a.txt']);
  assert.deepEqual(res.conflicts, ['b.txt']);
  assert.equal(r(dir, 'a.txt'), 'A1');
  assert.equal(r(dir, 'b.txt'), '방장이 고침');
  assert.match(res.safety, /^[0-9a-f]{40}$/);
});

test('덮어쓰기 감지: 지난 일 뒤에 바깥에서 바뀐 파일을 알려 줌', () => {
  const dir = tmp(), ev = createGitEvidence();
  w(dir, 'a.txt', 'A1');
  const b1 = ev.before(dir); assert.deepEqual(b1.outside, []);
  w(dir, 'a.txt', 'A2'); ev.after(dir, b1.sha, []);
  const b2 = ev.before(dir); assert.deepEqual(b2.outside, []);
  ev.after(dir, b2.sha, []);
  w(dir, 'c.txt', '사람이 추가'); w(dir, 'a.txt', '사람이 고침');
  const b3 = ev.before(dir);
  assert.deepEqual(b3.outside.sort(), ['a.txt', 'c.txt']);
});

test('큰 파일(50MB 넘음)은 저장점에서 빼고 목록만, 나머지는 그대로 저장점', () => {
  const dir = tmp(), ev = createGitEvidence();
  w(dir, 'small.txt', 's');
  const fd = fs.openSync(path.join(dir, 'movie.mp4'), 'w'); fs.ftruncateSync(fd, 51 * 1024 * 1024); fs.closeSync(fd);
  const b = ev.before(dir);
  assert.ok(b?.sha);
  assert.deepEqual(b.big, ['movie.mp4']);
});

test('저장점 기록: 바뀐 파일이 없거나 번호가 이상하면 안 남김', () => {
  const cps = createCheckpoints({ file: path.join(tmp(), 'cp.json'), evidence: {} });
  const sha = 'a'.repeat(40);
  assert.equal(cps.record(1, { folder: tmp(), start: sha, end: sha, files: [] }), false);
  assert.equal(cps.record(2, { folder: 'rel', start: sha, end: sha, files: ['x'] }), false);
  assert.equal(cps.record(3, { folder: tmp(), start: 'zz', end: sha, files: ['x'] }), false);
  assert.throws(() => cps.undo(9), { code: 'UNDO_NONE' });
});

test('되돌리기: 경로 중간이 링크면 손대지 않음', () => {
  const dir = tmp(), outside = tmp(), ev = createGitEvidence();
  w(dir, 'd/x.txt', 'X1');
  const before = ev.before(dir);
  w(dir, 'd/x.txt', 'X2');
  const after = ev.after(dir, before.sha, []);
  fs.rmSync(path.join(dir, 'd'), { recursive: true }); linkDir(outside, path.join(dir, 'd'));
  w(outside, 'x.txt', 'X2');
  const res = ev.restore(dir, before.sha, after.sha);
  assert.equal(res, undefined); // 링크가 생기면 저장점(safety) 자체를 못 찍음 → 아무것도 안 함
  assert.equal(r(outside, 'x.txt'), 'X2');
});

// 교차 검토 세 가지(되돌리기 재검증 #61)
function job(dir, ev, change) {
  const before = ev.before(dir); change();
  const after = ev.after(dir, before.sha, []);
  const cps = createCheckpoints({ file: path.join(tmp(), 'cp.json'), evidence: ev });
  cps.record(1, { folder: dir, start: before.sha, end: after.sha, files: ev.changed(dir, before.sha, after.sha) });
  return cps;
}

test('되돌리기 ①: 일이 중간 폴더째 지웠어도 경로 전체가 그대로 돌아옴(폴더 이름 자리에 파일이 생기지 않음)', () => {
  const dir = tmp(), ev = createGitEvidence();
  w(dir, 'a/b/c.txt', 'C1'); w(dir, 'a/keep.txt', 'K');
  const cps = job(dir, ev, () => fs.rmSync(path.join(dir, 'a/b'), { recursive: true }));
  const u = cps.undo(1);
  assert.deepEqual(u.conflicts, []);
  assert.ok(fs.statSync(path.join(dir, 'a/b')).isDirectory());
  assert.equal(r(dir, 'a/b/c.txt'), 'C1');
});

test('되돌리기 ②: 되돌릴 파일이 바깥 파일과 하드링크여도 바깥 파일은 안 바뀜', { skip: process.platform === 'win32' && '하드링크 권한' }, () => {
  const dir = tmp(), outside = path.join(tmp(), 'secret.txt'), ev = createGitEvidence();
  w(dir, 'x.txt', 'BEFORE');
  const cps = job(dir, ev, () => { fs.writeFileSync(outside, 'OUTSIDE'); fs.rmSync(path.join(dir, 'x.txt')); fs.linkSync(outside, path.join(dir, 'x.txt')); });
  // 저장점은 하드링크 폴더를 거부할 수 있음 — 그때도 바깥 파일은 그대로여야 함
  try { cps.undo(1); } catch (e) { assert.match(e.code, /^UNDO_/); }
  assert.equal(fs.readFileSync(outside, 'utf8'), 'OUTSIDE');
});

test('되돌리기 ②-2: 일 뒤에 생긴 하드링크 자리(내용은 일 뒤와 같음)에 써도 바깥 inode는 그대로', { skip: process.platform === 'win32' && '하드링크 권한' }, () => {
  const dir = tmp(), outside = path.join(tmp(), 'o.txt'), ev = createGitEvidence();
  w(dir, 'x.txt', 'BEFORE');
  const cps = job(dir, ev, () => w(dir, 'x.txt', 'AFTER'));
  fs.writeFileSync(outside, 'AFTER'); fs.rmSync(path.join(dir, 'x.txt')); fs.linkSync(outside, path.join(dir, 'x.txt'));
  try { cps.undo(1); } catch (e) { assert.match(e.code, /^UNDO_/); }
  assert.equal(fs.readFileSync(outside, 'utf8'), 'AFTER');
});

test('되돌리기 ③: 일 전엔 50MiB 넘던 파일을 일이 작게 바꿨으면 "새 파일"로 보고 지우지 않음 — 복원 불가로 남김', () => {
  const dir = tmp(), ev = createGitEvidence();
  w(dir, 'small.txt', 's');
  const fd = fs.openSync(path.join(dir, 'movie.mp4'), 'w'); fs.ftruncateSync(fd, 51 * 1024 * 1024); fs.closeSync(fd);
  const cps = job(dir, ev, () => { fs.writeFileSync(path.join(dir, 'movie.mp4'), 'tiny'); w(dir, 'new.txt', 'N'); });
  const u = cps.undo(1);
  assert.deepEqual(u.conflicts, ['movie.mp4']);
  assert.equal(fs.readFileSync(path.join(dir, 'movie.mp4'), 'utf8'), 'tiny', '작은 파일을 지우지 않음');
  assert.equal(fs.existsSync(path.join(dir, 'new.txt')), false, '진짜 새 파일은 치움');
  assert.ok(u.restored.includes('new.txt') && !u.restored.includes('movie.mp4'), '거짓 성공 없음');
});

test('되돌리기 ③-2: 큰 파일 목록이 상한을 넘어 잘렸으면(불완전) 새 파일로 보고 지우지 않음(교차 검토)', () => {
  const dir = tmp(), ev = createGitEvidence({ bigListMax: 2 });
  w(dir, 'small.txt', 's');
  for (const n of ['a.mp4', 'b.mp4', 'c.mp4']) { const fd = fs.openSync(path.join(dir, n), 'w'); fs.ftruncateSync(fd, 51 * 1024 * 1024); fs.closeSync(fd); }
  const cps = job(dir, ev, () => { fs.writeFileSync(path.join(dir, 'c.mp4'), 'tiny'); w(dir, 'new.txt', 'N'); });
  const u = cps.undo(1);
  assert.equal(fs.readFileSync(path.join(dir, 'c.mp4'), 'utf8'), 'tiny', '목록 밖 큰 파일을 지우지 않음');
  assert.ok(u.conflicts.includes('c.mp4') && !u.restored.includes('c.mp4'), '거짓 성공 없음');
  assert.ok(fs.existsSync(path.join(dir, 'new.txt')) && u.conflicts.includes('new.txt'), '불완전 저장점이면 새 파일도 지우지 않고 알림');
});

test('저장점 정리는 남긴 시각 순(카운슬 P1: 작업실 합치기의 큰 번호가 엉뚱하게 지워지지 않게) · folderOf', () => {
  let t = Date.parse('2026-12-19T00:00:00Z');
  const file = path.join(tmp(), 'cp.json');
  const cps = createCheckpoints({ file, evidence: {}, now: () => t, max: 3 });
  const sha = 'a'.repeat(40), sha2 = 'b'.repeat(40), folder = path.resolve('/tmp/x');
  const rec = id => { t += 1000; return cps.record(id, { folder, start: sha, end: sha2, files: ['f'] }); };
  rec(1500000000); rec(5); rec(6); rec(7);   // 큰 번호(합치기)가 제일 먼저 남김 → 제일 먼저 지워짐
  const left = Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).map(Number).sort((a, b) => a - b);
  assert.deepStrictEqual(left, [5, 6, 7]);
  rec(1700000000);
  assert.deepStrictEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).map(Number).sort((a, b) => a - b), [6, 7, 1700000000], '새 합치기 기록은 남음');
  assert.strictEqual(cps.folderOf(7), folder); assert.strictEqual(cps.folderOf(5), null);
});

test('다시 만들 수 있는 폴더는 저장점에서 뺌(카운슬 2회차): node_modules 6천 개·유니티 Library가 있어도 저장점이 생기고, 되돌리기는 그 폴더를 안 건드림', () => {
  const dir = tmp(), ev = createGitEvidence();
  w(dir, 'Assets/Player.cs', 'v1'); w(dir, 'ProjectSettings/p.asset', 'p');
  for (let i = 0; i < 6000; i++) w(dir, `node_modules/pkg${i % 60}/f${i}.js`, 'x');
  w(dir, 'Library/ArtifactDB', 'cache'); w(dir, 'Assets/Library/mine.txt', 'keep');
  const before = ev.before(dir); assert.ok(before?.sha, '6천 개가 있어도 저장점이 생김');
  assert.deepEqual([...before.regen].sort(), ['Library', 'node_modules']);
  w(dir, 'Assets/Player.cs', 'v2'); w(dir, 'Library/ArtifactDB', 'cache2'); w(dir, 'node_modules/new/x.js', 'n');
  const after = ev.after(dir, before.sha, []);
  const files = ev.changed(dir, before.sha, after.sha);
  assert.deepEqual(files, ['Assets/Player.cs'], '뺀 폴더 안 변경은 증거에 안 잡힘');
  const cps = createCheckpoints({ file: path.join(tmp(), 'cp.json'), evidence: ev });
  cps.record(9, { folder: dir, start: before.sha, end: after.sha, files });
  cps.undo(9);
  assert.equal(r(dir, 'Assets/Player.cs'), 'v1'); assert.equal(r(dir, 'Library/ArtifactDB'), 'cache2'); assert.ok(fs.existsSync(path.join(dir, 'node_modules/new/x.js')));
  // 유니티가 아닌 폴더의 뿌리 Library는 그대로 저장점에 들어감
  const plain = tmp(); w(plain, 'Library/doc.md', 'd');
  const b2 = ev.before(plain); assert.deepEqual(b2.regen, []);
  assert.deepEqual(ev.changed(plain, b2.sha, (w(plain, 'Library/doc.md', 'e'), ev.after(plain, b2.sha, []).sha)), ['Library/doc.md']);
});
