'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { secretKind, redactSecrets } = require('../shared/secret-guard');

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

test('가리기: 값은 [가림:종류]로, 나머지 글은 그대로', () => {
  const k = 'sk-ant-' + 'b'.repeat(30), h = 'c'.repeat(64);
  const out = redactSecrets(`a ${k} b\nkey ${h} end\nAKIA${'A'.repeat(16)} 두 번 ${k}`);
  assert.ok(!out.includes(k) && !out.includes(h));
  assert.match(out, /^a \[가림:anthropic\] b\nkey \[가림:hanjip-key\] end\n\[가림:aws\] 두 번 \[가림:anthropic\]$/);
  assert.equal(redactSecrets('평범한 글 abc123'), '평범한 글 abc123');
});

test('보고서·줄인 출력도 같은 열쇠 목록을 쓴다 — 구글·xAI·슬랙·스트라이프가 report.md에 남지 않게(12-22 한 곳으로 합침)', () => {
  const { redactForLog } = require('../shared/secret-guard'), { redact } = { redact: redactForLog };
  const keys = ['AIza' + 'Sy'.repeat(17) + 'x', 'xai-' + 'Ab1'.repeat(10), 'xoxb-' + '1234567890-abc', 'sk_live_' + 'a1B2'.repeat(6), 'sk-ant-' + 'Zz9'.repeat(10), 'ghp_' + 'Q1w'.repeat(10), 'AKIA' + 'ABCD1234EFGH5678'];
  for (const k of keys) assert.ok(!redact(`키는 ${k} 야`).includes(k), k.slice(0, 6));
  assert.equal(redact('token: "abc def"'), 'token: "[REDACTED]"'); assert.equal(redact('password=hunter2 ok'), 'password=[REDACTED] ok');
  const sha = 'a1'.repeat(32); assert.ok(redact(`sha256 ${sha}`).includes(sha), '파일 지문은 남긴다');
});
