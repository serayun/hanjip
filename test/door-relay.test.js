'use strict';
// 한집 방 부름을 앱 식구(Antigravity)에게 전달("mcp연결은 괜찮다며 프로젝트방 연결은 왜 안되지"):
// 받은 글 번호에만 그 방으로 답할 수 있고, 나머지 send_message는 그대로 가족방.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createDoor } = require('../door');
const { createStore } = require('../hall/store');
const { createTools } = require('../hall/tools');

const K = c => c.repeat(64);
const MEMBERS = [{ id: 'o', name: '방장', role: 'owner', key: K('a') }, { id: 'r', name: '리나', role: 'bot', key: K('b') }, { id: 's', name: '세라', role: 'bot', key: K('c') }];

function setup(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-relay-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data'));
  const members = () => MEMBERS.map(({ key, ...m }) => m);
  const replies = [];
  const door = createDoor({ hallDir: d, store, tools: createTools(store, members), uiFile: path.join(d, 'x.html'),
    roomReply: async (m, r) => { replies.push({ from: m.name, ...r }); return '세라_시네마틱_스튜디오'; } });
  const lina = members().find(m => m.name === '리나'), sera = members().find(m => m.name === '세라');
  return { door, store, replies, lina, sera };
}

test('전달된 글은 wait_for_messages·check_in에 보이고, 그 번호에 답하면 한집 방으로', async t => {
  const { door, replies, lina, store } = setup(t);
  door.relay('리나', { id: 1000000300, room: '세라_시네마틱_스튜디오', from: '방장', text: '@리나 카운슬 3턴' });
  const got = await door.callTool(lina, 'wait_for_messages', { timeout_seconds: 0 });
  assert.match(got, /#1000000300 \[세라_시네마틱_스튜디오\] 방장: @리나 카운슬 3턴/);
  assert.match(got, /reply_to=그 글 번호/);
  const again = await door.callTool(lina, 'wait_for_messages', { timeout_seconds: 0 });
  assert.doesNotMatch(String(again), /1000000300/, '한 번만 전달');
  const r = await door.callTool(lina, 'send_message', { text: '3턴 답', reply_to: 1000000300 });
  assert.match(r, /한집 방 \[세라_시네마틱_스튜디오\]의 #1000000300에 답장/);
  assert.deepEqual(replies, [{ from: '리나', text: '3턴 답', reply_to: 1000000300 }]);
  assert.equal(store.recent(lina, 10).length, 0, '가족방에는 안 올라감');
  door.relay('리나', { id: 1000000301, room: 'r', from: '방장', text: 'hi' });
  assert.match(await door.callTool(lina, 'check_in', {}), /#1000000301/);
});

test('받지 않은 번호·다른 식구는 한집 방에 못 씀(가족방 길로 감)', async t => {
  const { door, replies, lina, sera } = setup(t);
  door.relay('리나', { id: 1000000400, room: 'r', from: '방장', text: 'x' });
  await door.callTool(sera, 'send_message', { text: '끼어들기', reply_to: 1000000400 }).catch(() => {});
  await door.callTool(lina, 'send_message', { text: '다른 방', reply_to: 1000000999 }).catch(() => {});
  assert.equal(replies.length, 0);
});

test('비상정지 중엔 전달 글을 꺼내 주지 않고 답도 못 씀, 풀리면 그대로 전달(교차 검토)', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-relay-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data')); const members = () => MEMBERS.map(({ key, ...m }) => m);
  let stop = true; const replies = [];
  const door = createDoor({ hallDir: d, store, tools: createTools(store, members), uiFile: path.join(d, 'x.html'), relayStopped: () => stop, roomReply: async (m, r) => { replies.push(r); return 'r'; } });
  const lina = members().find(m => m.name === '리나');
  door.relay('리나', { id: 1000000500, room: 'r', from: '방장', text: '일' });
  assert.doesNotMatch(String(await door.callTool(lina, 'wait_for_messages', { timeout_seconds: 0 })), /1000000500/);
  assert.doesNotMatch(String(await door.callTool(lina, 'check_in', {})), /1000000500/);
  await assert.rejects(door.callTool(lina, 'send_message', { text: '답', reply_to: 1000000500 }), /비상정지/);
  stop = false;
  assert.match(await door.callTool(lina, 'wait_for_messages', { timeout_seconds: 0 }), /#1000000500/);
  await door.callTool(lina, 'send_message', { text: '답', reply_to: 1000000500 }); assert.equal(replies.length, 1);
});
