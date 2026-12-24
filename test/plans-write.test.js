'use strict';
// 기획실에 적기(새 계정 시험): 화면이 시키라는 대로 "기획실에 적어 줘"라고 하면 진짜로 적힌다
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createPlans, asks, guide, take } = require('../core/plans');
const home = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return path.join(d, 'data', 'plans.json'); };
test('기획실: 다섯 언어로 부탁을 알아보고, 다른 말에는 안 붙는다', () => {
  for (const s of ['@디아 기획실에 이번 주 계획 적어 줘', "write this week's plan in the planning room", '企画室に今週の計画を書いて', '把本周计划写进策划室', 'escribe el plan en la sala de planificación']) assert.ok(asks(s), s);
  for (const s of ['이번 주 계획 알려 줘', 'plan a trip', '']) assert.equal(asks(s), false, s);
});
test('기획실: 답의 plans 칸을 떼어 넣고, 같은 id는 고치고, 지우지는 못한다', t => {
  const file = home(t), p = createPlans({ file });
  const got = take('적었어요.\n\n```plans\n[{"date":"2026-12-23","title":"저금통 써 보기","summary":"방장이"},{"title":""},{"date":"내일","title":"날짜 모름"}]\n```\n더 있으면 말해 줘.');
  assert.doesNotMatch(got.text, /```|plans/); assert.match(got.text, /^적었어요\.[\s\S]*말해 줘\.$/);
  assert.deepEqual(p.add(got.rows), { added: 2, changed: 0 }); const a = p.list().items; assert.deepEqual(a.map(x => [x.date, x.title]), [['2026-12-23', '저금통 써 보기'], ['', '날짜 모름']]);
  assert.deepEqual(p.add([{ id: a[0].id, title: '저금통 써 보기', status: 'done' }]), { added: 0, changed: 1 }); const b = p.list().items.find(x => x.id === a[0].id); assert.equal(b.status, 'done'); assert.equal(b.summary, '방장이', '안 적은 칸은 그대로'); assert.equal(b.date, '2026-12-23');
  assert.equal(p.add([{ date: '2026-12-23', title: '저금통 써 보기' }]).added, 0, '같은 날 같은 제목은 두 번 안 생김'); assert.match(guide(p.list().items), /날짜 모름/);
});
test('기획실: 깨진 파일은 덮어쓰지 않고, 못 읽는 칸은 답을 그대로 둔다', t => {
  const file = home(t); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{깨짐');
  assert.throws(() => createPlans({ file }).add([{ title: 'x' }]), /PLANS_BROKEN/); assert.equal(fs.readFileSync(file, 'utf8'), '{깨짐');
  assert.equal(take('```plans\n아님\n```'), null); assert.equal(take('그냥 답'), null);
});
