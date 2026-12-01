'use strict';
// 확인할 일 칸: 글마다 따로 닫힘(1.4.5, 교차 검토 — B에만 답해도 A까지 사라지던 것)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8');
const pick = re => { const m = re.exec(html); assert.ok(m, String(re)); return m[0]; };
const src = [pick(/const NEED_RE = [^\n]+/), pick(/function needOpen\(msgs\) \{[\s\S]*?\n\}/)].join('\n');
const ctx = { S: { owner: '방장' }, isOwner: m => m.from === '방장' };
vm.runInNewContext(src + '\nthis.needOpen = needOpen;', ctx);
const ids = msgs => ctx.needOpen(msgs).map(m => m.id);

const A = { id: 1, from: '세라', text: '작업 끝\n👉 방장이 할 일\n1. 터미널 열기' };
const B = { id: 2, from: '리나', text: '🔴 리나 · 확인 필요' };

test('B에만 답하면 A는 남음', () => {
  assert.deepEqual(ids([A, B, { id: 3, from: '방장', text: '봤어', replyTo: 2 }]), [1]);
});
test('리나만 부르면 세라 글은 남음, 세라를 부르면 닫힘', () => {
  assert.deepEqual(ids([A, B, { id: 3, from: '방장', text: '@리나 이어서 해 줘' }]), [1]);
  assert.deepEqual(ids([A, B, { id: 3, from: '방장', text: '@세라 했어' }]), [2]);
});
test('아무도 안 부른 방장 글은 둘 다 닫음(전처럼), 같은 멤버의 새 글은 옛 글을 대신함', () => {
  assert.deepEqual(ids([A, B, { id: 3, from: '방장', text: '좋아' }]), []);
  assert.deepEqual(ids([A, B, { id: 3, from: '세라', text: '다 했어' }]), [2]);
});
test('피드 모양 그대로: 실제 /api/feed 글의 답장 칸(replyTo)으로 B만 닫힘', () => {
  const feedShape = ({ id, at, from, role, to, replyTo, text }) => ({ id, at, from, role, to, replyTo, text });
  assert.deepEqual(ids([A, B, { id: 3, from: '방장', text: '이어서', replyTo: 2 }].map(feedShape)), [1]);
});
test('방장 글보다 뒤에 온 확인 글은 그대로 열림', () => {
  assert.deepEqual(ids([{ id: 0, from: '방장', text: '시작' }, A]), [1]);
});
