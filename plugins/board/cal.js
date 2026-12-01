'use strict';
// 현황판 달력 구독 열쇠. 폰 달력 앱은 로그인 쿠키를 못 쓰니 주소에 긴 무작위 열쇠를 넣는다.
// - 파일엔 열쇠의 해시만(열쇠 자체는 만들 때 한 번만 보여 줌). 다시 만들면 예전 주소는 바로 끊김.
// - 방장 열쇠 지문에 묶음: 방장 열쇠를 바꾸면 달력 주소도 저절로 끊김(폰 로그인과 같은 규칙).
// - 비교는 같은 길이 해시끼리 timingSafeEqual.
// - 끊은 주소는 30일 동안 '무덤'으로 남겨, 폰 달력에 "끊겼어요 — 구독을 지워 주세요" 하나만 보여 준다(금붕어 검토).
// - 제목 숨김이 기본(구글·애플 서버로 복사되므로 방장이 직접 켜야 제목이 나감).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TOKEN = /^[a-f0-9]{64}$/;
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const GONE_DAYS = 30, GONE_MAX = 5;
const same = (hexA, hexB) => { const a = Buffer.from(hexA, 'hex'), b = Buffer.from(hexB, 'hex'); return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b); };

function createCal({ file, io = fs, now = Date.now, print = () => null } = {}) {
  let st = null;
  const load = () => {
    if (st) return st;
    try { const j = JSON.parse(io.readFileSync(file, 'utf8')); st = j && typeof j === 'object' ? j : {}; } catch { st = {}; }
    if (typeof st.hash !== 'string' || !TOKEN.test(st.hash)) { st.hash = null; }
    st.hide = st.hide !== false;
    st.gone = Array.isArray(st.gone) ? st.gone.filter(g => g && typeof g.hash === 'string' && TOKEN.test(g.hash) && Date.parse(g.until) > now()).slice(-GONE_MAX) : [];
    return st;
  };
  const save = () => { io.mkdirSync(path.dirname(file), { recursive: true }); io.writeFileSync(file + '.tmp', JSON.stringify(st, null, 1)); io.renameSync(file + '.tmp', file); };

  // 지금 쓸 수 있는 주소가 있나(방장 열쇠가 바뀌었으면 없음)
  const live = () => { const s = load(); return !!(s.hash && s.print && s.print === print()); };
  function info() { const s = load(); return { on: live(), hide: s.hide, made: live() ? s.made || null : null, last: live() ? s.last || null : null }; }
  // 지금 주소를 무덤으로(30일 동안 '끊겼어요' 안내)
  const bury = s => { if (s.hash) s.gone = [...s.gone.filter(g => g.hash !== s.hash), { hash: s.hash, until: new Date(now() + GONE_DAYS * 864e5).toISOString() }].slice(-GONE_MAX); };
  // 새 주소: 열쇠는 이 반환값에서만 한 번
  function issue() {
    const p = print(); if (!p) throw Object.assign(new Error('owner'), { code: 'NO_OWNER' });
    const s = load(), tok = crypto.randomBytes(32).toString('hex');
    bury(s);
    s.hash = sha('hj-cal:' + tok); s.print = p; s.made = new Date(now()).toISOString(); s.last = null; save();
    return tok;
  }
  function revoke() { const s = load(); bury(s); s.hash = null; s.print = null; s.made = null; s.last = null; save(); return info(); }
  function setHide(v) { const s = load(); s.hide = v === true; save(); return info(); }
  // 주소의 열쇠: 'ok'(지금 주소) · 'gone'(끊은 지 30일 안 / 방장 열쇠가 바뀐 예전 주소) · false(모르는 주소)
  function check(tok) {
    if (typeof tok !== 'string' || !TOKEN.test(tok)) return false;
    const s = load(), h = sha('hj-cal:' + tok);
    if (s.hash && same(h, s.hash)) {
      if (!live()) return 'gone';
      const t = now();
      if (!s.last || t - Date.parse(s.last) > 3600e3) { s.last = new Date(t).toISOString(); try { save(); } catch { /* 읽기는 계속 */ } }
      return 'ok';
    }
    return s.gone.some(g => same(h, g.hash)) ? 'gone' : false;
  }
  return { info, issue, revoke, setHide, check, hide: () => load().hide };
}

module.exports = { createCal, TOKEN };
