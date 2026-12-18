'use strict';
// 현황판 폰 달력(0.37) 바깥 문: /cal/<열쇠>.ics — 맞는 열쇠만 달력, 끊은 주소는 안내 하나, http·이상한 모양·자주 찍기는 거절
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createDoor } = require('../door');
const { createStore } = require('../hall/store');
const { createTools } = require('../hall/tools');
const { createCal } = require('../plugins/board/cal');
const { toIcs } = require('../plugins/board/ics');

const MEMBERS = [{ id: 'o', name: '방장', role: 'owner', key: 'a'.repeat(64) }];

async function setup(t, { on = () => true, perMinute = 90 } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-bdoor-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data'));
  const tools = createTools(store, () => []);
  const ui = path.join(d, 'm.html'); fs.writeFileSync(ui, '<p>폰</p>');
  const cal = createCal({ file: path.join(d, 'board-cal.json'), print: () => 'p1' });
  const tasks = [{ id: 3, title: '비밀 제목', status: 'done', updated: new Date().toISOString() }];
  // app.js의 board.ics와 같은 규칙
  const ics = tok => { const ok = cal.check(tok); if (!ok) return null; const mode = ok === 'gone' ? 'gone' : (on() ? 'ok' : 'off');
    return toIcs({ tasks: mode === 'ok' ? tasks : [], now: Date.now(), hide: cal.hide(), made: cal.info().made, mode }); };
  const door = createDoor({ hallDir: d, store, tools, perMinute, phone: { ics }, uiFile: ui });
  await new Promise(r => door.server.listen(0, '127.0.0.1', r)); t.after(() => door.server.close());
  return { d, cal, base: `http://127.0.0.1:${door.server.address().port}` };
}

test('맞는 열쇠: 200 text/calendar, 길이·캐시 금지 머리, 기본은 제목 숨김, 기록에 열쇠 없음', async t => {
  const { base, cal, d } = await setup(t);
  const tok = cal.issue();
  const r = await fetch(`${base}/cal/${tok}.ics`, { headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/calendar/);
  assert.match(r.headers.get('cache-control'), /no-store/);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex');
  const body = await r.text();
  assert.equal(Number(r.headers.get('content-length')), Buffer.byteLength(body));
  assert.match(body, /^BEGIN:VCALENDAR\r\n/); assert.match(body, /#3/);
  assert.ok(!body.includes('비밀 제목'), '제목은 기본으로 숨김');
  const head = await fetch(`${base}/cal/${tok}.ics`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  const log = fs.readFileSync(path.join(d, 'access.log'), 'utf8');
  assert.match(log, /calendar/); assert.ok(!log.includes(tok), '기록에 열쇠 없음');
});

test('모르는 열쇠·이상한 모양·POST·http는 거절', async t => {
  const { base, cal } = await setup(t);
  const tok = cal.issue();
  assert.equal((await fetch(`${base}/cal/${'0'.repeat(64)}.ics`)).status, 404);
  assert.equal((await fetch(`${base}/cal/${tok.toUpperCase()}.ics`)).status, 404);
  assert.equal((await fetch(`${base}/cal/${tok}`)).status, 404);
  assert.equal((await fetch(`${base}/cal/${tok}.ics`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/cal/${tok}.ics`, { headers: { 'x-forwarded-proto': 'http' } })).status, 404);
  assert.equal((await fetch(`${base}/cal/${tok}.ics`, { headers: { 'cf-visitor': '{"scheme":"http"}' } })).status, 404);
});

test('끊은 주소는 "구독을 지워 주세요" 하나, 꺼진 현황판은 "꺼져 있어요" 하나(내용 없음)', async t => {
  let on = true;
  const { base, cal } = await setup(t, { on: () => on });
  const a = cal.issue(); cal.revoke();
  let body = await (await fetch(`${base}/cal/${a}.ics`)).text();
  assert.match(body, /notice-gone@hanjip/); assert.ok(!body.includes('#3'));
  const b = cal.issue(); on = false;
  body = await (await fetch(`${base}/cal/${b}.ics`)).text();
  assert.match(body, /notice-off@hanjip/); assert.ok(!body.includes('#3'));
});

test('같은 주소를 너무 자주: 503 + Retry-After(맞는 열쇠인지 안 알려 줌)', async t => {
  const { base, cal } = await setup(t, { perMinute: 2 });
  const tok = cal.issue();
  for (let i = 0; i < 2; i++) assert.equal((await fetch(`${base}/cal/${tok}.ics`)).status, 200);
  const r = await fetch(`${base}/cal/${tok}.ics`);
  assert.equal(r.status, 503); assert.equal(r.headers.get('retry-after'), '60');
});
