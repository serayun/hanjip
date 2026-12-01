'use strict';
// 한국어 검색 처리(core/memory/ko.js)가 세라랩 Python 원본(retrieval.py)과 같은 결과를 내는지 — 기준은 원본으로 뽑은 ko-golden.json
const test = require('node:test'), assert = require('node:assert/strict');
const ko = require('../core/memory/ko');
const golden = require('./fixtures/seralab/ko-golden.json');

test('검색어 풀기: 세라랩 원본과 같은 낱말·어간·식별자', () => {
  assert.ok(golden.length >= 6);
  for (const c of golden) assert.deepEqual(ko.features(c.q), c.f, c.q);
});
test('조사 떼기: 어간이 두 글자 이상 남을 때만', () => {
  assert.equal(ko.stripParticles('한집에서'), '한집'); assert.equal(ko.stripParticles('기억을'), '기억');
  assert.equal(ko.stripParticles('가을'), '가을', '떼면 한 글자라 그대로'); assert.equal(ko.stripParticles('"세라랩의"'), '세라랩');
});
test('색인 낱말: 한글은 두 글자씩, 영문·숫자는 낱말 그대로(소문자)', () => {
  assert.equal(ko.indexText('한집에서 RTX5080 기억'), '한집 집에 에서 rtx5080 기억');
  assert.equal(ko.indexText('집'), '집'); assert.equal(ko.indexText('日本語のメモ'), '日本 本語 語の のメ メモ');
  assert.equal(ko.matchExpr(ko.queryTerms('세라랩 rtx')), '"rtx" OR "rtx"* OR "세라 라랩"');
  assert.equal(ko.matchExpr(ko.queryTerms('"따옴표 (괄호) AND"')), '"따옴 옴표 괄호 and"', '검색식 기호는 낱말로만');
  assert.equal(ko.matchExpr([]), '');
});
