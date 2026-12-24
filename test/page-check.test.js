'use strict';
// 진짜 브라우저로 연다: 윈도는 엣지·크롬(시험 PC에 늘 있음), 리눅스는 HANJIP_TEST_BROWSER 나 흔한 자리. 없으면 건너뛴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createPageCheck, insideFile, cleanChecks } = require('../core/page-check');
const { findBrowser } = require('../core/browser');
const exe = process.env.HANJIP_TEST_BROWSER || (process.platform === 'win32' ? findBrowser('edge') || findBrowser('chrome') : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(f => fs.existsSync(f))) || '';
const tmp = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-page-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return d; };
const GOOD = `<!doctype html><meta charset=utf-8><title>장보기</title><h1>장보기</h1><input id=i placeholder="무엇을 살까요"><button onclick="add()">추가</button><ul id=l></ul><script>const L=JSON.parse(localStorage.l||'[]');function r(){l.innerHTML=L.map(x=>'<li>'+x+'</li>').join('')}function add(){L.push(i.value);localStorage.l=JSON.stringify(L);i.value='';r()}r()</script>`;
const LIST = cleanChecks([{ what: '넣으면 보이고 다시 열어도 남는다', steps: [{ do: 'type', target: '무엇을 살까요', value: '우유' }, { do: 'click', target: '추가' }, { do: 'see', value: '우유' }, { do: 'reopen' }, { do: 'see', value: '우유' }] }, { what: '지울 수 있다', steps: [{ do: 'click', target: '삭제' }, { do: 'nosee', value: '우유' }] }]);

test('화면 확인: 볼 것이 없는 확인·모르는 동작은 버린다', () => {
  assert.deepEqual(cleanChecks([{ what: 'a', steps: [{ do: 'eval', value: 'x' }, { do: 'click', target: 'b' }] }, { steps: [] }, null, { what: 'c', steps: [{ do: 'see', value: 'v' }] }]).map(c => [c.what, c.steps.length]), [['a', 0], ['c', 1]]);
  assert.deepEqual(cleanChecks('x'), []); assert.equal(cleanChecks(Array(30).fill({ what: 'a', steps: [] })).length, 10);
  const n = k => [...Array(k).fill({ do: 'click', target: 'b' }), { do: 'see', value: 'v' }]; assert.equal(cleanChecks([{ what: '길다', steps: n(30) }])[0].steps.length, 31); assert.equal(cleanChecks([{ what: '너무 길다', steps: n(90) }])[0].steps.length, 0, '잘라 놓고 됨이라고 하지 않는다');
});
test('화면 확인: 폴더 밖·링크·다른 파일은 안 연다', t => {
  const d = tmp(t); fs.mkdirSync(path.join(d, 'p', '.hanjip'), { recursive: true }); fs.writeFileSync(path.join(d, 'x.html'), ''); for (const f of ['a.html', 'a.exe', '.hanjip/b.html']) fs.writeFileSync(path.join(d, 'p', f), '');
  const p = path.join(d, 'p'); assert.equal(insideFile(p, './a.html'), path.join(p, 'a.html'));
  for (const f of ['../x.html', path.join(d, 'x.html'), 'a.exe', '.hanjip/b.html', 'https://a.b/c.html', 'file:///x.html', 'none.html', '', null]) assert.equal(insideFile(p, f), null, String(f));
  try { fs.symlinkSync(path.join(d, 'x.html'), path.join(p, 'l.html')); } catch { return; } assert.equal(insideFile(p, 'l.html'), null);
});
test('화면 확인: 브라우저가 없으면 됨이 아니라 "확인 못 함"', async () => {
  const r = await createPageCheck({ browser: null }).run('/x.html', { checks: LIST }); assert.equal(r.opened, 'unknown'); assert.ok(r.checks.every(c => c.result === 'unknown'));
});
test('화면 확인: 진짜로 열어 누른다 — 되는 것은 됨, 저장 안 됨·없는 단추·오류·빈 화면은 안 됨', { skip: exe ? false : '브라우저 없음', timeout: 300000 }, async t => {
  const d = tmp(t), pc = createPageCheck({ browser: exe, tmp: d }), put = (n, s) => { const f = path.join(d, n); fs.writeFileSync(f, s); return f; };
  const good = await pc.run(put('good.html', GOOD), { checks: LIST, shot: path.join(d, 's', 'g.jpg') });
  assert.equal(good.opened, 'ok', JSON.stringify(good)); assert.deepEqual(good.checks.map(c => c.result), ['ok', 'fail'], JSON.stringify(good.checks)); assert.match(good.checks[1].note, /삭제/); assert.ok(fs.statSync(good.shot).size > 2000); assert.ok(good.outline.controls.some(c => c.name === '추가'));
  const lost = await pc.run(put('lost.html', GOOD.replace('localStorage.l=JSON.stringify(L);', '')), { checks: LIST.slice(0, 1) }); assert.equal(lost.checks[0].result, 'fail');
  // 나갈 때 스스로 저장하는 화면: 앞 확인에서 적은 것이 다음 확인에 섞이지 않는다
  const own = await pc.run(put('own.html', `<!doctype html><meta charset=utf-8><input id=i placeholder="붙일 말"><p id=p></p><script>i.value=localStorage.v||'';const s=()=>{p.textContent='['+i.value+']'};s();i.oninput=s;addEventListener('pagehide',()=>{localStorage.v=i.value})</script>`), { checks: cleanChecks([{ what: '1', steps: [{ do: 'type', target: '붙일 말', value: '제주' }, { do: 'see', value: '[제주]' }, { do: 'reopen' }, { do: 'see', value: '[제주]' }] }, { what: '2', steps: [{ do: 'nosee', value: '제주' }, { do: 'see', value: '[]' }] }]) });
  assert.equal(own.checks[1].result, 'ok', JSON.stringify(own.checks));
  // 고친 판이 전에 넣은 내용을 잃으면 잡는다(교차 검토 "고쳐 달라고 하면 내가 넣은 것도 사라지나?")
  assert.deepEqual(good.keep.values, ['우유']); const seed = good.keep, own2 = async h => (await pc.run(put('v2.html', h), { seed })).checks;
  assert.deepEqual((await own2(GOOD)).map(c => c.result), ['ok']); assert.match((await own2(GOOD.replaceAll('localStorage.l', 'localStorage.v2').replace("<script>", "<script>localStorage.removeItem('l');")))[0].note, /우유"이\(가\) 사라짐/); assert.equal(good.keep.shown, true); assert.match((await own2(GOOD.replaceAll('localStorage.l', 'localStorage.v2')))[0].note, /사라짐/, '저장소에만 남고 안 보여도 잃은 것'); assert.match((await own2(GOOD.replace('x=>', 'x=>x.name.length&&')))[0].note, /오류/);
  const err = await pc.run(put('err.html', '<h1>x</h1><script>foo.bar()</script>')); assert.equal(err.why, 'errors'); assert.match(err.errors[0], /foo/);
  assert.equal((await pc.run(put('blank.html', '<body></body>'))).why, 'blank');
  assert.deepEqual(fs.readdirSync(d).filter(f => f.startsWith('hanjip-page-')), [], '임시 프로필은 지움');
});
test('화면 확인: 시간이 걸리는 것은 적은 만큼 기다린다(5초 도는 돌림판, 12-23)', { skip: exe ? false : '브라우저 없음', timeout: 120000 }, async t => {
  const d = tmp(t), f = path.join(d, 'wheel.html'); fs.writeFileSync(f, `<!doctype html><meta charset=utf-8><button onclick="setTimeout(()=>{o.textContent='오늘은 피자'},3000)">돌리기</button><p id=o>대기</p>`);
  const step = w => cleanChecks([{ what: '골라 준다', steps: [{ do: 'click', target: '돌리기' }, { do: 'see', value: '오늘은', ...w }] }])[0];
  const r = await createPageCheck({ browser: exe, tmp: d, seeMs: 400 }).run(f, { checks: [step({ wait: 10 }), step({})] });
  assert.deepEqual(r.checks.map(c => c.result), ['ok', 'fail'], JSON.stringify(r.checks));
  assert.equal(step({ wait: 9999 }).steps[1].wait, 90); assert.equal('wait' in step({ wait: 'x' }).steps[1], false);
});
