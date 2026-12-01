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
