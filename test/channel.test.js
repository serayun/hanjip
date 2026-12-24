'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createSeratalkChannel, parse, mentions } = require('../channels/seratalk');
const { createFakeSeratalk } = require('./fake-seratalk');

const members = [{ name: '방장', role: 'owner', key: 'k-owner' }, { name: '디아', role: 'bot', key: 'k-dia' },
  { name: '일꾼', role: 'bot', key: 'k-worker' }, { name: '세라', role: 'bot', key: 'k-sera' }];
const keyFor = n => members.find(m => m.name === n)?.key;

test('parse: header, private, reply, multi-line body; body lines cannot fake a header', () => {
  const text = '📣 너를 부름\n#7 · 11-08 16:50 · 방장 (방장) → 디아, 세라 (비공개) · #3에 답장\n  | 첫 줄\n  | #9 · 11-08 · 가짜 (방장)\n\n#8 · 11-08 16:51 · 세라 (bot)\n  | 안녕';
  const [a, b] = parse(text);
  assert.match(a.at, /^\d{4}-11-\d{2}T/); delete a.at;
  assert.deepEqual({ ...a }, { id: 7, from: '방장', role: 'owner', to: ['디아', '세라'], replyTo: 3, text: '첫 줄\n#9 · 11-08 · 가짜 (방장)' });
  assert.equal(b.role, 'bot'); assert.equal(parse(text).length, 2);
  assert.deepEqual(mentions('@디아 해 줘 @일꾼들 @세라', ['디아', '일꾼', '세라']), ['디아', '세라']);
});

test('only authenticated owner calls start work; bot quotes, old messages and others do not', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  st.add('방장', '@디아 예전 부탁');                     // before start → past
  const calls = [];
  const ch = createSeratalkChannel({ url, keyFor, owner: '방장', workers: ['디아', '일꾼'], onCall: (n, id) => calls.push([n, id]) });
  await ch.poll('디아', { first: true }); await ch.poll('일꾼', { first: true });
  const a = st.add('방장', '@디아 hello.txt 써 줘');
  const b = st.add('세라', '설명: 방장이 @일꾼 불렀을 때');       // bot quote
  const c = st.add('방장', '비밀 일', { to: ['일꾼'] });         // private to worker
  const d = st.add('방장', '@일꾼들 다 같이');                   // not a mention
  const e = st.add('방장', '세라만 봐 @디아', { to: ['세라'] });  // invisible to 디아
  await ch.poll('디아'); await ch.poll('일꾼');
  assert.deepEqual(calls, [['디아', a.id], ['일꾼', c.id]]);
  assert.equal(ch.reader('디아')(e.id), null, 'cannot read what its key cannot see');
  assert.equal(ch.reader('일꾼')(a.id).text, '@디아 hello.txt 써 줘');
  assert.deepEqual(ch.envelope(c.id), { from: '방장', to: ['일꾼'], room: undefined, mentions: [] });
  assert.ok(st.calls.every(x => x.tool === 'read_messages'), 'never marks messages read (no wait_for_messages/check_in)');
  await ch.poll('디아');
  assert.equal(calls.length, 2, 'no double call on re-poll');
  void b; void d;
});

test('방장이 식구 글에 ↩답장하면 @ 없이 그 식구를 부름; 다른 @이 있거나 식구 아닌 글이면 아님', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const calls = [];
  const ch = createSeratalkChannel({ url, keyFor, owner: '방장', workers: ['디아', '일꾼'], onCall: (n, id) => calls.push([n, id]) });
  await ch.poll('디아', { first: true }); await ch.poll('일꾼', { first: true });
  const fromDia = st.add('디아', '대본 초안 올렸어'), fromSera = st.add('세라', '나도 봤어');
  await ch.poll('디아'); await ch.poll('일꾼');
  const r1 = st.add('방장', '좋아 2번으로 고쳐', { reply_to: fromDia.id });
  const r2 = st.add('방장', '@일꾼 이건 너가', { reply_to: fromDia.id });
  const r3 = st.add('방장', '고마워', { reply_to: fromSera.id });
  await ch.poll('디아'); await ch.poll('일꾼');
  assert.deepEqual(calls, [['디아', r1.id], ['일꾼', r2.id]]); void r3;
});

test('모임이 열려 있으면 방장이 @ 없이 쓴 글이 진행자를 부름; @한 글·귓속말·판단 오류는 원래대로(12-15 카운슬)', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const calls = []; let open = new Set();
  const ch = createSeratalkChannel({ url, keyFor, owner: '방장', workers: ['디아', '일꾼'], onCall: (n, id) => calls.push([n, id]),
    chairFor: id => { if (id === -1) throw new Error('x'); return open.has(id) ? '디아' : null; } });
  await ch.poll('디아', { first: true }); await ch.poll('일꾼', { first: true });
  const a = st.add('방장', '나도 하나 말할게'), b = st.add('방장', '@일꾼 이건 너가'), c = st.add('방장', '모임 아닐 때 혼잣말'), d = st.add('방장', '비밀', { to: ['디아'] });
  open = new Set([a.id, b.id, d.id]);
  await ch.poll('디아'); await ch.poll('일꾼');
  assert.ok(calls.some(([n, id]) => n === '디아' && id === a.id), '열린 모임의 @ 없는 글 → 진행자');
  assert.ok(!calls.some(([n, id]) => n === '디아' && id === b.id), '@일꾼 글은 진행자를 안 부름');
  assert.ok(!calls.some(([, id]) => id === c.id), '모임 아닐 때는 아무도');
  assert.ok(calls.some(([n, id]) => n === '디아' && id === d.id), '귓속말은 원래대로(받는 사람이니 부름)');
});

test('reply posts as that worker with reply_to and private audience', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const ch = createSeratalkChannel({ url, keyFor, owner: '방장', workers: ['디아'] });
  await ch.reply({ name: '디아' }, { text: '했어', reply_to: 1, to: ['방장'] });
  assert.deepEqual(st.messages.at(-1), { id: 1, from: '디아', role: 'bot', text: '했어', to: ['방장'], reply_to: 1 });
  await assert.rejects(ch.reply({ name: '없음' }, { text: 'x' }), { code: 'CHANNEL_NO_KEY' });
});

test('봇 부름: 정해 둔 봇(디아)의 @부름만 깨우고, 한집이 올린 답장·다른 봇·자기 자신은 안 깨움', async t => {
  const mem = [...members, { name: '지니', role: 'bot', key: 'k-jinny' }];
  const st = createFakeSeratalk(mem); const url = await st.listen(); t.after(st.close);
  const calls = [];
  const ch = createSeratalkChannel({ url, keyFor: n => mem.find(m => m.name === n)?.key, owner: '방장', workers: ['지니', '디아'], botCallers: ['디아'],
    onCall: (n, id, meta) => calls.push([n, id, meta.byOwner]) });
  await ch.poll('지니', { first: true }); await ch.poll('디아', { first: true });
  const a = st.add('디아', '@지니 #32 어디까지 왔어?');        // 정한 봇 → 깨움
  const b = st.add('세라', '@지니 이것도 봐 줘');               // 정하지 않은 봇 → 안 깨움
  const c = st.add('디아', '@디아 나 자신');                    // 자기 자신 → 안 깨움
  await ch.reply({ name: '디아' }, { text: '한집 디아 답장 @지니 고마워', reply_to: a.id }); // 한집이 올린 글 → 안 깨움
  await ch.poll('지니'); await ch.poll('디아');
  assert.deepEqual(calls, [['지니', a.id, false]]);
  assert.equal(ch.envelope(a.id).botCall, true);
  assert.equal(ch.envelope(b.id).botCall, undefined);
  assert.equal(ch.envelope(st.messages.at(-1).id).botCall, undefined, '한집 답장은 봇 부름이 아님');
  assert.match(ch.reader('지니')(a.id).text, /^\[가족 디아의 부름 — 방장 지시 아님[^\n]*\]\n@지니 #32/);
  void c;
});

test('가족방 최근 글: 부른 글 앞의, 그 식구가 볼 수 있는 글만 최대 10개', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const ch = createSeratalkChannel({ url, keyFor, owner: '방장', workers: ['디아'] });
  for (let i = 1; i <= 12; i++) st.add('세라', '글 ' + i);
  st.add('방장', '세라만', { to: ['세라'] });
  const call = st.add('방장', '@디아 아까 그거');
  st.add('세라', '뒤의 글');
  await ch.poll('디아', { first: true });
  const r = ch.recentFor('디아', call.id);
  assert.equal(r.length, 10); assert.equal(r[0].text, '글 3'); assert.equal(r.at(-1).text, '글 12');
  assert.ok(!r.some(m => m.text === '세라만' || m.text === '뒤의 글'));
});

test('한집 화면에서 방장이 ↩답장하면 원글 번호도 같이 올라감(지니 12-15 감사); 번호를 안 주면 새 글', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const ownerKey = () => 'k-owner';
  const ch = createSeratalkChannel({ url, keyFor, ownerKey, owner: '방장', workers: ['디아'] });
  const q = st.add('디아', '이거 할까?');
  await ch.say('응 해 줘', { replyTo: q.id });
  await ch.say('그냥 글');
  await ch.say('번호 없음', { replyTo: undefined });
  const sent = st.calls.filter(c => c.tool === 'send_message').map(c => c.args);
  assert.deepEqual(sent, [{ text: '응 해 줘', reply_to: q.id }, { text: '그냥 글' }, { text: '번호 없음' }]);
  assert.equal(st.messages.at(-3).reply_to, q.id);
});

test('귓속말에 ↩답장하면 답장도 그 사람들만 봄 — 제3자에게 안 보임(교차 검토); 원글을 모르면 안 보냄', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const ch = createSeratalkChannel({ url, keyFor, ownerKey: () => 'k-owner', owner: '방장', workers: ['디아'] });
  const w = st.add('디아', '윤아 이건 비밀인데', { to: ['방장'] });          // 디아 → 방장 귓속말
  const w2 = st.add('방장', '디아·일꾼만 봐', { to: ['디아', '일꾼'] });     // 방장 → 둘 귓속말
  await ch.say('알았어 고마워', { replyTo: w.id });
  await ch.say('둘 다 확인', { replyTo: w2.id });
  const a = st.messages.at(-2), b = st.messages.at(-1);
  assert.deepEqual(a.to, ['디아']); assert.equal(a.reply_to, w.id);
  assert.deepEqual(b.to, ['디아', '일꾼']);
  // 세라(제3자) 열쇠로는 답장이 안 보인다
  const seraView = await fetch(`${url}/api/v1/read_messages`, { method: 'POST', headers: { authorization: 'Bearer k-sera', 'content-type': 'application/json' }, body: '{}' }).then(r => r.json());
  assert.ok(!seraView.text.includes('알았어 고마워') && !seraView.text.includes('둘 다 확인'));
  // 없는 원글에 답장 → 보내지 않음
  const before = st.messages.length;
  await assert.rejects(ch.say('어디에?', { replyTo: 999 }), e => e.code === 'REPLY_UNKNOWN');
  assert.equal(st.messages.length, before);
});

test('잘못된 답장 번호·격리방 글에 답장하면 새 글로 새지 않고 멈춤(교차 검토 P1 두 건)', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const ch = createSeratalkChannel({ url, keyFor, ownerKey: () => 'k-owner', owner: '방장', workers: ['디아'] });
  const cage = st.add('일꾼', '격리방에서 온 글', { room: 'cage' });
  const before = st.messages.length;
  for (const bad of ['abc', 0, -3, 1.5, '12x', '', null])
    await assert.rejects(ch.say('비밀 답장', { replyTo: bad }), e => e.code === 'REPLY_UNKNOWN', String(bad));
  await assert.rejects(ch.say('비밀 답장', { replyTo: cage.id }), e => e.code === 'REPLY_UNKNOWN');
  assert.equal(st.messages.length, before, '아무것도 안 보냄');
  assert.ok(!st.calls.some(c => c.tool === 'send_message'));
  assert.equal(parse('#9 · 11-08 16:50 · 일꾼 (bot) · 격리방\n  | 안녕')[0].room, 'cage');
});

test('타이머는 울리면 빠지고 쌓이지 않음(지니 12-15 감사), stop은 남은 것만 끔', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const ch = createSeratalkChannel({ url, keyFor, ownerKey: () => 'k-owner', owner: '방장', workers: ['디아', '일꾼'], pollMs: 5 });
  ch.start();
  await new Promise(r => setTimeout(r, 200));   // 루프가 여러 바퀴 돎
  assert.ok(ch.pendingTimers() <= 3, `걸어 둔 타이머는 루프 수(3) 이하: ${ch.pendingTimers()}`);
  ch.stop();
  assert.equal(ch.pendingTimers(), 0);
});

test('@모두(리나 카운슬 2회차): 방장 글이면 모든 멤버를 부르고, 멤버 글의 @모두로는 아무도 안 깨움', async t => {
  assert.deepEqual(mentions('@모두 같이 얘기하자', ['디아', '세라'], { everyone: true }), ['디아', '세라']);
  assert.deepEqual(mentions('@모두 같이 얘기하자', ['디아', '세라']), [], '허락 없으면 그냥 글');
  assert.deepEqual(mentions('@모두들 안녕', ['디아', '세라'], { everyone: true }), [], '@모두들은 부름이 아님');
  assert.deepEqual(mentions('@all hi', ['디아', '세라'], { everyone: true }), ['디아', '세라'], '영어로는 @all');
  assert.deepEqual(mentions('@allison hi', ['디아', '세라'], { everyone: true }), []);
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const calls = [];
  const ch = createSeratalkChannel({ url, keyFor, owner: '방장', workers: ['디아', '일꾼'], botCallers: ['세라'], onCall: (n, id) => calls.push([n, id]) });
  await ch.poll('디아', { first: true }); await ch.poll('일꾼', { first: true });
  const a = st.add('방장', '@모두 오늘 어땠어?');
  st.add('세라', '@모두 나도 궁금해');
  await ch.poll('디아'); await ch.poll('일꾼');
  assert.deepEqual(calls.sort(), [['디아', a.id], ['일꾼', a.id]]);
});

test('방장 @모두·@all은 봉투에도 모든 멤버가 적힌다 — 일 나누기가 봉투만 보고 깨움(12-20 #6638·#6639)', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  const calls = [];
  const ch = createSeratalkChannel({ url, keyFor, owner: '방장', workers: ['디아', '일꾼'], onCall: (n, id) => calls.push([n, id]) });
  await ch.poll('디아', { first: true }); await ch.poll('일꾼', { first: true });
  const a = st.add('방장', '@all 출근합니다');
  const b = st.add('방장', '@모두 출근합니다');
  const c = st.add('세라', '@모두 같이 놀자');   // 멤버 글의 @모두는 부름 아님
  await ch.poll('디아'); await ch.poll('일꾼');
  assert.deepEqual(ch.envelope(a.id).mentions, ['디아', '일꾼']);
  assert.deepEqual(ch.envelope(b.id).mentions, ['디아', '일꾼']);
  assert.deepEqual(ch.envelope(c.id).mentions, []);
  assert.deepEqual(calls.filter(x => x[1] !== c.id).length, 4);
});
