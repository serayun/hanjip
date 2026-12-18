'use strict';
const rmRetry = require('./rm-retry');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createAttend, inMeeting } = require('../core/attend');
const { createCliWorker } = require('../core/workers/cli-agent');
const { createGitEvidence } = require('../core/workers/git-evidence');

const KST = (h, m) => Date.UTC(2026, 10, 13, h - 9, m);
function mk({ mode = 'always', answer = '좋아', at = KST(14, 0), recent } = {}) {
  let t = at; const timers = []; const asked = [], posts = [];
  const a = createAttend({ name: '리나', owner: '방장', mode: () => mode, now: () => t, ...(recent ? { recent } : {}),
    timer: fn => { timers.push(fn); return { unref() {} }; }, clear: () => {},
    converse: async text => { asked.push(text); return typeof answer === 'function' ? answer(text) : answer; },
    post: async (text, replyTo) => { posts.push({ text, replyTo }); } });
  const run = async () => { const fns = timers.splice(0); for (const f of fns) await f(); };
  return { a, asked, posts, run, tick: ms => { t += ms; } };
}
const msg = (id, from, text, extra = {}) => ({ type: 'message', id, from, text, mentions: [], ...extra });

test('회의 시간 판정(서울): 06:00·19:00 앞뒤', () => {
  assert.equal(inMeeting(KST(19, 0)), true); assert.equal(inMeeting(KST(5, 58)), true); assert.equal(inMeeting(KST(14, 0)), false);
});

test('봇끼리 글은 모아만 두고, 방장 글이 오면 묶어서 한 번에 넣고 답을 올림', async () => {
  const s = mk();
  s.a.feed(msg(1, '세라', '의견 A')); s.a.feed(msg(2, '지니', '의견 B'));
  await s.run(); assert.equal(s.asked.length, 0, '방장 글 전엔 안 깨움');
  s.a.feed(msg(3, '방장', '리나 생각은?')); s.a.feed(msg(4, '세라', '덧붙임'));
  await s.run();
  assert.equal(s.asked.length, 1); assert.match(s.asked[0], /세라: 의견 A[\s\S]*방장\(방장·방장\): 리나 생각은\?[\s\S]*덧붙임/);
  assert.match(s.asked[0], /정확히 "없음"/);
  assert.deepEqual(s.posts, [{ text: '좋아', replyTo: 3 }]);
});

test('"없음"이면 안 올림, 부름(@리나)이면 꼭 답하라고 함', async () => {
  const s = mk({ answer: '없음' });
  s.a.feed(msg(1, '방장', '다들 정리해')); await s.run();
  assert.equal(s.posts.length, 0);
  const b = mk({ answer: '여기 있어' });
  b.a.feed(msg(5, '세라', '@리나 확인해 줘', { mentions: ['리나'] })); await b.run();
  assert.match(b.asked[0], /너를 불렀어/); assert.deepEqual(b.posts, [{ text: '여기 있어', replyTo: 5 }]);
});

test('자기 글·격리방·남들끼리 비밀 글은 안 들음, 답 상한', async () => {
  const s = mk();
  assert.equal(s.a.feed(msg(1, '리나', '내 글')), false);
  assert.equal(s.a.feed(msg(2, '방장', 'x', { room: 'cage' })), false);
  assert.equal(s.a.feed(msg(3, '방장', 'x', { to: ['세라'] })), false);
  for (let i = 0; i < 10; i++) { s.a.feed(msg(10 + i, '방장', '질문' + i)); await s.run(); }
  assert.equal(s.posts.length, 8, '10분에 8번까지');
});

test('회의 때만: 회의 시간 밖엔 안 듣다가, 방장이 가족방에서 말하면 20분 동안 들음', async () => {
  const s = mk({ mode: 'meeting', at: KST(14, 0) });
  assert.equal(s.a.handles(), false);
  s.a.feed(msg(1, '방장', '리나 있어?')); await s.run();
  assert.equal(s.posts.length, 1); assert.equal(s.a.handles(), true);
  s.tick(21 * 60e3); assert.equal(s.a.handles(), false);
  const off = mk({ mode: 'off' }); off.a.feed(msg(1, '방장', 'x')); await off.run(); assert.equal(off.asked.length, 0);
});

test('agy converse: 켜 둔 세션 하나로 이어서, 대화 번호 저장', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'att-')));
  const w = createCliWorker({ kind: 'agy', name: '리나', exe: path.join(__dirname, 'fake-agy-stream.js'), evidence: createGitEvidence(),
    tmpDir: dir, policyDir: path.join(dir, 'local'), readMessage: () => null });
  t.after(async () => { w.closeWarm(); await rmRetry(dir); });
  const folder = path.join(dir, 'attend');
  assert.equal(w.canConverse, true);
  assert.equal(await w.converse({ folder, text: '첫 묶음' }), '1번째: 첫 묶음');
  assert.equal(await w.converse({ folder, text: '둘째 묶음' }), '2번째: 둘째 묶음');
  assert.equal(fs.readFileSync(path.join(folder, 'stream-starts.txt'), 'utf8').trim().split('\n').length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(folder, '.hanjip', 'chat-session-family.json'), 'utf8')).id, 'conv-abc123');
  assert.match(fs.readFileSync(path.join(folder, 'GEMINI.md'), 'utf8'), /가족방 대화/);
});

test('진짜 가족방 이벤트 모양(messageId)으로도 글 내용·번호가 넘어감(#52: 리나가 빈 줄만 받던 것)', async t => {
  const { createStore } = require('../hall/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-store-')); t.after(() => rmRetry(dir));
  const store = createStore(dir);
  const members = [{ id: 'm1', name: '방장', role: 'owner' }, { id: 'm2', name: '디아', role: 'member' }, { id: 'm3', name: '리나', role: 'member' }];
  const s = mk({ mode: 'always' });
  store.subscribe(ev => s.a.feed(ev));
  const m = store.addMessage(members[1], { text: '@리나 Jeni 채널 인계에서\n제일 먼저 필요한 게 뭐야?' }, members);
  await s.run();
  assert.equal(s.asked.length, 1);
  assert.match(s.asked[0], new RegExp(`#${m.id} 디아: @리나 Jeni 채널 인계에서 / 제일 먼저 필요한 게 뭐야\\?`));
  assert.equal(s.posts[0].replyTo, m.id);
});

test('참여를 시작할 때 한 번만 그 전 가족방 글을 참고로 넣고, 약속하지 말라고 안내', async () => {
  const hist = [{ id: 7, from: '세라', role: 'member', text: '어제 정한 것: 화요일 출발 편' }, { id: 9, from: '방장', role: 'owner', text: '리나 생각은?' }];
  let mode = 'meeting'; let t = KST(6, 0); const timers = []; const asked = [];
  const a = createAttend({ name: '리나', owner: '방장', mode: () => mode, now: () => t, recent: () => hist,
    timer: fn => { timers.push(fn); return { unref() {} }; }, clear: () => {},
    converse: async x => { asked.push(x); return '응'; }, post: async () => {} });
  const run = async () => { for (const f of timers.splice(0)) await f(); };
  a.feed(msg(9, '방장', '리나 생각은?')); await run();
  assert.match(asked[0], /그 전 가족방 최근 글[\s\S]*#7 세라: 어제 정한 것/);
  assert.equal((asked[0].match(/#9 /g) || []).length, 1, '새 글과 겹치는 건 한 번만');
  assert.match(asked[0], /약속하지 마/);
  a.feed(msg(10, '방장', '또 하나')); await run();
  assert.doesNotMatch(asked[1], /그 전 가족방 최근 글/, '같은 참여 중엔 다시 안 넣음');
  t = KST(14, 0); a.feed(msg(11, '세라', '회의 밖')); // 꺼짐 → 다음 참여 때 다시 넣음
  t = KST(19, 0); a.feed(msg(12, '방장', '저녁 회의')); await run();
  assert.match(asked[2], /그 전 가족방 최근 글/);
});

// Defense Factory 11-16: 계속 참여가 봇 부름 정책(부를 수 있는 봇·하루 상한)을 건너뛰던 것
test('봇이 부른 글: 부를 수 있는 봇만 깨우고, 상한이 차면 안 깨움(글은 참고로만 쌓임). 방장 글은 그대로', async () => {
  let t = KST(14, 0); const timers = [], asked = [], charged = [];
  let left = 2;
  const a = createAttend({ name: '리나', owner: '방장', mode: () => 'always', now: () => t, timer: fn => { timers.push(fn); return { unref() {} }; }, clear: () => {},
    converse: async text => { asked.push(text); return '답'; }, post: async () => {},
    botCall: from => { if (from !== '세라') return false; if (left <= 0) return false; left--; charged.push(from); return true; } });
  const run = async () => { const fns = timers.splice(0); for (const f of fns) await f(); };
  a.feed(msg(1, '지니', '@리나 이것 좀', { mentions: ['리나'] })); await run();
  assert.equal(asked.length, 0, '부를 수 없는 봇의 부름은 깨우지 않음'); assert.deepEqual(charged, []);
  a.feed(msg(2, '세라', '@리나 봐 줘', { mentions: ['리나'] })); await run();
  assert.equal(asked.length, 1); assert.match(asked[0], /#1 지니/, '앞 글은 참고로 함께 들어감'); assert.match(asked[0], /너를 불렀어/);
  a.feed(msg(3, '세라', '@리나 또', { mentions: ['리나'] })); await run();
  assert.equal(asked.length, 2); assert.deepEqual(charged, ['세라', '세라']);
  a.feed(msg(4, '세라', '@리나 세 번째', { mentions: ['리나'] })); await run();
  assert.equal(asked.length, 2, '상한이 차면 안 깨움');
  a.feed(msg(5, '세라', '비밀 글', { to: ['리나'] })); await run();
  assert.equal(asked.length, 2, '귓속말 부름도 같은 규칙');
  a.feed(msg(6, '방장', '리나 어때?')); await run();
  assert.equal(asked.length, 3, '방장 글은 상한과 상관없이'); assert.doesNotMatch(asked[2], /너를 불렀어/);
  const b = createAttend({ name: '리나', owner: '방장', mode: () => 'always', now: () => t, timer: fn => { timers.push(fn); return { unref() {} }; }, clear: () => {},
    converse: async text => { asked.push(text); return '답'; }, post: async () => {}, botCall: () => { throw new Error('고장'); } });
  b.feed(msg(7, '세라', '@리나', { mentions: ['리나'] })); await run();
  assert.equal(asked.length, 3, '정책 확인이 고장 나면 깨우지 않는 쪽으로');
});
