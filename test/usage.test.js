'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const { estimate, dailyUsage } = require('../core/usage');
const day = '2026-11-04', members = [{ id: 'a', name: '<Synthetic>', role: 'bot' }, { id: 'owner', role: 'owner' }];
const job = { id: 1, day, memberId: 'a', provider: 'synthetic', model: 'fixture', inputTokens: 1000000, outputTokens: 500000, savedInputTokens: 200000 };
const rate = { provider: job.provider, model: job.model, asOf: day, currency: 'USD', inputPerMillion: 2, outputPerMillion: 8 };
const config = { rates: [rate], fx: { currency: 'USD', asOf: day, krwPerUnit: 1000 }, budgets: { a: { tokens: 1000000, krw: 5000 } } };
test('synthetic calculation, dated rates and measured savings', () => {
  assert.deepEqual(estimate(job, config), { tokens: 1500000, krw: 6000, savedKrw: 400, rateDate: day, fxDate: day, currency: 'USD' });
  const newer = { ...rate, asOf: '2026-11-05', inputPerMillion: 999 };
  assert.equal(estimate(job, { ...config, rates: [newer, rate] }).krw, 6000);
  assert.equal(estimate(job, { rates: [{ ...rate, currency: 'KRW' }] }).krw, 6);
  assert.equal(estimate(job, { rates: [{ ...rate, currency: 'KRW', inputPerMillion: 0, outputPerMillion: 0 }] }).krw, 0);
});
test('missing, future, malformed rates and conversions never mean zero', () => {
  for (const c of [{}, { rates: [] }, { ...config, fx: null }, { ...config, fx: { ...config.fx, asOf: '2026-11-05' } },
    { ...config, fx: { ...config.fx, krwPerUnit: 0 } }, { ...config, fx: { ...config.fx, currency: 'EUR' } },
    { ...config, rates: [{ ...rate, asOf: '2026-02-30' }] }, { ...config, rates: [{ ...rate, outputPerMillion: -1 }] }]) assert.equal(estimate(job, c).krw, null);
  for (const n of [null, undefined, -1, NaN, Infinity, '100', 1.5, Number.MAX_SAFE_INTEGER]) {
    assert.equal(estimate({ ...job, inputTokens: n }, config).tokens, null);
    assert.equal(estimate({ ...job, inputTokens: n }, config).krw, null);
  }
  assert.equal(estimate(job, { rates: [{ ...rate, currency: undefined }], fx: { asOf: day, krwPerUnit: 1 } }).krw, null);
  assert.equal(dailyUsage([{ ...job, inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 0 }, { ...job, inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 0 }], members, config, day).families[0].tokens, null);
  assert.equal(estimate({ ...job, savedInputTokens: undefined, originalBytes: 1000, keptBytes: 1 }, config).savedKrw, null);
  assert.equal(estimate(job, { ...config, rates: [{ ...rate, inputPerMillion: Number.MAX_VALUE }] }).krw, null);
});
test('daily family budgets, missing evidence, partial evidence, UTC day isolation', () => {
  const disconnected = dailyUsage(null, members, config, day);
  assert.equal(disconnected.connected, false); assert.equal(disconnected.families[0].tokens, null);
  const row = dailyUsage([job, { ...job, day: '2026-11-03' }, { ...job, memberId: 'other' }], members, config, day).families[0];
  assert.equal(row.tokens, 1500000); assert.equal(row.krw, 6000); assert.equal(row.tokenBudget, 1000000);
  assert.equal(dailyUsage([], members, config, day).families[0].krw, null);
  assert.equal(dailyUsage([job, { ...job, model: 'unpriced' }], members, config, day).families[0].krw, null);
  assert.equal(dailyUsage([job], members, config, 'invalid').connected, false);
});
const dictionaries = ['ko', 'ja', 'en'].map(l => require('../i18n/' + l + '.json'));
