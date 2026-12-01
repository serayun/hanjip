'use strict';
// 모델 목록: 저장된 키로 /models 를 받아 고르게. 키는 머리에만, 오류엔 안 남음.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { listModels, parseModels } = require('../core/providers/models');

const KEY = 'fake-' + 'x'.repeat(20); // 가짜 값(키 모양 아님)
function fakeRequest(status, body, seen = {}) {
  return (url, opts, cb) => {
    Object.assign(seen, { url: String(url), headers: opts.headers, method: opts.method });
    const req = new EventEmitter(); req.end = () => setImmediate(() => {
      const res = new EventEmitter(); res.statusCode = status; cb(res);
      res.emit('data', Buffer.from(body)); res.emit('end');
    }); req.destroy = () => {}; return req;
  };
}
const entry = { name: 'openai', baseUrl: 'https://api.openai.com/v1' };

test('모델 목록: baseUrl/models 를 Bearer 키로, 이름은 정렬·중복 제거', async () => {
  const seen = {};
  const list = await listModels({ entry, readKey: () => KEY, request: fakeRequest(200, JSON.stringify({ data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'a-model' }, { id: '<script>' }] }), seen) });
  assert.deepEqual(list, ['a-model', 'b-model']);
  assert.equal(seen.url, 'https://api.openai.com/v1/models'); assert.equal(seen.method, 'GET');
  assert.equal(seen.headers.authorization, 'Bearer ' + KEY);
});

test('모델 목록: Gemini 꼴(models/ 앞붙이)과 Anthropic 머리', async () => {
  assert.deepEqual(parseModels(JSON.stringify({ models: [{ name: 'models/gemini-x' }] })), ['gemini-x']);
  const seen = {};
  await listModels({ entry: { name: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }, readKey: () => KEY, request: fakeRequest(200, '{"data":[]}', seen) });
  assert.equal(seen.headers['x-api-key'], KEY); assert.ok(seen.headers['anthropic-version']);
});

test('모델 목록: 키 없음·틀린 키·고장 응답은 코드만, 키·본문은 안 새어 나감', async () => {
  await assert.rejects(listModels({ entry, readKey: () => { throw new Error('KEY_MISSING'); } }), { code: 'MODELS_KEY' });
  for (const [status, body, code] of [[401, `{"error":"bad ${KEY}"}`, 'MODELS_AUTH'], [500, 'x', 'MODELS_FAILED'], [200, 'not json', 'MODELS_FAILED']]) {
    const err = await listModels({ entry, readKey: () => KEY, request: fakeRequest(status, body) }).catch(e => e);
    assert.equal(err.code, code); assert.ok(!String(err.message).includes(KEY));
  }
  await assert.rejects(listModels({ entry: { name: 'x', baseUrl: 'http://evil.example' }, readKey: () => KEY }), { code: 'MODELS_PROVIDER' });
});

test('모델 목록: 200 응답 id에 키가 섞여 와도 돌려주지 않고, 리다이렉트는 따라가지 않음(교차 검토)', async () => {
  const body = JSON.stringify({ data: [{ id: 'ok-model' }, { id: KEY }, { id: 'x-' + KEY.slice(2, 16) }] });
  assert.deepEqual(await listModels({ entry, readKey: () => KEY, request: fakeRequest(200, body) }), ['ok-model']);
  await assert.rejects(listModels({ entry, readKey: () => KEY, request: fakeRequest(302, '') }), { code: 'MODELS_FAILED' });
});
