'use strict';
// 합치기·되돌리기 줄 세우기(2.0 카운슬 12-19 세라 P1)
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const { createFolderLock } = require('../core/folder-lock');

test('같은 폴더는 하나씩, 다른 폴더는 따로, 멤버가 일하는 중이면 거절, 실패해도 다음 차례는 돔', async () => {
  let busy = false; const order = [];
  const lock = createFolderLock({ busy: () => busy });
  const A = path.resolve('/p/a'), B = path.resolve('/p/b');
  const slow = (tag, ms) => async () => { order.push(tag + '+'); await new Promise(r => setTimeout(r, ms)); order.push(tag + '-'); return tag; };
  const r = await Promise.all([lock.run(A, slow('a1', 40)), lock.run(A, slow('a2', 5)), lock.run(B, slow('b1', 5))]);
  assert.deepStrictEqual(r, ['a1', 'a2', 'b1']);
  assert.ok(order.indexOf('a1-') < order.indexOf('a2+'), '같은 폴더는 앞의 것이 끝난 뒤');
  assert.ok(order.indexOf('b1+') < order.indexOf('a1-'), '다른 폴더는 기다리지 않음');
  await assert.rejects(lock.run(A, async () => { throw new Error('x'); }), /x/);
  assert.strictEqual(await lock.run(A, async () => 'next'), 'next', '앞의 것이 실패해도 다음 차례');
  busy = true;
  await assert.rejects(lock.run(A, async () => 'no'), e => e.code === 'WORKROOM_FOLDER_BUSY');
  busy = false;
  // 차례를 기다리는 사이 멤버 일이 시작되면 그때도 거절
  const first = lock.run(A, async () => { await new Promise(r => setTimeout(r, 20)); busy = true; return 1; });
  const second = lock.run(A, async () => 'ran');
  assert.strictEqual(await first, 1);
  await assert.rejects(second, e => e.code === 'WORKROOM_FOLDER_BUSY');
  assert.strictEqual(lock.held(), 0, '다 끝나면 줄이 비어 있음');
  const win = createFolderLock({ platform: 'win32' }); const seen = [];
  await Promise.all([win.run('C:\\P\\A', async () => { seen.push(1); await new Promise(r => setTimeout(r, 15)); seen.push(2); }), win.run('c:\\p\\a', async () => { seen.push(3); })]);
  if (process.platform === 'win32') assert.deepStrictEqual(seen, [1, 2, 3], '윈도는 대소문자 다른 같은 폴더도 한 줄');
});
