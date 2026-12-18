'use strict';
// 한집 문 OAuth ("oauth 인증 방식부터", "복잡하면 안되 마우스 클릭으로 연결"). 설계: docs/oauth-door.md
// 사람이 하는 일 = 커넥터에 주소 넣기 + [허락] 한 번. 열쇠는 사람 눈에 안 보인다.
// - 앱 등록(RFC 7591): 돌아갈 주소는 확인된 앱 콜백(Claude·ChatGPT·Antigravity·Grok·Cursor), http://localhost:<포트> 만(127.0.0.1·[::1]은 방장 쿠키가 따라가서 안 받음 — 교차 검토).
// - 허락: 요청을 연 그 브라우저가 [허락]을 누른다. 그 브라우저에 방장의 한집 세션이 있거나(문 쪽 폰 세션), 한집 화면(잠금)에서 허락한 뒤
//   요청을 연 브라우저가 자기 요청 비밀을 내고 코드를 받아 간다. 공개 상태 조회는 상태만 — 코드는 절대 안 준다.
// - code: 1번만, 60초, PKCE S256, 클라이언트·돌아갈 주소·식구에 묶임. access 1시간, refresh 30일(쓸 때마다 새로; 옛 것 다시 오면 그 연결 전부 끊기).
// - 파일엔 해시만. 열쇠·비밀은 로그·화면·오류에 안 찍는다. 외부 의존성 없음.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const ACCESS_MS = HOUR, REFRESH_MS = 30 * DAY, CODE_MS = MIN, PENDING_MS = 5 * MIN, MAX_PENDING = 3, MAX_CLIENTS = 50;
const sha = v => crypto.createHash('sha256').update('hj-oauth:' + String(v)).digest('hex');
const rnd = (n = 32) => crypto.randomBytes(n).toString('base64url');
const b64s256 = v => crypto.createHash('sha256').update(String(v)).digest('base64url');
const fail = code => Object.assign(new Error(code), { code });

// 돌아갈 주소 허용 목록. 정확히 일치하는 것만(와일드카드 없음). 여기 있는 주소로 돌아가는 앱만 "확인된 앱"(이름도 여기서 정함 — 앱이 적은 이름은 안 믿음)
// claude.ai 웹·데스크톱·폰·Cowork는 이 하나를 쓴다(claude.com/docs/connectors/building/authentication, 12-15 확인)
// ChatGPT: issuer 확인(iss)을 지원하는 서버면 고정 주소, 아니면 연결마다 /connector/oauth/<id>(developers.openai.com/apps-sdk/build/auth, 12-15 확인)
const WEB_CALLBACKS = new Map([['https://claude.ai/api/mcp/auth_callback', 'Claude'], ['https://chatgpt.com/connector_platform_oauth_redirect', 'ChatGPT'],
  // Antigravity: 앱·CLI·IDE / 원격 에이전트(antigravity.google/docs/mcp, 12-15 확인). 돌아간 화면의 코드를 사람이 붙여 넣는다
  ['https://antigravity.google/oauth-callback', 'Antigravity'], ['https://antigravity.google.com/oauth/callback', 'Antigravity'],
]);
// Grok(grok.com 사용자 지정 커넥터): 돌아갈 주소가 grok.com/connectors… 아래에서 바뀌어 왔다(…/oauth/callback → …-oauth-exchange-code/, 12-16 확인). 그 아래만 허용
const webApp = uri => WEB_CALLBACKS.get(uri) || (/^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,100}$/.test(uri) ? 'ChatGPT' : null)
  || (/^https:\/\/grok\.com\/connectors(?:-oauth-exchange-code\/?|\/oauth\/callback\/?)$/.test(uri) ? 'Grok' : null)
  // Cursor 에이전트·Grok Bot(Cursor가 만듦): 공식 클라이언트 문서 cursor.com/oauth/mcp-client.json 의 https 콜백(12-16 확인,
  // forum.cursor.com/t/171877). #144·#145는 기록이 80자에서 잘린 걸 보고 잘못 짚었음
  || (/^https:\/\/(?:www\.)?cursor\.com\/(?:agents|bot)\/mcp\/oauth\/callback$/.test(uri) ? 'Cursor' : null);
// localhost만. 127.0.0.1·[::1]은 안 받는다 — 한집이 127.0.0.1:8740이라 쿠키는 포트를 안 가려서, 그리로 돌려보내면 방장 쿠키가 따라감(교차 검토).
// 12-16 #141에서 잠깐 넓혔다가 되돌림(Grok 앱 실패 원인도 아니었음 — 등록 요청 자체가 안 옴)
const LOOPBACK = new Set(['localhost']);
function redirectOk(uri) {
  if (webApp(uri)) return 'web';
  let u; try { u = new URL(uri); } catch { return null; }
  // 내 PC로 돌아가는 주소: http://localhost:<포트> — RFC 8252 §7.3
  if (u.protocol === 'http:' && LOOPBACK.has(u.hostname) && !u.username && !u.password && !u.hash) return 'local';
  return null;
}
// 등록된 주소와 같은가: localhost는 포트를 빼고 비교(Claude Code처럼 세션마다 포트가 바뀌는 앱 — RFC 8252 §7.3)
function sameRedirect(registered, uri) {
  if (registered === uri) return true;
  let a, b; try { a = new URL(registered); b = new URL(uri); } catch { return false; }
  return a.protocol === 'http:' && b.protocol === 'http:' && LOOPBACK.has(a.hostname) && a.hostname === b.hostname &&
    a.pathname === b.pathname && a.search === b.search && !b.username && !b.password && !b.hash;
}

function createOAuth({ file, io = fs, now = Date.now, log = () => {} } = {}) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw fail('OAUTH_CONFIG');
  let db = { clients: {}, grants: {}, used: {} };   // grants: id → { member, client, refresh(hash), refreshExp, access: {hash: exp}, made, used }
  try { const j = JSON.parse(io.readFileSync(file, 'utf8')); if (j && typeof j === 'object') db = { clients: j.clients || {}, grants: j.grants || {}, used: j.used || {} }; } catch { /* 처음 */ }
  const pending = new Map();   // 메모리에만: id → { client, redirect, state, challenge, member, secretHash, made, status, code? }
  const codes = new Map();     // 코드 해시 → { grantSeed, client, redirect, challenge, member, exp }
  const save = () => {
    io.mkdirSync(path.dirname(file), { recursive: true });
    io.writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 });
    io.renameSync(file + '.tmp', file);
  };
  const sweep = () => {
    const t = now();
    for (const [id, p] of pending) if (t - p.made > PENDING_MS) pending.delete(id);
    for (const [h, c] of codes) if (t > c.exp) codes.delete(h);
    for (const [id, g] of Object.entries(db.grants)) {
      if (t > g.refreshExp) { delete db.grants[id]; continue; }
      for (const [h, exp] of Object.entries(g.access)) if (t > exp) delete g.access[h];
    }
    for (const [h, u] of Object.entries(db.used)) if (t - u.at > REFRESH_MS) delete db.used[h];
  };

  function register(meta = {}) {
    const asked = Array.isArray(meta.redirect_uris) ? meta.redirect_uris.map(String) : [];
    // 받을 수 있는 주소만 남기고 나머지는 뺀다(응답에 남은 것만 돌려줌 — RFC 7591 §3.2.1). Grok Bot은 cursor://·127.0.0.1까지 6개를 한꺼번에 올림(12-16).
    // 뺀 주소로 허락을 청하면 그때 거절된다. 남는 게 하나도 없으면 등록 거절
    const uris = [...new Set(asked.slice(0, 12).filter(u => redirectOk(u)))].slice(0, 5);
    if (!uris.length) throw fail('invalid_redirect_uri');
    if (Object.keys(db.clients).length >= MAX_CLIENTS) { // 오래된 것부터 정리(연결이 없는 등록만)
      const live = new Set(Object.values(db.grants).map(g => g.client));
      const old = Object.entries(db.clients).filter(([id]) => !live.has(id)).sort((a, b) => a[1].made - b[1].made)[0];
      if (!old) throw fail('too_many_clients'); delete db.clients[old[0]];
    }
    const id = 'hj_' + rnd(16);
    const name = String(meta.client_name || '').replace(/[\x00-\x1f<>]/g, '').slice(0, 60) || '이름 없는 앱';
    db.clients[id] = { name, uris, made: now() };
    save();
    return { client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
  }

  // 앱 이름은 앱이 스스로 적은 것 — 돌아갈 곳이 Claude 공식 콜백일 때만 "Claude"로 믿고, 나머지는 "미확인 앱"(교차 검토)
  const describe = (client, redirect) => {
    const kind = redirectOk(redirect);
    const host = (() => { try { return new URL(redirect).host; } catch { return '?'; } })();
    return { name: kind === 'web' ? webApp(redirect) : client.name, host, verified: kind === 'web', kind };
  };

  function authorize(q = {}, { defaultMember = () => null } = {}) {
    sweep();
    const client = db.clients[q.client_id];
    if (!client) throw fail('invalid_client');
    const redirect = String(q.redirect_uri || '');
    if (!client.uris.some(r => sameRedirect(r, redirect))) throw fail('invalid_redirect_uri');
    if (q.response_type !== 'code') throw fail('unsupported_response_type');
    if (q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(String(q.code_challenge || ''))) throw fail('invalid_request');
    if ([...pending.values()].filter(p => p.status === 'wait').length >= MAX_PENDING) throw fail('temporarily_unavailable');
    const who = describe(client, redirect);
    const id = rnd(12), secret = rnd(24);
    let member = null; if (who.verified) { try { member = defaultMember(who) || null; } catch { member = null; } }
    pending.set(id, { client: q.client_id, redirect, state: String(q.state || '').slice(0, 500), challenge: q.code_challenge, member,
      secretHash: sha(secret), made: now(), status: 'wait', who });
    return { id, secret, who, member };
  }

  // 공개 상태 조회 — 상태만(코드 없음)
  const status = id => { sweep(); const p = pending.get(String(id)); return p ? p.status : 'gone'; };
  // 한집 화면(잠금)·방장 세션이 확인된 브라우저에서만 부른다(부르는 쪽 책임). member 없으면 거절.
  function decide(id, { allow, member } = {}) {
    sweep();
    const p = pending.get(String(id)); if (!p || p.status !== 'wait') throw fail('gone');
    if (!allow) { p.status = 'denied'; return { ok: true }; }
    const m = member || p.member; if (!m) throw fail('member_required');
    p.member = m; p.status = 'allowed'; return { ok: true };
  }
  // 요청을 연 브라우저가 자기 비밀을 내고 코드를 받아 간다(허락된 뒤 한 번만)
  function finish(id, secret) {
    sweep();
    const p = pending.get(String(id));
    if (!p || p.status !== 'allowed' || !secret || sha(secret) !== p.secretHash) throw fail('gone');
    pending.delete(String(id));
    const code = rnd(32);
    codes.set(sha(code), { client: p.client, redirect: p.redirect, challenge: p.challenge, member: p.member, exp: now() + CODE_MS });
    const u = new URL(p.redirect); u.searchParams.set('code', code); if (p.state) u.searchParams.set('state', p.state);
    return u.toString();
  }
  const listPending = () => { sweep(); return [...pending.entries()].filter(([, p]) => p.status === 'wait').map(([id, p]) => ({ id, ...p.who, member: p.member, made: p.made })); };

  function issue(grantId) {
    const g = db.grants[grantId], access = rnd(32), refresh = rnd(32);
    if (g.refresh) db.used[g.refresh] = { grant: grantId, at: now() };
    g.access[sha(access)] = now() + ACCESS_MS; g.refresh = sha(refresh); g.refreshExp = now() + REFRESH_MS; g.used = now();
    save();
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh };
  }
  function token(form = {}) {
    sweep();
    if (form.grant_type === 'authorization_code') {
      const h = sha(String(form.code || '')), c = codes.get(h);
      codes.delete(h);   // 맞든 틀리든 한 번만
      if (!c || c.client !== form.client_id || c.redirect !== form.redirect_uri || b64s256(String(form.code_verifier || '')) !== c.challenge) throw fail('invalid_grant');
      const id = 'g_' + rnd(12);
      db.grants[id] = { member: c.member, client: c.client, refresh: '', refreshExp: 0, access: {}, made: now(), used: now() };
      log(`앱 연결 허락: ${db.clients[c.client]?.name || '?'} → ${c.member}`);
      return issue(id);
    }
    if (form.grant_type === 'refresh_token') {
      const h = sha(String(form.refresh_token || ''));
      const gid = Object.keys(db.grants).find(k => db.grants[k].refresh === h);
      if (!gid) {
        // 이미 쓴 refresh가 다시 옴 → 그 연결 전부 끊기(다른 연결은 그대로)
        const u = db.used[h]; if (u && db.grants[u.grant]) { log(`앱 연결 끊음: 옛 열쇠가 다시 쓰임(${db.grants[u.grant].member})`); delete db.grants[u.grant]; save(); }
        throw fail('invalid_grant');
      }
      if (db.grants[gid].client !== form.client_id) throw fail('invalid_grant');
      return issue(gid);
    }
    throw fail('unsupported_grant_type');
  }
  // /mcp Bearer: access 열쇠 → 식구 이름
  function memberOf(access) {
    if (!access) return null;
    const h = sha(access), t = now();
    for (const g of Object.values(db.grants)) { const exp = g.access[h]; if (exp && t <= exp) return g.member; }
    return null;
  }
  const list = () => { sweep(); return Object.entries(db.grants).map(([id, g]) => ({ id, member: g.member, app: db.clients[g.client]?.name || '?', made: g.made, used: g.used })); };
  function revoke(id) { if (!db.grants[id]) throw fail('gone'); delete db.grants[id]; save(); return { ok: true }; }
  const revokeMember = name => { let n = 0; for (const [id, g] of Object.entries(db.grants)) if (g.member === name) { delete db.grants[id]; n++; } if (n) save(); return n; };

  return { register, authorize, status, decide, finish, listPending, token, memberOf, list, revoke, revokeMember };
}

module.exports = { createOAuth, redirectOk, sameRedirect, WEB_CALLBACKS };
