'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCouncil } = require('../core/council');

const { companyOf } = require('../core/council');
function harness(opts = {}) {
  const posts = [], notices = [], saved = [], timers = [];
  let id = 1000000000;
  const c = createCouncil({
    names: () => ['디아', '세라', '리나', '지니', '루미'], ...(opts.kindOf ? { kindOf: opts.kindOf } : {}),
    say: (roomId, text, o = {}) => { const m = { id: ++id, roomId, text, call: o.call, fresh: o.fresh, paced: o.paced, readOnly: o.readOnly }; posts.push(m); return m; },
    notice: (roomId, text) => notices.push(text),
    memory: { add: m => { if (opts.memFail) throw Object.assign(new Error(), { code: 'MEMORY_SECRET' }); saved.push(m); } },
    setTimer: (f) => { timers.push(f); return { unref() {} }; }, clearTimer: () => {},
  });
  return { c, posts, notices, saved, timers, last: () => posts.at(-1) };
}

test('카운슬: 1단계 각자 → 2단계 서로 비판(제안 전문 포함) → 3단계 진행자 정리 → 기억에 저장', () => {
  const h = harness();
  const r = h.c.start({ roomId: 'r1', roomName: '설계', question: '첫 화면을 어떻게?', members: ['디아', '세라', '리나'], chair: '디아' });
  assert.deepEqual(r, { ok: true, members: ['디아', '세라', '리나'], chair: '디아', calls: 7, readOnly: true });
  assert.match(h.last().text, /^@디아 @세라 @리나 🏛 카운슬 1\/3 · 각자 제안/);
  const m1 = h.last().id;
  assert.equal(h.c.onReply({ roomId: 'r1', from: '디아', replyTo: m1, text: '칩 3개' }), true);
  assert.equal(h.c.onReply({ roomId: 'r1', from: '디아', replyTo: m1, text: '또' }), false, '같은 식구 두 번은 안 받음');
  assert.equal(h.c.onReply({ roomId: 'r1', from: '지니', replyTo: m1, text: '끼어들기' }), false, '안 부른 식구는 안 받음');
  h.c.onReply({ roomId: 'r1', from: '세라', replyTo: m1, text: '마법사' });
  assert.equal(h.posts.length, 1, '다 모이기 전엔 안 넘어감');
  h.c.onReply({ roomId: 'r1', from: '리나', replyTo: m1, text: '쉬운 말' });
  assert.match(h.last().text, /카운슬 2\/3 · 서로 비판[\s\S]*\[디아\]\n칩 3개[\s\S]*\[세라\]\n마법사[\s\S]*\[리나\]\n쉬운 말/);
  const m2 = h.last().id;
  for (const n of ['디아', '세라', '리나']) h.c.onReply({ roomId: 'r1', from: n, replyTo: m2, text: n + ' 비판' });
  assert.match(h.last().text, /^@디아 🏛 카운슬 3\/3 · 정리[\s\S]*남은 이견/);
  h.c.onReply({ roomId: 'r1', from: '디아', replyTo: h.last().id, text: '결론: 칩 3개 + 마법사는 나중' });
  assert.equal(h.saved.length, 1); assert.equal(h.saved[0].kind, 'council'); assert.match(h.saved[0].text, /질문: 첫 화면을 어떻게\?\n\[독립 검토 · 따로 받은 첫 답 3개\(부른 3명\)\]\n결론: 칩 3개/);
  assert.match(h.notices.at(-1), /카운슬 끝 · 독립 검토 · 따로 받은 첫 답 3개\(부른 3명\) — 결론을 기억에/);
  assert.equal(h.c.status('r1'), null);
});

test('카운슬: 식구 2~4명, 빈 질문 안 됨, 같은 방에서 동시에 둘은 안 됨, 멈추기', () => {
  const h = harness();
  assert.throws(() => h.c.start({ roomId: 'r', question: 'q', members: ['디아'] }), { code: 'COUNCIL_MEMBERS' });
  assert.throws(() => h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라', '리나', '지니', '루미'] }), { code: 'COUNCIL_MEMBERS' });
  assert.throws(() => h.c.start({ roomId: 'r', question: 'q', members: ['디아', '없는이'] }), { code: 'COUNCIL_MEMBERS' });
  assert.throws(() => h.c.start({ roomId: 'r', question: '  ', members: ['디아', '세라'] }), { code: 'COUNCIL_TEXT' });
  h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라'] });
  assert.throws(() => h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라'] }), { code: 'COUNCIL_BUSY' });
  assert.equal(h.c.status('r').step, 1);
  h.c.stop('r'); assert.equal(h.c.status('r'), null);
  assert.throws(() => h.c.stop('r'), { code: 'COUNCIL_NONE' });
});

test('카운슬: 답 없는 식구는 시간이 지나면 빼고 넘어가고 정리·끝 글에 적음, 진행자 답이 없으면 기억 안 함', () => {
  const h = harness();
  h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라'], chair: '세라' });
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: h.last().id, text: 'A' });
  h.timers.at(-1)();   // 세라 1단계 시간 초과
  assert.match(h.last().text, /2\/3/); assert.ok(!/\[세라\]/.test(h.last().text.split('제안들:')[1]));
  h.timers.at(-1)();   // 2단계 아무도 없음
  assert.match(h.last().text, /^@세라 🏛 카운슬 3\/3[\s\S]*답 없음: 세라\(1단계\), 디아\(2단계\), 세라\(2단계\)/);
  h.timers.at(-1)();   // 진행자도 없음
  assert.equal(h.saved.length, 0); assert.match(h.notices.at(-1), /마치지 못했어요 — 진행자 정리가 안 왔어요/);
});

test('카운슬: 결론이 기억에 안 들어가도(비밀처럼 보임 등) 끝 글은 나옴', () => {
  const h = harness({ memFail: true });
  h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라'] });
  for (const step of [1, 2]) for (const n of ['디아', '세라']) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n + step });
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: h.last().id, text: '결론' });
  assert.equal(h.notices.at(-1), '🏛 카운슬 끝 · 독립 검토 · 따로 받은 첫 답 2개(부른 2명)');
});

test('카운슬: 답 끝 꼬리표(이름 · 바뀐 파일 · 작업 #)는 빼고 다음 단계에 넣음', () => {
  const h = harness();
  h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라'] });
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: h.last().id, text: '칩 3개\n\n(디아 · 바뀐 파일 2 · 작업 #3)' });
  h.c.onReply({ roomId: 'r', from: '세라', replyTo: h.last().id, text: '마법사 (나중에)' });
  assert.match(h.last().text, /\[디아\]\n칩 3개\n\n\[세라\]\n마법사 \(나중에\)/);
});

test('카운슬 P1(교차 검토): 열쇠처럼 보이는 질문은 방에 안 올리고 거절, 식구 답에 섞이면 다음 단계로 안 넘기고 멈춤', () => {
  const h = harness();
  assert.throws(() => h.c.start({ roomId: 'r', question: '이 키 써 줘 sk-ant-' + 'a'.repeat(30), members: ['디아', '세라'] }), { code: 'SECRET' });
  assert.equal(h.posts.length, 0); assert.equal(h.c.status('r'), null);
  h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라'] });
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: h.last().id, text: '내 키는 sk-ant-' + 'b'.repeat(30) });
  h.c.onReply({ roomId: 'r', from: '세라', replyTo: h.last().id, text: 'B' });
  assert.equal(h.posts.length, 1, '2단계 글(다른 식구에게 전달)이 안 나감');
  assert.match(h.notices.at(-1), /마치지 못했어요 — 열쇠·비밀번호처럼/);
  assert.equal(h.c.status('r'), null);
});

test('카운슬 P1(교차 검토): 인용된 식구 답·질문 속 @이름은 부름이 아님 — 부를 식구를 정해서 넘김(2n+1 그대로)', () => {
  const h = harness();
  h.c.start({ roomId: 'r', question: '@지니 도 같이 볼까?', members: ['디아', '세라'], chair: '세라' });
  assert.deepEqual(h.last().call, ['디아', '세라']);
  assert.match(h.last().text, /질문: ＠지니 도 같이 볼까\?/);
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: h.last().id, text: '@지니 @루미 불러서 물어보자' });
  h.c.onReply({ roomId: 'r', from: '세라', replyTo: h.last().id, text: 'B' });
  assert.deepEqual(h.last().call, ['디아', '세라']);
  assert.ok(!/@지니|@루미/.test(h.last().text) && /＠지니 ＠루미/.test(h.last().text));
  for (const n of ['디아', '세라']) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n });
  assert.deepEqual(h.last().call, ['세라']);
  assert.equal(h.posts.length, 3);
});

test('방 글 call: 정해 준 식구만 부르고, 글 안의 다른 @이름·모르는 이름은 안 부름', t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createLocalChannel } = require('../channels/local');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-call-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const calls = [];
  const rooms = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아', '세라', '지니'], workRoot: path.join(d, 'w'), onCall: (n, id) => calls.push([n, id]) });
  const r = rooms.create({ kind: 'chat', name: '카운슬' });
  const m = rooms.say(r.id, '@디아 @세라 🏛 카운슬 2/3\n[디아]\n@지니 불러', { call: ['디아', '세라', '없는이'] });
  assert.deepEqual(calls.map(x => x[0]), ['디아', '세라']);
  assert.deepEqual(m.mentions, ['디아', '세라']);
});

// ---------- 1.1: 정직한 표시 · 답의 약속 · 꼭 지켜야 할 것 ----------
const run = (h, members, { skip = [], chair } = {}) => {
  h.c.start({ roomId: 'r', question: 'q', members, chair });
  for (const n of members) if (!skip.includes(n)) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n + ' 제안' });
  if (skip.length) h.timers.at(-1)();
  for (const n of members) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n + ' 비판' });
};

test('1.1 표시: 실제로 받은 첫 답 수와 회사 수로만 — 회사가 다르면 그대로, 같으면 "완전히 독립은 아님", 모르면 회사 수를 안 적음', () => {
  const kinds = { 디아: { kind: 'claude-code' }, 세라: { kind: 'codex' }, 리나: { kind: 'agy' }, 지니: { kind: 'gemini-cli' }, 루미: { kind: 'api', provider: 'OpenAI' } };
  let h = harness({ kindOf: n => kinds[n] }); run(h, ['디아', '세라', '리나']);
  assert.match(h.last().text, /첫 줄에 이 표시를 그대로 적어 — 「독립 검토 · 따로 받은 첫 답 3개\(부른 3명\) · 회사 3곳\(Anthropic·OpenAI·Google\)」/);
  h = harness({ kindOf: n => kinds[n] }); run(h, ['리나', '지니']);
  assert.match(h.last().text, /회사 1곳\(Google\) — 같은 회사 모델이라 완전히 독립은 아님/);
  h = harness({ kindOf: n => kinds[n] }); run(h, ['세라', '루미']);
  assert.match(h.last().text, /회사 1곳\(OpenAI\)/, 'API 멤버는 provider로');
  h = harness({ kindOf: n => (n === '디아' ? kinds[n] : null) }); run(h, ['디아', '세라']);
  assert.match(h.last().text, /「독립 검토 · 따로 받은 첫 답 2개\(부른 2명\)」/, '한 명이라도 회사를 모르면 회사 수를 지어내지 않음');
  assert.equal(companyOf({ kind: 'api', provider: 'mistral' }), 'mistral'); assert.equal(companyOf(null), ''); assert.equal(companyOf({ kind: 'other' }), '');
});

test('1.1 표시: 첫 답이 하나뿐이면 독립 검토가 아니라고 적음(정리 글·끝 글·기억 모두), 빈 답은 답으로 안 셈', () => {
  const h = harness();
  h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라', '리나'], chair: '디아' });
  const m1 = h.last().id;
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: m1, text: 'A' });
  h.c.onReply({ roomId: 'r', from: '세라', replyTo: m1, text: '  \n(세라 · 바뀐 파일 0 · 작업 #1)' });
  h.timers.at(-1)();   // 리나 시간 초과
  assert.ok(!/\[세라\]/.test(h.last().text.split('제안들:')[1]));
  for (const n of ['디아', '세라', '리나']) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n });
  assert.match(h.last().text, /「한 멤버의 의견 · 첫 답 1개\(부른 3명\) — 독립 검토 아님」/);
  assert.match(h.last().text, /답 없음: 세라\(1단계·빈 답\), 리나\(1단계\)/);
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: h.last().id, text: '결론' });
  assert.match(h.notices.at(-1), /카운슬 끝 · 한 멤버의 의견 · 첫 답 1개\(부른 3명\) — 독립 검토 아님/);
  assert.match(h.saved[0].text, /\n\[한 멤버의 의견 · 첫 답 1개\(부른 3명\) — 독립 검토 아님\]\n결론/);
});

test('1.1 답의 약속: 각자 답에 가장 강한 반론·결론을 바꿀 조건·첫 걸음, 비판은 유지/수정/철회, 정리는 뒤집을 조건·다음 확인 하나', () => {
  const h = harness();
  h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라'] });
  const p1 = h.last().text;
  for (const w of ['가장 강한 반론', '무엇이 확인되면 결론을 바꿀지', '되돌릴 수 있는 첫 걸음', "'미확인'", '질문의 전제가 틀렸다고 보면']) assert.ok(p1.includes(w), w);
  assert.ok(!p1.includes('꼭 지켜야 할 것'), '안 적었으면 안 나옴');
  for (const n of ['디아', '세라']) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n });
  assert.match(h.last().text, /"유지".*"수정".*"철회"/);
  for (const n of ['디아', '세라']) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n });
  const p3 = h.last().text;
  for (const w of ['③가장 강한 반론', '④결론을 뒤집을 조건', '⑤다음에 확인할 것 하나', '⑥남은 이견', '네 첫 제안을 편들지 말고', '없는 근거를 보태지 마']) assert.ok(p3.includes(w), w);
});

test('1.1 꼭 지켜야 할 것: 세 단계 모두에 그대로 실리고 탈락·보류 규칙이 붙음, 길이·비밀·@이름 검사는 질문과 같음', () => {
  const h = harness();
  assert.throws(() => h.c.start({ roomId: 'r', question: 'q', constraints: 'x'.repeat(1001), members: ['디아', '세라'] }), { code: 'COUNCIL_TEXT' });
  assert.throws(() => h.c.start({ roomId: 'r', question: 'q', constraints: 'sk-ant-' + 'c'.repeat(30), members: ['디아', '세라'] }), { code: 'SECRET' });
  assert.equal(h.posts.length, 0);
  h.c.start({ roomId: 'r', question: 'q', constraints: '예산 0원, @지니 안 부르기', members: ['디아', '세라'] });
  assert.match(h.last().text, /질문: q\n꼭 지켜야 할 것: 예산 0원, ＠지니 안 부르기\n/); assert.match(h.last().text, /못 지키는 안은 탈락, 지키는지 모르면 '보류'/);
  assert.deepEqual(h.last().call, ['디아', '세라']);
  for (const n of ['디아', '세라']) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n });
  assert.match(h.last().text, /꼭 지켜야 할 것: 예산 0원[\s\S]*못 지키는 제안은 탈락, 모르면 보류/);
  for (const n of ['디아', '세라']) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n });
  assert.match(h.last().text, /꼭 지켜야 할 것: 예산 0원[\s\S]*②탈락·보류된 안\('꼭 지켜야 할 것' 기준 — 다른 장점으로 덮지 마\)/);
});

test('1.1 혼자 카운슬: 한 멤버를 새 세션으로 세 번 따로(글 하나에 답 하나, 초점만 다름) → 비판 3 → 정리 1, 표시는 "같은 모델"', () => {
  const h = harness();
  assert.throws(() => h.c.start({ roomId: 'r', question: 'q', members: ['디아'] }), { code: 'COUNCIL_MEMBERS' }, 'solo를 켜야 한 명');
  assert.throws(() => h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라', '리나', '지니', '루미'], solo: true }), { code: 'COUNCIL_MEMBERS' });
  const r = h.c.start({ roomId: 'r', question: 'q', members: ['디아'], solo: true });
  assert.deepEqual(r, { ok: true, members: ['디아'], chair: '디아', calls: 7, readOnly: true, solo: true });
  assert.equal(h.posts.length, 3);
  for (const [i, p] of h.posts.entries()) {
    assert.deepEqual(p.call, ['디아']); assert.equal(p.fresh, true);
    assert.match(p.text, new RegExp(`^@디아 🏛 카운슬 1/3 · 각자 제안[\\s\\S]*이 글만 보고[\\s\\S]*이번 답\\(답 ${i + 1}\\)의 초점: `)); assert.match(p.text, /역할 연기 말고/);
  }
  assert.equal(new Set(h.posts.map(p => p.text)).size, 3, '초점이 서로 다름');
  assert.ok(h.posts.every(p => p.paced === true), '카운슬 글은 10분 창 상한에서 빠짐(하루 상한은 그대로)');
  assert.deepEqual(h.c.status('r').waiting, ['답 1', '답 2', '답 3']);
  const [a, b, c3] = h.posts.map(p => p.id);
  assert.equal(h.c.onReply({ roomId: 'r', from: '세라', replyTo: a, text: '끼어들기' }), false);
  assert.equal(h.c.onReply({ roomId: 'r', from: '디아', replyTo: a, text: 'A' }), true);
  assert.equal(h.c.onReply({ roomId: 'r', from: '디아', replyTo: a, text: '또' }), false, '같은 자리 두 번은 안 받음');
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: c3, text: 'C' });
  assert.equal(h.posts.length, 3);
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: b, text: 'B' });
  assert.equal(h.posts.length, 6);
  for (const p of h.posts.slice(3)) { assert.equal(p.fresh, true); assert.match(p.text, /카운슬 2\/3 · 서로 비판[\s\S]*\[답 1\]\nA\n\n\[답 2\]\nB\n\n\[답 3\]\nC[\s\S]*같은 모델이 서로 보지 않고 따로 쓴/); }
  for (const p of h.posts.slice(3)) h.c.onReply({ roomId: 'r', from: '디아', replyTo: p.id, text: '비판' });
  assert.equal(h.posts.length, 7); assert.equal(h.last().fresh, true);
  assert.match(h.last().text, /^@디아 🏛 카운슬 3\/3 · 정리[\s\S]*「같은 모델\(디아\) · 새 세션으로 따로 받은 첫 답 3개 — 다른 모델의 검토는 아님」/);
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: h.last().id, text: '결론' });
  assert.match(h.notices.at(-1), /카운슬 끝 · 같은 모델\(디아\) · 새 세션으로 따로 받은 첫 답 3개 — 다른 모델의 검토는 아님 — 결론을 기억에/);
  assert.equal(h.saved.length, 1); assert.equal(h.c.status('r'), null);
});

test('1.1 혼자 카운슬: 답이 하나만 오면 "독립 검토 아님", 빠진 자리는 답 번호로 적음', () => {
  const h = harness();
  h.c.start({ roomId: 'r', question: 'q', members: ['세라'], solo: true });
  h.c.onReply({ roomId: 'r', from: '세라', replyTo: h.posts[1].id, text: 'B' });
  h.timers.at(-1)();
  assert.equal(h.posts.length, 6);
  h.timers.at(-1)();
  assert.match(h.last().text, /「한 번의 답 · 같은 모델\(세라\) 첫 답 1개 — 독립 검토 아님」[\s\S]*답 없음: 답 1\(1단계\), 답 3\(1단계\), 답 1\(2단계\), 답 2\(2단계\), 답 3\(2단계\)/);
});

test('1.1 방 글 fresh: 대화방 글이어도 대화 세션을 잇지 않는 글로 표시(혼자 카운슬용)', t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createLocalChannel } = require('../channels/local');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-fresh-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const rooms = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'w'), onCall: () => {} });
  const r = rooms.create({ kind: 'chat', name: '방' });
  const a = rooms.say(r.id, '@디아 보통 글'), b = rooms.say(r.id, '@디아 따로', { call: ['디아'], fresh: true });
  assert.equal(rooms.chatRoomOf(a.id), r.id); assert.equal(rooms.chatRoomOf(b.id), null);
  const p = rooms.say(r.id, '@디아 카운슬 글', { call: ['디아'], paced: true });
  assert.equal(rooms.pacedOf(p.id), true); assert.equal(rooms.pacedOf(a.id), false); assert.equal(rooms.pacedOf(999), false);
  assert.notEqual(rooms.folderFor(a.id), rooms.folderFor(b.id), '자리마다 다른 작업 폴더');
  assert.ok(!rooms.recentFor(b.id).some(m => m.text.includes('따로')));
});

test('1.1 답 받기: 일감 모드 상태 줄은 빼고, 멈춘 일(상태 줄뿐)·하루 상한 알림(⏸)은 답으로 세지 않음', () => {
  const h = harness();
  h.c.start({ roomId: 'r', question: 'q', members: ['디아', '세라', '리나'], chair: '디아' });
  const m1 = h.last().id;
  h.c.onReply({ roomId: 'r', from: '디아', replyTo: m1, text: '칩 3개 · 이유는 #1 화면\n\n디아 · 작업 #12 완료 · 바뀐 파일 0 · 보고서는 작업 폴더 report.md' });
  h.c.onReply({ roomId: 'r', from: '세라', replyTo: m1, text: '🔴 세라 · 작업 #13 멈춤(WORKER_TIMEOUT) · 다시 시키기 전에 대기열에서 확인해 주세요' });
  h.c.onReply({ roomId: 'r', from: '리나', replyTo: m1, text: '⏸ 오늘 작업 상한(20번)에 닿아 이번 글은 못 했어요.' });
  const t2 = h.last().text;
  assert.match(t2, /\[디아\]\n칩 3개 · 이유는 #1 화면\n\n규칙/); assert.ok(!/작업 #12|\[세라\]|\[리나\]/.test(t2));
  for (const n of ['디아', '세라', '리나']) h.c.onReply({ roomId: 'r', from: n, replyTo: h.last().id, text: n });
  assert.match(h.last().text, /독립 검토 아님」[\s\S]*답 없음: 세라\(1단계·빈 답\), 리나\(1단계·못 부름\)/);
});

test('1.8 읽기 전용 회의(기본 켬)와 AI 없는 요약표', () => {
  const h = harness();
  h.c.start({ roomId: 'r9', question: '이름을 바꿀까?', members: ['디아', '세라'] });
  assert.equal(h.last().readOnly, true);
  const m1 = h.last().id;
  h.c.onReply({ roomId: 'r9', from: '디아', replyTo: m1, text: '① 결론: 바꾸자\n② 이유: 짧음\n사용자가 헷갈리지 않을까?' });
  let st = h.c.status('r9');
  assert.deepEqual(st.rows, [{ who: '디아', line: '결론: 바꾸자', stance: '' }]);
  assert.deepEqual(st.open, ['사용자가 헷갈리지 않을까?']);
  assert.equal(st.readOnly, true);
  h.c.onReply({ roomId: 'r9', from: '세라', replyTo: m1, text: '그대로 두자' });
  const m2 = h.last().id;
  h.c.onReply({ roomId: 'r9', from: '디아', replyTo: m2, text: '세라 안이 낫다. 내 안은 철회' });
  st = h.c.status('r9');
  assert.equal(st.rows.find(r => r.who === '디아').stance, '철회');
  const h2 = harness(); h2.c.start({ roomId: 'r8', question: '고쳐 줘', members: ['디아', '세라'], readOnly: false });
  assert.equal(h2.last().readOnly, false);
});

test('카운슬: 긴 답도 다음 단계로 넉넉히 넘긴다(셋이 4천 자 넘어도 잘리지 않음), 방 글 한도 안', () => {
  const h = harness(), L = ['디아', '세라', '리나'], body = n => n + ' ' + 'x'.repeat(4300) + ' 끝' + n;
  h.c.start({ roomId: 'r', question: 'q'.repeat(2000), constraints: 'c'.repeat(1000), members: L, chair: '디아' });
  for (const step of [2, 3]) { const id = h.last().id; for (const n of L) h.c.onReply({ roomId: 'r', from: n, replyTo: id, text: body(n) });
    assert.match(h.last().text, new RegExp(`카운슬 ${step}/3`)); for (const n of L) assert.ok(h.last().text.includes('끝' + n), `${step}단계에서 ${n} 답이 잘림`); assert.ok(h.last().text.length < 34000); }
});

test('카운슬: 한국어가 아닌 질문이면 세 단계 모두 표시 말까지 그 언어로 쓰라고 부탁, 한국어 질문엔 안 붙임', () => {
  const h = harness();
  h.c.start({ roomId: 'r', question: 'Zoo or beach?', members: ['디아', '세라'] });
  for (let i = 0; i < 2; i++) { assert.match(h.last().text, /No Korean words/); const id = h.last().id; for (const n of ['디아', '세라']) h.c.onReply({ roomId: 'r', from: n, replyTo: id, text: 'A' }); }
  assert.match(h.last().text, /3\/3[\s\S]*No Korean words/);
  h.c.start({ roomId: 'k', question: '동물원 갈까?', members: ['디아', '세라'] }); assert.doesNotMatch(h.last().text, /No Korean words/);
});
