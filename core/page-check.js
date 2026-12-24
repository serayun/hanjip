'use strict';
// 만든 화면을 한집이 직접 열어 눌러 본다("초보 사용자가 하나의 프로젝트를 끝까지 완성", 식구 숙제 #6915~#6919 "다 됐다는데 진짜 되는지 모른다").
// - AI 부름 없음. 이 PC의 엣지·크롬·웨일을 숨은 창으로, 매번 새 임시 프로필로 띄운다(방장 브라우저의 로그인·기록과 안 섞임) → 끝나면 지운다.
// - 여는 파일은 프로젝트 폴더 안의 진짜 .html 하나뿐. 결과는 본 것만: 열림·오류·빈 화면·단계마다 됨/안 됨.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn: nodeSpawn } = require('node:child_process');
const cdp = require('./cdp');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const DO = new Set(['click', 'type', 'press', 'see', 'nosee', 'reopen']);
const MAX_CHECKS = 10, MAX_STEPS = 60, MAX_WAIT = 90, ALL_WAIT = 240;   // 기다림(초): 한 번에 90초, 한 번 확인할 때 모두 합쳐 4분까지

// 프로젝트 폴더 안의 진짜 파일만(링크·.. 로 밖을 못 가리킴). 맞으면 절대 경로, 아니면 null
function insideFile(folder, rel, { io = fs, ext = /\.html?$/i } = {}) {
  if (typeof rel !== 'string' || !rel.trim() || rel.length > 300 || /[\x00-\x1f]/.test(rel) || path.isAbsolute(rel) || /^[a-z]+:/i.test(rel)) return null;
  const parts = rel.replace(/\\/g, '/').replace(/^\.\//, '').split('/'); if (parts.some(p => !p || p === '..' || p === '.hanjip' || p === '.git')) return null;
  try {
    const root = io.realpathSync(folder), f = path.join(root, ...parts), st = io.lstatSync(f);
    if (!st.isFile() || !ext.test(f)) return null;
    const real = io.realpathSync(f), r = path.relative(root, real);
    return r && !r.startsWith('..') && !path.isAbsolute(r) ? real : null;
  } catch { return null; }
}

// 검사 멤버가 쓴 확인 목록(자료일 뿐): 아는 모양만 남긴다
function cleanChecks(raw) {
  const out = [];
  for (const c of Array.isArray(raw) ? raw.slice(0, MAX_CHECKS) : []) {
    const what = cut(c?.what, 160); if (!what) continue;
    // 너무 길면 뒤를 말없이 버리지 않는다(12-22: 12걸음에서 자르고도 '됨'이라고 적었다) → 통째로 '확인 못 함'
    const all = Array.isArray(c.steps) ? c.steps : [], long = all.length > MAX_STEPS;
    const steps = (long ? [] : all).map(s => ({ do: String(s?.do || ''), target: cut(s?.target, 200), value: String(s?.value ?? s?.text ?? '').slice(0, 500), ...(Number(s?.wait) > 0 ? { wait: Math.min(MAX_WAIT, Number(s.wait)) } : {}) })).filter(s => DO.has(s.do));
    out.push({ what, steps: steps.length === all.length && steps.some(s => s.do === 'see' || s.do === 'nosee') ? steps : [], ...(long ? { long: true } : {}) });   // 볼 것이 없는 확인은 확인이 아님
  }
  return out;
}

// 화면 안에서 도는 도우미: 보이는 것만, 대상은 CSS 선택자 또는 눈에 보이는 이름(단추 글자·안내 글·라벨)
const HELP = `(() => {
  const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const norm = s => String(s == null ? '' : s).replace(/\\s+/g, ' ').trim().toLowerCase();
  const name = e => [e.getAttribute('aria-label'), e.innerText, e.placeholder, e.title, e.alt, e.name, e.id, ['submit','button','reset'].includes(e.type) ? e.value : '', ...[...(e.labels || [])].map(l => l.innerText)].map(norm).filter(Boolean);
  const CTRL = 'a,button,input,textarea,select,label,summary,[role=button],[role=checkbox],[role=tab],[role=link],[contenteditable=true],[onclick],li,td';
  const find = (t, typing) => {
    const box = 'input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]';
    try { const e = [...document.querySelectorAll(t)].find(vis); if (e) return e; } catch (x) { /* 선택자가 아님 */ }
    const w = norm(t), all = [...document.querySelectorAll(typing ? box : CTRL)].filter(vis);
    return all.find(e => name(e).includes(w)) || all.filter(e => name(e).some(n => n.includes(w))).sort((a, b) => norm(a.innerText).length - norm(b.innerText).length)[0] || (typing && all.length === 1 ? all[0] : null);
  };
  const seen = () => { const v = [...document.querySelectorAll('input,textarea,select')].filter(vis).filter(e => e.type !== 'password').map(e => e.value); return norm((document.body ? document.body.innerText : '') + ' ' + v.join(' ')); };
  return { find, seen, vis, norm, name, CTRL };
})()`;
const OUTLINE = `(() => { const H = ${HELP}; const els = [...document.querySelectorAll('a,button,input,textarea,select,summary,[role=button],[contenteditable=true]')].filter(H.vis).slice(0, 40);
  return { title: document.title, text: (document.body ? document.body.innerText : '').trim().slice(0, 1500), draw: [...document.querySelectorAll('canvas,img,svg,video')].filter(H.vis).length,
    controls: els.map(e => ({ tag: e.tagName.toLowerCase(), type: e.type || '', name: (H.name(e)[0] || '').slice(0, 80), id: e.id || '' })) }; })()`;

function createPageCheck({ browser, spawn = nodeSpawn, tmp = os.tmpdir(), log = () => {}, settleMs = 700, seeMs = 8000 } = {}) {
  // 결과: { opened: 'ok'|'fail'|'unknown', why, errors, outline, checks: [{ what, result: 'ok'|'fail'|'unknown', note }], shot }
  // seed: { data: 저장된 것(글자), values: 전에 넣은 말 } — 고친 판에 전에 넣은 내용을 그대로 두고 열어 남아 있는지 본다(교차 검토). 결과의 keep이 다음번 seed
  async function run(file, { checks = [], shot = '', seed = null } = {}) {
    const exe = typeof browser === 'function' ? browser() : browser;
    const none = why => ({ opened: 'unknown', why, errors: [], outline: null, checks: checks.map(c => ({ what: c.what, result: 'unknown', note: why })), shot: '' });
    if (!exe) return none('no-browser');
    const dir = fs.mkdtempSync(path.join(tmp, 'hanjip-page-'));
    let child = null, c = null, dead = false;
    // 예전에 다 못 치운 임시 프로필(한 시간 넘은 것)은 지금 치운다
    try { for (const n of fs.readdirSync(tmp)) { const p = path.join(tmp, n); if (/^hanjip-page-\w+$/.test(n) && p !== dir && Date.now() - fs.statSync(p).mtimeMs > 3600e3) fs.rmSync(p, { recursive: true, force: true }); } } catch { /* 다음에 */ }
    try {
      child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--mute-audio', '--deny-permission-prompts', '--window-size=1200,860', ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore', windowsHide: true });
      child.on('error', () => { dead = true; }); child.on('exit', () => { dead = true; });
      let port = 0, late = 0;   // 어떤 브라우저는 첫 프로그램이 바로 끝나고 본체가 따로 뜬다 → 3초는 더 기다림
      for (let i = 0; i < 100 && !port && late < 20; i++) { if (dead) late++; await sleep(150); try { port = Number(fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch { /* 아직 */ } }
      if (!port) return none('no-start');
      let target = null;
      for (let i = 0; i < 30 && !target; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch { /* 아직 */ } if (!target) await sleep(150); }
      if (!target) return none('no-start');
      const errors = [];
      const onEvent = (m, p) => {
        if (m === 'Runtime.exceptionThrown') { const d = p.exceptionDetails || {}; errors.push(cut(d.exception?.description || d.text, 300)); }
        else if (m === 'Log.entryAdded' && p.entry?.level === 'error' && /Failed to load|net::ERR/.test(p.entry.text) && !/favicon/i.test(String(p.entry.url || ''))) errors.push(cut(`${p.entry.text} ${path.basename(String(p.entry.url || '').split(/[?#]/)[0])}`, 200));
        else if (m === 'Page.javascriptDialogOpening') c.send('Page.handleJavaScriptDialog', { accept: true, promptText: '' }).catch(() => {});
      };
      c = await cdp.connect(target.webSocketDebuggerUrl, { timeoutMs: 15000, onEvent });
      c.eval = async expression => { const r = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result?.value; };
      for (const d of ['Page', 'Runtime', 'Log']) await c.send(d + '.enable');
      await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
      const url = pathToFileURL(file).href;
// 느린 PC에선 옛 화면이 아직 떠 있는데 "다 열렸다"고 보던 것(12-22): 옛 화면에 표시를 남기고, 표시가 사라진 새 화면이 다 열린 뒤에만 다음으로
      const open = async () => {
        await sleep(200); await c.eval('window.__hanjipOld = true').catch(() => {}); await c.send('Page.navigate', { url });
        let ok = false; for (let i = 0; i < 200 && !ok; i++) { await sleep(100); ok = await c.eval('!window.__hanjipOld && document.readyState === "complete" && location.href !== "about:blank"').catch(() => false); }
        if (!ok) throw new Error('open'); await sleep(settleMs);
      };
      // 바쁜 PC에선 브라우저가 방금 저장한 것을 새 화면에 못 넘길 때가 있다(부하 시험 12번 중 7번). 닫기 직전 화면이 '진짜로 저장한 것'을 적어 두고,
      // 새 화면이 뜰 때 비어 있으면 그만큼만 돌려놓는다. 저장하지 않은 것은 돌아오지 않으니 '저장 안 됨'은 그대로 잡힌다.
      const reopen = async () => {
        const kept = await c.eval('try { JSON.stringify(Object.entries(localStorage)) } catch (e) { "[]" }').catch(() => '[]'); let id = '';
        if (kept && kept !== '[]') id = (await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { if (window === top && !localStorage.length) for (const [k, v] of ${kept}) localStorage.setItem(k, v); } catch (e) {}` })).identifier;
        try { await open(); } finally { if (id) await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }).catch(() => {}); }
      };
      await open();
      const outline = await c.eval(OUTLINE), blank = !outline.text && !outline.draw && !outline.controls.length;
      const first = [...new Set(errors)].slice(0, 6);
      const res = { opened: blank || first.length ? 'fail' : 'ok', why: blank ? 'blank' : first.length ? 'errors' : '', errors: first, outline, checks: [], shot: '' };
      const take = async () => { if (!shot) return; try { const s = await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 72 }); fs.mkdirSync(path.dirname(shot), { recursive: true }); fs.writeFileSync(shot, Buffer.from(s.data, 'base64')); res.shot = shot; } catch { /* 사진은 덤 */ } };
      await take();
      const J = JSON.stringify; let used = false, waits = ALL_WAIT * 1000;
      const withStore = async (data, only) => { const x = await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `try { if (window === top${only}) { localStorage.clear(); for (const [k, v] of ${data}) localStorage.setItem(k, v); } } catch (e) {}` }); try { await open(); } finally { await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: x.identifier }).catch(() => {}); } };
      const store = () => c.eval('try { JSON.stringify(Object.entries(localStorage)) } catch (e) { "[]" }').catch(() => '[]');
      const holds = async v => await c.eval(`(() => { const H = ${HELP}; return H.seen().includes(H.norm(${J(v)})); })()`).catch(() => false);
      if (seed?.data && seed.values?.length) {
        const what = '전에 넣어 둔 내용이 고친 뒤에도 남아 있다', from = errors.length; await c.send('Page.navigate', { url: 'about:blank' }).catch(() => {}); await sleep(150);
        await withStore(seed.data, ''); const now = await store(), lost = [];
        for (const v of seed.values) if (!(await holds(v)) && (seed.shown || !now.includes(v))) lost.push(v);   // 옛 판에서 열자마자 보이던 것이면 새 판에서도 보여야 한다(저장소에만 남은 건 쓰는 사람에겐 사라진 것)
        const bad = errors.length > from ? `전에 넣은 내용이 있으면 오류: ${errors[from]}` : lost.length ? `전에 넣은 "${cut(lost[0], 60)}"이(가) 사라짐` : '';
        res.checks.push({ what, result: bad ? 'fail' : 'ok', note: bad, own: true });
      }
      for (const k of checks) {
        if (!k.steps.length) { res.checks.push({ what: k.what, result: 'unknown', note: 'no-steps' }); continue; }
        // 확인마다 처음 쓰는 사람처럼: 저장된 것을 비우고 새로 연다
        // 나갈 때 다시 저장하는 화면이 많다 → 옛 화면에서 지우지 않고, 새 화면이 뜨기 직전에 비운다(12-22 진짜 시험: 앞 확인에서 적은 말이 다음 확인에 섞여 멀쩡한 것을 '안 됨'이라고 했다)
        await c.send('Page.navigate', { url: 'about:blank' }).catch(() => {}); await sleep(150); await c.send('Storage.clearDataForOrigin', { origin: 'file://', storageTypes: 'all' }, 5000).catch(() => {});
        const wipe = await c.send('Page.addScriptToEvaluateOnNewDocument', { source: 'try { localStorage.clear(); sessionStorage.clear(); } catch (e) {}' }).catch(() => null);
        try { await open(); } finally { if (wipe) await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: wipe.identifier }).catch(() => {}); }
        const from = errors.length; let bad = '';
        for (const s of k.steps) {
          try {
            if (s.do === 'reopen') await reopen();
            else if (s.do === 'see' || s.do === 'nosee') {
              const w = s.value || s.target; let has = false;
              // 5초 도는 돌림판·1분 타이머처럼 시간이 걸리는 것은 멤버가 적은 만큼 더 기다린다. 보이면 바로 다음으로(12-23: 4초만 기다려 멀쩡한 돌림판을 '안 됨'이라고 했다)
              const t0 = Date.now(), upto = Math.max(seeMs, Math.min(waits, (s.wait || 0) * 1000 + (s.wait ? 2000 : 0)));
              for (;;) { has = await c.eval(`(() => { const H = ${HELP}; return H.seen().includes(H.norm(${J(w)})); })()`); if (has === (s.do === 'see') || Date.now() - t0 >= upto) break; await sleep(250); }
              if (s.wait) waits = Math.max(0, waits - (Date.now() - t0));
              if (has !== (s.do === 'see')) bad = s.do === 'see' ? `"${cut(w, 80)}"이(가) 화면에 안 보임` : `"${cut(w, 80)}"이(가) 아직 보임`;
            } else if (s.do === 'press') {
              const key = /^enter$/i.test(s.value || s.target) ? { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' } : { key: s.value || s.target };
              await c.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key }); await c.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key }); await sleep(250);
            } else {
              const ok = await c.eval(s.do === 'click'
                ? `(() => { const H = ${HELP}, e = H.find(${J(s.target)}); if (!e) return 'none'; if (e.disabled) return 'disabled'; e.scrollIntoView({ block: 'center' }); e.click(); return 'ok'; })()`
                : `(() => { const H = ${HELP}, e = H.find(${J(s.target)}, true); if (!e) return 'none'; e.scrollIntoView({ block: 'center' }); e.focus(); if ('value' in e) { const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value'); d && d.set ? d.set.call(e, ${J(s.value)}) : (e.value = ${J(s.value)}); } else e.textContent = ${J(s.value)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 'ok'; })()`);
              if (ok !== 'ok') bad = ok === 'disabled' ? `"${cut(s.target, 80)}" 단추가 눌리지 않게 꺼져 있음` : `"${cut(s.target, 80)}"을(를) 화면에서 못 찾음`;
              await sleep(250);
            }
          } catch (e) { bad = `확인하다 멈춤: ${cut(e.message, 120)}`; }
          if (bad) break;
        }
        if (!bad && errors.length > from) bad = `누르는 동안 오류: ${errors[from]}`;
        res.checks.push({ what: k.what, result: bad ? 'fail' : 'ok', note: bad });
        if (!bad && !res.keep) { const data = await store(), values = []; if (data !== '[]' && data.length < 200000) for (const s of k.steps) if (s.do === 'type' && s.value.trim().length > 1 && !values.includes(s.value) && values.length < 3 && data.includes(s.value) && await holds(s.value)) values.push(s.value); if (values.length) { await withStore(data, ''); let shown = true; for (const v of values) shown = shown && await holds(v); res.keep = { data, values, shown }; } }
        if (!bad && !used) { used = true; await take(); }   // 처음으로 된 확인 = 내용이 들어간 화면을 사진으로(마지막은 지우고 난 빈 화면일 때가 많다)
      }
      return res;
    } catch (e) { log(`화면 확인 멈춤: ${cut(e.message, 120)}`); return none('stopped'); }
    finally {
      try { await c?.send('Browser.close', {}, 1500); } catch { /* 아래에서 끔 */ }
      c?.close();
      for (let i = 0; i < 25 && child && !dead; i++) await sleep(200);   // 스스로 다 꺼질 때까지(5초) — 덜 꺼진 채 치우면 폴더가 되살아난다
      if (!dead) try { child?.kill('SIGKILL'); } catch { /* 이미 꺼짐 */ }
      for (let i = 0; i < 20; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 아직 잡고 있음 */ } await sleep(i ? 400 : 250); if (!fs.existsSync(dir)) break; }
    }
  }
  return { run };
}
module.exports = { createPageCheck, insideFile, cleanChecks };
