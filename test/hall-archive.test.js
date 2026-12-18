'use strict';
// Defense Factory 11-16 남은 지적: 가족방 글 파일·메모리가 끝없이 커지던 것 → 오래된 글은 보관 파일로(지우지 않음)
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createStore } = require('../hall/store');
const { createTools } = require('../hall/tools');

const ALL = [{ id: 'o', name: '방장', role: 'owner' }, { id: 'd', name: '디아', role: 'bot' }, { id: 's', name: '세라', role: 'bot' }];
const [yun, dia, sera] = ALL;
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-arch-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return d; };
const lines = f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const archived = d => { const dir = path.join(d, 'archive'); return fs.existsSync(dir) ? fs.readdirSync(dir).flatMap(f => lines(path.join(dir, f))) : []; };

test('보관: 여유분을 넘으면 오래된 글이 보관 파일로 가고, 최근 글만 파일·메모리에 남음. 하나도 잃지 않음', t => {
  const d = tmp(t);
  const store = createStore(d, { keep: { msgs: 20, slack: 5 } });
  for (let i = 1; i <= 25; i++) store.addMessage(yun, { text: `글 ${i}` }, ALL);
  assert.equal(store.archiveInfo().live, 25, '여유분까지는 그대로');
  assert.equal(archived(d).length, 0);
  store.addMessage(yun, { text: '글 26' }, ALL);
  assert.equal(store.archiveInfo().live, 20);
  assert.deepEqual(lines(path.join(d, 'messages.jsonl')).map(m => m.id), Array.from({ length: 20 }, (_, i) => i + 7));
  assert.deepEqual(archived(d).map(m => m.id), [1, 2, 3, 4, 5, 6]);
  assert.match(fs.readdirSync(path.join(d, 'archive'))[0], /^messages-\d{4}-\d{2}\.jsonl$/);
  // 파일과 보관을 합치면 처음부터 끝까지 빠짐없이
  const ids = [...archived(d), ...lines(path.join(d, 'messages.jsonl'))].map(m => m.id).sort((a, b) => a - b);
  assert.deepEqual(ids, Array.from({ length: 26 }, (_, i) => i + 1));
});

test('보관: 다시 켜도 글 번호가 이어지고, 옛 글은 read_messages(before)로 넘겨 볼 수 있음', async t => {
  const d = tmp(t);
  let store = createStore(d, { keep: { msgs: 5, slack: 2 } });
  for (let i = 1; i <= 30; i++) store.addMessage(i % 2 ? yun : dia, { text: `글 ${i}` }, ALL);
  store = createStore(d, { keep: { msgs: 5, slack: 2 } });
  assert.ok(store.archiveInfo().live <= 7);
  const m = store.addMessage(yun, { text: '다시 켠 뒤' }, ALL);
  assert.equal(m.id, 31, '번호가 되돌아가지 않음');
  // 메모리에 없는 옛 글도 순서대로
  assert.deepEqual(store.recent(sera, 4, 6).map(x => x.id), [2, 3, 4, 5]);
  assert.deepEqual(store.recent(sera, 10, 12).map(x => x.id), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const all = store.recent(sera, 200);
  assert.deepEqual(all.map(x => x.id), Array.from({ length: 31 }, (_, i) => i + 1), '보관 + 최근이 겹치거나 빠지지 않음');
  // 도구로도
  const tools = createTools(store, () => ALL);
  assert.match(await tools.call(sera, 'read_messages', { limit: 2, before: 4 }), /#2 [\s\S]*#3 /);
  // 1.8 after(since_id): 그 뒤만, 오래된 것부터 — 보관으로 간 글도 빠짐없이
  assert.deepEqual(store.recent(sera, 3, undefined, { after: 2 }).map(x => x.id), [3, 4, 5]);
  assert.deepEqual(store.recent(sera, 5, undefined, { after: 28 }).map(x => x.id), [29, 30, 31]);
  assert.match(await tools.call(sera, 'read_messages', { limit: 2, after: 29 }), /#30 [\s\S]*#31 /);
});

test('보관: 비공개 글은 보관 뒤에도 받는 사람만 봄', t => {
  const d = tmp(t);
  const store = createStore(d, { keep: { msgs: 3, slack: 1 } });
  store.addMessage(yun, { text: '디아에게만', to: ['디아'] }, ALL);
  for (let i = 0; i < 6; i++) store.addMessage(yun, { text: `공개 ${i}` }, ALL);
  assert.ok(archived(d).some(m => m.text === '디아에게만'));
  assert.ok(store.recent(dia, 200).some(m => m.text === '디아에게만'));
  assert.ok(!store.recent(sera, 200).some(m => m.text === '디아에게만'));
});

test('보관: 고정한 글·끝나지 않은 할 일에 묶인 글은 오래돼도 남음', t => {
  const d = tmp(t);
  const store = createStore(d, { keep: { msgs: 3, slack: 1 } });
  const pinned = store.addMessage(yun, { text: '고정할 글' }, ALL);
  const linked = store.addMessage(yun, { text: '할 일 근거' }, ALL);
  store.pin(yun, pinned.id, true);
  store.addTask(yun, { title: '일', message_id: linked.id }, ALL);
  for (let i = 0; i < 8; i++) store.addMessage(yun, { text: `글 ${i}` }, ALL);
  const live = lines(path.join(d, 'messages.jsonl')).map(m => m.id);
  assert.ok(live.includes(pinned.id) && live.includes(linked.id));
  assert.ok(!archived(d).some(m => m.id === pinned.id || m.id === linked.id));
  assert.deepEqual(live, [...live].sort((a, b) => a - b), '남은 글은 번호 순서 그대로');
});

test('보관: 크기로도 정리(큰 글이 쌓이면), 가장 새 글은 늘 남음', t => {
  const d = tmp(t);
  const store = createStore(d, { keep: { msgs: 1000, slack: 1000, bytes: 30000, slackBytes: 10000 } });
  const big = '가'.repeat(3000);   // 약 9KB
  for (let i = 0; i < 6; i++) store.addMessage(yun, { text: big }, ALL);
  assert.ok(store.archiveInfo().live < 6 && store.archiveInfo().live >= 1);
  assert.ok(fs.statSync(path.join(d, 'messages.jsonl')).size <= 40000);
  assert.equal(archived(d).length + store.archiveInfo().live, 6);
});

test('보관: 정리 도중 꺼져 같은 글이 보관에 두 번 들어가도 한 번만 보임', t => {
  const d = tmp(t);
  const store = createStore(d, { keep: { msgs: 3, slack: 1 } });
  for (let i = 1; i <= 6; i++) store.addMessage(yun, { text: `글 ${i}` }, ALL);
  const dir = path.join(d, 'archive'), f = path.join(dir, fs.readdirSync(dir)[0]);
  fs.appendFileSync(f, fs.readFileSync(f, 'utf8'));   // 같은 줄이 한 번 더
  const got = store.recent(sera, 200).map(m => m.id);
  assert.deepEqual(got, [1, 2, 3, 4, 5, 6]);
});

test('보관: 방장 부름 읽음 목록은 남은 글 것만(끝없이 길어지지 않게)', t => {
  const d = tmp(t);
  const store = createStore(d, { keep: { msgs: 3, slack: 1 } });
  const ids = []; for (let i = 0; i < 4; i++) ids.push(store.addMessage(dia, { text: `@방장 봐 줘 ${i}` }, ALL).id);
  store.markMentionsRead(yun, ids);
  assert.equal(store.state.mentionReads.o.length, 4);
  for (let i = 0; i < 4; i++) store.addMessage(dia, { text: `글 ${i}` }, ALL);
  assert.ok(store.state.mentionReads.o.length < 4);
});
