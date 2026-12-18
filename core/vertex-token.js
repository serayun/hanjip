'use strict';
// Vertex AI(구글 클라우드 크레딧)로 API 일꾼을 부를 때 쓰는 한 시간짜리 출입증(액세스 토큰) — 17:56 "지금 만들어줘".
// - 이 PC에 gcloud가 만들어 둔 로그인 파일(ADC json) 경로만 설정에 있다. 키 보관함·코드·Git엔 아무것도 안 넣는다.
// - 파일 안 비밀값(refresh_token·private_key)은 이 모듈 밖으로 나가지 않는다. 오류에도 회사 응답 원문을 넣지 않는다.
// - 토큰은 구글 토큰 주소(oauth2.googleapis.com) 한 곳에서만 받고, 끝나기 5분 전에 새로 받는다.
const fs = require('node:fs');
const https = require('node:https');
const crypto = require('node:crypto');
const { localFile } = require('./vertex-config');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const fail = code => Object.assign(new Error(code), { code });

function readCredentials(file, io) {
  if (!localFile(file)) throw fail('VERTEX_CREDENTIALS'); // 네트워크 공유 경로는 열지도 않음(교차 검토 P1-1)
  let data;
  try { data = JSON.parse(io.readFileSync(file, 'utf8')); } catch { throw fail('VERTEX_CREDENTIALS'); }
  if (data?.type === 'authorized_user' && [data.client_id, data.client_secret, data.refresh_token].every(x => typeof x === 'string' && x))
    return { type: 'user', clientId: data.client_id, clientSecret: data.client_secret, refreshToken: data.refresh_token };
  if (data?.type === 'service_account' && typeof data.client_email === 'string' && typeof data.private_key === 'string' && data.private_key.includes('PRIVATE KEY'))
    return { type: 'service', email: data.client_email, privateKey: data.private_key };
  throw fail('VERTEX_CREDENTIALS');
}

function body(cred, now) {
  if (cred.type === 'user')
    return new URLSearchParams({ grant_type: 'refresh_token', client_id: cred.clientId, client_secret: cred.clientSecret, refresh_token: cred.refreshToken }).toString();
  const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url');
  const iat = Math.floor(now / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: cred.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
  let sig; try { sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), cred.privateKey).toString('base64url'); } catch { throw fail('VERTEX_CREDENTIALS'); }
  return new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }).toString();
}

// 실제 HTTPS 요청(시험에서는 post를 바꿔 끼운다). 주소는 TOKEN_URL로 고정.
function httpsPost(text, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const req = https.request(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(text) } }, res => {
      let out = '', size = 0, done = false; res.setEncoding('utf8');
      const stop = () => { if (!done) { done = true; reject(fail('VERTEX_TOKEN')); } }; // 응답이 중간에 끊겨도 기다리지 않음(교차 검토 P1-4)
      res.on('data', d => { out += d; size += Buffer.byteLength(d); if (size > 65536) { req.destroy(); stop(); } }); // 바이트로 셈(교차 검토)
      res.on('end', () => { if (!done) { done = true; resolve({ status: res.statusCode, text: out }); } });
      res.on('aborted', stop); res.on('error', stop); res.on('close', stop);
    });
    req.setTimeout(timeoutMs, () => req.destroy(fail('VERTEX_TOKEN')));
    req.on('error', () => reject(fail('VERTEX_TOKEN'))); req.on('close', () => reject(fail('VERTEX_TOKEN')));
    req.end(text);
  });
}

// credentials: ADC json 절대 경로. 돌려주는 함수는 부를 때마다 유효한 토큰 문자열을 준다(캐시).
function createVertexToken({ credentials, io = fs, post = httpsPost, now = () => Date.now() } = {}) {
  let cached = null, pending = null;
  return async function readToken() {
    if (cached && cached.until > now()) return cached.token;
    if (pending) return pending;
    pending = (async () => {
      const cred = readCredentials(credentials, io);
      let res; try { res = await post(body(cred, now())); } catch { throw fail('VERTEX_TOKEN'); }
      let data = null; try { data = JSON.parse(res.text); } catch { data = null; }
      const token = data?.access_token, life = Number(data?.expires_in);
      if (res.status !== 200 || typeof token !== 'string' || token.length < 16 || token.length > 4096 || /\s/.test(token)) throw fail('VERTEX_TOKEN');
      cached = { token, until: now() + Math.max(60, (Number.isFinite(life) ? life : 3600) - 300) * 1000 };
      return token;
    })();
    try { return await pending; } finally { pending = null; }
  };
}

module.exports = { createVertexToken, TOKEN_URL };
