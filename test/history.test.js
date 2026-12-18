'use strict';
// 지난 글 더 보기 · 지난 대화 찾기: 가족방은 before로 거슬러, 다른 방은 파일에서.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createSeratalkChannel } = require('../channels/seratalk');
const { createLocalChannel } = require('../channels/local');
const { createFakeSeratalk } = require('./fake-seratalk');

const members = [{ name: '방장', role: 'owner', key: 'k-owner' }, { name: '디아', role: 'bot', key: 'k-dia' }];
const keyFor = n => members.find(m => m.name === n)?.key;

test('가족방: older(before)는 그 글보다 앞의 글만, 오래된 것부터, 최대 200개', async t => {
  const st = createFakeSeratalk(members); const url = await st.listen(); t.after(st.close);
  for (let i = 1; i <= 250; i++) st.add(i % 2 ? '방장' : '디아', `글 ${i}`);
  const ch = createSeratalkChannel({ url, keyFor, ownerKey: () => 'k-owner', owner: '방장', workers: ['디아'] });
  const a = await ch.older(101, 30);
  assert.equal(a.length, 30); assert.equal(a[0].id, 71); assert.equal(a.at(-1).id, 100);
  assert.ok(a.every((m, i) => i === 0 || m.id > a[i - 1].id), '오래된 것부터');
  assert.equal((await ch.older(251, 999)).length, 200, '200개까지');
  assert.deepEqual((await ch.older(1, 50)), [], '첫 글 앞엔 없음');
  assert.deepEqual((await ch.older('x', 50)), [], '이상한 번호는 빈 목록');
  ch.stop();
});

test('다른 방: older(room, before)는 그 방 글에서만, 앞의 글만', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-hist-'));
  try {
    const rooms = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'w') });
    const r1 = rooms.create({ name: '하나' }), r2 = rooms.create({ name: '둘' });
    const ids = []; for (let i = 0; i < 90; i++) ids.push(rooms.say(r1.id, `하나 ${i}`).id);
    rooms.say(r2.id, '둘의 글');
    const old = rooms.older(r1.id, ids[80], 50);
    assert.equal(old.length, 50); assert.equal(old.at(-1).id, ids[79]); assert.equal(old[0].id, ids[30]);
    assert.ok(old.every(m => /^하나 /.test(m.text)), '다른 방 글은 안 섞임');
    assert.deepEqual(rooms.older(r1.id, 'x'), []);
    assert.equal(rooms.older(r1.id, ids[0]).length, 0);
  } finally { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});
