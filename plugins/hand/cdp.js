'use strict';
// 🍨 웹투게더(1.8, "뭐 찾기 답답하잖아" — 우리 식구 전용): 크롬 계열(웨일·크롬·엣지)을 원격 조종 규약(CDP)으로.
// - 외부 의존성 없음: Node 기본 fetch·WebSocket만(Node 22+).
// - 방장이 평소 쓰는 브라우저와 분리된 **식구 전용 프로필**(.local/hand-profile)만 쓴다. 로그인은 방장이 그 창에서 한 번.
//   (요즘 크롬은 평소 프로필을 원격 조종하지 못하게 막아 둠 — 전용 프로필이 정석)
// - 조종 자리는 이 PC 안(127.0.0.1)만, 번호는 브라우저가 빈자리로 고른다(12-22). 번호를 정해 주면 요즘 크롬 계열은 프로필에 표시(DevToolsActivePort)를 안 남겨
//   우리 것인지 알 수 없었고, 한 PC에 한집이 둘이면 자리가 겹쳤다.
const { spawn } = require('node:child_process');
const cdp = require('../../core/cdp');
const path = require('node:path');
const fs = require('node:fs');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = code => Object.assign(new Error(code), { code });

function createCdp({ exe, profileDir, spawnFn = spawn, fetchFn = (...a) => fetch(...a), WS = globalThis.WebSocket, readFile = f => fs.readFileSync(f, 'utf8'), dropMark = f => fs.rmSync(f, { force: true }), tries = 40, waitMs = 500 } = {}) {
  let base = 'http://127.0.0.1:9';   // 아직 모름(아무도 안 쓰는 자리)
  // 남의 브라우저에 붙지 않기: 우리 전용 프로필이 남긴 표시(자리 번호 + 그 브라우저의 고유 이름)와 맞을 때만 우리 것
  const ours = async () => { const m = Number(cdp.activePort(profileDir, readFile)); if (!Number.isInteger(m) || m < 1 || m > 65535) return false; base = `http://127.0.0.1:${m}`; return cdp.ownsAt(profileDir, base, { readFile, fetchFn }); };
  const up = ours;

  async function start({ show = false } = {}) {
    if (await ours()) return;
    if (!exe) throw fail('HAND_NO_BROWSER');
    if (!WS) throw fail('HAND_NO_WEBSOCKET');
    try { dropMark(path.join(profileDir, 'DevToolsActivePort')); } catch { /* 없음 */ }
    spawnFn(exe, ['--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check',
      ...(show ? [] : ['--window-position=40,40']), '--new-window', 'about:blank'], { detached: true, stdio: 'ignore' }).unref?.();
    for (let i = 0; i < tries; i++) { if (await ours()) return; await sleep(waitMs); }
    throw fail('HAND_START');
  }

  const connect = wsUrl => cdp.connect(wsUrl, { WS, codes: { timeout: 'HAND_TIMEOUT', reply: 'HAND_CDP', connect: 'HAND_CONNECT', closed: 'HAND_CONNECT' } });

  // 탭 하나를 다루는 손잡이(연결은 부를 때마다 새로 — 오래 붙잡지 않음)
  const handle = t => ({
    id: t.id,
    async run(fn) { const s = await connect(t.webSocketDebuggerUrl); try { return await fn(s); } finally { s.close(); } },
    async evaluate(expr) { return this.run(async s => { const x = await s.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (x?.exceptionDetails) throw fail('HAND_EVAL'); return x?.result?.value; }); },
  });
  async function list() {
    if (!(await up())) return [];
    const r = await fetchFn(`${base}/json/list`); if (!r.ok) return [];
    return (await r.json()).filter(t => t.type === 'page');
  }
  async function open(url) {
    await start();
    const r = await fetchFn(`${base}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' }).catch(() => null);
    if (!r?.ok) throw fail('HAND_TAB');
    return handle(await r.json());
  }
  async function tab(id) { const t = (await list()).find(x => x.id === id); return t ? handle(t) : null; }
  async function close(id) { try { await fetchFn(`${base}/json/close/${encodeURIComponent(id)}`); } catch { /* 이미 닫힘 */ } }
  return { start, up, list, open, tab, close, ours };
}

module.exports = { createCdp };
