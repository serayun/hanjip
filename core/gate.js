'use strict';
// 화면 입장(0.29, Defense Factory "같은 PC의 다른 사용자가 화면 열쇠를 받을 수 있음"):
// 예전엔 127.0.0.1:8740 을 열기만 하면 누구에게나 화면 열쇠가 든 페이지를 줬다. 127.0.0.1 은 같은 PC의 다른 윈도 계정도 닿는다.
// 이제는: ① 한집이 일회용 입장권을 "내 계정만 읽는 파일"에 적어 두고 ② 시작 파일이 그걸 주소에 붙여 창을 열면
// ③ 서버가 입장권을 쓰고 버린 뒤 그 브라우저에만 쿠키(HttpOnly·SameSite=Strict)를 준다. 쿠키 없는 방문자는 열쇠 없는 안내 화면만 본다.
// - 입장권·쿠키 값 자체는 어디에도 기록하지 않는다. 쿠키는 해시만 저장(파일이 새도 그대로는 못 씀).
// - 같은 계정으로 도는 프로그램은 파일을 읽을 수 있다 — 한집은 격리 장치가 아니다(ARCHITECTURE 규칙 5).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const COOKIE = 'hanjip_s';
const SESSION_MS = 30 * 24 * 3600 * 1000;   // 30일(쓸 때마다 늘지 않음 — 지나면 시작 파일로 다시)
const LINK_MS = 2 * 60 * 1000;              // "다른 브라우저에서 열기" 링크는 2분
const MAX_SESSIONS = 20, MAX_LINKS = 5;
const HEX48 = /^[0-9a-f]{48}$/;
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// 내 계정만 읽게: 맥·리눅스는 0600, 윈도는 icacls 로 상속을 끊고 지금 사용자에게만 권한(D:\ 같은 곳은 기본이 "모든 사용자 읽기"라서).
function protect(file, { platform = process.platform, env = process.env, run = require('node:child_process').execFileSync, io = fs, user = () => os.userInfo().username } = {}) {
  if (platform !== 'win32') { try { io.chmodSync(file, 0o600); return true; } catch { return false; } }
  try {
    const who = (env.USERDOMAIN ? `${env.USERDOMAIN}\\` : '') + (env.USERNAME || user());
    const icacls = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe'), opt = { windowsHide: true, stdio: 'ignore', timeout: 10000 };
    run(icacls, [file, '/inheritance:r', '/grant:r', `${who}:F`], opt);
    // 파일에 직접 붙어 있던 넓은 권한도 뗀다: 모든 사용자(S-1-1-0)·인증된 사용자(S-1-5-11)·Users 그룹(S-1-5-32-545). 이름은 윈도 언어마다 달라 SID로.
    run(icacls, [file, '/remove:g', '*S-1-1-0', '*S-1-5-11', '*S-1-5-32-545'], opt);
    return true;
  } catch { return false; }
}

function createGate({ dir, io = fs, now = () => Date.now(), random = () => crypto.randomBytes(24).toString('hex'), guard = protect, log = () => {} } = {}) {
  const ticketFile = path.join(dir, 'open-ticket'), sessFile = path.join(dir, 'window-sessions.json');
  let ticket = '', protectedOk = null;
  const links = new Map();            // 일회용 링크 입장권 → 끝나는 시각(메모리만)
  const writePrivate = (file, text) => {
    io.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    io.writeFileSync(tmp, text, { mode: 0o600 });
    const ok = guard(tmp);            // 이름을 바꾸기 전에 잠가서, 잠기지 않은 채로 보이는 순간이 없게
    io.renameSync(tmp, file);
    if (protectedOk !== ok) { protectedOk = ok; if (!ok) log('주의: 입장권 파일을 내 계정 전용으로 잠그지 못했어요(다른 계정이 읽을 수 있는 위치일 수 있음).'); }
  };
  const readSess = () => { try { const j = JSON.parse(io.readFileSync(sessFile, 'utf8')); return Array.isArray(j) ? j.filter(s => s && /^[0-9a-f]{64}$/.test(s.h) && Number(s.exp) > now()) : []; } catch { return []; } };
  let sessions = readSess();

  // 새 입장권을 만들어 파일에 적는다(켤 때, 그리고 하나 쓰일 때마다).
  function issue() { ticket = random(); try { writePrivate(ticketFile, ticket + '\n'); } catch { ticket = ''; log('입장권 파일을 쓰지 못했어요.'); } return !!ticket; }
  // 입장권 확인: 맞으면 바로 버린다(파일 입장권은 새로 발급). 틀리면 아무 일도 없음.
  function take(t) {
    const v = String(t || '');
    if (!HEX48.test(v)) return false;
    for (const [k, exp] of links) if (exp <= now()) links.delete(k);
    for (const k of links.keys()) if (same(k, v)) { links.delete(k); return true; }
    if (ticket && same(ticket, v)) { issue(); return true; }
    return false;
  }
  // 이미 들어온 화면에서 만드는 일회용 링크(다른 브라우저용). 2분, 한 번.
  function link() {
    for (const [k, exp] of links) if (exp <= now()) links.delete(k);
    while (links.size >= MAX_LINKS) links.delete(links.keys().next().value);
    const t = random(); links.set(t, now() + LINK_MS); return t;
  }
  function newSession() {
    const id = crypto.randomBytes(32).toString('hex');
    sessions = readSess(); sessions.push({ h: sha(id), exp: now() + SESSION_MS });
    while (sessions.length > MAX_SESSIONS) sessions.shift();
    try { writePrivate(sessFile, JSON.stringify(sessions)); } catch { log('창 기억 파일을 쓰지 못했어요.'); }
    return id;
  }
  function hasSession(id) {
    const v = String(id || ''); if (!/^[0-9a-f]{64}$/.test(v)) return false;
    const h = sha(v), t = now();
    return sessions.some(s => s.exp > t && same(s.h, h));
  }
  // 요청의 쿠키에서 창 기억 값 꺼내기
  const cookieOf = req => { for (const part of String(req?.headers?.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim(); } return ''; };
  const setCookie = id => `${COOKIE}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_MS / 1000)}`;
  const forgetAll = () => { sessions = []; links.clear(); try { writePrivate(sessFile, '[]'); } catch { /* 무시 */ } issue(); };
  issue();
  // 12-17 교차 검토 P1: 전용 창 껍데기가 입장권을 넘기기 전에 "이 포트가 진짜 한집인가"를 묻는다.
  // 껍데기는 입장권 파일을 읽을 수 있고(내 계정), 한집은 메모리에 같은 입장권이 있다 → 둘만 같은 답을 만든다. 입장권 자체는 안 내보냄.
  function prove(nonce) {
    const n = String(nonce || '');
    if (!ticket || !/^[0-9a-f]{32}$/.test(n)) return '';
    return crypto.createHmac('sha256', ticket).update('hanjip-proof:' + n).digest('hex');
  }
  return { issue, take, link, newSession, hasSession, cookieOf, setCookie, forgetAll, prove, ticketFile, locked: () => protectedOk === true };
}

// 시작 파일 쪽: 입장권을 읽어 창 주소를 만든다(없으면 입장권 없는 주소 → 안내 화면).
function openUrl(local, port, { io = fs } = {}) {
  let t = '';
  try { t = String(io.readFileSync(path.join(local, 'data', 'open-ticket'), 'utf8')).trim(); } catch { /* 없음 */ }
  return `http://127.0.0.1:${port}/` + (HEX48.test(t) ? `?t=${t}` : '');
}

module.exports = { createGate, protect, openUrl, COOKIE, SESSION_MS, LINK_MS };
