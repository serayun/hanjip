'use strict';
// 모임 중 진행자 깨우기(12-15 카운슬 "디아는 왜 말이 없지?"): 열린 모임에서 방장이 @ 없이 쓴 글 → 진행자
const test = require('node:test'), assert = require('node:assert/strict');
const { chairOf } = require('../core/meeting');

const T0 = Date.parse('2026-12-16T09:00:00Z');
let n = 0;
const msg = (from, text, extra = {}) => ({ id: ++n, ts: new Date(T0 + n * 60000).toISOString(), from, text, mentions: [], ...extra });
const opt = { owner: '방장', bots: ['디아', '세라'] };

test('열린 모임: 방장이 @ 없이 쓴 글은 진행자에게', () => {
  n = 0; const L = [msg('디아', '디아·예약\n🌅 아뜰리에 아침 모임 열게 — @세라 좋은 아침', { mentions: ['세라'] }), msg('세라', '좋은 아침'), msg('방장', '나도 하나 말할게')];
  assert.equal(chairOf(L, 3, opt), '디아');
});

test('닫힌 모임·누구를 부른 글·귓속말·격리방·오래된 모임은 원래대로(아무도 안 깨움)', () => {
  n = 0; let L = [msg('디아', '카운슬 시작할게'), msg('디아', '📝 정리 [합의로 종료]'), msg('방장', '수고했어')];
  assert.equal(chairOf(L, 3, opt), null, '[합의로 종료] 뒤');
  n = 0; L = [msg('디아', '모임 열게'), msg('방장', '@세라 이거 봐 줘', { mentions: ['세라'] })];
  assert.equal(chairOf(L, 2, opt), null, '@로 부른 글은 원래 규칙');
  n = 0; L = [msg('디아', '모임 열게'), msg('방장', '비밀', { to: ['디아'] })];
  assert.equal(chairOf(L, 2, opt), null, '귓속말');
  n = 0; L = [msg('디아', '모임 열게'), msg('방장', '격리방 글', { room: 'cage' })];
  assert.equal(chairOf(L, 2, opt), null, '격리방');
  n = 0; L = [msg('디아', '모임 열게'), { ...msg('방장', '다음 날 아침'), ts: new Date(T0 + 6 * 3600000).toISOString() }];
  assert.equal(chairOf(L, 2, opt), null, '4시간 지난 모임');
  n = 0; L = [msg('디아', '모임 열게'), msg('방장', '오늘 모임 끝'), msg('방장', '그냥 혼잣말')];
  assert.equal(chairOf(L, 3, opt), null, '방장이 닫음');
  assert.equal(chairOf(L, 2, opt), null, '닫는 글 자체도');
});

test('연 이가 한집이 깨울 수 없는 식구(앱 식구 등)면 아무도 안 깨움, 모임이 없으면 null', () => {
  n = 0; let L = [msg('루나', '회의 시작할게'), msg('방장', '좋아')];
  assert.equal(chairOf(L, 2, opt), null);
  n = 0; L = [msg('디아', '오늘 날씨 좋다'), msg('방장', '그러게')];
  assert.equal(chairOf(L, 2, opt), null);
  assert.equal(chairOf([], 1, opt), null); assert.equal(chairOf(L, 99, opt), null);
});

test('모임 여는 말은 글 앞쪽 세 줄에서만(본문 속 인용은 무시)', () => {
  n = 0; const L = [msg('세라', '어제 얘기\n\n\n\n예전에 "모임 열게"라고 했던 거 기억나?'), msg('방장', '응')];
  assert.equal(chairOf(L, 2, opt), null);
});
