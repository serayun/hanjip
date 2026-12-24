'use strict';
// 대기형 대화("1:1 연결이 너무 오래 걸려"): 식구 프로그램을 매번 켰다 끄지 않고, 대화방·날짜별로 한 번 켜 둔 채
// 줄 단위 JSON(stream-json)으로 말을 넣고 답을 받는다. 조용하면(기본 15분) 스스로 끈다.
// 방장 PC 시험(11-13 18:58, agy): 입력 {"event":"user","message":{"role":"user","content":"…"}} → 출력 {"event":"result","result":{status,response,usage,…}}
//   켜는 데 3초, 이어진 말은 2~3초, 앞 말을 기억함.
const fail = code => Object.assign(new Error(code), { code });
// 프로그램마다 줄 모양이 다르다: encode = 보낼 줄, result = 한 턴의 끝이면 결과 객체, conv = 대화 번호
const PROTOS = {
  // Antigravity(agy): 방장 PC 시험 3차(11-13)로 확인
  agy: { encode: text => ({ event: 'user', message: { role: 'user', content: text } }),
    result: m => (m.event === 'result' ? (m.result || {}) : null), conv: m => (m.event === 'init' ? m.conversation_id : null) },
  // Claude Code(-p --input-format stream-json --output-format stream-json --verbose): 결과 줄은 --output-format json과 같은 모양
  claude: { encode: text => ({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }),
    result: m => (m.type === 'result' ? m : null), conv: m => (typeof m.session_id === 'string' ? m.session_id : null) },
};

function createWarmPool({ proto = 'agy', firstMs = 45e3, kill = c => { try { c.kill(); } catch { /* 이미 끝남 */ } }, idleMs = 15 * 60e3, max = 4, log = () => {}, now = Date.now } = {}) {
  const P = typeof proto === 'string' ? PROTOS[proto] : proto;
  if (!P) throw fail('WARM_PROTO');
  const pool = new Map();   // key → session
  function close(key, why = '') {
    const s = pool.get(key); if (!s) return;
    pool.delete(key); clearTimeout(s.idle); clearTimeout(s.wd); s.dead = true;
    for (const w of s.queue.splice(0)) w.reject(fail('WARM_CLOSED'));
    if (s.cur) { s.cur.reject(fail('WARM_CLOSED')); s.cur = null; }
    kill(s.child); if (why) log(`대기형 대화 닫음(${why})`);
  }
  function touch(key, s) { clearTimeout(s.idle); s.idle = setTimeout(() => close(key, '조용함'), idleMs); s.idle.unref?.(); s.used = now(); }
  function pump(s) {
    if (s.cur || !s.queue.length || s.dead) return;
    s.cur = s.queue.shift();
    // 이 프로그램이 줄 단위 대화를 못 알아들으면(옛 버전 등) 아무 말도 안 하고 멈춰 있음 → 첫 줄이 안 오면 닫고 예전 방식으로
    if (!s.alive && !s.wd) { s.wd = setTimeout(() => close(s.key, '응답 없음'), firstMs); s.wd.unref?.(); }
    try { s.child.stdin.write(JSON.stringify(P.encode(s.cur.text)) + '\n'); }
    catch { const c = s.cur; s.cur = null; c.reject(fail('WARM_WRITE')); }
  }
  function open(key, launch) {
    if (pool.size >= max) { let old = null; for (const [k, s] of pool) if (!s.cur && (!old || s.used < pool.get(old).used)) old = k; if (old) close(old, '자리 부족'); }
    const child = launch();
    const s = { key, child, queue: [], cur: null, buf: '', err: '', conv: '', dead: false, used: now(), idle: null, alive: false, wd: null };
    child.stdout.setEncoding?.('utf8'); child.stderr?.setEncoding?.('utf8');   // 조각 경계에 걸린 한글이 깨지지 않게(#106)
    child.stdout.on('data', chunk => {
      s.buf += chunk; let i;
      while ((i = s.buf.indexOf('\n')) >= 0) {
        const line = s.buf.slice(0, i).trim(); s.buf = s.buf.slice(i + 1); if (!line) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (!s.alive) { s.alive = true; clearTimeout(s.wd); s.wd = null; }
        const cv = P.conv(m); if (typeof cv === 'string' && cv) s.conv = cv;
        // 지금 하는 일 줄(1.4.6, 교차 검토): 계속 연결 대화에서도 사건을 넘긴다
        if (s.cur?.onEvent) { try { s.cur.onEvent(m); } catch { /* 표시는 덤 */ } }
        const r = P.result(m);
        if (r && s.cur) { const c = s.cur; s.cur = null; c.resolve({ result: r, conversation: s.conv, err: s.err }); s.err = ''; pump(s); }
      }
      if (s.buf.length > 4e6) s.buf = '';
    });
    child.stderr?.on('data', c => { s.err = (s.err + c).slice(-4000); });
    child.on('error', () => close(key, '시작 실패'));
    child.on('close', () => { if (pool.get(key) === s) { pool.delete(key); clearTimeout(s.idle); } clearTimeout(s.wd); s.dead = true;
      if (s.cur) { s.cur.reject(fail('WARM_EXIT')); s.cur = null; } for (const w of s.queue.splice(0)) w.reject(fail('WARM_EXIT')); });
    child.stdin.on?.('error', () => {});
    pool.set(key, s); return s;
  }
  // 말 하나 보내고 그 답(result)을 기다린다. 처음이면 launch()로 켬.
  function send(key, launch, text, { signal, onEvent } = {}) {
    let s = pool.get(key); if (!s || s.dead) s = open(key, launch);
    touch(key, s);
    return new Promise((resolve, reject) => {
      const w = { text: String(text), resolve, reject, onEvent: typeof onEvent === 'function' ? onEvent : null };
      // 답을 기다리던 중 취소면 그 대화는 꼬였으니 닫는다(다음 말에 새로 켬). 아직 차례 전이면 줄에서만 뺌.
      const abort = () => {
        const qi = s.queue.indexOf(w); if (qi >= 0) s.queue.splice(qi, 1);
        if (s.cur === w) { s.cur = null; close(key, '취소'); }
        w.reject(fail('PROVIDER_CANCELLED'));
      };
      if (signal?.aborted) return abort();
      signal?.addEventListener?.('abort', abort, { once: true });
      const done = f => v => { signal?.removeEventListener?.('abort', abort); touch(key, s); f(v); };
      w.resolve = done(resolve); w.reject = done(reject);
      s.queue.push(w); pump(s);
    });
  }
  return { send, close, closeAll: () => { for (const k of [...pool.keys()]) close(k); }, size: () => pool.size, has: k => pool.has(k) };
}

module.exports = { createWarmPool, PROTOS };
