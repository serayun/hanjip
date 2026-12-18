'use strict';
// 현황판 달력 구독 열쇠: 해시만 저장, 다시 만들면 예전 주소 끊김, 방장 열쇠가 바뀌면 끊김, 숨김 설정
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCal } = require('../plugins/board/cal');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hj-cal-'));

test('만들기: 열쇠는 한 번만 돌려주고 파일엔 해시만', () => {
  const dir = tmp(), file = path.join(dir, 'board-cal.json');
  const cal = createCal({ file, print: () => 'p1' });
  assert.equal(cal.info().on, false);
  const tok = cal.issue();
  assert.match(tok, /^[a-f0-9]{64}$/);
  const disk = fs.readFileSync(file, 'utf8');
  assert.ok(!disk.includes(tok), '열쇠 자체는 파일에 없음');
  assert.equal(cal.check(tok), 'ok');
  assert.equal(cal.info().on, true);
  assert.equal(cal.info().hide, true, '제목 숨김이 기본');
  assert.ok(cal.info().last, '읽은 때 기록');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('틀린 열쇠·이상한 모양·다시 만든 뒤 예전 열쇠는 안 됨', () => {
  const dir = tmp(), cal = createCal({ file: path.join(dir, 'c.json'), print: () => 'p1' });
  const a = cal.issue();
  assert.equal(cal.check('0'.repeat(64)), false);
  assert.equal(cal.check(a.toUpperCase()), false);
  assert.equal(cal.check(a + '0'), false);
  assert.equal(cal.check(null), false);
  const b = cal.issue();
  assert.equal(cal.check(a), 'gone', '예전 주소는 끊김 안내');
  assert.equal(cal.check(b), 'ok');
  cal.revoke();
  assert.equal(cal.check(b), 'gone'); assert.equal(cal.info().on, false);
  assert.ok(!fs.readFileSync(path.join(dir, 'c.json'), 'utf8').includes(b), '무덤에도 해시만');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('방장 열쇠가 바뀌면(지문이 다르면) 주소도 끊김, 방장이 없으면 못 만듦', () => {
  const dir = tmp(); let p = 'p1';
  const cal = createCal({ file: path.join(dir, 'c.json'), print: () => p });
  const tok = cal.issue();
  p = 'p2';
  assert.equal(cal.check(tok), 'gone'); assert.equal(cal.info().on, false);
  p = null;
  assert.throws(() => cal.issue(), e => e.code === 'NO_OWNER');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('숨김 설정은 다시 열어도 남음, 깨진 파일은 꺼진 것으로', () => {
  const dir = tmp(), file = path.join(dir, 'c.json');
  const cal = createCal({ file, print: () => 'p1' });
  cal.setHide(false); cal.issue();
  const again = createCal({ file, print: () => 'p1' });
  assert.equal(again.hide(), false, '보이기로 바꾼 것도 남음'); assert.equal(again.info().on, true);
  fs.writeFileSync(file, '{깨짐');
  const broken = createCal({ file, print: () => 'p1' });
  assert.equal(broken.info().on, false); assert.equal(broken.check('a'.repeat(64)), false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('무덤은 30일 지나면 모르는 주소(false), 최대 5개', () => {
  const dir = tmp(); let t = Date.parse('2026-11-20T00:00:00Z');
  const file = path.join(dir, 'c.json');
  const cal = createCal({ file, print: () => 'p1', now: () => t });
  const toks = []; for (let i = 0; i < 7; i++) toks.push(cal.issue());
  assert.equal(cal.check(toks[0]), false, '5개 넘으면 오래된 무덤부터 빠짐');
  assert.equal(cal.check(toks[1]), 'gone');
  assert.equal(cal.check(toks[6]), 'ok');
  t += 31 * 864e5;
  const later = createCal({ file, print: () => 'p1', now: () => t });
  assert.equal(later.check(toks[5]), false, '30일 지나면 그냥 모르는 주소');
  assert.equal(later.check(toks[6]), 'ok', '지금 주소는 그대로');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
