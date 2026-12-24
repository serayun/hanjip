'use strict';
// 부른 멤버에게 건네는 최근 글(shared/recent.js): 바로 앞 글은 끝까지, 잘렸으면 잘렸다고 — 검토하러 온 멤버가 뒷부분을 못 보던 것(12-24)
const { test } = require('node:test'); const assert = require('node:assert');
const { pickRecent, CUT } = require('../shared/recent');
const M = (id, n) => ({ id, from: 'a', role: 'bot', text: `${id}:` + 'x'.repeat(n) + 'END' });

test('바로 앞 글은 500자를 넘어도 끝까지, 오래된 글은 짧게 자르고 표시한다', () => {
  const r = pickRecent([M(5, 3000), M(4, 1200), M(3, 1200), M(2, 1200), M(1, 10)]);
  assert.deepEqual(r.map(m => m.id), [1, 2, 3, 4, 5]);
  assert.ok(r[4].text.endsWith('END')); assert.ok(r[3].text.endsWith('END')); assert.ok(r[1].text.endsWith(CUT));
  assert.ok(r[1].text.length < 520); assert.equal(r[0].text, M(1, 10).text);
});
test('아주 긴 앞 글도 상한에서 자르고 표시하며, 글 수·글자 수 상한을 지킨다', () => {
  const long = pickRecent([M(9, 50000)]); assert.ok(long[0].text.endsWith(CUT)); assert.ok(long[0].text.length < 6100);
  assert.equal(pickRecent(Array.from({ length: 30 }, (_, i) => M(30 - i, 5))).length, 10);
  assert.equal(pickRecent(Array.from({ length: 10 }, (_, i) => M(10 - i, 900)), { chars: 2000 }).length, 4);
  assert.deepEqual(pickRecent([]), []);
});
test('이모지 가운데를 자르지 않는다', () => { const r = pickRecent([{ text: '🐸'.repeat(7000) }]); assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(r[0].text)); });
