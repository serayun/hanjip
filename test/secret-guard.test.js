'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { secretKind } = require('../shared/secret-guard');

test('키·비밀번호 모양은 종류만 알려 줌', () => {
  const cases = [
    ['sk-ant-' + 'api03-abcdefghijklmnopqrstuvwxyz', 'anthropic'],
    ['내 키 sk-proj-' + 'abcdefghijklmnopqrstuv', 'openai'],
    ['AIza' + 'SyA1234567890abcdefghijklmnopqrstuv', 'google'],
    ['ghp_' + 'abcdefghijklmnopqrstuvwxyz0123', 'github'],
    ['폰 주소 https://x.example/o/' + 'ab'.repeat(32), 'hanjip-key'],
    ['비밀번호: hunter22', 'password'],
    ['api_key = "' + 'Zz9'.repeat(8) + '"', 'assignment'],
    ['-----BEGIN OPENSSH PRIVATE KEY-----', 'private-key'],
  ];
  for (const [text, kind] of cases) assert.equal(secretKind(text), kind, text.slice(0, 12));
});

test('평범한 글·커밋 번호·짧은 말은 안 막음', () => {
  for (const text of ['@디아 hello.txt에 안녕 써 줘', '커밋 4ab414b 확인', 'sha 0123456789abcdef0123456789abcdef01234567 (40자)',
    'sk-라는 말만 나옴', '비밀번호는 각자 앱에서 직접 넣어', 'task-1234 끝', ''])
    assert.equal(secretKind(text), null, text);
});
