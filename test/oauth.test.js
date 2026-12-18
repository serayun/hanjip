'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { createOAuth, redirectOk, sameRedirect } = require('../hall/oauth');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-oauth-')), 'oauth.json');
const pkce = () => { const v = crypto.randomBytes(32).toString('base64url'); return { v, c: crypto.createHash('sha256').update(v).digest('base64url') }; };
const WEB = 'https://claude.ai/api/mcp/auth_callback';

function flow(o, { redirect = WEB, member = '디아', clock } = {}) {
  const c = o.register({ client_name: 'Claude', redirect_uris: [redirect] });
  const k = pkce();
  const a = o.authorize({ client_id: c.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: k.c, code_challenge_method: 'S256', state: 's1' }, { defaultMember: () => member });
  o.decide(a.id, { allow: true });
  const back = new URL(o.finish(a.id, a.secret));
  const t = o.token({ grant_type: 'authorization_code', code: back.searchParams.get('code'), client_id: c.client_id, redirect_uri: redirect, code_verifier: k.v });
  return { c, k, a, back, t };
}

test('돌아갈 주소: 확인된 앱 콜백과 localhost만, 127.0.0.1·[::1](방장 쿠키가 따라감)·다른 곳은 거절', () => {
  assert.equal(redirectOk(WEB), 'web');
  assert.equal(redirectOk('http://localhost:3118/callback'), 'local');
  assert.equal(redirectOk('http://localhost:8787/callback'), 'local');
  assert.ok(!sameRedirect('http://localhost:8787/callback', 'http://127.0.0.1:8787/callback'));
  for (const bad of ['https://evil.example/cb', 'http://127.0.0.1:3000/cb', 'http://127.0.0.1:8740/api/x', 'http://[::1]:8787/callback', 'https://127.0.0.1:3000/cb', 'http://127.0.0.2:3000/cb', 'http://u:p@127.0.0.1:3000/cb', 'http://localhost.evil.com/cb', 'https://claude.ai.evil.com/api/mcp/auth_callback', 'javascript:alert(1)', 'http://localhost:1/cb#x'])
    assert.equal(redirectOk(bad), null, bad);
  assert.ok(sameRedirect('http://localhost:3000/callback', 'http://localhost:4555/callback'));
  assert.ok(!sameRedirect('http://localhost:3000/callback', 'http://localhost:4555/other'));
  assert.ok(!sameRedirect(WEB, 'https://claude.ai/api/mcp/auth_callback2'));
});

test('등록: 허용 밖 주소면 거절', () => {
  const o = createOAuth({ file: tmp() });
  assert.throws(() => o.register({ redirect_uris: ['https://evil.example/cb'] }), e => e.code === 'invalid_redirect_uri');
  assert.throws(() => o.register({ redirect_uris: [] }), e => e.code === 'invalid_redirect_uri');
});

test('허락 한 번 → code → 열쇠 → 식구 이름; 공개 상태 조회엔 코드가 없음', () => {
  const o = createOAuth({ file: tmp() });
  const c = o.register({ client_name: 'Claude', redirect_uris: [WEB] }), k = pkce();
  const a = o.authorize({ client_id: c.client_id, redirect_uri: WEB, response_type: 'code', code_challenge: k.c, code_challenge_method: 'S256', state: 'xyz' }, { defaultMember: () => '디아' });
  assert.equal(a.who.verified, true); assert.equal(a.member, '디아');
  assert.equal(o.status(a.id), 'wait');
  assert.throws(() => o.finish(a.id, a.secret), e => e.code === 'gone', '허락 전엔 코드 없음');
  o.decide(a.id, { allow: true });
  assert.equal(o.status(a.id), 'allowed');
  assert.throws(() => o.finish(a.id, 'wrong-secret'), e => e.code === 'gone', '남의 브라우저는 못 가져감');
  const back = new URL(o.finish(a.id, a.secret));
  assert.equal(back.origin + back.pathname, WEB); assert.equal(back.searchParams.get('state'), 'xyz');
  assert.equal(o.status(a.id), 'gone');
  const t = o.token({ grant_type: 'authorization_code', code: back.searchParams.get('code'), client_id: c.client_id, redirect_uri: WEB, code_verifier: k.v });
  assert.equal(t.token_type, 'Bearer'); assert.ok(t.refresh_token);
  assert.equal(o.memberOf(t.access_token), '디아');
  assert.equal(o.memberOf('nope'), null);
});

test('PKCE·주소·client가 안 맞거나 code를 두 번 쓰면 실패', () => {
  const o = createOAuth({ file: tmp() });
  const c = o.register({ client_name: 'Claude', redirect_uris: [WEB] });
  const base = { client_id: c.client_id, redirect_uri: WEB, response_type: 'code', code_challenge: pkce().c };
  assert.throws(() => o.authorize({ ...base, code_challenge_method: 'plain' }), e => e.code === 'invalid_request');
  assert.throws(() => o.authorize({ ...base, code_challenge_method: 'S256', redirect_uri: 'http://localhost:9/cb' }), e => e.code === 'invalid_redirect_uri');
  assert.throws(() => o.authorize({ ...base, code_challenge_method: 'S256', client_id: 'hj_none' }), e => e.code === 'invalid_client');
  const k = pkce();
  const a = o.authorize({ ...base, code_challenge: k.c, code_challenge_method: 'S256' }, { defaultMember: () => '디아' });
  o.decide(a.id, { allow: true });
  const code = new URL(o.finish(a.id, a.secret)).searchParams.get('code');
  assert.throws(() => o.token({ grant_type: 'authorization_code', code, client_id: c.client_id, redirect_uri: WEB, code_verifier: pkce().v }), e => e.code === 'invalid_grant');
  assert.throws(() => o.token({ grant_type: 'authorization_code', code, client_id: c.client_id, redirect_uri: WEB, code_verifier: k.v }), e => e.code === 'invalid_grant', '틀린 시도 뒤 code는 이미 버려짐');
});

test('미확인 앱은 식구를 미리 고르지 않음 — 허락할 때 식구를 정해야 함(교차 검토)', () => {
  const o = createOAuth({ file: tmp() });
  const c = o.register({ client_name: 'Claude', redirect_uris: ['http://localhost:5000/cb'] }), k = pkce();
  const a = o.authorize({ client_id: c.client_id, redirect_uri: 'http://localhost:7777/cb', response_type: 'code', code_challenge: k.c, code_challenge_method: 'S256' }, { defaultMember: () => '디아' });
  assert.equal(a.who.verified, false); assert.equal(a.member, null);
  assert.throws(() => o.decide(a.id, { allow: true }), e => e.code === 'member_required');
  o.decide(a.id, { allow: true, member: '새 식구' });
  assert.ok(o.finish(a.id, a.secret).startsWith('http://localhost:7777/cb?code='));
});

test('거절하면 코드 없음, 대기 요청은 5분 지나면 사라짐, 동시에 3개까지', () => {
  let t = 1e12; const o = createOAuth({ file: tmp(), now: () => t });
  const c = o.register({ client_name: 'Claude', redirect_uris: [WEB] });
  const req = () => o.authorize({ client_id: c.client_id, redirect_uri: WEB, response_type: 'code', code_challenge: pkce().c, code_challenge_method: 'S256' }, { defaultMember: () => '디아' });
  const a = req(); o.decide(a.id, { allow: false });
  assert.equal(o.status(a.id), 'denied'); assert.throws(() => o.finish(a.id, a.secret));
  req(); req(); req();
  assert.throws(() => req(), e => e.code === 'temporarily_unavailable');
  t += 5 * 60e3 + 1;
  assert.doesNotThrow(() => req());
});

test('refresh: 쓸 때마다 새 것, 옛 것이 다시 오면 그 연결만 전부 끊김(다른 연결은 그대로)', () => {
  const file = tmp(); const o = createOAuth({ file });
  const one = flow(o), two = flow(o, { member: '디아' });
  const r1 = o.token({ grant_type: 'refresh_token', refresh_token: one.t.refresh_token, client_id: one.c.client_id });
  assert.notEqual(r1.refresh_token, one.t.refresh_token);
  assert.equal(o.memberOf(r1.access_token), '디아');
  // 옛 refresh 재사용 → 그 연결 끊김
  assert.throws(() => o.token({ grant_type: 'refresh_token', refresh_token: one.t.refresh_token, client_id: one.c.client_id }), e => e.code === 'invalid_grant');
  assert.equal(o.memberOf(r1.access_token), null);
  assert.throws(() => o.token({ grant_type: 'refresh_token', refresh_token: r1.refresh_token, client_id: one.c.client_id }), e => e.code === 'invalid_grant');
  // 다른 연결은 살아 있음
  assert.equal(o.memberOf(two.t.access_token), '디아');
  // 한집을 다시 켠 뒤에도 같음(파일에서 다시 읽기)
  const again = createOAuth({ file });
  assert.equal(again.memberOf(two.t.access_token), '디아');
  assert.equal(again.memberOf(r1.access_token), null);
});

test('다시 켠 뒤 옛 refresh가 와도 그 연결 끊김', () => {
  const file = tmp(); const o = createOAuth({ file });
  const one = flow(o);
  const r1 = o.token({ grant_type: 'refresh_token', refresh_token: one.t.refresh_token, client_id: one.c.client_id });
  const again = createOAuth({ file });
  assert.throws(() => again.token({ grant_type: 'refresh_token', refresh_token: one.t.refresh_token, client_id: one.c.client_id }), e => e.code === 'invalid_grant');
  assert.equal(again.memberOf(r1.access_token), null);
});

test('access는 1시간 뒤 만료, 내보내기 뒤엔 access·refresh 둘 다 실패', () => {
  let t = 1e12; const o = createOAuth({ file: tmp(), now: () => t });
  const one = flow(o);
  t += 3600e3 + 1; assert.equal(o.memberOf(one.t.access_token), null);
  const r = o.token({ grant_type: 'refresh_token', refresh_token: one.t.refresh_token, client_id: one.c.client_id });
  assert.equal(o.memberOf(r.access_token), '디아');
  const [g] = o.list(); assert.equal(g.app, 'Claude');
  o.revoke(g.id);
  assert.equal(o.memberOf(r.access_token), null);
  assert.throws(() => o.token({ grant_type: 'refresh_token', refresh_token: r.refresh_token, client_id: one.c.client_id }), e => e.code === 'invalid_grant');
});

test('파일엔 열쇠 원문이 없음(해시만)', () => {
  const file = tmp(); const o = createOAuth({ file });
  const one = flow(o);
  const raw = fs.readFileSync(file, 'utf8');
  for (const v of [one.t.access_token, one.t.refresh_token]) assert.ok(!raw.includes(v));
});
