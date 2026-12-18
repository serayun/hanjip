'use strict';
// ✍ 피드백 보드 서버 쪽
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFeedback } = require('../plugins/feedback/feedback');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const DATA = 'data:image/png;base64,' + PNG.toString('base64');

function setup() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-fb-'));
  fs.mkdirSync(path.join(work, '_review', 'nowfold', 'ep1'), { recursive: true });
  fs.writeFileSync(path.join(work, '_review', 'nowfold', 'ep1', 'v1.mp4'), 'fake');
  fs.writeFileSync(path.join(work, '_review', 'note.txt'), 'x');
  fs.writeFileSync(path.join(work, 'outside.mp4'), 'no');
  return work;
}

test('폴더가 없으면 준비 안 됨', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-fb-'));
  try { assert.deepStrictEqual(createFeedback({ workRoot: work }).list(), { ready: false, videos: [] }); }
  finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('mp4만 목록에, 밖으로 못 나감', () => {
  const work = setup();
  try {
    const fb = createFeedback({ workRoot: work });
    assert.deepStrictEqual(fb.list().videos.map(v => v.v), ['nowfold/ep1/v1.mp4']);
    for (const bad of ['../outside.mp4', 'note.txt', 'nowfold/../../outside.mp4', 'C:/x.mp4', 'nowfold/ep1/none.mp4', 'nowfold\\..\\..\\outside.mp4', 'con.mp4'])
      assert.throws(() => fb.videoPath(bad), e => e.code === 'FEEDBACK_BAD_VIDEO', bad);
    const tk = fb.ticket('nowfold/ep1/v1.mp4');
    assert.match(tk, /^[0-9a-f]{48}$/);
    assert.strictEqual(fs.readFileSync(fb.stream(tk).file, 'utf8'), 'fake');
    assert.strictEqual(fb.stream('nope'), null);
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('저장·다시 읽기·그림 유지', () => {
  const work = setup();
  try {
    const fb = createFeedback({ workRoot: work, now: () => new Date(2026, 10, 30, 10, 30) });
    const rel = 'nowfold/ep1/v1.mp4';
    assert.strictEqual(fb.save(rel, [{ t: 12.34, text: '입 모양이 늦어요', png: DATA, drawn: true }, { t: 1, text: '자막 크게' }], '좋아', 0).saved, 2);
    const dir = path.join(work, '_review', 'nowfold', 'ep1', 'v1.mp4.feedback');
    const d = fb.load(rel);
    assert.deepStrictEqual(d.notes.map(n => n.time), ['00:01.0', '00:12.3']);
    assert.strictEqual(d.notes[1].image, 'note-02-00123.png');
    assert.ok(fb.image(rel, 'note-02-00123.png', 1).equals(PNG));
    assert.match(fs.readFileSync(path.join(dir, 'feedback.md'), 'utf8'), /\*\*00:12\.3\*\* — 입 모양이 늦어요 · 그림 `note-02-00123\.png` \(표시 있음\)/);
    assert.strictEqual(fb.list().videos[0].done, true);
    fb.save(rel, [{ t: 12.34, text: '입', keep: 'note-02-00123.png', drawn: true }], '', 1);
    assert.ok(fs.readFileSync(path.join(dir, 'note-01-00123.png')).equals(PNG));
    assert.strictEqual(fs.existsSync(path.join(dir, 'note-02-00123.png')), false);
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('잘못된 내용은 저장 안 함', () => {
  const work = setup();
  try {
    const fb = createFeedback({ workRoot: work });
    const rel = 'nowfold/ep1/v1.mp4';
    for (const notes of ['x', [{ t: -1 }], [{ t: '1' }], [{ t: 1, png: 'data:image/jpeg;base64,AAAA' }], [{ t: 1, png: 'data:image/png;base64,QUJD' }],
      [{ t: 1, keep: '../x.png' }], [{ t: 1, keep: 'note-01-00001.png' }], Array(61).fill({ t: 1 }), [{ t: 1, text: 'x'.repeat(2001) }]])
      assert.throws(() => fb.save(rel, notes, '', 0), e => /^FEEDBACK_/.test(e.code), JSON.stringify(notes).slice(0, 60));
    assert.throws(() => fb.image(rel, '../../outside.mp4'), e => e.code === 'FEEDBACK_BAD_IMAGE');
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('저장 중 실패해도 예전 피드백이 그대로(교차 검토)', () => {
  const work = setup();
  try {
    const rel = 'nowfold/ep1/v1.mp4';
    createFeedback({ workRoot: work }).save(rel, [{ t: 1, text: '처음', png: DATA }], '', 0);
    const dir = path.join(work, '_review', 'nowfold', 'ep1', 'v1.mp4.feedback');
    let n = 0;
    const io = { ...fs, writeFileSync: (f, d) => { if (++n === 2) throw Object.assign(new Error('disk'), { code: 'EIO' }); return fs.writeFileSync(f, d); } };
    assert.throws(() => createFeedback({ workRoot: work, io }).save(rel, [{ t: 2, text: '둘째', png: DATA }, { t: 3, text: '셋째', png: DATA }], '', 1), e => e.code === 'EIO');
    assert.match(fs.readFileSync(path.join(dir, 'feedback.md'), 'utf8'), /처음/);
    assert.ok(fs.existsSync(path.join(dir, 'note-01-00010.png')));
    assert.deepStrictEqual(fs.readdirSync(path.dirname(dir)).filter(x => /\.feedback\.(new|old)-/.test(x)), [], '임시 폴더 남기지 않음');
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('피드백 폴더가 링크면 읽지도 쓰지도 않음(교차 검토)', { skip: process.platform === 'win32' }, () => {
  const work = setup();
  try {
    const out = path.join(work, 'outside'); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'feedback.json'), '{"notes":[{"t":1}]}');
    fs.symlinkSync(out, path.join(work, '_review', 'nowfold', 'ep1', 'v1.mp4.feedback'));
    const fb = createFeedback({ workRoot: work });
    assert.throws(() => fb.load('nowfold/ep1/v1.mp4'), e => e.code === 'FEEDBACK_BAD_FOLDER');
    assert.throws(() => fb.save('nowfold/ep1/v1.mp4', [], '', 0), e => e.code === 'FEEDBACK_BAD_FOLDER');
    assert.deepStrictEqual(fs.readdirSync(out), ['feedback.json']);
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('늦은 장면을 먼저 적고 이른 장면을 더한 뒤 두 번 저장해도, 돌려준 이름으로 그대로(교차 검토)', () => {
  const work = setup();
  try {
    const fb = createFeedback({ workRoot: work }), rel = 'nowfold/ep1/v1.mp4';
    const r1 = fb.save(rel, [{ t: 9, text: '늦은', png: DATA }, { t: 2, text: '이른', png: DATA }], '', 0);
    assert.deepStrictEqual(r1.notes.map(n => [n.from, n.time, n.image]), [[1, '00:02.0', 'note-01-00020.png'], [0, '00:09.0', 'note-02-00090.png']]);
    const r2 = fb.save(rel, r1.notes.map(n => ({ t: n.t, text: n.text, keep: n.image })), '', 1);
    assert.deepStrictEqual(r2.notes.map(n => n.image), ['note-01-00020.png', 'note-02-00090.png']);
    assert.ok(!('from' in fb.load(rel).notes[0]), '파일엔 화면용 번호를 안 남김');
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('바꿔 끼우던 중 끊겼으면 다음에 열 때 되살림(교차 검토)', () => {
  const work = setup();
  try {
    const fb = createFeedback({ workRoot: work }), rel = 'nowfold/ep1/v1.mp4';
    fb.save(rel, [{ t: 1, text: '처음', png: DATA }], '', 0);
    const dir = path.join(work, '_review', 'nowfold', 'ep1');
    fs.renameSync(path.join(dir, 'v1.mp4.feedback'), path.join(dir, 'v1.mp4.feedback.old-1-1'));   // 첫 rename 뒤 끊김
    fs.mkdirSync(path.join(dir, 'v1.mp4.feedback.new-1-1'));
    assert.strictEqual(fb.load(rel).notes[0].text, '처음');
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['v1.mp4', 'v1.mp4.feedback']);
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('두 창이 겹쳐 저장하면 나중 것은 덮어쓰지 않고 사본으로(교차 검토)', () => {
  const work = setup();
  try {
    const fb = createFeedback({ workRoot: work }), rel = 'nowfold/ep1/v1.mp4';
    assert.strictEqual(fb.load(rel).rev, undefined);
    const a = fb.save(rel, [{ t: 1, text: '창 A', png: DATA }], '', 0);
    assert.strictEqual(a.rev, 1);
    assert.throws(() => fb.save(rel, [{ t: 2, text: '창 B', png: DATA }], '', 0), e => e.code === 'FEEDBACK_CONFLICT');
    assert.strictEqual(fb.load(rel).notes[0].text, '창 A');
    const c = fb.saveCopy(rel, [{ t: 2, text: '창 B', png: DATA }]);
    const dir = path.join(work, '_review', 'nowfold', 'ep1');
    assert.match(c.copy, /^v1\.mp4\.feedback\.copy-/);
    assert.match(fs.readFileSync(path.join(dir, c.copy, 'feedback.md'), 'utf8'), /창 B/);
    assert.strictEqual(fb.load(rel).notes[0].text, '창 A', '현재본은 그대로');
    assert.strictEqual(fb.save(rel, [{ t: 3, text: '창 A 다시', png: DATA }], '', 1).rev, 2);
    assert.ok(fs.existsSync(path.join(dir, c.copy)), '사본은 복구 정리에서 지우지 않음');
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('겹침 사본은 그 창이 가진 그림 데이터로(이전 판 그림 + 새 그림 섞인 초안), rev 없으면 저장 거부(교차 검토)', () => {
  const work = setup();
  try {
    const fb = createFeedback({ workRoot: work }), rel = 'nowfold/ep1/v1.mp4';
    const P = n => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8, n)]);
    const D = b => 'data:image/png;base64,' + b.toString('base64');
    assert.throws(() => fb.save(rel, [{ t: 1, png: D(P(1)) }]), e => e.code === 'FEEDBACK_NO_REV');
    assert.throws(() => fb.save(rel, [{ t: 1, png: D(P(1)) }], '', null), e => e.code === 'FEEDBACK_NO_REV');
    // 판 1: 장면 하나(그림 P1)
    fb.save(rel, [{ t: 5, text: '원래', png: D(P(1)) }], '', 0);
    // 창 B가 판 1을 읽고 그림 P1을 들고 있음. 그사이 창 A가 이른 장면을 더해 번호가 바뀜(판 2)
    fb.save(rel, [{ t: 1, text: 'A 새 장면', png: D(P(9)) }, { t: 5, text: '원래', keep: 'note-01-00050.png' }], '', 1);
    // 창 B: 이전 판 그림(P1) + 새 그림(P2)로 저장 시도 → 겹침
    assert.throws(() => fb.save(rel, [{ t: 5, text: '원래', keep: 'note-01-00050.png' }, { t: 7, text: 'B 새 장면', png: D(P(2)) }], '', 1), e => e.code === 'FEEDBACK_CONFLICT');
    assert.throws(() => fb.saveCopy(rel, [{ t: 5, text: '원래', keep: 'note-01-00050.png' }]), e => e.code === 'FEEDBACK_BAD_IMAGE', '사본은 keep 이름을 받지 않음');
    const c = fb.saveCopy(rel, [{ t: 5, text: '원래', png: D(P(1)) }, { t: 7, text: 'B 새 장면', png: D(P(2)) }]);
    const cd = path.join(work, '_review', 'nowfold', 'ep1', c.copy);
    assert.ok(fs.readFileSync(path.join(cd, 'note-01-00050.png')).equals(P(1)), '이전 판에서 가져온 그림 그대로');
    assert.ok(fs.readFileSync(path.join(cd, 'note-02-00070.png')).equals(P(2)), '새 그림 그대로');
    const cur = fb.load(rel);
    assert.deepStrictEqual(cur.notes.map(n => n.text), ['A 새 장면', '원래']);
    assert.ok(fb.image(rel, 'note-01-00010.png', 2).equals(P(9)));
    assert.ok(fb.image(rel, 'note-02-00050.png', 2).equals(P(1)));
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('그림은 화면이 읽은 판과 같을 때만(읽는 사이 저장되면 겹침, 교차 검토)', () => {
  const work = setup();
  try {
    const fb = createFeedback({ workRoot: work }), rel = 'nowfold/ep1/v1.mp4';
    fb.save(rel, [{ t: 5, text: '판1', png: DATA }], '', 0);
    assert.ok(fb.image(rel, 'note-01-00050.png', 1).equals(PNG));
    fb.save(rel, [{ t: 1, text: '판2', png: DATA }, { t: 5, text: '판1', keep: 'note-01-00050.png' }], '', 1);
    assert.throws(() => fb.image(rel, 'note-01-00050.png', 1), e => e.code === 'FEEDBACK_CONFLICT');
    assert.throws(() => fb.image(rel, 'note-01-00050.png'), e => e.code === 'FEEDBACK_CONFLICT');
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});
