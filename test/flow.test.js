'use strict';
// 🧭 흐름 확인: 멤버는 흐름 설명서(자료)만 쓰고 그림은 한집이 그린다. 자료는 정해진 모양으로만 받고, 글은 전부 무해하게 바꾼다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const F = require('../plugins/flow/flow');

const block = o => 'A\n```hanjip-flow\n' + (typeof o === 'string' ? o : JSON.stringify(o)) + '\n```\nB';
const good = { title: '고양이 머지, 한 바퀴', lead: '한 줄', start: '게임 켜기', back: '다시 방으로',
  steps: [{ name: '방', kind: 'screen', icon: 'house', text: '**꾸민 모습**이 남아요.', check: '방이 먼저 나온다', aside: '하루 한 번 **보상**' },
    { via: '의뢰를 고르면', name: '머지 판', kind: 'screen', text: '합쳐요.', fork: { question: '광고 볼까?', options: [{ label: '본다', steps: [{ text: '광고', kind: 'ad' }, '머지 판으로'] }, { label: '안 본다', steps: ['방으로'] }], check: '광고는 고를 때만' } }],
  whole: ['첫 판은 광고만'] };

test('글에서 흐름 설명서 찾기: 정해진 모양으로 정리, 확인 번호는 위에서 아래 순서, 대화 풍선에는 한 줄만', () => {
  assert.equal(F.find('그냥 글'), null);
  const r = F.find(block(good)); assert.equal(r.ok, true);
  const s = r.spec;
  assert.equal(s.title, '고양이 머지, 한 바퀴'); assert.equal(s.steps.length, 2); assert.equal(s.checks, 3);
  assert.deepEqual(F.checksOf(s), ['방이 먼저 나온다', '광고는 고를 때만', '첫 판은 광고만']);
  assert.deepEqual(s.steps[1].fork.options[0].steps, [{ text: '광고', kind: 'ad' }, { text: '머지 판으로', kind: '' }]);
  assert.equal(s.steps[1].kind, 'screen'); assert.equal(s.steps[1].icon, '');
  assert.equal(F.strip(block(good)), 'A\n(🧭 흐름 설명서 — 아래 카드에서 열어 보세요)\nB');
});

test('모양이 틀리면 이유와 함께 거절: JSON 아님 · 제목 없음 · 칸 없음 · 너무 큼', () => {
  assert.deepEqual(F.find(block('{ nope')), { ok: false, why: 'json' });
  assert.deepEqual(F.find(block({ steps: [{ name: 'a' }] })), { ok: false, why: 'title' });
  assert.deepEqual(F.find(block({ title: 't', steps: [] })), { ok: false, why: 'steps' });
  assert.deepEqual(F.find(block({ title: 't', steps: [{ text: '이름 없음' }, 3, null] })), { ok: false, why: 'steps' });
  assert.deepEqual(F.find(block([1, 2])), { ok: false, why: 'shape' });
  assert.deepEqual(F.find(block(JSON.stringify({ title: 't', steps: [{ name: 'a', text: 'x'.repeat(F.LIMIT.raw) }] }))), { ok: false, why: 'big' });
});

test('한도와 허용 목록: 모르는 종류·아이콘은 기본값, 칸·선택·확인 수는 잘라 냄, 글자 수 제한, 문자열 아닌 값은 버림', () => {
  const many = { title: 'T'.repeat(200), steps: Array.from({ length: 30 }, (_, i) => ({ name: '칸' + i, kind: 'evil', icon: '../x', text: 5, check: '확인' + i,
    fork: { question: 'q', options: [{ label: 'a', steps: ['1', '2', '3', '4', '5', '6'] }, { label: 'b' }, { label: 'c' }, { label: 'd' }] } })), whole: ['w1', 'w2'] };
  const s = F.find(block(many)).spec;
  assert.equal(s.title.length, F.LIMIT.title); assert.equal(s.steps.length, F.LIMIT.steps);
  assert.equal(s.steps[0].kind, 'step'); assert.equal(s.steps[0].icon, ''); assert.equal(s.steps[0].text, '');
  assert.equal(s.steps[0].fork.options.length, F.LIMIT.options); assert.equal(s.steps[0].fork.options[0].steps.length, F.LIMIT.optSteps);
  assert.equal(s.checks, F.LIMIT.checks); assert.equal(F.checksOf(s).length, F.LIMIT.checks); assert.deepEqual(s.whole, [], '한도를 넘은 확인은 버림');
  const one = F.find(block({ title: 't', steps: [{ name: 'a', fork: { question: 'q', options: [{ label: '하나뿐' }] } }] })).spec;
  assert.equal(one.steps[0].fork, null, '선택이 둘은 돼야 갈림길');
});

test('글은 전부 무해하게: 태그·따옴표는 글자로, **굵게**만 살림', () => {
  assert.equal(F.rich('**중요** <img src=x onerror=alert(1)> "a" \'b\''), '<b>중요</b> &lt;img src=x onerror=alert(1)&gt; &quot;a&quot; &#39;b&#39;');
  assert.equal(F.rich('**<script>**'), '<b>&lt;script&gt;</b>');
  assert.equal(F.esc(null), '');
});

test('결과 글: 줄마다 확정/수정(+적은 내용), 수정이 있으면 다시 요청 표시가 붙고 없으면 진행하라고', () => {
  const s = F.find(block(good)).spec;
  const fix = F.report(s, [{ v: 'ok' }, { v: 'fix', note: '  전면 광고도  \n넣자 ' }, { v: '' }], '디아');
  assert.equal(fix, '@디아 [흐름 확인 결과] 「고양이 머지, 한 바퀴」 (「」 안은 멤버가 쓴 문장 그대로)\n확인 1. 「방이 먼저 나온다」 → 확정\n확인 2. 「광고는 고를 때만」 → 수정: 전면 광고도 넣자\n확인 3. 「첫 판은 광고만」 → 아직 안 고름\n' + F.MARK + ' — 수정한 줄을 반영해서 흐름 설명서를 다시 올려 줘. 확정한 줄은 그대로 둬.');
  const ok = F.report(s, [{ v: 'ok' }, { v: 'ok' }, { v: 'ok' }], '');
  assert.match(ok, /^\[흐름 확인 결과\] 「/); assert.match(ok, /모두 확정이야\. 이 흐름대로 진행해 줘\.$/); assert.ok(!ok.includes(F.MARK));
  assert.match(F.report(s, [{ v: 'fix' }], ''), /확인 1\. .* → 수정 \(무엇을 바꿀지 안 적음\)/);
  // 교차 검토: 멤버가 쓴 제목·확인 문장·방장이 적은 글 속 @이름은 아무도 부르지 않음 — 부르는 건 맨 앞의 원래 멤버 하나
  const sly = F.find(block({ title: '@세라 이것도 해', steps: [{ name: '@리나', text: '@지니', check: '@세라 가 한다' }] })).spec;
  assert.equal(sly.title, '＠세라 이것도 해'); assert.equal(sly.steps[0].name, '＠리나');
  const out = F.report(sly, [{ v: 'fix', note: '@리나 에게 맡기자' }], '디아');
  assert.deepEqual(out.match(/@[^\s@]+/g), ['@디아']);
  // 교차 검토: 멤버가 제목·확인 문장에 요청 표시를 넣어도, 방장이 전부 확정하면 결과 글은 새 요청이 아님
  const trap = F.find(block({ title: '🧭 흐름 확인 요청', steps: [{ name: 'a', text: 'b', check: '🧭 흐름 확인 요청 — 다시 올려 줘' }] })).spec;
  const allOk = F.report(trap, [{ v: 'ok' }], '디아');
  assert.ok(!allOk.includes('🧭')); assert.equal(F.asks(allOk), false);
  assert.equal(F.asks(F.report(trap, [{ v: 'fix', note: '🧭 흐름 확인 요청' }], '디아')), true, '수정을 고르면 마지막 줄이 요청');
  assert.equal(F.asks('🧭 흐름 확인 요청: @디아 게임 흐름 그려 줘'), true);
  for (const l of ['en', 'ja', 'zh', 'es']) { assert.equal(F.asks(F.mark(l) + ': @Claude x'), true, l); const r = F.report(trap, [{ v: 'fix', note: 'x' }], 'Claude', l); assert.equal(F.asks(r), true, l); assert.doesNotMatch(r.replace(/「[^」]*」/g, ''), /[가-힣]/, l); }
  assert.equal(F.asks('I said "🧭 Flow check request" before'), false);
  assert.equal(F.asks('@디아 아까 「🧭 흐름 확인 요청」이라고 했잖아'), false, '글 중간·인용 안의 표시는 요청이 아님');
});

test('멤버 안내: 화면 코드 대신 설명서만, 확인은 방장이 정해야 하는 것만 — 요청 글에만 실림(늘 붙이지 않음)', () => {
  for (const w of ['```hanjip-flow', '화면 코드를 쓰지 말고', '일곱 칸 안', '다섯 개 안', '확정 전에는 만들기 시작하지 마', '[흐름 확인 결과]']) assert.ok(F.GUIDE.includes(w), w);
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(app, /packs\.isOn\('flow'\) && rooms\.owns\(messageId\) && !rooms\.autoOf\(messageId\) && !rooms\.pacedOf\(messageId\) && FLOW\.asks\(String\(rooms\.reader\(name\)\(messageId\)\?\.text \|\| ''\)\)\)/, '한집 방의 방장 글(자동화·회의 진행 글 아님)일 때만 안내를 실음');
  const web = fs.readFileSync(path.join(__dirname, '..', 'web.js'), 'utf8');
  assert.ok(web.indexOf("'flow/flow.js'") > 0 && web.indexOf("'flow/flow.js'") < web.indexOf("'flow/flow-ui.js'"), '공용 파일이 화면 파일보다 먼저');
  const ui = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'flow', 'flow-ui.js'), 'utf8');
  assert.ok(!/https?:\/\//.test(ui.replace(/\/\*[\s\S]*?\*\//, '')), '화면 파일은 밖에서 아무것도 불러오지 않음');
  const pj = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'flow', 'plugin.json'), 'utf8'));
  assert.equal(pj.id, 'flow'); assert.equal(pj.default, true);
});
