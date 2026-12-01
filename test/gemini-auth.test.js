'use strict';
// 리나·지니 가족방 길의 Vertex 크레딧 로그인 — 경로·프로젝트는 설정에만, 파일 없으면 API 키로
const test = require('node:test');
const assert = require('node:assert/strict');
const { geminiAuth, vertexSettings } = require('../core/gemini-auth');

const V = { credentials: 'D:\\keys\\adc.json', project: '123456789012' };
const winAbs = process.platform === 'win32';

test('vertexSettings: 모양 검사', () => {
  assert.equal(vertexSettings(null), null);
  assert.equal(vertexSettings({ credentials: 'adc.json', project: 'my-proj-1' }), null); // 상대 경로
  assert.equal(vertexSettings({ credentials: '/k/adc.txt', project: 'my-proj-1' }), null); // .json 아님
  assert.equal(vertexSettings({ credentials: '/k/adc.json', project: 'X' }), null);
  assert.deepEqual(vertexSettings({ credentials: '/k/adc.json', project: 'my-proj-1' }), { credentials: '/k/adc.json', project: 'my-proj-1', location: 'global' });
  assert.equal(vertexSettings({ credentials: '/k/adc.json', project: 123456789012 }).project, '123456789012');
});

test('파일이 있으면 Vertex, 키는 읽지 않음', () => {
  const v = { credentials: winAbs ? V.credentials : '/k/adc.json', project: V.project };
  let read = 0;
  const a = geminiAuth({ vertex: v, exists: () => true, readKey: () => { read++; return 'k'; }, home: '/h' });
  assert.equal(a.type, 'vertex-ai');
  const env = a.env();
  assert.equal(env.GOOGLE_GENAI_USE_VERTEXAI, 'true');
  assert.equal(env.GOOGLE_APPLICATION_CREDENTIALS, v.credentials);
  assert.equal(env.GOOGLE_CLOUD_PROJECT, V.project);
  assert.equal(env.GEMINI_API_KEY, undefined);
  assert.equal(read, 0);
  assert.match(a.dotenv, /GOOGLE_CLOUD_LOCATION=global/);
  assert.equal(a.settings.selectedAuthType, 'vertex-ai');
});

test('설정이 없거나 파일이 없으면 API 키', () => {
  const none = geminiAuth({ vertex: undefined, exists: () => true, readKey: () => 'k1', home: '/h' });
  assert.equal(none.type, 'gemini-api-key'); assert.equal(none.configured, false); assert.equal(none.dotenv, null);
  assert.equal(none.env().GEMINI_API_KEY, 'k1');
  const missing = geminiAuth({ vertex: { credentials: '/k/adc.json', project: 'my-proj-1' }, exists: () => false, readKey: () => 'k2', home: '/h' });
  assert.equal(missing.type, 'gemini-api-key'); assert.equal(missing.configured, true); assert.equal(missing.useVertex, false);
  assert.equal(missing.env().GEMINI_API_KEY, 'k2');
});
