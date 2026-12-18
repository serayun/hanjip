'use strict';
// OAuth 문(12-15, 방장 "마우스 클릭으로 연결"): 안내 주소 → 앱 등록 → [허락] 화면 → (폰 세션이 있는 브라우저 또는 한집 화면에서) 허락
// → 그 브라우저가 코드를 받아 앱으로 → 열쇠 교환 → /mcp Bearer로 그 식구가 됨. 열쇠 없는 /mcp는 401 + 안내 주소.
const test = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createDoor } = require('../door');
const { createStore } = require('../hall/store');
const { createTools } = require('../hall/tools');
const { createOAuth } = require('../hall/oauth');

const K = c => c.repeat(64);
const MEMBERS = [{ id: 'o', name: '방장', role: 'owner', key: K('a') }, { id: 'd', name: '디아', role: 'bot', key: K('b') },
  { id: 's', name: '세라', role: 'bot', key: K('c') }, { id: 'x', name: '쉼', role: 'bot', key: K('e'), disabled: true }];
const WEB = 'https://claude.ai/api/mcp/auth_callback';

async function setup(t, { oauthMember = () => '디아', phone = null } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-oadoor-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data'));
  const members = () => MEMBERS.map(({ key, ...m }) => m);
  const tools = createTools(store, members);
  const ui = path.join(d, 'm.html'); fs.writeFileSync(ui, '<p>폰</p>');
  const oauth = createOAuth({ file: path.join(d, 'oauth.json') });
  const door = createDoor({ hallDir: d, store, tools, uiFile: ui, oauth, oauthMember, phone });
  await new Promise(r => door.server.listen(0, '127.0.0.1', r)); t.after(() => door.server.close());
  return { d, door, oauth, base: `http://127.0.0.1:${door.server.address().port}` };
}
const pkce = () => { const v = crypto.randomBytes(32).toString('base64url'); return { v, c: crypto.createHash('sha256').update(v).digest('base64url') }; };
async function startLogin(base, redirect = WEB) {
  const reg = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect] }) });
  assert.equal(reg.status, 201); const client = await reg.json();
  const k = pkce();
  const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: k.c, code_challenge_method: 'S256', state: 'st1' });
  const page = await fetch(`${base}/oauth/authorize?${q}`);
  assert.equal(page.status, 200);
  const html = await page.text(), id = JSON.parse(/const id=("[^"]+")/.exec(html)[1]);
  const ck = page.headers.get('set-cookie'); assert.match(ck, /^hj_oa_[A-Za-z0-9_-]+=[A-Za-z0-9_-]+; HttpOnly; SameSite=Lax; Path=\/oauth/);
  return { client, k, id, html, cookie: ck.split(';')[0], redirect };
}

test('안내 주소: /mcp에 열쇠 없이 오면 401 + resource_metadata, 두 well-known은 같은 주소를 가리킴', async t => {
  const { base } = await setup(t);
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"initialize"}' });
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('www-authenticate'), `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`);
  const pr = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
  assert.equal(pr.resource, base + '/mcp'); assert.deepEqual(pr.authorization_servers, [base]);
  assert.ok(pr.scopes_supported.includes('offline_access'));
  const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.equal(as.issuer, base); assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(as.token_endpoint_auth_methods_supported, ['none']);
  // 터널 뒤: 바깥 주소(https)로 알려 줌
  const tun = await (await fetch(`${base}/.well-known/oauth-protected-resource`, { headers: { 'x-forwarded-host': 'talk.example.com', 'x-forwarded-proto': 'https' } })).json();
  assert.equal(tun.resource, 'https://talk.example.com/mcp');
});

test('허락 화면: 세션 없는 브라우저의 [허락]은 403, 상태 조회는 상태만(코드 없음)', async t => {
  const { base } = await setup(t);
  const s = await startLogin(base);
  assert.match(s.html, /한집에 연결할까요\?/); assert.match(s.html, /<b>Claude<\/b>/);
  const ap = await fetch(`${base}/oauth/approve/${s.id}`, { method: 'POST', headers: { 'x-hanjip-door': '1', cookie: s.cookie, 'content-type': 'application/json' }, body: '{"allow":true}' });
  assert.equal(ap.status, 403); assert.equal((await ap.json()).error, 'no_session');
  const st = await (await fetch(`${base}/oauth/pending/${s.id}`)).json();
  assert.deepEqual(st, { status: 'wait' });
  // 허락 전 finish는 410
  assert.equal((await fetch(`${base}/oauth/finish/${s.id}`, { headers: { cookie: s.cookie }, redirect: 'manual' })).status, 410);
});

test('한집 화면에서 허락 → 그 브라우저가 코드를 받아 앱으로 → 열쇠 교환 → /mcp에서 디아가 됨, refresh는 한 번만', async t => {
  const { base, oauth, d } = await setup(t);
  const s = await startLogin(base);
  oauth.decide(s.id, { allow: true });                      // 확인된 Claude 앱 → 기본 식구(디아)
  assert.deepEqual(await (await fetch(`${base}/oauth/pending/${s.id}`)).json(), { status: 'allowed' });
  // 다른 브라우저(쿠키 없음)는 코드를 못 받음
  assert.equal((await fetch(`${base}/oauth/finish/${s.id}`, { redirect: 'manual' })).status, 410);
  const fin = await fetch(`${base}/oauth/finish/${s.id}`, { headers: { cookie: s.cookie }, redirect: 'manual' });
  assert.equal(fin.status, 302);
  const to = new URL(fin.headers.get('location'));
  assert.equal(to.origin + to.pathname, WEB); assert.equal(to.searchParams.get('state'), 'st1');
  const code = to.searchParams.get('code');
  const tok = async form => fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
  assert.equal((await tok({ grant_type: 'authorization_code', code, client_id: s.client.client_id, redirect_uri: WEB, code_verifier: 'wrong' + s.k.v })).status, 400, '틀린 verifier');
  // 코드는 한 번만 — 틀린 시도로 이미 버려짐. 새로 받는다.
  const s2 = await startLogin(base); oauth.decide(s2.id, { allow: true });
  const code2 = new URL((await fetch(`${base}/oauth/finish/${s2.id}`, { headers: { cookie: s2.cookie }, redirect: 'manual' })).headers.get('location')).searchParams.get('code');
  const r = await tok({ grant_type: 'authorization_code', code: code2, client_id: s2.client.client_id, redirect_uri: WEB, code_verifier: s2.k.v });
  assert.equal(r.status, 200); const t1 = await r.json();
  assert.equal(t1.token_type, 'Bearer'); assert.ok(t1.refresh_token);
  const call = (bearer, body) => fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const ci = await (await call(t1.access_token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_in', arguments: {} } })).json();
  assert.match(ci.result.content[0].text, /너는 디아/);
  // refresh: 새 열쇠, 옛 refresh가 다시 오면 그 연결 끊김
  const t2 = await (await tok({ grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: s2.client.client_id })).json();
  assert.ok(t2.access_token && t2.access_token !== t1.access_token);
  assert.equal((await tok({ grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: s2.client.client_id })).status, 400);
  assert.equal((await call(t2.access_token, { jsonrpc: '2.0', id: 2, method: 'ping' })).status, 401, '옛 refresh 재사용 → 그 연결 끊김');
  // 파일·기록에 열쇠 원문 없음
  const file = fs.readFileSync(path.join(d, 'oauth.json'), 'utf8'), log = fs.readFileSync(path.join(d, 'access.log'), 'utf8');
  for (const v of [t1.access_token, t1.refresh_token, t2.access_token, t2.refresh_token, code2]) { assert.ok(!file.includes(v)); assert.ok(!log.includes(v)); }
});

test('미확인 앱(localhost로 돌아감)은 식구를 골라야 허락됨, 꺼진 식구로 허락된 열쇠는 안 통함', async t => {
  const { base, oauth } = await setup(t);
  const s = await startLogin(base, 'http://localhost:33418/callback');
  assert.match(s.html, /미확인 앱/);
  assert.throws(() => oauth.decide(s.id, { allow: true }), e => e.code === 'member_required');
  // 모르는 사이트로 돌아가는 앱은 등록부터 거절(Claude 공식 콜백·localhost만)
  const bad = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'x', redirect_uris: ['https://evil.example/cb'] }) });
  assert.equal(bad.status, 400);
  oauth.decide(s.id, { allow: true, member: '쉼' });
  const loc = new URL((await fetch(`${base}/oauth/finish/${s.id}`, { headers: { cookie: s.cookie }, redirect: 'manual' })).headers.get('location'));
  const t1 = await (await fetch(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), client_id: s.client.client_id, redirect_uri: s.redirect, code_verifier: s.k.v }) })).json();
  assert.ok(t1.access_token);
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer ' + t1.access_token, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  assert.equal(r.status, 401, '꺼진 식구');
});

test('폰 세션이 있는 브라우저는 그 화면에서 바로 [허락]', async t => {
  const T = 'e'.repeat(63) + 'f'; let used = false;
  const phone = { state: () => ({ owner: '방장', rooms: [], review: [], running: [], automations: [] }), feed: () => null, call: async () => ({ ok: true }),
    pairOk: tok => tok === T && !used, pairTake: tok => (tok === T && !used ? (used = true) : false) };
  const { base } = await setup(t, { phone });
  const pr = await fetch(`${base}/p/${T}`, { method: 'POST', headers: { 'x-hanjip-door': '1' } });
  const phoneCk = pr.headers.get('set-cookie').split(';')[0];
  const s = await startLogin(base);
  const hdr = { 'x-hanjip-door': '1', cookie: `${phoneCk}; ${s.cookie}`, 'content-type': 'application/json' };
  assert.equal((await fetch(`${base}/oauth/approve/${s.id}`, { method: 'POST', headers: { ...hdr, 'sec-fetch-site': 'cross-site' }, body: '{"allow":true}' })).status, 403, '다른 사이트에서 온 요청');
  assert.equal((await fetch(`${base}/oauth/approve/${s.id}`, { method: 'POST', headers: { cookie: hdr.cookie }, body: '{"allow":true}' })).status, 403, '머리글 없음');
  const ok = await fetch(`${base}/oauth/approve/${s.id}`, { method: 'POST', headers: hdr, body: '{"allow":true}' });
  assert.equal(ok.status, 200);
  assert.equal((await fetch(`${base}/oauth/finish/${s.id}`, { headers: { cookie: s.cookie }, redirect: 'manual' })).status, 302);
});

test('OAuth를 안 켜면 문은 예전 그대로(안내 주소 404, 401에 안내 없음)', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-oadoor-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data'));
  const door = createDoor({ hallDir: d, store, tools: createTools(store, () => []), uiFile: path.join(d, 'none') });
  await new Promise(r => door.server.listen(0, '127.0.0.1', r)); t.after(() => door.server.close());
  const base = `http://127.0.0.1:${door.server.address().port}`;
  assert.equal((await fetch(`${base}/.well-known/oauth-protected-resource`)).status, 404);
  const r = await fetch(`${base}/mcp`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 401); assert.equal(r.headers.get('www-authenticate'), null);
});

test('ChatGPT: 공식 돌아갈 주소면 이름은 앱이 적은 것 대신 "ChatGPT", 코드와 함께 iss, 안내에 iss 지원 표시', async t => {
  const { base, oauth } = await setup(t, { oauthMember: who => (who.name === 'ChatGPT' ? '세라' : null) });
  const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.equal(as.authorization_response_iss_parameter_supported, true);
  const RED = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const reg = await (await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [RED] }) })).json();
  const k = pkce();
  const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: RED, code_challenge: k.c, code_challenge_method: 'S256', state: 's', resource: base + '/mcp' });
  const pg = await fetch(`${base}/oauth/authorize?${q}`); const html = await pg.text();
  assert.match(html, /<b>ChatGPT<\/b>/, '앱이 Claude라고 적어도 돌아갈 곳이 ChatGPT면 ChatGPT');
  const id = JSON.parse(/const id=("[^"]+")/.exec(html)[1]), ck = pg.headers.get('set-cookie').split(';')[0];
  oauth.decide(id, { allow: true });   // 기본 식구 세라
  const to = new URL((await fetch(`${base}/oauth/finish/${id}`, { headers: { cookie: ck }, redirect: 'manual' })).headers.get('location'));
  assert.equal(to.origin + to.pathname, RED); assert.equal(to.searchParams.get('iss'), base);
  const tk = await (await fetch(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: to.searchParams.get('code'), client_id: reg.client_id, redirect_uri: RED, code_verifier: k.v, resource: base + '/mcp' }) })).json();
  const ci = await (await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: 'Bearer ' + tk.access_token, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_in', arguments: {} } }) })).json();
  assert.match(ci.result.content[0].text, /너는 세라/);
  // 연결마다 바뀌는 주소도 ChatGPT, 비슷하게 생긴 다른 주소는 거절
  for (const [u, st] of [['https://chatgpt.com/connector/oauth/abc_123', 201], ['https://chatgpt.com.evil.example/connector/oauth/x', 400], ['https://chatgpt.com/connector/oauth/../x', 400]])
    assert.equal((await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [u] }) })).status, st, u);
});

test('Antigravity 공식 돌아갈 주소 두 개는 확인된 앱 "Antigravity"', async t => {
  const { base } = await setup(t);
  for (const RED of ['https://antigravity.google/oauth-callback', 'https://antigravity.google.com/oauth/callback']) {
    const reg = await (await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'x', redirect_uris: [RED] }) })).json();
    const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: RED, code_challenge: pkce().c, code_challenge_method: 'S256' });
    assert.match(await (await fetch(`${base}/oauth/authorize?${q}`)).text(), /<b>Antigravity<\/b>/);
  }
});

test('Grok 공식 돌아갈 주소는 확인된 앱 "Grok", 비슷한 다른 주소는 거절', async t => {
  const { base } = await setup(t);
  for (const RED of ['https://grok.com/connectors-oauth-exchange-code/', 'https://grok.com/connectors/oauth/callback']) {
    const reg = await (await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'x', redirect_uris: [RED] }) })).json();
    const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: RED, code_challenge: pkce().c, code_challenge_method: 'S256' });
    assert.match(await (await fetch(`${base}/oauth/authorize?${q}`)).text(), /<b>Grok<\/b>/, RED);
  }
  for (const bad of ['https://grok.com.evil.example/connectors-oauth-exchange-code/', 'https://grok.com/connectors-oauth-exchange-code/../x', 'https://evil.example/grok.com/connectors/oauth/callback'])
    assert.equal((await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [bad] }) })).status, 400, bad);
});

test('Grok Bot(Cursor): 6개 주소를 한꺼번에 올려도 받을 수 있는 것만 남겨 등록, Cursor 콜백은 확인된 앱 "Cursor", 뺀 주소로는 허락 못 청함', async t => {
  // forum.cursor.com/t/171877 의 실제 목록(+ cursor:// 사설 주소)
  const ALL = ['cursor://anysphere.cursor-mcp/oauth/callback', 'https://www.cursor.com/agents/mcp/oauth/callback', 'https://www.cursor.com/bot/mcp/oauth/callback',
    'https://grok.com/connectors-oauth-exchange-code/', 'http://localhost:8787/callback', 'http://127.0.0.1:8787/callback'];
  for (const RED of ['https://www.cursor.com/agents/mcp/oauth/callback', 'https://www.cursor.com/bot/mcp/oauth/callback']) {
    const { base } = await setup(t);
    const res = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Cursor', redirect_uris: ALL }) });
    assert.equal(res.status, 201);
    const reg = await res.json();
    assert.deepEqual(reg.redirect_uris, ALL.slice(1, 5));
    const q = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: RED, code_challenge: pkce().c, code_challenge_method: 'S256' });
    assert.match(await (await fetch(`${base}/oauth/authorize?${q}`)).text(), /<b>Cursor<\/b>/, RED);
    for (const gone of [ALL[0], ALL[5]]) {
      const q2 = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: gone, code_challenge: pkce().c, code_challenge_method: 'S256' });
      assert.doesNotMatch(await (await fetch(`${base}/oauth/authorize?${q2}`)).text(), /<b>Cursor<\/b>|허락/, gone);
    }
  }
  const { base } = await setup(t);
  for (const bad of ['https://www.cursor.com/agents', 'https://www.cursor.com/agents/mcp/oauth/callback/x', 'https://www.cursor.com.evil.example/agents/mcp/oauth/callback', 'http://www.cursor.com/agents/mcp/oauth/callback', 'cursor://anysphere.cursor-mcp/oauth/callback'])
    assert.equal((await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [bad] }) })).status, 400, bad);
});

test('열쇠 없는 별명 주소 /mcp/genie: 401 안내가 그 주소 전용, 받은 열쇠로 /mcp/genie에서 일함, 열쇠 주소(64자)와는 안 섞임', async t => {
  const { base, oauth } = await setup(t);
  const r = await fetch(`${base}/mcp/genie`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('www-authenticate'), `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp/genie"`);
  const pr = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp/genie`)).json();
  assert.equal(pr.resource, base + '/mcp/genie');
  assert.equal((await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json()).resource, base + '/mcp');
  // 대문자·한글·너무 긴 이름은 별명이 아님
  for (const bad of ['/mcp/Genie', '/mcp/%EC%A7%80%EB%8B%88', '/mcp/' + 'a'.repeat(30)])
    assert.notEqual((await fetch(base + bad, { method: 'POST', body: '{}' })).status, 401, bad);
  const s = await startLogin(base, 'http://localhost:4000/cb');
  oauth.decide(s.id, { allow: true, member: '세라' });
  const loc = new URL((await fetch(`${base}/oauth/finish/${s.id}`, { headers: { cookie: s.cookie }, redirect: 'manual' })).headers.get('location'));
  const tk = await (await fetch(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: loc.searchParams.get('code'), client_id: s.client.client_id, redirect_uri: s.redirect, code_verifier: s.k.v }) })).json();
  const ci = await (await fetch(`${base}/mcp/genie`, { method: 'POST', headers: { authorization: 'Bearer ' + tk.access_token, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_in', arguments: {} } }) })).json();
  assert.match(ci.result.content[0].text, /너는 세라/, '별명은 이름표가 아니라 주소일 뿐 — 누구인지는 [허락]에서');
});

test('등록: 127.0.0.1이 섞이면 그 주소만 빠짐, 다 못 받으면 거절, 거절·열쇠 교환은 기록되지만 값은 안 남음', async t => {
  const { d, base } = await setup(t);
  const reg = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Grok Bot', redirect_uris: ['http://localhost:8787/callback'] }) });
  assert.equal(reg.status, 201);
  const mixed = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'x', redirect_uris: ['http://localhost:8787/callback', 'http://127.0.0.1:8740/api/x'] }) });
  assert.equal(mixed.status, 201);
  assert.deepEqual((await mixed.json()).redirect_uris, ['http://localhost:8787/callback']);
  const bad = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Grok Bot', redirect_uris: ['https://evil.example/cb?k=SECRETQ'] }) });
  assert.equal(bad.status, 400);
  const nope = await fetch(`${base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: 'CODEVALUE123', code_verifier: 'VERIFIER456', client_id: 'x' }) });
  assert.equal(nope.status, 400);
  const log = fs.readFileSync(path.join(d, 'access.log'), 'utf8');
  assert.match(log, /oauth:register-refused invalid_redirect_uri Grok Bot/);
  assert.match(log, /oauth:token-refused \S* ?authorization_code/);
  for (const v of ['SECRETQ', 'CODEVALUE123', 'VERIFIER456']) assert.ok(!log.includes(v), v);
});
