'use strict';
// 정리 그림(트리·마인드맵, 12-16): 멤버는 ```hanjip-map 자료만, 그림은 한집이. 글은 무해하게, @는 조용하게, 크기는 상한 안에서.
const test = require('node:test'), assert = require('node:assert/strict');
const M = require('../plugins/map/map');

const block = o => '정리했어.\n```hanjip-map\n' + JSON.stringify(o) + '\n```\n끝.';

test('자료를 찾아 정해진 모양으로만 남김: 가운데·가지·잎, 보기·색 이름은 아는 것만', () => {
  const r = M.find(block({ title: '오늘', center: '한집', view: 'tree', branches: [
    { name: '한 일', tone: 'done', items: ['카드', { name: '시험', note: '4개씩' }, { nope: 1 }, ''] },
    { name: '', items: ['이름 없는 가지는 버림'] }, { name: '할 일', tone: 'rainbow', note: '저녁' }] }));
  assert.equal(r.ok, true);
  assert.equal(r.spec.view, 'tree');
  assert.deepEqual(r.spec.branches.map(b => [b.name, b.tone, b.items.length]), [['한 일', 'done', 2], ['할 일', 'plain', 0]]);
  assert.equal(r.spec.branches[0].items[1].note, '4개씩');
  assert.equal(M.find(block({ center: 'x', branches: [{ name: 'a' }], view: 'galaxy' })).spec.view, 'mind');
});

test('못 쓰는 자료는 이유와 함께 거절, 블록이 없으면 null', () => {
  assert.equal(M.find('그냥 글'), null);
  assert.deepEqual(M.find('```hanjip-map\n{ 깨진\n```'), { ok: false, why: 'json' });
  assert.deepEqual(M.find(block({ branches: [{ name: 'a' }] })), { ok: false, why: 'center' });
  assert.deepEqual(M.find(block({ center: 'c', branches: [] })), { ok: false, why: 'branches' });
  assert.deepEqual(M.find('```hanjip-map\n' + ' '.repeat(M.LIMIT.raw + 1) + '\n```'), { ok: false, why: 'big' });
});

test('상한: 가지 8 · 잎 8 · 글 길이', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ name: '가지' + i, items: Array.from({ length: 10 }, (_, j) => '잎' + j + '가'.repeat(60)) }));
  const s = M.find(block({ center: 'c', branches: many })).spec;
  assert.equal(s.branches.length, 8); assert.equal(s.branches[0].items.length, 8);
  assert.ok(s.branches[0].items[0].name.length <= M.LIMIT.name);
});

test('그림은 글을 무해하게(태그 안 먹힘), @는 전각으로, 풍선에선 블록 대신 한 줄', () => {
  const t = block({ center: '<img src=x onerror=alert(1)>', branches: [{ name: '@세라 불러', items: ['"><script>x</script>'] }] });
  const h = M.html(M.find(t).spec);
  assert.ok(!/<img|<script/i.test(h));
  assert.match(h, /&lt;img/); assert.match(h, /＠세라/); assert.ok(!h.includes('@세라'));
  const st = M.strip(t);
  assert.ok(!st.includes('hanjip-map')); assert.match(st, /정리 그림/); assert.match(st, /^정리했어\./); assert.match(st, /끝\.$/);
});

test('마인드맵은 앞 절반이 왼쪽, 트리는 한 줄기', () => {
  const s = M.find(block({ center: 'c', branches: [1, 2, 3, 4, 5].map(i => ({ name: 'b' + i })) })).spec;
  const h = M.html(s);
  const left = h.slice(h.indexOf('hm-l'), h.indexOf('class="hm-c"')), right = h.slice(h.indexOf('hm-r'));
  assert.deepEqual(['b1', 'b2', 'b3'].map(x => left.includes(x)), [true, true, true]);
  assert.deepEqual(['b4', 'b5'].map(x => right.includes(x)), [true, true]);
  assert.match(M.html({ ...s, view: 'tree' }), /hm-tree[\s\S]*hm-root/);
});

test('꾸밈은 화면 토큰만(색 직접 안 씀), 안내는 블록 모양을 보여 줌', () => {
  assert.ok(!/#[0-9a-f]{3,8}\b|rgb\(/i.test(M.CSS));
  assert.match(M.GUIDE, /```hanjip-map/);
});
