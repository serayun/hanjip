'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createLocalChannel } = require('../channels/local');
const { createAutopilot } = require('../core/autopilot');

function world(t, { plan, reviewers = ['세라', '디아'], ...opts } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-ap-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const calls = []; let clock = Date.parse('2026-11-16T01:00:00Z'); let stop = false;
  const names = ['디아', '세라', '리나'];
  const rooms = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => names, workRoot: path.join(d, 'w'), onCall: (n, id) => calls.push([n, id]) });
  const r = rooms.create({ kind: 'project', name: '빗소리 서재' });
  if (plan !== null) fs.writeFileSync(path.join(r.folder, 'PLAN.md'), plan ?? '# 계획\n- [ ] @디아 창 만들기\n- [ ] @리나 소개 글\n');
  const ap = createAutopilot({ file: path.join(d, 'data', 'autopilot.json'), rooms, names: () => names, now: () => clock, setTimer: null, stopped: () => stop, ...opts });
  const last = () => rooms.feed(r.id).at(-1);
  const reply = (from, text) => ap.onReply({ roomId: r.id, from, replyTo: last().id, text });
  const plan_ = () => fs.readFileSync(path.join(r.folder, 'PLAN.md'), 'utf8');
  return { d, r, rooms, ap, calls, last, reply, plan: plan_, tick: min => { clock += min * 60e3; ap.tick(); }, setStop: v => { stop = v; }, names };
}

test('자동 진행: 한 줄씩 담당 → 다른 식구 검토 → 통과면 [x]하고 바로 다음 줄 → 끝나면 꺼짐', t => {
  const w = world(t, { reviewers: ['세라', '디아'] });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라', '디아'] });
  assert.match(w.last().text, /^@디아 🤖 자동 진행 · PLAN.md 할 일: 창 만들기/);
  assert.deepEqual(w.last().mentions, ['디아']); assert.equal(w.last().auto.id, 'autopilot');
  assert.equal(w.reply('디아', '창 만들었어. index.html, 시험 3/3\n\n(디아 · 바뀐 파일 1 · 작업 #3)'), true);
  assert.match(w.last().text, /^@세라 🤖 자동 진행 · 검토: 디아가[\s\S]*\[디아의 보고\]\n창 만들었어/);
  assert.ok(!/작업 #3/.test(w.last().text), '꼬리표는 뺌');
  w.reply('세라', '검토 통과. 작은 메모: 주석');
  assert.match(w.plan(), /- \[x\] @디아 창 만들기/);
  assert.match(w.last().text, /^@리나 🤖 자동 진행 · PLAN.md 할 일: 소개 글/);
  w.reply('리나', '소개 글 썼어');
  assert.match(w.last().text, /^@세라 /, '리나 일은 세라가 검토');
  w.reply('세라', '검토 통과');
  assert.match(w.plan(), /- \[x\] @리나 소개 글/);
  assert.match(w.last().text, /할 일을 다 마쳤어요/);
  assert.equal(w.ap.status(w.r.id).on, false); assert.equal(w.ap.status(w.r.id).paused, 'done', '끝난 사유를 남김');
  assert.deepEqual(w.calls.map(c => c[0]), ['디아', '세라', '리나', '세라']);
});

// 0.28.2: 스스로 멈춘 사유를 남겨 화면이 '왜·무엇을 하면 되는지'를 보여 줌. 사람이 끄면 비우고, 다시 켜면 지움
test('자동 진행: 멈춘 사유(why) — 한집이 끄면 남고, 사람이 끄면 비고, 다시 켜면 지워짐', t => {
  const w = world(t);
  w.ap.set(w.r.id, { on: true });
  w.ap.set(w.r.id, { on: false, why: 'push-plan' });
  assert.equal(w.ap.status(w.r.id).paused, 'push-plan');
  w.ap.set(w.r.id, { on: true }); assert.equal(w.ap.status(w.r.id).paused, '');
  w.ap.set(w.r.id, { on: false, why: 'Not A Code!' }); assert.equal(w.ap.status(w.r.id).paused, '', '이상한 값은 버림');
  w.ap.set(w.r.id, { on: true }); w.ap.set(w.r.id, { on: false }); assert.equal(w.ap.status(w.r.id).paused, '');
  const none = world(t, { plan: null });
  assert.throws(() => none.ap.set(none.r.id, { on: true }), { code: 'AUTOPILOT_PLAN' });
});

test('자동 진행: 검토에서 떨어지면 같은 담당에게 돌려보내고, 3번 넘으면 [!]·다음 줄. 세라 일은 디아가 검토', t => {
  const w = world(t, { plan: '- [ ] @세라 보안 점검\n- [ ] @디아 다음 일\n' });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라', '디아'] });
  w.reply('세라', '점검했어');
  assert.match(w.last().text, /^@디아 🤖 자동 진행 · 검토: 세라가/);
  w.reply('디아', '고칠 점: 로그에 경로가 남아');
  assert.match(w.last().text, /^@세라 🤖 자동 진행 · 검토에서 돌아왔어\(1\/3\)[\s\S]*로그에 경로/);
  w.reply('세라', '고쳤어'); w.reply('디아', '통과 못 해. 아직 남아');
  w.reply('세라', '다시 고쳤어'); w.reply('디아', '고칠 점: 그대로야');
  assert.match(w.plan(), /- \[!\] @세라 보안 점검/);
  assert.match(w.last().text, /^@디아 🤖 자동 진행 · PLAN.md 할 일: 다음 일/);
});

test('자동 진행: 답이 오래 없으면 한 번 다시 부르고, 그래도 없으면 [!]·다음 — 점검은 AI 부름 없이', t => {
  const w = world(t);
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  const n0 = w.calls.length;
  w.tick(10); assert.equal(w.calls.length, n0, '기다리는 중엔 아무도 안 부름');
  w.tick(35); assert.match(w.last().text, /답이 40분 넘게 없어서 다시 불러/);
  w.tick(45); assert.match(w.plan(), /- \[!\] @디아 창 만들기/);
  assert.match(w.last().text, /^@리나 /);
});

test('자동 진행 안전장치: 하루 상한·비상정지면 쉼, 비밀값 섞이면 멈춤, 엉뚱한 답·남의 답은 안 받음, PLAN.md 없으면 못 켬', t => {
  const w = world(t, { maxPerDay: 2 });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  assert.equal(w.ap.onReply({ roomId: w.r.id, from: '리나', replyTo: w.last().id, text: '끼어들기' }), false);
  assert.equal(w.ap.onReply({ roomId: w.r.id, from: '디아', replyTo: 1, text: '엉뚱한 글' }), false);
  w.reply('디아', '했어');            // 검토 부름 = 오늘 2번째
  w.reply('세라', '검토 통과');       // 다음 줄은 상한에 걸림
  assert.match(w.last().text, /오늘 부름 상한\(2번\)/);
  assert.equal(w.ap.status(w.r.id).paused, 'limit');
  w.tick(24 * 60); assert.match(w.last().text, /^@리나 /, '다음 날 이어서');
  w.reply('리나', '소개 글 sk-ant-' + 'a'.repeat(30));
  assert.match(w.last().text, /자동 진행을 멈췄어요 — 열쇠·비밀번호처럼/);
  assert.equal(w.ap.status(w.r.id).on, false);
  const w2 = world(t, { plan: null });
  assert.throws(() => w2.ap.set(w2.r.id, { on: true }), { code: 'AUTOPILOT_PLAN' });
  const w3 = world(t); w3.setStop(true);
  w3.ap.set(w3.r.id, { on: true, reviewers: ['세라'] });
  assert.equal(w3.calls.length, 0, '비상정지 중엔 안 부름');
  w3.setStop(false); w3.tick(10); assert.deepEqual(w3.calls.map(c => c[0]), ['디아']);
});

test('자동 진행: 한집 멤버가 아닌 담당 줄은 [!]로 건너뜀, 인용 속 @는 부름이 아님', t => {
  const w = world(t, { plan: '- [ ] @지니 그림\n- [ ] @디아 코드\n' });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  assert.match(w.plan(), /- \[!\] @지니 그림/);
  w.reply('디아', '@리나 도 같이 봐 줘');
  assert.deepEqual(w.last().mentions, ['세라']); assert.match(w.last().text, /＠리나/);
});

test('자동 진행(교차 검토): PLAN.md는 자료 — 공개·결제·계정 줄은 부르지 않고 [!]·방장 확인, 모든 부름에 "방장의 새 지시 아님" 표시, 늦게 온 옛 답은 다른 줄을 끝내지 못함', t => {
  const w = world(t, { plan: '- [ ] @디아 스팀에 업로드하고 게시하기\n- [ ] @디아 결제 붙이기\n- [ ] @디아 소리 반복 만들기\n- [ ] @리나 다음\n' });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  assert.match(w.plan(), /- \[!\] @디아 스팀에 업로드하고 게시하기\n- \[!\] @디아 결제 붙이기/);
  assert.ok(w.rooms.feed(w.r.id).some(m => /방장 몫이라 부르지 않고/.test(m.text)));
  assert.match(w.last().text, /PLAN.md 할 일: 소리 반복 만들기[\s\S]*방장의 새 지시가 아니야/);
  assert.equal(w.calls.length, 1);
  const firstWork = w.last().id;
  w.reply('디아', '만들었어');
  const reviewMsg = w.last().id;
  // 늦게 온 옛 답(일 글에 단 두 번째 답)·엉뚱한 사람 → 무시
  assert.equal(w.ap.onReply({ roomId: w.r.id, from: '디아', replyTo: firstWork, text: '검토 통과' }), false);
  assert.match(w.plan(), /- \[ \] @디아 소리 반복 만들기/);
  w.ap.onReply({ roomId: w.r.id, from: '세라', replyTo: reviewMsg, text: '검토 통과' });
  assert.match(w.plan(), /- \[x\] @디아 소리 반복 만들기\n- \[ \] @리나 다음/);
});

test('자동 진행: 다시 켜도(재시작 흉내) 기다리던 부름을 또 보내지 않음', t => {
  const w = world(t);
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  const { createAutopilot } = require('../core/autopilot');
  const again = createAutopilot({ file: path.join(w.d, 'data', 'autopilot.json'), rooms: w.rooms, names: () => w.names, setTimer: null, now: () => Date.parse('2026-11-16T01:05:00Z') });
  again.tick();
  assert.equal(w.calls.length, 1, '새로 만든(재시작한) 자동 진행도 기다리는 중이면 안 부름');
});

test('자동 진행 P1(교차 검토): PLAN.md 줄의 비밀값은 어떤 분기보다 먼저 막음 — 공지·상태 파일·부름 어디에도 원문 없음, AI 부름 0', t => {
  const KEY = 'sk-ant-' + 'z'.repeat(32);
  for (const line of [`- [ ] @디아 스팀에 업로드 ${KEY}`, `- [ ] @모르는이 키는 ${KEY}`, `- [ ] @디아 비밀번호: hunter2222 넣고 실행`]) {
    const w = world(t, { plan: line + '\n- [ ] @리나 다음\n' });
    w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
    assert.equal(w.calls.length, 0, 'AI 부름 0');
    const feed = JSON.stringify(w.rooms.feed(w.r.id));
    assert.ok(!feed.includes(KEY) && !feed.includes('hunter2222'), '방에 원문 없음');
    assert.match(feed, /1번째 줄에 열쇠·비밀번호처럼/);
    const state = fs.readFileSync(path.join(w.d, 'data', 'autopilot.json'), 'utf8');
    assert.ok(!state.includes(KEY) && !state.includes('hunter2222'), '상태 파일에 원문 없음');
    assert.equal(w.ap.status(w.r.id).on, false);
    assert.match(w.plan(), /^- \[!\]/);
  }
});

test('자동 진행 P1(교차 검토): 식구 답에 비밀값 → 다음 식구에게 안 넘기고 상태 파일에도 안 남김(상한으로 미뤄질 때도)', t => {
  const KEY = 'sk-ant-' + 'q'.repeat(32);
  const w = world(t, { maxPerDay: 1 });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  w.reply('디아', '했어 ' + KEY);    // 상한(1)에도 걸리지만 비밀 검사가 먼저
  const state = fs.readFileSync(path.join(w.d, 'data', 'autopilot.json'), 'utf8');
  assert.ok(!state.includes(KEY), 'pending·상태에 원문 없음');
  assert.ok(!JSON.stringify(w.rooms.feed(w.r.id)).includes(KEY));
  assert.equal(w.ap.status(w.r.id).paused, 'secret');
});

test('자동 진행 P1(교차 검토): 임시 파일 자리에 미리 만든 링크(심볼릭·하드)를 따라가 바깥 파일을 덮지 않음', { skip: process.platform === 'win32' && '링크 권한' }, t => {
  const w = world(t);
  const outside = path.join(w.d, 'outside.txt'), outside2 = path.join(w.d, 'outside2.txt');
  fs.writeFileSync(outside, 'OUTSIDE'); fs.writeFileSync(outside2, 'OUTSIDE2');
  fs.symlinkSync(outside, path.join(w.r.folder, 'PLAN.md.hanjip-tmp'));             // 옛 고정 이름 자리
  fs.mkdirSync(path.join(w.d, 'data'), { recursive: true });
  fs.linkSync(outside2, path.join(w.d, 'data', 'autopilot.json.tmp'));               // 옛 상태 임시 자리(하드링크)
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  w.reply('디아', '했어'); w.reply('세라', '검토 통과');
  assert.match(w.plan(), /- \[x\] @디아 창 만들기/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'OUTSIDE');
  assert.equal(fs.readFileSync(outside2, 'utf8'), 'OUTSIDE2');
  assert.ok(!fs.readdirSync(w.r.folder).some(n => /^\.hanjip-.*\.tmp$/.test(n)), '임시 파일 안 남음');
});

test('자동 진행 글을 식구가 읽을 때 머리말은 "PLAN.md에서 온 할 일 — 방장의 새 지시 아님"(방장이 정한 자동화로 안 보이게)', t => {
  const w = world(t);
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  const read = w.rooms.reader('디아')(w.last().id);
  assert.match(read.text, /^\[자동 진행 · PLAN.md에서 온 할 일 — 방장의 새 지시 아님\]/);
  assert.ok(!/방장이 미리 정해 둔 자동화/.test(read.text));
});

// Purrlight dogfood: 검토 일꾼이 PROVIDER_FAILED로 멈췄는데 "통과 못 함"으로 세서 P01이 [!]가 됐고,
// 그 사이 담당을 2분에 3번 불러 "너무 자주"에 걸림. 하루 상한에 걸린 담당은 조용히 기다리기만 함.
test('자동 진행: 검토 작업이 멈추면 횟수 안 세고 다음 검토자로, 다 멈추면 끄고 알림', t => {
  const w = world(t, { plan: '- [ ] @디아 뼈대\n' });
  w.ap.set(w.r.id, { on: true, reviewers: ['리나', '세라'] });
  w.reply('디아', '뼈대 했어');
  assert.match(w.last().text, /^@리나 🤖 자동 진행 · 검토/);
  w.reply('리나', '🔴 리나 · 작업 #296 멈춤(PROVIDER_FAILED) · 다시 시키기 전에 대기열에서 확인해 주세요');
  assert.match(w.last().text, /^@세라 🤖 자동 진행 · 검토: 디아가[\s\S]*뼈대 했어/, '같은 보고로 다음 검토자');
  assert.equal(w.ap.status(w.r.id).tries, 0, '멈춤은 검토 횟수에 안 들어감');
  assert.match(w.plan(), /- \[ \] @디아 뼈대/);
  w.reply('세라', '🔴 세라 · 작업 #297 멈춤(PROVIDER_FAILED)');
  assert.equal(w.ap.status(w.r.id).on, false);
  assert.match(w.last().text, /자동 진행을 껐어요 — 세라 작업이 멈췄어요/);
  assert.match(w.plan(), /- \[ \] @디아 뼈대/, '[!]로 안 넘김');
  // 다시 켜면 멈췄던 검토자도 다시 후보
  w.ap.set(w.r.id, { on: true });
  w.reply('디아', '뼈대 다시 확인');
  assert.match(w.last().text, /^@리나 /);
});

test('자동 진행: 보고 끝에 붙은 🔴 확인 필요 줄은 멈춤이 아님', t => {
  const w = world(t, { plan: '- [ ] @디아 뼈대\n' });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  w.reply('디아', '뼈대 했어. 시험 4/4\n\n🔴 디아 · 작업 #297 확인 필요 · 바뀐 파일 0 · 보고서를 먼저 봐 주세요');
  assert.match(w.last().text, /^@세라 🤖 자동 진행 · 검토/);
});

test('자동 진행: "너무 자주" 건너뜀은 횟수 안 세고 알려 준 분만큼 쉬었다 같은 부름을 다시', t => {
  const w = world(t, { plan: '- [ ] @디아 패키지\n' });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  const ask = w.last().text, n0 = w.calls.length;
  w.reply('디아', '⏸ 너무 자주 불러서 이번 글은 건너뛰었어요(10분에 3번까지). 약 9분 뒤에 다시 불러 주세요.');
  assert.match(w.last().text, /약 10분 뒤에 다시 불러요/);
  w.tick(5); assert.equal(w.calls.length, n0, '아직 쉬는 중');
  w.tick(6); assert.equal(w.calls.length, n0 + 1);
  assert.equal(w.last().text, ask, '같은 부름');
  assert.equal(w.ap.status(w.r.id).tries, 0);
});

test('자동 진행: 담당이 하루 작업 상한이면 끄고 설정 안내, 다시 켜면 그 줄부터', t => {
  const w = world(t, { plan: '- [ ] @디아 패키지\n' });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  w.reply('디아', '⏸ 오늘 작업 상한(20번)에 닿아 이번 글은 못 했어요. ⚙ 설정 "하루 최대 작업 수"에서 올릴 수 있어요.');
  const st = w.ap.status(w.r.id);
  assert.equal(st.on, false); assert.equal(st.paused, 'member-limit');
  assert.match(w.last().text, /디아 오늘 작업 상한에 닿았어요/);
  w.ap.set(w.r.id, { on: true });
  assert.match(w.last().text, /^@디아 🤖 자동 진행 · PLAN.md 할 일: 패키지/);
});

test('자동 진행: "🔴 … 실패 원인 검토 완료" 같은 정상 답은 멈춤으로 안 봄(교차 검토)', t => {
  const w = world(t, { plan: '- [ ] @디아 뼈대\n' });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라', '리나'] });
  w.reply('디아', '뼈대 했어');
  w.reply('세라', '🔴 세라 · 작업 #123 실패 원인 검토 완료');
  assert.equal(w.ap.status(w.r.id).on, true);
  assert.match(w.last().text, /^@디아 🤖 자동 진행 · 검토에서 돌아왔어\(1\/3\)/, '보통 검토 답(통과 아님)으로 처리');
});

test('자동 진행: 검토 통과하면 onPass(올리기)를 부르고 다음 줄로', async t => {
  const passed = [];
  const w = world(t, { plan: '- [ ] @디아 a\n- [ ] @디아 b\n', headOf: () => 'a'.repeat(40), onPass: (roomId, folder, sha) => { passed.push([roomId, folder, sha]); return Promise.reject(new Error('x')); } });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라'] });
  w.reply('디아', 'a 했어'); w.reply('세라', '검토 통과');
  assert.equal(passed.length, 1); assert.equal(passed[0][0], w.r.id); assert.equal(passed[0][2], 'a'.repeat(40), '검토 부를 때 고정한 SHA');
  assert.match(w.last().text, /^@디아 🤖 자동 진행 · PLAN.md 할 일: b/, '올리기 실패와 상관없이 이어감');
});

// 교차 검토: 한집이 "못 한 단계"를 붙인 검토 답은 통과로 보지 않음(그 줄이 붙으면 PLAN을 끝낸 것으로 표시하지 않음)
test('자동 진행: 검토 답에 "⚠ 못 한 단계 N개"가 붙어 있으면 통과가 아님', t => {
  const w = world(t, { reviewers: ['세라', '디아'] });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라', '디아'] });
  w.reply('디아', '창 만들었어');
  w.reply('세라', '검토 통과\n⚠ 못 한 단계 1개 · 이 작업을 열면 어느 단계인지 보여요');
  assert.doesNotMatch(w.plan(), /- \[x\] @디아 창 만들기/);
});

test('자동 진행 1.12.3: "⛔ 한도로 멈춤" 답은 검토 없어도 [x]가 아니라 [!]·꺼짐(교차 검토 P1-1)', t => {
  const w = world(t, { reviewers: [] });
  w.ap.set(w.r.id, { on: true, reviewers: [] });
  w.reply('디아', '⛔ 한도로 멈춤 — 끝까지 못 했어요\n9개 중 4개까지 썼어\n\n(디아 · 바뀐 파일 1 · 작업 #9)');
  assert.match(w.plan(), /- \[!\] @디아 창 만들기/);
  assert.equal(w.ap.status(w.r.id).on, false); assert.equal(w.ap.status(w.r.id).paused, 'incomplete');
  assert.match(w.last().text, /한도에 걸려 끝까지 못 했어요/);
});

test('자동 진행 1.12.3: 검토자 답이 ⛔로 시작하면 통과가 아님 — [!]·꺼짐, 둘째 줄 인용은 멈추지 않음(교차 검토 P1-1)', t => {
  const w = world(t, { reviewers: ['세라', '디아'] });
  w.ap.set(w.r.id, { on: true, reviewers: ['세라', '디아'] });
  w.reply('디아', '창 만들었어\n지난번엔 "⛔ 한도로 멈춤"이 떴었는데 이번엔 끝까지 했어');
  assert.match(w.last().text, /^@세라 🤖 자동 진행 · 검토/, '둘째 줄 인용은 정상 보고');
  w.reply('세라', '⛔ 한도로 멈춤 — 끝까지 못 했어요\n검토 통과. 다만 두 번째 항목은');
  assert.match(w.plan(), /- \[!\] @디아 창 만들기/);
  assert.equal(w.ap.status(w.r.id).paused, 'incomplete');
});

test('자동 진행: 멤버가 "일부"라고 보고하면 끝에 다 마쳤다고 하지 않고, "실패"면 [!]로 둔다(12-23 피자 가게)', t => {
  const w = world(t, { reviewers: [] }), said = () => w.last().text;
  w.ap.set(w.r.id, { on: true, reviewers: [] });
  w.reply('디아', 'made it\n\nResult: partial · Did: wrote it · Left: run it · Files changed: 2');
  assert.match(w.plan(), /- \[x\] @디아 창 만들기/); assert.equal(w.ap.status(w.r.id).part, 1);
  for (let i = 0; i < 6 && w.ap.status(w.r.id).on; i++) w.reply(w.ap.status(w.r.id).who, i ? '했어\n\n결과: 성공 · 한 일: x · 남은 것: 없음 · 바뀐 파일: 1' : '결과: 실패 · 한 일: x · 남은 것: y · 바뀐 파일: 0');
  assert.equal(w.ap.status(w.r.id).on, false); assert.match(w.plan(), /- \[!\]/); assert.match(said(), /일부만 했다"고 한 일이 1개/); assert.equal(w.ap.status(w.r.id).part, 1);
});
