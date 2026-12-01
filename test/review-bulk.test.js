'use strict';
// node --test test/review-bulk.test.js — 「한 번에 모두 확인」에서 남겨 둘 일 (교차 검토: 두 예외의 회귀 시험)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { keepInBulk } = require('../core/review-bulk');

test('시간 제한으로 멈춘 일은 남긴다(모든 언어의 안내가 ⏱로 시작)', () => {
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'i18n')).filter(f => f.endsWith('.json'))) {
    const line = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n', f), 'utf8'))['dispatcher.timeout'];
    assert.equal(keepInBulk({ report: line }, null), 'timeout', f);
  }
  assert.equal(keepInBulk({ report: '  ⏱ 세라 · 작업 #1006' }, undefined), 'timeout');
});

test('아직 안 올린 프로젝트 커밋은 남긴다 — 올렸거나 되돌린 건 정리', () => {
  assert.equal(keepInBulk({ report: '확인 필요' }, { sha: 'abc', pushed: false, reverted: false }), 'project');
  assert.equal(keepInBulk({ report: '확인 필요' }, { sha: 'abc', pushed: true }), '');
  assert.equal(keepInBulk({ report: '확인 필요' }, { sha: 'abc', reverted: true }), '');
  assert.equal(keepInBulk({ report: '⏱ …' }, { sha: 'abc', pushed: false }), 'project'); // 둘 다면 프로젝트가 먼저
});

test('보통 확인 필요(오류로 멈춤·식구끼리 답)는 정리 대상', () => {
  assert.equal(keepInBulk({ report: '🔴 일꾼 · 작업 #927 멈춤(PROVIDER_HTTP)' }, null), '');
  assert.equal(keepInBulk({ report: '' }, null), '');
  assert.equal(keepInBulk({}, null), '');
  assert.equal(keepInBulk({ report: '시간 ⏱ 이야기' }, null), ''); // 첫 글자일 때만
});
