'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { createTranslator } = require('../shared/i18n');
test('three dictionaries have identical nonempty keys and placeholders', () => {
  const dictionaries = ['ko', 'ja', 'en'].map(lang => require(`../i18n/${lang}.json`));
  const keys = Object.keys(dictionaries[0]).sort();
  for (const dictionary of dictionaries) {
    assert.deepEqual(Object.keys(dictionary).sort(), keys);
    for (const key of keys) {
      assert.equal(typeof dictionary[key], 'string'); assert.ok(dictionary[key].trim());
      assert.deepEqual(dictionary[key].match(/\{\w+\}/g), dictionaries[0][key].match(/\{\w+\}/g));
    }
  }
  const source = fs.readFileSync(path.join(__dirname, '../core/permissions.js'), 'utf8');
  for (const [, key] of source.matchAll(/\bt\('([^']+)'/g)) assert.ok(keys.includes(key), key);
  assert.equal(createTranslator('ko')('permissions.run', { command: 'ffmpeg' }), 'ffmpeg 실행');
  assert.throws(() => createTranslator()('missing.key'));
});
