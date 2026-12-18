'use strict';
// 끝남 약속(1.7): 답 끝 결과 줄 읽기
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseResult, applyResult } = require('../core/result-block');

test('결과 줄 읽기: 한국어·영어·굵은 글씨·여러 줄', () => {
  assert.deepEqual(parseResult('고쳤어.\n\n결과: 성공 · 한 일: 버튼 고침 · 남은 것: 없음 · 바뀐 파일: 2'), { status: 'ok', done: '버튼 고침', left: '', files: 2 });
  assert.equal(parseResult('**Result:** failed · did: nothing · left: login needed · files changed: 0').status, 'fail');
  assert.equal(parseResult('- 결과: 일부\n- 한 일: 반만\n- 남은 것: 시험\n- 바뀐 파일: 1').left, '시험');
  assert.equal(parseResult('결과：完了 · 変更ファイル: 3').files, 3);
});

test('결과 줄이 없거나 본문 중간에만 있으면 없음', () => {
  assert.equal(parseResult('그냥 답이야'), null);
  assert.equal(parseResult('결과: 성공\n' + 'x\n'.repeat(12)), null);
  assert.equal(parseResult('결과: 아마도'), null);
  assert.equal(parseResult(''), null);
});

test('상태 입히기: 실패·일부·파일 수 어긋남은 확인 필요', () => {
  assert.deepEqual(applyResult('completed', null, 0), { status: 'completed', why: '' });
  assert.equal(applyResult('completed', { status: 'fail', files: 0 }, 0).status, 'review');
  assert.equal(applyResult('completed', { status: 'partial', files: 0 }, 0).why, 'partial');
  assert.equal(applyResult('completed', { status: 'ok', files: 3 }, 0).why, 'files');
  assert.equal(applyResult('completed', { status: 'ok', files: 3 }, null).status, 'completed');
  assert.equal(applyResult('completed', { status: 'ok', files: 2 }, 2).status, 'completed');
  assert.equal(applyResult('review', { status: 'ok', files: 0 }, 0).status, 'review');
});

test('말과 증거 나눠 보기(세라 12-15 감사): 부풀림·숨김은 확인 필요, 적게 말한 건 그대로, 증거 모르면 그대로', () => {
  assert.deepEqual(applyResult('completed', { status: 'ok', files: 3 }, 1), { status: 'review', why: 'filesMore' });
  assert.deepEqual(applyResult('completed', { status: 'ok', files: 0 }, 2), { status: 'review', why: 'filesHidden' });
  assert.equal(applyResult('completed', { status: 'ok', files: 1 }, 3).status, 'completed');
  assert.equal(applyResult('completed', { status: 'ok', files: 0 }, 0).status, 'completed');
  assert.equal(applyResult('completed', { status: 'ok', files: 3 }, null).status, 'completed');
  assert.equal(applyResult('completed', { status: 'ok', files: null }, 2).status, 'completed');
});
