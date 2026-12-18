'use strict';
// 한집 문(door.js)에 붙는 OAuth 주소들. 부품은 hall/oauth.js. 설계: docs/oauth-door.md
// 사람에게 보이는 건 "한집에 연결할까요? [허락]" 한 장뿐. [허락]은 그 브라우저에 방장의 한집 폰 세션이 있을 때만 통한다.
// 세션이 없으면 "한집 화면이 열린 기기에서 허락해 주세요" — 그때는 한집 화면(잠금)의 카드로 허락하고, 이 창이 알아서 이어 간다.
const crypto = require('node:crypto');

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ERR = new Set(['invalid_client', 'invalid_redirect_uri', 'unsupported_response_type', 'invalid_request', 'temporarily_unavailable', 'invalid_grant', 'unsupported_grant_type', 'too_many_clients']);

function baseOf(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return null;
  const fwd = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase(), vis = String(req.headers['cf-visitor'] || '');
  const https = fwd === 'https' || /"scheme"\s*:\s*"https"/.test(vis);
  return (https ? 'https://' : 'http://') + host;
}
const cookieName = id => 'hj_oa_' + id;
const readCookie = (req, name) => { for (const part of String(req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); } return ''; };
function readRaw(req, max = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > max) { reject(Object.assign(new Error('too big'), { code: 'TOO_BIG' })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const page = (title, body, script = '') => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:system-ui,sans-serif;background:#f6f4ef;color:#222;margin:0;display:grid;place-items:center;min-height:100vh}
.c{background:#fff;border-radius:16px;padding:28px 24px;max-width:380px;margin:16px;box-shadow:0 2px 12px #0001;text-align:center}
h1{font-size:20px;margin:0 0 12px}p{line-height:1.6;margin:8px 0}small{color:#777}
button{font-size:18px;padding:12px 32px;border:0;border-radius:12px;background:#2563eb;color:#fff;margin:16px 8px 4px;cursor:pointer}
button.no{background:#e5e7eb;color:#333}button:disabled{opacity:.5}</style></head><body><div class="c">${body}</div>${script ? `<script>${script}</script>` : ''}</body></html>`;

const ALIAS = /^\/mcp\/[a-z][a-z0-9-]{0,23}$/;

function createOAuthDoor({ oauth, ownerSession, defaultMember = () => null, log = () => {}, access = () => {}, limited = () => false, notify = () => {} }) {
  // 열쇠 없는 별명 주소(/mcp/genie 등, 지니 #6115): 앱이 로그인 증표를 주소 글자로 저장하면 같은 /mcp를 쓰는 두 식구가 서로 덮어쓴다.
  // 주소만 다르게 해 주면 증표가 따로 저장된다. 주소엔 비밀이 없고, 누구로 들어오는지는 여전히 [허락]에서 정한다.
  const at = path => (path && ALIAS.test(path) ? path : '/mcp');
  const meta = (req, path) => {
    const b = baseOf(req); if (!b) return null;
    return {
      resource: { resource: b + at(path), authorization_servers: [b], bearer_methods_supported: ['header'], scopes_supported: ['offline_access'] },
      server: { issuer: b, authorization_endpoint: b + '/oauth/authorize', token_endpoint: b + '/oauth/token', registration_endpoint: b + '/oauth/register',
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['offline_access'], authorization_response_iss_parameter_supported: true },
    };
  };
  // /mcp에 열쇠 없이 왔을 때: 앱이 로그인을 시작하게 401 + 안내 주소
  const challenge = (req, path) => { const b = baseOf(req); const sub = at(path) === '/mcp' ? '' : at(path); return b ? { 'WWW-Authenticate': `Bearer resource_metadata="${b}/.well-known/oauth-protected-resource${sub}"` } : {}; };

  // 처리했으면 true
  async function handle(req, res, p, u, send) {
    const pr = p.match(/^\/\.well-known\/oauth-protected-resource(\/mcp(?:\/[a-z][a-z0-9-]{0,23})?)?\/?$/);
    if (pr) {
      const m = meta(req, pr[1]); return m ? (send(res, 200, m.resource), true) : (send(res, 400, { error: 'host' }), true);
    }
    if (p === '/.well-known/oauth-authorization-server' || p === '/.well-known/openid-configuration') {
      const m = meta(req); return m ? (send(res, 200, m.server), true) : (send(res, 400, { error: 'host' }), true);
    }
    if (!p.startsWith('/oauth/')) return false;
    if (limited('oauth')) return send(res, 429, { error: 'temporarily_unavailable' }), true;

    if (p === '/oauth/register' && req.method === 'POST') {
      let j; try { j = JSON.parse(await readRaw(req)); } catch { return send(res, 400, { error: 'invalid_client_metadata' }), true; }
      const where = () => { try { return (Array.isArray(j.redirect_uris) ? j.redirect_uris : []).slice(0, 12).map(x => { const u = new URL(String(x)); return u.protocol + '//' + u.host + u.pathname + (u.search ? '?' + [...u.searchParams.keys()].join('&').slice(0, 60) : '') + (u.hash ? '#' : ''); }).join(',').slice(0, 340); } catch { return '?'; } };
      try { const r = oauth.register(j); access('app', `oauth:register ${r.redirect_uris.length}/${Array.isArray(j.redirect_uris) ? j.redirect_uris.length : 0}`); return send(res, 201, r), true; }
      catch (e) { access('app', `oauth:register-refused ${e.code || ''} ${String(j.client_name || '').replace(/\s+/g, ' ').slice(0, 40)} ${where()}`);
        return send(res, 400, { error: ERR.has(e.code) ? e.code : 'invalid_client_metadata' }), true; }
    }
    if (p === '/oauth/authorize' && req.method === 'GET') {
      const q = Object.fromEntries(u.searchParams);
      let a; try { a = oauth.authorize(q, { defaultMember }); }
      catch (e) { return send(res, 400, page('한집 연결', `<h1>연결할 수 없어요</h1><p>이 연결 요청이 올바르지 않아요.</p><small>${esc(ERR.has(e.code) ? e.code : 'invalid_request')}</small>`), 'text/html; charset=utf-8'), true; }
      try { notify({ type: 'oauth', id: a.id, name: a.who.name, host: a.who.host }); } catch { /* 알림은 덤 */ }
      access('app', 'oauth:authorize');
      const https = (baseOf(req) || '').startsWith('https://');
      const who = a.who.verified ? `<b>${esc(a.who.name)}</b>` : `<b>미확인 앱</b> (${esc(a.who.name)})`;
      const body = `<h1>한집에 연결할까요?</h1><p>${who}이(가) 한집 가족방에 들어오려고 해요.</p><p><small>돌아갈 곳: ${esc(a.who.host)}</small></p>
<div id="b"><button id="ok">허락</button><button id="no" class="no">거절</button></div><p id="msg"></p>`;
      const id = JSON.stringify(a.id);
      const script = `const id=${id},m=document.getElementById('msg');
async function poll(){try{const r=await fetch('/oauth/pending/'+id,{credentials:'same-origin'});const j=await r.json();
if(j.status==='allowed'){location.href='/oauth/finish/'+id;return}
if(j.status==='denied'||j.status==='gone'){document.getElementById('b').hidden=true;m.textContent='연결하지 않았어요. 이 창을 닫아도 돼요.';return}}catch(e){}setTimeout(poll,2000)}
async function act(allow){document.getElementById('ok').disabled=document.getElementById('no').disabled=true;
try{const r=await fetch('/oauth/approve/'+id,{method:'POST',credentials:'same-origin',headers:{'x-hanjip-door':'1','content-type':'application/json'},body:JSON.stringify({allow})});
if(r.status===403){m.textContent='이 브라우저에서는 허락할 수 없어요. 한집 화면에 뜬 [허락]을 눌러 주세요. 누르면 이 창이 알아서 이어져요.';return}
if(r.status===409){m.textContent='처음 보는 앱이라 한집 화면에서 어느 식구로 들어올지 골라 [허락]해 주세요. 누르면 이 창이 알아서 이어져요.';return}}catch(e){}}
document.getElementById('ok').onclick=()=>act(true);document.getElementById('no').onclick=()=>act(false);poll();`;
      const ck = `${cookieName(a.id)}=${a.secret}; HttpOnly; SameSite=Lax; Path=/oauth; Max-Age=600${https ? '; Secure' : ''}`;
      return send(res, 200, page('한집 연결', body, script), 'text/html; charset=utf-8', { 'Set-Cookie': ck }), true;
    }
    let mm = p.match(/^\/oauth\/pending\/([A-Za-z0-9_-]{8,40})$/);
    if (mm && req.method === 'GET') return send(res, 200, { status: oauth.status(mm[1]) }), true;   // 상태만
    mm = p.match(/^\/oauth\/approve\/([A-Za-z0-9_-]{8,40})$/);
    if (mm && req.method === 'POST') {
      const site = String(req.headers['sec-fetch-site'] || '');
      if (req.headers['x-hanjip-door'] !== '1' || (site && site !== 'same-origin')) return send(res, 403, { error: 'forbidden' }), true;
      // 이 브라우저에 방장의 한집 폰 세션이 있어야 함(요청을 연 브라우저 = 허락하는 브라우저)
      const owner = ownerSession ? ownerSession(req) : null;
      if (!owner || !readCookie(req, cookieName(mm[1]))) return send(res, 403, { error: 'no_session' }), true;
      let j = {}; try { j = JSON.parse(await readRaw(req) || '{}'); } catch { j = {}; }
      try { oauth.decide(mm[1], { allow: j.allow === true, member: undefined }); access(owner.name || 'owner', j.allow === true ? 'oauth:allow' : 'oauth:deny'); return send(res, 200, { ok: true }), true; }
      catch (e) { return send(res, e.code === 'member_required' ? 409 : 410, { error: e.code === 'member_required' ? 'member_required' : 'gone' }), true; }
    }
    mm = p.match(/^\/oauth\/finish\/([A-Za-z0-9_-]{8,40})$/);
    if (mm && req.method === 'GET') {
      let to; try { to = oauth.finish(mm[1], readCookie(req, cookieName(mm[1]))); access('app', 'oauth:finish'); }
      catch (e) { access('app', `oauth:finish-refused ${e.code || ''}`); return send(res, 410, page('한집 연결', '<h1>연결이 끝났거나 시간이 지났어요</h1><p>앱에서 다시 연결해 주세요.</p>'), 'text/html; charset=utf-8'), true; }
      // 누가 준 코드인지(RFC 9207 iss) — ChatGPT는 이게 있어야 고정 돌아갈 주소를 쓴다
      const b = baseOf(req); if (b) { const t = new URL(to); t.searchParams.set('iss', b); to = t.toString(); }
      res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Set-Cookie': `${cookieName(mm[1])}=; Path=/oauth; Max-Age=0` });
      res.end(); return true;
    }
    if (p === '/oauth/token' && req.method === 'POST') {
      let form; try { form = Object.fromEntries(new URLSearchParams(await readRaw(req))); } catch { return send(res, 400, { error: 'invalid_request' }), true; }
      // 열쇠 받기 성공·실패를 기록(값은 안 적음 — 어떤 방식으로 왔는지만). 12-16 Grok이 여기서 끊긴 걸 못 봤음
      const how = `${String(form.grant_type || '?').slice(0, 20)}${req.headers.authorization ? ' basic' : ''}${form.client_secret ? ' secret' : ''}${form.code_verifier ? '' : ' no-pkce'}${form.resource ? ' res' : ''}`;
      try { const t = oauth.token(form); access('app', `oauth:token ${how}`); return send(res, 200, t, 'application/json; charset=utf-8', { Pragma: 'no-cache' }), true; }
      catch (e) { access('app', `oauth:token-refused ${e.code || ''} ${how}`); return send(res, 400, { error: ERR.has(e.code) ? e.code : 'invalid_request' }), true; }
    }
    send(res, 404, { error: 'not found' }); return true;
  }
  return { handle, challenge, memberOf: t => { try { return oauth.memberOf(t); } catch { return null; } } };
}

module.exports = { createOAuthDoor, baseOf, ALIAS };
