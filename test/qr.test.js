'use strict';
// QR 그림(core/qr.js): 폰 연결 주소를 화면에 그림으로. 기준 값은 만들 때 다른 QR 도구(python-qrcode, 가림 무늬 0~7 전부)와 칸 하나까지 같은지 맞춰 본 것.
const test = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto');
const qr = require('../core/qr');
const print = (t, o) => crypto.createHash('sha256').update(qr.matrix(t, o).map(r => r.map(b => (b ? 1 : 0)).join('')).join('\n')).digest('hex').slice(0, 16);
// 주소는 아무 집에도 없는 것으로(공개판을 만들 때 우리 집 주소 글자는 바뀌므로, 시험 값이 거기에 기대면 안 된다)
const URL_ = 'https://example.com/p/' + 'ab'.repeat(32);

test('칸 무늬가 기준과 같다(짧은 글·폰 연결 주소·가장 긴 글)', () => {
  assert.equal(print('HELLO', { mask: 0 }), 'd51e6b3d78d8b096');
  assert.equal(print('HELLO', { mask: 5 }), 'd888b286e994dfe6');
  assert.equal(print(URL_, { mask: 3 }), '2afdb28ecca9bd87');
  assert.equal(print('w'.repeat(230), { mask: 7 }), '8580c53005137171');
});
test('크기는 글 길이에 맞게, 너무 길면 null', () => {
  assert.equal(qr.matrix('HELLO').length, 21); assert.equal(qr.matrix(URL_).length, 37); assert.equal(qr.matrix('w'.repeat(230)).length, 53);
  assert.equal(qr.matrix('w'.repeat(231)), null); assert.equal(qr.svg('w'.repeat(231)), '');
  assert.equal(qr.matrix('한집').length, 21, '한글은 UTF-8 바이트로 센다');
});
test('모서리 세 곳의 찾기 무늬와 가림 무늬 고르기', () => {
  const m = qr.matrix(URL_), n = m.length, eye = (x, y) => [0, 1, 2, 3, 4, 5, 6].every(i => m[y][x + i] && m[y + 6][x + i] && m[y + i][x] && m[y + i][x + 6]) && m[y + 3][x + 3] && !m[y + 1][x + 1];
  assert.ok(eye(0, 0) && eye(n - 7, 0) && eye(0, n - 7)); assert.ok(m[n - 8][8], '늘 켜진 칸');
  assert.ok([0, 1, 2, 3, 4, 5, 6, 7].some(k => print(URL_, { mask: k }) === print(URL_)), '스스로 고른 무늬는 여덟 가지 중 하나');
});
test('SVG: 흰 바탕(어두운 화면에서도 읽히게)·둘레 여백 4칸·이름표 글자는 안전하게', () => {
  const s = qr.svg(URL_, { label: '폰 "연결" <QR>' });
  assert.match(s, /^<svg [^>]*viewBox="0 0 45 45"/); assert.match(s, /<rect width="45" height="45" fill="#fff"\/>/);
  assert.match(s, /aria-label="폰 &quot;연결&quot; &lt;QR&gt;"/); assert.ok(!s.includes(URL_), '그림 안에 주소 글자는 없다');
  assert.ok(!/<script|on\w+=/.test(s));
});
