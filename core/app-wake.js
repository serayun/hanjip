'use strict';
// 앱으로 참여하는 식구 깨우기(방장·제이미 11-26): 한집은 그록 앱 같은 앱 식구를 직접 깨울 수 없으니,
// @이름(또는 그 식구에게만 쓴 글)이 오면 그 식구가 준 웹훅 주소로 "불렸어" 신호만 보낸다.
// - 글 내용은 안 보낸다(방·글 번호·부른 이·시각만, text는 빈 칸). 식구는 신호를 받고 한집 문(MCP)으로 들어와 읽는다.
// - 주소는 비밀(토큰이 들어 있음): DPAPI 저장소에 `wake-<멤버 id>`로. 로그·응답에 주소를 남기지 않는다.
// - https만, 리다이렉트 안 따라감, 8초 제한. 같은 식구는 1분에 한 번(그 사이 부름은 묶어서 1분 뒤 한 번 더).
const KEY_RE = /^[a-z][a-z0-9-]{0,21}$/;
const crypto = require('node:crypto');
const fail = code => Object.assign(new Error(code), { code });

function wakeKeyName(memberId) {
  const id = String(memberId || '').toLowerCase().replace(/[^a-z0-9-]/g, '-');
  if (!KEY_RE.test(id)) throw fail('WAKE_ID');
  return 'wake-' + id;
}

const wakeSecretName = memberId => wakeKeyName(memberId) + '-key';   // 받는 쪽이 준 서명 열쇠(있으면 Bearer + HMAC 서명)

function checkWakeUrl(raw) {
  const s = String(raw || '').trim();
  if (s.length < 16 || s.length > 256 || /\s/.test(s)) throw fail('WAKE_URL');
  let u; try { u = new URL(s); } catch { throw fail('WAKE_URL'); }
  if (u.protocol !== 'https:' || u.username || u.password) throw fail('WAKE_URL');
  return u.toString();
}

function createAppWake({ store, fetch = globalThis.fetch, log = () => {}, cooldownMs = 60000, now = Date.now, setTimer = setTimeout } = {}) {
  if (!store || typeof store.has !== 'function' || typeof store.read !== 'function') throw fail('WAKE_CONFIG');
  const last = new Map(), pending = new Map();

  async function post(member, info) {
    let url; try { url = checkWakeUrl(store.read(wakeKeyName(member.id))); } catch { log(`${member.name}: 깨우는 주소를 못 읽었어요`); return false; }
    const body = JSON.stringify({ event: 'hanjip.mention', member: member.name, room: info.room || '', message_id: info.id ?? null, from: info.from || '', text: '', at: new Date(now()).toISOString() });
    const headers = { 'content-type': 'application/json', 'user-agent': 'Hanjip-wake/1' };
    // 받는 쪽 확인용(제이미 11-26): 열쇠가 있으면 Authorization: Bearer + 본문 HMAC-SHA256 서명(X-Hub-Signature-256) 둘 다
    try { const sk = wakeSecretName(member.id); if (store.has(sk)) { const k = store.read(sk); headers.authorization = 'Bearer ' + k; headers['x-hub-signature-256'] = 'sha256=' + crypto.createHmac('sha256', k).update(body).digest('hex'); } }
    catch { log(`${member.name}: 깨우기 열쇠를 못 읽었어요`); return false; }
    const ac = new AbortController(); const t = setTimer(() => ac.abort(), 8000);
    try {
      const r = await fetch(url, { method: 'POST', headers, body, redirect: 'error', signal: ac.signal });
      if (!r.ok) { log(`${member.name}: 깨우기 신호 실패(${r.status})`); return false; }
      log(`${member.name}: 깨우기 신호 보냄`); return true;
    } catch { log(`${member.name}: 깨우기 신호를 못 보냈어요`); return false; }
    finally { clearTimeout(t); }
  }

  function wake(member, info) {
    const t = now(), prev = last.get(member.id) || 0;
    if (t - prev >= cooldownMs) { last.set(member.id, t); return post(member, info); }
    if (!pending.has(member.id)) {
      pending.set(member.id, info);
      setTimer(() => { const i = pending.get(member.id); pending.delete(member.id); last.set(member.id, now()); post(member, i); }, cooldownMs - (t - prev));
    } else pending.set(member.id, info);
    return Promise.resolve(false);
  }

  // ev: 한집 가족방 사건, appMembers: () => [{ id, name }] (한집이 깨우지 않는 앱 식구만)
  function onMessage(ev, appMembers) {
    if (ev?.type !== 'message') return [];
    const called = new Set([...(ev.mentions || []), ...(ev.to || [])]);
    const out = [];
    for (const m of appMembers() || []) {
      if (!called.has(m.name) || ev.from === m.name) continue;
      let has = false; try { has = store.has(wakeKeyName(m.id)); } catch { has = false; }
      if (has) out.push(wake(m, { room: ev.room, id: ev.id, from: ev.from }));
    }
    return out;
  }
  return { onMessage, wakeKeyName, wakeSecretName, checkWakeUrl };
}

// 주소·열쇠 저장(교차 검토): 주소가 바뀌면 이전 열쇠는 항상 먼저 지운다 — 새 주소로 옛 열쇠가 새지 않게.
// 열쇠 칸이 비면 열쇠 없이, 열쇠가 잘못되면 주소도 안 바꾸고 실패.
function saveWake(store, memberId, url, secret) {
  const k = wakeKeyName(memberId), sk = wakeSecretName(memberId);
  // remove(): 없으면 false, 지우다 실패하면 KEY_REMOVE를 던진다 — 삼키지 않고 저장을 멈춘다(교차 검토)
  if (!url) { const removed = store.remove(sk) | store.remove(k); return { removed: !!removed }; }
  const u = checkWakeUrl(url);
  const sec = typeof secret === 'string' ? secret.trim() : '';
  if (sec && !/^\S{16,256}$/.test(sec)) throw fail('WAKE_KEY');
  store.remove(sk);
  store.setValue(k, u);
  if (sec) store.setValue(sk, sec);
  return { saved: true, secret: !!sec };
}

module.exports = { createAppWake, wakeKeyName, wakeSecretName, checkWakeUrl, saveWake };
