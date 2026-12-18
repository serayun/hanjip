'use strict';
// 방장 폰 웹 푸시("날 호출하면 알림"): 외부 의존성 없이 Node 기본 crypto만.
// - VAPID(RFC 8292) 서명 + 내용 암호화(RFC 8291, aes128gcm)
// - 구독·열쇠는 .local/push/ 에만. 잠금화면용이라 글 내용은 안 보냄(누가·어느 방만).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const b64u = buf => Buffer.from(buf).toString('base64url');
const unb64u = s => Buffer.from(String(s), 'base64url');
// 받아 주는 푸시 서버만(엉뚱한 주소로 요청을 보내지 않게)
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];

function encrypt(payload, { p256dh, auth }) {
  const ua = unb64u(p256dh), secret = unb64u(auth);
  if (ua.length !== 65 || ua[0] !== 4 || secret.length !== 16) throw Object.assign(new Error('bad keys'), { code: 'PUSH_KEYS' });
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const as = ecdh.getPublicKey(), shared = ecdh.computeSecret(ua);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, secret, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, body]);
}

function createPush({ dir, io = fs, fetchFn = (...a) => fetch(...a), log = () => {}, now = Date.now, subject = 'https://serayun.com' } = {}) {
  const keyFile = path.join(dir, 'vapid.json'), subFile = path.join(dir, 'subs.json');
  const write = (f, v) => { io.mkdirSync(dir, { recursive: true, mode: 0o700 }); io.writeFileSync(f + '.tmp', JSON.stringify(v), { mode: 0o600 }); try { io.chmodSync(f + '.tmp', 0o600); } catch { /* 윈도 등 */ } io.renameSync(f + '.tmp', f); };
  let keys = null;
  function vapid() {
    if (keys) return keys;
    try { const j = JSON.parse(io.readFileSync(keyFile, 'utf8')); keys = { priv: crypto.createPrivateKey({ key: j, format: 'jwk' }), pub: j.pub }; return keys; } catch { /* 없음 → 새로 */ }
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pj = publicKey.export({ format: 'jwk' }), pub = b64u(Buffer.concat([Buffer.from([4]), unb64u(pj.x), unb64u(pj.y)]));
    write(keyFile, { ...privateKey.export({ format: 'jwk' }), pub });
    keys = { priv: privateKey, pub }; return keys;
  }
  const subs = () => { try { return JSON.parse(io.readFileSync(subFile, 'utf8')) || []; } catch { return []; } };
  function checkSub(s) {
    let u; try { u = new URL(String(s?.endpoint || '')); } catch { u = null; }
    if (!u || u.protocol !== 'https:' || !PUSH_HOSTS.some(re => re.test(u.hostname)) || String(s.endpoint).length > 1000) throw Object.assign(new Error('endpoint'), { code: 'PUSH_ENDPOINT' });
    const p256dh = String(s?.keys?.p256dh || ''), auth = String(s?.keys?.auth || '');
    if (!/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) throw Object.assign(new Error('keys'), { code: 'PUSH_KEYS' });
    return { endpoint: u.href, keys: { p256dh, auth } };
  }
  // sess = 그 폰 연결의 해시(쿠키 값 아님). 보낼 때 그 연결이 아직 살아 있는지 물어본다.
  let allowed = () => true;
  function subscribe(s, label = '', sess = '') {
    const sub = checkSub(s); const list = subs().filter(x => x.endpoint !== sub.endpoint);
    list.push({ ...sub, label: String(label).slice(0, 60), made: new Date(now()).toISOString(), ...(/^[a-f0-9]{64}$/.test(String(sess)) ? { sess: String(sess) } : {}) });
    write(subFile, list.slice(-10)); return { ok: true, count: Math.min(list.length, 10) };
  }
  function unsubscribe(endpoint) { const list = subs(); const next = list.filter(x => x.endpoint !== String(endpoint)); write(subFile, next); return { ok: true, removed: list.length - next.length }; }
  function jwt(aud) {
    const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), body = b64u(JSON.stringify({ aud, exp: Math.floor(now() / 1000) + 12 * 3600, sub: subject }));
    const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: vapid().priv, dsaEncoding: 'ieee-p1363' });
    return `${head}.${body}.${b64u(sig)}`;
  }
  // 연결이 살아 있는 구독 기기에만 보냄(끊은 폰·방장 열쇠가 바뀐 폰은 목록에서도 뺌 — 세라 12-13). 404/410(구독 끝남)도 뺌. 내용·주소는 기록에 안 남김.
  async function send(note) {
    const all = subs(); let ok; try { ok = all.map(s => !!allowed(s)); } catch { return { sent: 0 }; }   // 물어볼 수 없으면 보내지 않는다
    const list = all.filter((s, i) => ok[i]);
    if (list.length !== all.length) write(subFile, list);
    if (!list.length) return { sent: 0 };
    const payload = JSON.stringify({ title: String(note.title || '한집').slice(0, 60), body: String(note.body || '').slice(0, 140), tag: String(note.tag || 'hanjip').slice(0, 40), url: '/m' });
    let sent = 0; const dead = new Set();
    await Promise.all(list.map(async s => {
      try {
        const aud = new URL(s.endpoint).origin;
        const r = await fetchFn(s.endpoint, { method: 'POST', body: encrypt(payload, s.keys), headers: {
          Authorization: `vapid t=${jwt(aud)}, k=${vapid().pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' } });
        if (r.status === 404 || r.status === 410) dead.add(s.endpoint); else if (r.status >= 200 && r.status < 300) sent++; else log(`폰 알림 실패: ${r.status}`);
      } catch (e) { log(`폰 알림 실패: ${e?.code || 'ERROR'}`); }
    }));
    if (dead.size) write(subFile, subs().filter(x => !dead.has(x.endpoint)));
    return { sent, removed: dead.size };
  }
  return { publicKey: () => vapid().pub, subscribe, unsubscribe, send, count: () => subs().length, only: f => { allowed = typeof f === 'function' ? f : () => true; } };
}

module.exports = { createPush, encrypt, PUSH_HOSTS };
