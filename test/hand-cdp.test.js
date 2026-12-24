'use strict';
// 멤버 브라우저의 주인 가리기(12-22): 번호는 브라우저가 고르고, 남긴 표시의 고유 이름까지 맞을 때만 붙는다
const test = require('node:test'), assert = require('node:assert/strict');
const { createCdp } = require('../plugins/hand/cdp');
function pc() { const on = new Map(); return { on, fetchFn: async u => { const x = new URL(u), id = on.get(Number(x.port)); if (!id) throw new Error('closed'); return { ok: true, json: async () => (x.pathname === '/json/version' ? { webSocketDebuggerUrl: `ws://127.0.0.1:${x.port}/devtools/browser/${id}` } : [{ type: 'page', id: 'tab-of-' + id }]) }; } }; }
test('멤버 브라우저: 옛 표시가 남의 브라우저와 번호만 같으면 안 붙고, 새로 켜서 그것만 쓴다 · 이미 켜진 우리 것은 다시 안 켬', async () => {
  const w = pc(); w.on.set(40001, 'home'); let file = '40001\n/devtools/browser/old', ran = 0;
  const c = createCdp({ exe: '/x', profileDir: '/p', fetchFn: w.fetchFn, WS: class {}, waitMs: 1, readFile: () => file, dropMark: () => { file = ''; }, spawnFn: (e, a) => { assert.ok(a.includes('--remote-debugging-port=0')); assert.ok(a.includes('--remote-debugging-address=127.0.0.1')); ran++; w.on.set(40002, 'mine'); file = '40002\n/devtools/browser/mine'; return {}; } });
  assert.equal(await c.up(), false); assert.deepEqual(await c.list(), [], '우리 집 브라우저의 탭을 못 본다');
  await c.start(); assert.equal(await c.up(), true); assert.deepEqual((await c.list()).map(t => t.id), ['tab-of-mine']); await c.start(); assert.equal(ran, 1);
});
test('멤버 브라우저: 표시가 끝내 안 생기면 붙지 않고 알린다', async () => {
  const c = createCdp({ exe: '/x', profileDir: '/p', fetchFn: pc().fetchFn, WS: class {}, tries: 2, waitMs: 1, readFile: () => { throw new Error('없음'); }, dropMark: () => {}, spawnFn: () => ({}) });
  await assert.rejects(() => c.start(), /HAND_START/);
});
