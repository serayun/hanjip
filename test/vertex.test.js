'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { createVertexToken } = require('../core/vertex-token');
const { runChatLoop } = require('../core/providers/chat-loop');
const { loadProviders, vertexBaseUrl } = require('../core/providers/registry');

const mem = files => ({ readFileSync: f => { if (!(f in files)) throw new Error('ENOENT'); return files[f]; } });
const userCred = JSON.stringify({ type: 'authorized_user', client_id: 'cid.synthetic', client_secret: 'csecret-synthetic', refresh_token: 'rtoken-synthetic-value' });

test('Vertex 출입증: 사용자 로그인 파일 → refresh_token으로 받고, 끝나기 전까지 다시 안 받음', async () => {
  let calls = 0, sent = ''; let t = 1000;
  const read = createVertexToken({ credentials: 'C:/adc.json', io: mem({ 'C:/adc.json': userCred }), now: () => t,
    post: async body => { calls++; sent = body; return { status: 200, text: JSON.stringify({ access_token: 'ya29.' + 'a'.repeat(300), expires_in: 3599 }) }; } });
  const a = await read(); const b = await read();
  assert.ok(a.startsWith('ya29.') && a.length > 256); assert.strictEqual(a, b); assert.strictEqual(calls, 1);
  assert.match(sent, /grant_type=refresh_token/); assert.match(sent, /refresh_token=rtoken-synthetic-value/);
  t += 3600 * 1000; await read(); assert.strictEqual(calls, 2, '만료 5분 전 지나면 새로');
});

test('Vertex 출입증: 서비스 계정 파일 → RS256 서명 JWT로 받음', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = JSON.stringify({ type: 'service_account', client_email: 'x@p.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  let assertion = '';
  const read = createVertexToken({ credentials: 'C:/sa.json', io: mem({ 'C:/sa.json': sa }),
    post: async body => { assertion = new URLSearchParams(body).get('assertion'); return { status: 200, text: JSON.stringify({ access_token: 'ya29.' + 'b'.repeat(40), expires_in: 3600 }) }; } });
  await read();
  const [h, p, s] = assertion.split('.');
  assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')));
  assert.strictEqual(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://oauth2.googleapis.com/token');
});

test('Vertex 출입증: 실패는 코드만 — 파일·응답 원문(비밀값)을 오류에 안 실음', async () => {
  await assert.rejects(createVertexToken({ credentials: 'C:/none.json', io: mem({}) })(), { code: 'VERTEX_CREDENTIALS' });
  await assert.rejects(createVertexToken({ credentials: 'C:/bad.json', io: mem({ 'C:/bad.json': '{"type":"authorized_user"}' }) })(), { code: 'VERTEX_CREDENTIALS' });
  const e = await createVertexToken({ credentials: 'C:/adc.json', io: mem({ 'C:/adc.json': userCred }),
    post: async () => ({ status: 400, text: '{"error":"invalid_grant","echo":"rtoken-synthetic-value"}' }) })().catch(x => x);
  assert.strictEqual(e.code, 'VERTEX_TOKEN'); assert.ok(!String(e.message + e.stack).includes('rtoken-synthetic-value'));
});

test('Vertex 주소: 목록의 vertex 주소 + 정해진 꼬리만 통과, 다른 꼬리·프로젝트 모양·회사는 PROVIDER_CONFIG', async () => {
  const entry = loadProviders().find(p => p.name === 'vertex');
  assert.ok(entry && entry.host === 'aiplatform.googleapis.com');
  const good = vertexBaseUrl(entry, 'my-proj-123');
  assert.strictEqual(good, 'https://aiplatform.googleapis.com/v1/projects/my-proj-123/locations/global/endpoints/openapi');
  assert.strictEqual(vertexBaseUrl(entry, '../x'), null); assert.strictEqual(vertexBaseUrl({ name: 'openai', baseUrl: 'https://api.openai.com/v1' }, 'my-proj-123'), null);
  const base = { model: 'google/gemini-3.5-flash-lite', prompt: 'p', executeTool: () => ({}), maxCost: 1, tokenPriceCeiling: 0.00001 };
  const reached = Object.assign(new Error('reached'), { code: 'REACHED_READKEY' });
  // 통과하면 readKey까지 감(주소 검사가 먼저) — 실제 네트워크는 안 감
  let readKeyHit = false;
  await assert.rejects(runChatLoop({ ...base, provider: 'vertex', baseUrl: good, readKey: () => { readKeyHit = true; throw reached; } }));
  assert.strictEqual(readKeyHit, true, '맞는 Vertex 주소는 출입증 읽기까지 감');
  for (const bad of [good + '/extra', good.replace('global', 'us-central1'), good.replace('my-proj-123', 'X'), 'https://aiplatform.googleapis.com/v1/projects/my-proj-123/locations/global/endpoints/other']) {
    let hit = false;
    await assert.rejects(runChatLoop({ ...base, provider: 'vertex', baseUrl: bad, readKey: () => { hit = true; return 'k'.repeat(20); } }), { code: 'PROVIDER_CONFIG' }, bad);
    assert.strictEqual(hit, false, '주소가 틀리면 출입증을 읽지도 않음');
  }
  await assert.rejects(runChatLoop({ ...base, provider: 'openai', baseUrl: good, readKey: () => 'k'.repeat(20) }), { code: 'PROVIDER_CONFIG' });
});

const { vertexConfig, localFile } = require('../core/vertex-config');
test('교차 검토 P1-1·2: 설정 고르기 — 공유 경로 거절, 명시 설정이 틀리면 식구 설정으로 안 넘어감, global만, 식구 값이 갈리면 안 고름', async () => {
  const P = f => process.platform === 'win32' ? `C:\\adc\\${f}` : `/adc/${f}`; // 실제는 Windows 경로, 시험은 그 플랫폼의 절대 경로
  const fam = { kind: 'agy', familyVertex: { credentials: P('a.json'), project: 'fam-proj-1' } };
  assert.strictEqual(localFile('\\\\server\\share\\a.json'), false); assert.strictEqual(localFile('//server/share/a.json'), false);
  assert.strictEqual(localFile('C:\\x\\a.json'), true);
  assert.strictEqual(vertexConfig({ vertex: { credentials: '\\\\evil\\s\\a.json', project: 'my-proj-1' } }), null);
  assert.strictEqual(vertexConfig({ vertex: { credentials: P('x.json'), project: 'BAD' }, workers: { 지니: fam } }), null, '명시 설정이 틀리면 null');
  assert.strictEqual(vertexConfig({ vertex: { credentials: P('x.json'), project: 'my-proj-1', location: 'us-central1' } }), null, 'global만');
  assert.strictEqual(vertexConfig({ vertex: { credentials: P('x.json'), project: 'my-proj-1', location: 7 } }), null, '숫자 위치도 멈춤(교차 검토)');
  assert.strictEqual(vertexConfig({ workers: { 지니: fam } }).project, 'fam-proj-1');
  assert.strictEqual(vertexConfig({ workers: { 지니: fam, 리나: { kind: 'agy', familyVertex: { credentials: P('b.json'), project: 'other-proj' } } } }), null, '식구 값이 갈리면 안 고름');
  assert.strictEqual(vertexConfig({ vertex: { credentials: P('x.json'), project: 'my-proj-1' }, workers: { 지니: fam } }).project, 'my-proj-1');
  await assert.rejects(createVertexToken({ credentials: '\\\\server\\share\\adc.json', io: mem({ '\\\\server\\share\\adc.json': userCred }) })(), { code: 'VERTEX_CREDENTIALS' });
});

test('교차 검토 P1-4: 토큰 요청이 실패해도 다음 호출은 새로 시도(기다림에 갇히지 않음)', async () => {
  let n = 0;
  const read = createVertexToken({ credentials: 'C:/adc.json', io: mem({ 'C:/adc.json': userCred }),
    post: async () => { n++; if (n === 1) throw new Error('cut'); return { status: 200, text: JSON.stringify({ access_token: 'ya29.' + 'c'.repeat(40), expires_in: 3600 }) }; } });
  await assert.rejects(read(), { code: 'VERTEX_TOKEN' });
  assert.ok((await read()).startsWith('ya29.')); assert.strictEqual(n, 2);
});
