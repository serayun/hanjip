'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { reduceOutput, redact } = require('../core/output-diet');
test('ANSI, progress, spinners, repetition and install noise', () => {
  const input = '\x1b[31mred\x1b[0m\n10%\r100%\n⠋\nx\nx\nx\nnpm WARN deprecated old\nDownloading fake\n127.0.0.1';
  const { text } = reduceOutput(input);
  assert.match(text, /red\n100%/); assert.doesNotMatch(text, /\x1b|10%|⠋|deprecated|Downloading/);
  assert.match(text, /repeated 3 times/); assert.match(text, /2 installation/); assert.match(text, /127.0.0.1/);
});
test('synthetic TAP, unittest, pytest and Jest keep failed names, errors and summary', () => {
  for (const input of [
    'TAP version 13\nok 1 - fine\nnot ok 2 - bad\n  error: Error broken\n  stack: detail\n# tests 2\n# fail 1',
    'FAIL: bad (FakeTest)\nTraceback (most recent call last):\n  detail\nAssertionError: broken\nRan 2 tests in 0.1s\nFAILED (failures=1)',
    '==== FAILURES ====\n____ bad ____\nE AssertionError: broken\n==== 1 failed, 1 passed in 0.1s ====',
    'PASS fine.js\nFAIL bad.js\n  ● bad\n    Error broken\n    detail\nTest Suites: 1 failed, 1 passed\nTests: 1 failed, 1 passed',
  ]) { const { text } = reduceOutput(input); assert.match(text, /bad/); assert.match(text, /broken/); assert.doesNotMatch(text, /ok 1 - fine|PASS fine/); }
});
test('all-pass summaries are a single line', () => {
  for (const input of ['TAP version 13\nok 1 - fine\n# tests 1\n# pass 1\n# fail 0', 'fine ... ok\nRan 1 test in 0.1s\nOK', 'fine.py .\n=== 1 passed in 0.1s ===', 'PASS fine.js\nTest Suites: 1 passed\nTests: 1 passed']) {
    const { text } = reduceOutput(input); assert.equal(text.split('\n').length, 1); assert.match(text, /Test summary/);
  }
});
test('strict byte caps, UTF-8 boundaries and error priority', () => {
  const input = [...Array(80)].map((_, i) => i === 40 ? 'Error: retain me' : `line ${i} 한글😀`).join('\n');
  for (const maxBytes of [0, 1, 2, 3, 8, 64, 128, 8192]) {
    const result = reduceOutput(input, { maxBytes }); assert.ok(result.keptBytes <= maxBytes);
    assert.equal(result.keptBytes, Buffer.byteLength(result.text)); assert.doesNotMatch(result.text, /\ufffd/);
    if (maxBytes >= 64) assert.match(result.text, /Error: retain me/);
  }
  assert.equal(reduceOutput('한😀', { maxBytes: 7 }).text, '한😀');
  assert.throws(() => reduceOutput('x', { maxBytes: -1 }), RangeError);
});
test('secrets are masked before truncation; addresses are not secrets', () => {
  const fake = 'sk-' + 'x'.repeat(30), gh = 'ghp_' + 'z'.repeat(30);
  const input = `${fake} ${gh} api_key=fake-value Authorization: Bearer synthetic 192.0.2.1 127.0.0.1`;
  const text = redact(input); assert.doesNotMatch(text, /fake-value|synthetic|sk-|ghp_/); assert.match(text, /192.0.2.1 127.0.0.1/);
  assert.doesNotMatch(reduceOutput(input, { maxBytes: 40 }).text, /xxx|zzz/);
});
test('dictionary key and placeholder parity and metrics', () => {
  const ds = ['ko', 'ja', 'en'].map(l => require('../i18n/' + l + '.json'));
  for (const d of ds) { assert.deepEqual(Object.keys(d).sort(), Object.keys(ds[0]).sort()); for (const k of Object.keys(d)) assert.deepEqual(d[k].match(/\{\w+\}/g), ds[0][k].match(/\{\w+\}/g)); }
  const r = reduceOutput('x\n'.repeat(100)); assert.equal(r.originalBytes, 200); assert.ok(r.savedRatio > 0.5);
  assert.equal(reduceOutput('').savedRatio, 0);
});
test('quoted JSON credentials and complete authorization values are masked', () => {
  const fake = 'fixture-' + 'credential';
  for (const input of [JSON.stringify({ api_key: fake, password: fake, access_token: fake }),
    `Authorization: Basic ${fake}`, `"authorization": "Bearer ${fake}"`, `'secret'='${fake}'`, `token=${fake}`, JSON.stringify({ password: 'prefix ' + fake })]) {
    assert.ok(!redact(input).includes(fake));
    assert.ok(!reduceOutput(input, { maxBytes: 50 }).text.includes('credential'));
  }
});
test('nested TAP failure includes diagnostic block and stack', () => {
  const input = 'TAP version 13\n# Subtest: suite\n    # Subtest: nested\n    not ok 1 - nested\n      ---\n      error: broken\n      stack: |\n        fixture.js:4:2\n      ...\nnot ok 1 - suite\n# fail 1';
  const { text } = reduceOutput(input); assert.match(text, /error: broken/); assert.match(text, /fixture.js:4:2/);
});
