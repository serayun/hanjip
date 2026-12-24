'use strict';
// 브라우저 원격 조종 규약(CDP)의 바닥 — 예전엔 웹투게더·SNS·화면 확인이 같은 코드를 한 벌씩 들고 있었다(12-22 하나로).
// 여기는 줄 잇기만: 어디에 붙어도 되는지(우리 프로필인지)와 무엇을 해도 되는지는 부르는 쪽 규칙 그대로.
const fs = require('node:fs'), path = require('node:path');
const fail = (code, msg) => Object.assign(new Error(msg || code), { code });

// 살아 있나 / 우리 전용 프로필이 띄운 것인가(크롬 계열은 프로필 폴더에 DevToolsActivePort 첫 줄 = 조종 자리를 남긴다)
const upAt = async (base, fetchFn = fetch) => { try { const r = await fetchFn(`${base}/json/version`); return r.ok ? await r.json() : null; } catch { return null; } };
const activePort = (profileDir, readFile = f => fs.readFileSync(f, 'utf8')) => { try { return String(readFile(path.join(profileDir, 'DevToolsActivePort'))).split(/\r?\n/)[0].trim(); } catch { return ''; } };

// 번호만 같으면 남의 브라우저일 수 있다(한 PC에 한집 둘, 12-22) → 그 브라우저의 고유 이름(둘째 줄)까지 같아야 우리 것
const ownsAt = async (profileDir, base, { readFile = f => fs.readFileSync(f, 'utf8'), fetchFn = fetch } = {}) => {
  let mine; try { mine = String(readFile(path.join(profileDir, 'DevToolsActivePort'))).split(/\r?\n/).map(x => x.trim()); } catch { return false; }
  if (!mine[1] || `:${mine[0]}` !== `:${new URL(base).port}`) return false;
  const v = await upAt(base, fetchFn); try { return new URL(String(v?.webSocketDebuggerUrl)).pathname === mine[1]; } catch { return false; }
};

// 탭 하나에 줄 잇기. codes: 부르는 쪽 오류 이름, onEvent(method, params): 화면이 알려 오는 일(오류·대화 상자)
function connect(wsUrl, { WS = globalThis.WebSocket, timeoutMs = 30000, openMs = 10000, codes = {}, onEvent = null } = {}) {
  const C = { timeout: 'CDP_TIMEOUT', reply: 'CDP', connect: 'CDP_CONNECT', closed: 'CDP_CLOSED', ...codes };
  return new Promise((resolve, reject) => {
    const ws = new WS(wsUrl), wait = new Map(); let id = 0;
    const late = setTimeout(() => { reject(fail(C.connect)); try { ws.close(); } catch { /* 없음 */ } }, openMs); late.unref?.();
    ws.onopen = () => { clearTimeout(late); resolve({
      send(method, params = {}, ms = timeoutMs) {
        return new Promise((res, rej) => { const n = ++id, t = setTimeout(() => { if (wait.delete(n)) rej(fail(C.timeout)); }, ms);
          wait.set(n, { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } });
          try { ws.send(JSON.stringify({ id: n, method, params })); } catch { if (wait.delete(n)) { clearTimeout(t); rej(fail(C.closed)); } } });
      },
      close() { try { ws.close(); } catch { /* 이미 닫힘 */ } },
    }); };
    ws.onmessage = ev => { let m; try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (!m.id) { if (onEvent && m.method) onEvent(m.method, m.params || {}); return; }
      const w = wait.get(m.id); if (!w) return; wait.delete(m.id); m.error ? w.rej(fail(C.reply, String(m.error.message || 'cdp'))) : w.res(m.result); };
    ws.onerror = () => { clearTimeout(late); reject(fail(C.connect)); };
    ws.onclose = () => { for (const w of wait.values()) w.rej(fail(C.closed)); wait.clear(); };   // 창이 닫히면 30초를 기다리지 않고 바로 안다
  });
}
module.exports = { connect, upAt, activePort, ownsAt };
