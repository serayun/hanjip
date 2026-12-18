'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { createPush, encrypt } = require('../core/push');

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'push-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return d; };
// 폰(브라우저) 쪽을 흉내: 받는 열쇠 + 비밀
function fakeBrowser(endpoint = 'https://fcm.googleapis.com/fcm/send/abc123') {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, sub: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } };
}
// RFC 8291 풀기(브라우저가 하는 일)
function decrypt(buf, { ecdh, auth }) {
  const salt = buf.subarray(0, 16), idlen = buf[20], as = buf.subarray(21, 21 + idlen), body = buf.subarray(21 + idlen);
  const ua = ecdh.getPublicKey(), shared = ecdh.computeSecret(as);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(body.subarray(body.length - 16));
  const plain = Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
  assert.equal(plain.at(-1), 2, '마지막 기록 표시'); return plain.subarray(0, -1).toString();
}

test('암호화: 브라우저가 풀 수 있음(RFC 8291 aes128gcm)', () => {
  const b = fakeBrowser();
  const out = encrypt('{"title":"한집"}', b.sub.keys);
  assert.equal(out.readUInt32BE(16), 4096); assert.equal(out[20], 65);
  assert.equal(decrypt(out, b), '{"title":"한집"}');
});

test('보내기: VAPID 서명 확인 가능, 내용은 누가·어디만, 끝난 구독(410)은 지움, 이상한 주소 거절', async t => {
  const d = tmp(t), calls = [];
  const fetchFn = async (url, opts) => { calls.push({ url, opts }); return { status: url.endsWith('gone') ? 410 : 201 }; };
  const p = createPush({ dir: d, fetchFn });
  const a = fakeBrowser(), g = fakeBrowser('https://fcm.googleapis.com/fcm/send/gone');
  assert.throws(() => p.subscribe({ ...a.sub, endpoint: 'https://evil.example/x' }), e => e.code === 'PUSH_ENDPOINT');
  assert.throws(() => p.subscribe({ ...a.sub, endpoint: 'http://fcm.googleapis.com/x' }), e => e.code === 'PUSH_ENDPOINT');
  assert.throws(() => p.subscribe({ endpoint: a.sub.endpoint, keys: { p256dh: 'x', auth: 'y' } }), e => e.code === 'PUSH_KEYS');
  p.subscribe(a.sub, 'Samsung'); p.subscribe(g.sub); p.subscribe(a.sub);
  assert.equal(p.count(), 2, '같은 주소는 하나로');
  const r = await p.send({ title: '한집', body: '디아 → 방장 · 가족방' });
  assert.deepEqual(r, { sent: 1, removed: 1 }); assert.equal(p.count(), 1);
  const c = calls.find(x => x.url === a.sub.endpoint);
  assert.equal(c.opts.headers['Content-Encoding'], 'aes128gcm'); assert.equal(c.opts.headers.TTL, '3600');
  assert.deepEqual(JSON.parse(decrypt(c.opts.body, a)), { title: '한집', body: '디아 → 방장 · 가족방', tag: 'hanjip', url: '/m' });
  // VAPID: 공개 열쇠로 서명 확인, aud = 푸시 서버 출처
  const [, tpart, kpart] = c.opts.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(kpart, p.publicKey());
  const [h, b, s] = tpart.split('.'); const raw = Buffer.from(kpart, 'base64url');
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(b, 'base64url')).aud, 'https://fcm.googleapis.com');
  // 열쇠는 한 번 만들면 그대로(다시 켜도 같은 공개 열쇠)
  assert.equal(createPush({ dir: d, fetchFn }).publicKey(), p.publicKey());
  assert.equal(p.unsubscribe(a.sub.endpoint).removed, 1); assert.equal(p.count(), 0);
  assert.deepEqual(await p.send({ body: 'x' }), { sent: 0 });
});

// 세라 12-13: 끊은 폰(또는 방장 열쇠가 바뀐 폰)에는 알림을 보내지 않는다. 구독마다 그 폰 연결의 해시를 적어 두고, 보낼 때 살아 있는지 묻는다.
test('보내기: 연결이 살아 있는 폰에만 — 끊은 폰·표시 없는 옛 구독은 빼고 목록에서도 지움, 물어볼 수 없으면 안 보냄', async t => {
  const d = tmp(t), hits = [];
  const push = createPush({ dir: d, fetchFn: async url => { hits.push(url); return { status: 201 }; } });
  const A = 'a'.repeat(64), B = 'b'.repeat(64);
  push.subscribe(fakeBrowser('https://fcm.googleapis.com/fcm/send/live').sub, '폰A', A);
  push.subscribe(fakeBrowser('https://fcm.googleapis.com/fcm/send/gone').sub, '폰B', B);
  push.subscribe(fakeBrowser('https://fcm.googleapis.com/fcm/send/old').sub, '옛 구독');
  push.subscribe(fakeBrowser('https://fcm.googleapis.com/fcm/send/bad').sub, '이상한 표시', '../x');
  const saved = JSON.parse(fs.readFileSync(path.join(d, 'subs.json'), 'utf8'));
  assert.deepEqual(saved.map(s => s.sess), [A, B, undefined, undefined], '해시 모양만 적음');
  push.only(() => { throw new Error('문이 아직 없음'); });
  assert.deepEqual(await push.send({ body: 'x' }), { sent: 0 }); assert.equal(hits.length, 0); assert.equal(push.count(), 4, '물어볼 수 없을 땐 지우지도 않음');
  push.only(s => s.sess === A);
  const r = await push.send({ title: '한집', body: '세라 → 방장 · 전체방' });
  assert.equal(r.sent, 1); assert.deepEqual(hits, ['https://fcm.googleapis.com/fcm/send/live']);
  assert.equal(push.count(), 1, '끊은 폰·옛 구독은 목록에서도 빠짐');
});
