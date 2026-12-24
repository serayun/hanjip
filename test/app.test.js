'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { startHanjip, readConfig } = require('../app');
const { createFakeSeratalk } = require('./fake-seratalk');
const HAS_SNS = fs.existsSync(path.join(__dirname, '..', 'plugins', 'sns', 'plugin.json'));

const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '디아', role: 'bot', key: 'b'.repeat(64) },
  { name: '세라', role: 'bot', key: 'c'.repeat(64) }];
// CI(특히 윈도)는 프로그램 하나 띄우는 데 몇 초씩 걸려 8초로는 가끔 모자랐다(12-12 하루 세 번 시간 초과) — CI에서는 넉넉히 기다린다
const SLOW = process.env.CI ? 3 : 1;
async function until(check, ms = 8000) { const end = Date.now() + ms * SLOW; while (!(await check())) { if (Date.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 20)); } }

async function world(t, workers = { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js') } }, extra0 = {}) {
  const { __start = {}, ...extra } = extra0;
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-')));
  const st = createFakeSeratalk(members); const url = await st.listen();
  const stLocal = path.join(dir, 'seratalk-local'); fs.mkdirSync(stLocal);
  fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ port: 8730, members }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ owner: '방장', workRoot: path.join(dir, 'work'), port: 0,
    seratalk: { url, local: stLocal }, workers, ...extra }));
  const app = startHanjip({ local, listen: false, log: () => {}, ...__start });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  // 0.29 화면 입장: 시작 파일이 하듯 입장권 파일을 읽어 한 번 들어가 쿠키를 받는다. 이후 요청은 그 쿠키를 든다(cookie: '' 로 뺄 수 있음).
  const raw = (p, headers, method = 'GET', body) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    }); r.on('error', reject); if (body) r.write(body); r.end();
  });
  const ticket = () => { try { return fs.readFileSync(path.join(local, 'data', 'open-ticket'), 'utf8').trim(); } catch { return ''; } };
  let session = '';
  if (extra.windowGate !== false) { const r = await raw(`/?t=${ticket()}`, { host: `127.0.0.1:${port}` }); session = String((r.headers['set-cookie'] || [''])[0]).split(';')[0]; }
  const req = (p, { method = 'GET', token = app.token, host = `127.0.0.1:${port}`, body, cookie = session } = {}) =>
    raw(p, { host, ...(token ? { 'x-hanjip-token': token } : {}), ...(cookie ? { cookie } : {}), 'content-type': 'application/json' }, method, body);
  return { dir, st, app, local, req, raw, ticket, session, port, work: path.join(dir, 'work') };
}

test('방장이 @디아 → 진짜 디아(Claude Code) 일 → 세라톡 답장 + 완료, 부를 수 없는 봇의 인용은 무시', async t => {
  const w = await world(t, undefined, { botCalls: { from: [] } }); // 봇 부름 끔 → 세라 글 속 @디아는 일이 안 됨
  await new Promise(r => setTimeout(r, 150)); // first poll = past
  w.st.add('세라', '설명: 방장이 @디아 불렀을 때');
  const m = w.st.add('방장', '@디아 hello.txt에 안녕 윤아 써 줘');
  await until(() => w.st.messages.some(x => x.from === '디아'));
  const reply = w.st.messages.find(x => x.from === '디아');
  assert.equal(reply.reply_to, m.id);
  assert.match(reply.text, /^hello\.txt 만들었어\n\n\(디아 · 바뀐 파일 2 · 작업 #1\)$/); // 가족방 대화 모드: 짧은 꼬리만
  const rows = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' });
  assert.equal(rows.length, 1, 'bot quote made no job');
  assert.match(rows[0].folder, /[\\/]family[\\/]m-[0-9a-f]{10}[\\/]home$/, '가족방 부름은 식구의 집 폴더 하나(12-12 한집에서 하나로)');
  assert.equal(fs.readFileSync(path.join(rows[0].folder, 'hello.txt'), 'utf8'), '안녕 윤아');
});

test('화면: 같은 PC·토큰만, 상태·피드·보내기·비상정지', async t => {
  const w = await world(t);
  const home = await w.req('/', { token: null });
  assert.match(home.body, /root\.HJMD = api/, '글 꾸미기(md.js)가 화면에 들어감'); assert.doesNotMatch(home.body, /HANJIP_MD/);
  assert.equal(home.status, 200); assert.match(home.body, /쓰던 AI가 한 방에 모이는 곳/); assert.ok(home.body.includes(w.app.token));
  assert.equal((await w.req('/', { token: null, host: 'evil.example:80' })).status, 403, 'DNS rebinding host refused');
  assert.equal((await w.req('/api/state', { token: 'wrong' })).status, 403);
  w.st.add('방장', '안녕 식구들');
  await w.app.channel.refreshFeed();
  const s = JSON.parse((await w.req('/api/state')).body);
  assert.equal(s.owner, '방장'); assert.equal(s.ownerConnected, true);
  assert.deepEqual(s.family.map(f => [f.name, f.home, f.hanjip]), [['디아', 'Claude Code', true], ['세라', 'Codex', false]]);
  assert.equal(s.feed.at(-1).text, '안녕 식구들');
  assert.equal(JSON.stringify(s).includes('a'.repeat(64)), false, 'no keys in state');
  const sentRes = await w.req('/api/send', { method: 'POST', body: JSON.stringify({ text: '@디아 화면에서 보냄' }) });
  assert.equal(sentRes.status, 200);
  assert.deepEqual(w.st.messages.at(-1), { id: w.st.messages.length, from: '방장', role: 'owner', text: '@디아 화면에서 보냄' });
  assert.equal(JSON.parse(sentRes.body).id, w.st.messages.at(-1).id, '가족방도 방금 보낸 글 번호를 돌려줌(교차 검토)');
  // 키처럼 보이는 글은 묻기 전엔 안 보냄, 방장이 "그래도 보내기"(force)면 보냄
  const leak = 'sk-proj-' + 'A1b2C3d4E5f6G7h8I9j0K1l2';
  const held = await w.req('/api/send', { method: 'POST', body: JSON.stringify({ text: '이거 써: ' + leak }) });
  assert.equal(held.status, 400); assert.equal(JSON.parse(held.body).error, 'SECRET'); assert.equal(held.body.includes(leak), false);
  assert.notEqual(w.st.messages.at(-1).text, '이거 써: ' + leak);
  assert.equal((await w.req('/api/send', { method: 'POST', body: JSON.stringify({ text: '이거 써: ' + leak, force: true }) })).status, 200);
  assert.equal(w.st.messages.at(-1).text, '이거 써: ' + leak);
  // 📮 SNS 대기함: 목록·이미지(토큰 필요), 올렸어요
  if (HAS_SNS) {
    const snsDir = path.join(w.dir, 'work', 'SNS대기함', '첫글'); fs.mkdirSync(snsDir, { recursive: true });
    fs.writeFileSync(path.join(snsDir, '글.md'), '안녕'); fs.writeFileSync(path.join(snsDir, 'a.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    const sl = JSON.parse((await w.req('/api/sns')).body); assert.deepEqual(sl.items.map(x => [x.id, x.text, x.images]), [['첫글', '안녕', ['a.png']]]);
    const im = await w.req('/api/sns/img?id=' + encodeURIComponent('첫글') + '&name=a.png'); assert.equal(im.status, 200);
    assert.equal((await w.req('/api/sns/img?id=' + encodeURIComponent('첫글') + '&name=a.png', { token: null })).status, 403, '토큰 없으면 안 됨');
    assert.equal((await w.req('/api/sns/done', { method: 'POST', body: JSON.stringify({ id: '첫글' }) })).status, 200);
    assert.equal(JSON.parse((await w.req('/api/sns')).body).items.length, 0);
  } else {   // 공개판(sns 폴더 없음): SNS 길은 닫히고, 플러그인 목록에도 없음
    assert.equal((await w.req('/api/sns')).status, 409);
    assert.equal((await w.req('/api/sns/studio', { method: 'POST', body: '{}' })).status, 409);
    assert.equal(JSON.parse((await w.req('/api/state')).body).packs.some(p => p.id === 'sns'), false);
  }
  const wp = JSON.parse((await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ openOnBoot: false }) })).body); assert.equal((wp.prefs || wp).openOnBoot, false);
  assert.equal((await w.req('/api/stop', { method: 'POST' })).status, 200);
  assert.ok(fs.existsSync(path.join(w.local, 'hanjip-stop')));
  assert.equal(JSON.parse((await w.req('/api/state')).body).stopped, true);
  await w.req('/api/resume', { method: 'POST' });
  assert.equal(fs.existsSync(path.join(w.local, 'hanjip-stop')), false);
  assert.equal((await w.req('/api/stop', { method: 'GET' })).status, 405);
});

test('설정 검사: API 모델에 가족 이름 금지, 가족 이름은 그 회사 CLI만', t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'))); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const put = workers => fs.writeFileSync(path.join(dir, 'hanjip.json'), JSON.stringify({ owner: '방장', workRoot: dir, workers }));
  put({ 일꾼: { kind: 'shell' } }); assert.throws(() => readConfig(dir), { code: 'CONFIG_KIND' });
  put({ 일꾼: { kind: 'api', provider: 'venice', model: 'x' }, 디아: { kind: 'claude-code', exe: '/x' } }); assert.equal(readConfig(dir).owner, '방장');
});

test('방장이 @세라 → 진짜 세라(Codex) 일 → 세라톡 답장 + 완료', async t => {
  const w = await world(t, { 세라: { kind: 'codex', exe: path.join(__dirname, 'fake-cli.js') } });
  await new Promise(r => setTimeout(r, 150));
  const m = w.st.add('방장', '@세라 hello.txt에 안녕 윤아 써 줘');
  await until(() => w.st.messages.some(x => x.from === '세라'));
  const reply = w.st.messages.find(x => x.from === '세라');
  assert.equal(reply.reply_to, m.id);
  assert.match(reply.text, /^hello\.txt 만들었어\n\n\(세라 · 바뀐 파일 \d+ · 작업 #1\)$/);
  const s = JSON.parse((await w.req('/api/state')).body);
  assert.equal(s.family.find(f => f.name === '세라').home, 'Codex');
});

test('다시 켜진 한집: 옛 열쇠 창은 403(token)→화면이 새로고침, 창 있음 표시는 열쇠 없이도', async t => {
  const w = await world(t);
  assert.equal(JSON.parse((await w.req('/api/window-seen', { token: '' })).body).seen, false);
  const old = await w.req('/api/state', { token: 'old-token' });
  assert.equal(old.status, 403); assert.equal(JSON.parse(old.body).error, 'token');
  assert.equal(JSON.parse((await w.req('/api/window-seen', { token: '' })).body).seen, true, '옛 창도 있음으로');
  assert.match(JSON.parse((await w.req('/api/window-seen', { token: '' })).body).home || '', /^[0-9a-f]{16}$/, '내 데이터 폴더 이름표(다른 계정 한집과 구별)');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8'), /s\.error === 'token'\) \{ location\.reload\(\)/);
});

test('한집_시작 창 열기: 이미 창이 붙어 있으면 안 열고, 없으면 연다', async () => {
  const { openWindow } = require('../pc/process.cjs');
  const runs = [];
  assert.equal(await openWindow({ out: () => {}, run: (...a) => runs.push(a), get: async () => true, waitMs: 500, exists: () => false, spawn: () => { throw new Error('안 엶'); } }), 0);
  assert.equal(runs.length, 0);
  assert.equal(await openWindow({ out: () => {}, run: (...a) => runs.push(a), get: async () => false, up: async () => true, waitMs: 300, exists: () => false, spawn: () => { throw new Error('Edge 없음'); } }), 0);
  assert.equal(runs.length, 1); assert.match(runs[0][1].join(' '), /^\/c start "" http:\/\/127\.0\.0\.1:\d+\/(\?t=[0-9a-f]{48})?$/);
  // 0.29: Edge가 있으면 입장권이 붙은 주소로 앱 창을 띄운다(입장권은 내 계정 전용 파일에서 읽음)
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-open-')); fs.mkdirSync(path.join(d, 'data'), { recursive: true });
  fs.writeFileSync(path.join(d, 'data', 'open-ticket'), 'ab'.repeat(24) + '\n'); fs.writeFileSync(path.join(d, 'hanjip.json'), JSON.stringify({ port: 8999 }));
  const spawned = [];
  await openWindow({ env: { HANJIP_LOCAL: d }, out: () => {}, run: () => { throw new Error('cmd 안 씀'); }, get: async () => false, up: async () => true, waitMs: 0, exists: () => true, spawn: (...a) => { spawned.push(a); return { unref() {} }; } });
  assert.equal(spawned.length, 1); assert.deepEqual(spawned[0][1], [`--app=http://127.0.0.1:8999/?t=${'ab'.repeat(24)}`, '--window-size=1320,860']);
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// 세라 1.14.0 검증 P1: 시작·창 BAT도 진짜 한집 확인 전엔 입장권을 싣지 않는다 — 안 켜짐·다른 프로그램·옛 판이면 창 0개
test('창 열기: 한집 확인이 끝내 안 되면 브라우저·cmd 아무것도 안 띄우고 1', async () => {
  const { openWindow, main } = require('../pc/process.cjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-open2-')); fs.mkdirSync(path.join(d, 'data'), { recursive: true });
  fs.writeFileSync(path.join(d, 'data', 'open-ticket'), 'ef'.repeat(24));
  const sp = [], runs = [], outs = [];
  for (const posix of [false, true]) {
    assert.equal(await openWindow({ env: { HANJIP_LOCAL: d }, out: x => outs.push(x), run: (...a) => runs.push(a), get: async () => false, up: async () => false, waitMs: 0, upWaitMs: 50, exists: () => true, posix, spawn: (...a) => { sp.push(a); return { unref() {} }; } }), 1);
  }
  assert.equal(sp.length + runs.length, 0); assert.doesNotMatch(outs.join(' '), /\?t=/);
  // 전용 창이 부르는 이름(url-proven)도 같은 확인을 거친다
  const o = []; assert.equal(await main(['url-proven'], { env: { HANJIP_LOCAL: d }, out: x => o.push(x), root: d, bootWindow: { up: async () => true } }), 0);
  assert.match(o[0], /\?t=(ef){24}$/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'desktop', 'src-tauri', 'src', 'main.rs'), 'utf8'), /"pc\/process\.cjs", "url-proven"/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'start.sh'), 'utf8'), /process\.cjs url-proven/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'start.sh'), 'utf8'), /openUrl/);
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// 12-17 전용 창: url 명령은 창을 띄우지 않고 한집이 뜰 때까지 기다렸다가 입장권 주소 한 줄만 낸다
test('url 명령: 뜨면 입장권 주소 한 줄(창·브라우저 안 엶), 끝내 안 뜨면 1', async () => {
  const { main, printUrl } = require('../pc/process.cjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-url-')); fs.mkdirSync(path.join(d, 'data'), { recursive: true });
  fs.writeFileSync(path.join(d, 'data', 'open-ticket'), 'cd'.repeat(24)); fs.writeFileSync(path.join(d, 'hanjip.json'), JSON.stringify({ port: 8777 }));
  let n = 0; const outs = [], sp = [];
  const code = await main(['url'], { env: { HANJIP_LOCAL: d }, out: x => outs.push(x), root: d, run: () => { throw new Error('안 씀'); }, spawn: (...a) => { sp.push(a); return { unref() {} }; }, bootWindow: { up: async port => { assert.equal(port, 8777); return ++n >= 2; } } });
  assert.equal(code, 0); assert.deepEqual(outs, [`http://127.0.0.1:8777/?t=${'cd'.repeat(24)}`]); assert.equal(sp.length, 0);
  const o2 = []; assert.equal(await printUrl({ env: { HANJIP_LOCAL: d }, out: x => o2.push(x), root: d, up: async () => false, waitMs: 50 }), 1);
  assert.doesNotMatch(o2.join(' '), /\?t=/);
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// 교차 검토 P1: 같은 포트에 다른 프로그램(404·503·가짜 200)이 있으면 입장권을 넘기지 않는다 — 입장권을 아는 한집만 맞는 답을 만든다
test('url 명령의 한집 확인: 진짜 한집(입장권 HMAC)만 true, 아무 HTTP 응답·가짜 답·입장권 파일 없음은 false', async () => {
  const http = require('node:http');
  const { isHanjip } = require('../pc/process.cjs');
  const { createGate } = require('../core/gate');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-proof-'));
  const gate = createGate({ dir: path.join(d, 'data'), guard: () => true }); gate.issue();
  const serve = h => new Promise(r => { const s = http.createServer(h).listen(0, '127.0.0.1', () => r(s)); });
  const real = await serve((req, res) => { const u = new URL(req.url, 'http://x'); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ app: 'hanjip', proof: gate.prove(u.searchParams.get('n')) })); });
  const e404 = await serve((req, res) => { res.writeHead(404); res.end('nope'); });
  const e503 = await serve((req, res) => { res.writeHead(503); res.end(); });
  const fake = await serve((req, res) => { res.writeHead(200); res.end(JSON.stringify({ app: 'hanjip', proof: 'a'.repeat(64) })); });
  try {
    assert.equal(await isHanjip(real.address().port, d), true);
    for (const s of [e404, e503, fake]) assert.equal(await isHanjip(s.address().port, d), false);
    assert.equal(await isHanjip(real.address().port, path.join(d, 'none')), false);
    assert.equal(gate.prove('xyz'), ''); assert.equal(gate.prove('0'.repeat(32)).length, 64);
  } finally { for (const s of [real, e404, e503, fake]) s.close(); fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

// 1.1.2(19:22): 다른 탭이 한집 화면을 열어 두고 있어도 Hanjip-Window.bat은 창을 연다
test('한집_창(window-now): 이미 화면이 붙어 있다고 나와도 항상 창을 엶 · 새로 켤 때(window)는 붙은 창이 있으면 안 엶', async () => {
  const { main } = require('../pc/process.cjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-now-'));
  const mk = () => { const sp = []; return { sp, o: { env: { HANJIP_LOCAL: d }, out: () => {}, root: d, run: () => {}, spawn: (...a) => { sp.push(a); return { unref() {} }; }, bootWindow: { get: async () => true, up: async () => true, exists: () => true } } }; };
  const h = mk(); assert.equal(await main(['window-now'], h.o), 0);
  assert.equal(h.sp.length, 1); assert.match(h.sp[0][1][0], /^--app=http:\/\/127\.0\.0\.1:8740\//);
  const { openWindow } = require('../pc/process.cjs'); const sp2 = [];
  await openWindow({ env: { HANJIP_LOCAL: d }, out: () => {}, run: () => {}, get: async () => true, waitMs: 300, exists: () => true, spawn: (...a) => { sp2.push(a); return { unref() {} }; } });
  assert.equal(sp2.length, 0);
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// 브라우저는 고르지 않는다: 깔려 있는 것으로 알아서
test('한집 창 브라우저: 엣지, 없으면 크롬·웨일을 알아서 · 예전에 고른 값은 안 봄', async () => {
  const { openWindow } = require('../pc/process.cjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-win-'));
  const env = { HANJIP_LOCAL: d, ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\LA' };
  const open = async (pref, has) => { fs.writeFileSync(path.join(d, 'prefs.json'), JSON.stringify(pref)); const sp = [];
    await openWindow({ env, out: () => {}, run: () => { throw new Error('cmd 안 씀'); }, get: async () => false, up: async () => true, waitMs: 0, exists: f => has.some(h => String(f).endsWith(h)), spawn: (...a) => { sp.push(a); return { unref() {} }; } });
    return sp; };
  let sp = await open({ windowBrowser: 'whale' }, ['whale.exe', 'msedge.exe']);
  assert.equal(sp.length, 1); assert.match(sp[0][0], /msedge\.exe$/); assert.match(sp[0][1][0], /^--app=http:\/\/127\.0\.0\.1:8740\//);
  sp = await open({}, ['chrome.exe', 'whale.exe']); assert.match(sp[0][0], /Google\\Chrome\\Application\\chrome\.exe$/, '엣지가 없으면 크롬');
  sp = await open({}, ['whale.exe']); assert.match(sp[0][0], /Naver Whale\\Application\\whale\.exe$/, '그것도 없으면 웨일');
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('윈도 켤 때(boot): 한집을 켜고 창도 열되 설정으로 끌 수 있음 · 자동 시작 파일은 boot로, 예전 파일은 한 번 바꿔 줌', async () => {
  const { main } = require('../pc/process.cjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-boot-')), local = path.join(d, 'local'); fs.mkdirSync(local, { recursive: true });
  const env = { HANJIP_LOCAL: local, APPDATA: path.join(d, 'appdata'), 'ProgramFiles(x86)': 'C:\\PF86' };
  const mk = () => { const sp = []; return { sp, o: { env, out: () => {}, root: d, node: 'C:\\node\\node.exe', run: () => {}, spawn: (...a) => { sp.push(a); return { unref() {} }; }, bootWindow: { waitMs: 0, get: async () => false, up: async () => true, exists: () => true } } }; };
  let h = mk(); assert.equal(await main(['boot'], h.o), 0);
  assert.equal(h.sp.length, 2); assert.match(h.sp[0][1][0], /app\.js$/); assert.match(h.sp[1][1][0], /^--app=/);
  fs.writeFileSync(path.join(local, 'prefs.json'), JSON.stringify({ openOnBoot: false }));
  h = mk(); assert.equal(await main(['boot'], h.o), 0); assert.equal(h.sp.length, 1, '끄면 창은 안 엶');
  const f = path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'hanjip.cmd');
  h = mk(); assert.equal(main(['autostart-refresh'], h.o), 0); assert.ok(!fs.existsSync(f), '자동 시작을 안 켠 집엔 파일을 만들지 않음');
  main(['autostart-on'], h.o); assert.match(fs.readFileSync(f, 'utf8'), /process\.cjs" boot\r\n$/);
  const old = (root, extra = '') => `@echo off\r\n${extra}cd /d "${root}"\r\n"C:\\old\\node.exe" "${path.join(root, 'pc', 'process.cjs')}" start\r\n`;
  fs.writeFileSync(f, old(d)); main(['autostart-refresh'], h.o); const now = fs.readFileSync(f, 'utf8');
  assert.match(now, /process\.cjs" boot\r\n$/); assert.match(now, /C:\\node\\node\.exe/); assert.ok(now.includes(`cd /d "${d}"`));
  // 교차 검토: 다른 한집 설치본을 가리키거나 사람이 줄을 보탠 파일은 그대로
  for (const other of [old('D:\\other-hanjip'), old(d, 'echo mine\r\n'), old(d) + 'echo after\r\n']) {
    fs.writeFileSync(f, other); main(['autostart-refresh'], h.o); assert.equal(fs.readFileSync(f, 'utf8'), other);
  }
  fs.writeFileSync(f, 'rem 사람이 고친 파일\r\n'); main(['autostart-refresh'], h.o); assert.equal(fs.readFileSync(f, 'utf8'), 'rem 사람이 고친 파일\r\n', '모르는 내용은 안 건드림');
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('한집 켜기: 창 없이 숨어서(windowsHide·detached), 자동 시작도 같은 길', () => {
  const { main } = require('../pc/process.cjs');
  const calls = [];
  const code = main(['start'], { out: () => {}, root: 'C:\\H', node: 'C:\\node.exe', spawn: (exe, args, opts) => { calls.push({ exe, args, opts }); return { unref() {} }; } });
  assert.equal(code, 0); assert.equal(calls[0].exe, 'C:\\node.exe');
  assert.ok(calls[0].opts.windowsHide && calls[0].opts.detached && calls[0].opts.stdio === 'ignore');
  assert.match(calls[0].args[0], /app\.js$/);
});

test('브라우저 찾기: 정해진 설치 위치(Program Files·LOCALAPPDATA)에서만', () => {
  const { findBrowser } = require('../web');
  const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\y\\AppData\\Local' };
  const have = new Set(['C:\\Program Files (x86)\\Naver\\Naver Whale\\Application\\whale.exe']);
  assert.equal(findBrowser('whale', env, f => have.has(f)), 'C:\\Program Files (x86)\\Naver\\Naver Whale\\Application\\whale.exe');
  assert.equal(findBrowser('chrome', env, f => have.has(f)), null);
  assert.equal(findBrowser('default', env, () => true), null); assert.equal(findBrowser('C:/x.exe', env, () => true), null);
});

test('앱으로만 식구(지니): @불러도 한집이 CLI를 깨우지 않음, 다른 식구는 그대로', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0 },
    세라: { kind: 'codex', exe: path.join(__dirname, 'fake-cli.js'), appOnly: true } });
  await new Promise(r => setTimeout(r, 150));
  w.st.add('방장', '@세라 hello.txt에 안녕 윤아 써 줘');
  const m = w.st.add('방장', '@디아 hello.txt에 안녕 윤아 써 줘');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id));
  await new Promise(r => setTimeout(r, 300));
  assert.ok(!w.st.messages.some(x => x.from === '세라'), '앱으로만 식구는 한집이 대신 답하지 않음');
});

test('플러그인: SNS 운영을 끄면 SNS 길이 닫히고(409), 화면 상태에 꺼짐으로 보임, 다시 켜면 열림', { skip: !HAS_SNS && '공개판엔 SNS 플러그인 없음' }, async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0 } });
  const st = async () => JSON.parse((await w.req('/api/state')).body);
  assert.equal((await st()).packs.find(p => p.id === 'sns').on, true);
  assert.equal((await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ packs: { sns: false } }) })).status, 200);
  assert.equal((await w.req('/api/sns')).status, 409);
  assert.equal((await w.req('/api/sns/done', { method: 'POST', body: JSON.stringify({ id: 'x' }) })).status, 409);
  assert.equal((await st()).packs.find(p => p.id === 'sns').on, false);
  assert.equal((await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ packs: { 'Bad Id': true } }) })).status, 400);
  await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ packs: { sns: true } }) });
  assert.equal((await w.req('/api/sns')).status, 200);
});

test('새 설치: 설정 파일이 없어도 기본 설정으로 켜지고, 식구 0명이어도 화면·상태가 됨', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-new-')));
  const local = path.join(dir, 'local');
  const saved = process.env.USERPROFILE; process.env.USERPROFILE = dir;
  t.after(() => { try { app.stop(); } catch { /* 못 켰으면 없음 */ } if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const app = startHanjip({ local, listen: false, log: () => {} });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));   // 끄기는 위 정리에서(지우기 전에 — 윈도)
  const cfg = JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8'));
  assert.equal(cfg.owner, '나'); assert.deepEqual(cfg.workers, {}); assert.equal(cfg.workRoot, path.join(dir, 'HanjipWork'));
  const port = app.server.address().port;
  // 0.29: 시작 파일처럼 입장권으로 한 번 들어가 쿠키를 받는다
  const tk = fs.readFileSync(path.join(local, 'data', 'open-ticket'), 'utf8').trim();
  const cookie = await new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: '/?t=' + tk, headers: { host: `127.0.0.1:${port}` } }, r => { r.resume(); res(String((r.headers['set-cookie'] || [''])[0]).split(';')[0]); }).on('error', rej));
  const s = await new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: '/api/state', headers: { host: `127.0.0.1:${port}`, 'x-hanjip-token': app.token, cookie } }, r => { let b = ''; r.on('data', c => { b += c; }); r.on('end', () => res({ status: r.statusCode, body: b })); }).on('error', rej));
  assert.equal(s.status, 200); assert.deepEqual(JSON.parse(s.body).family.filter(f => f.hanjip), []);
});

test('새 설치 → 새 식구 만들기: 가족방 명단에 열쇠가 생기고 식구로 등록, 프로그램이 없으면 거절(명단도 그대로)', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-new2-')));
  const local = path.join(dir, 'local');
  const saved = process.env.USERPROFILE; process.env.USERPROFILE = dir;
  t.after(() => { if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const { createSettings } = require('../settings');
  startHanjip({ local, listen: false, log: () => {} }).stop();   // 기본 설정·가족방 만들기
  const hall = JSON.parse(fs.readFileSync(path.join(local, 'hall', 'members.json'), 'utf8'));
  assert.equal(hall.members.length, 1); assert.equal(hall.members[0].role, 'owner'); assert.match(hall.members[0].key, /^[a-f0-9]{64}$/);
  const cfg0 = JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8')); assert.equal(cfg0.door.enabled, true);
  const none = createSettings({ local, root: path.join(__dirname, '..'), findCli: () => null });
  assert.throws(() => none.addMember({ name: '클로드', kind: 'claude-code' }), { code: 'MEMBER_NO_CLI' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(local, 'hall', 'members.json'), 'utf8')).members.length, 1);
  const st = createSettings({ local, root: path.join(__dirname, '..'), findCli: () => path.join(__dirname, 'fake-claude.js') });
  // 첫 화면 방장 이름 바꾸기: 식구가 없을 때만, 명단과 설정을 함께
  assert.throws(() => st.renameOwner('a b'), { code: 'MEMBER_NAME' });
  assert.equal(st.renameOwner('Alex').owner, 'Alex');
  assert.equal(JSON.parse(fs.readFileSync(path.join(local, 'hall', 'members.json'), 'utf8')).members[0].name, 'Alex');
  const r = st.addMember({ name: '클로드', kind: 'claude-code' });
  assert.equal(r.workers.클로드.kind, 'claude-code'); assert.ok(!JSON.stringify(r).match(/[a-f0-9]{64}/), '돌려주는 값에 열쇠 없음');
  const m = JSON.parse(fs.readFileSync(path.join(local, 'hall', 'members.json'), 'utf8')).members;
  assert.equal(m.length, 2); assert.equal(m[1].name, '클로드'); assert.equal(m[1].role, 'bot');
  assert.throws(() => st.addMember({ name: '클로드', kind: 'claude-code' }), { code: 'MEMBER_EXISTS' });
  // 0.36: 식구가 생긴 뒤에도 바꿀 수 있음 — 옛 이름은 별칭으로 남고, 식구 이름과 같으면 막음
  assert.throws(() => st.renameOwner('클로드'), { code: 'MEMBER_EXISTS' });
  const rn = st.renameOwner('Sam'); assert.equal(rn.owner, 'Sam'); assert.deepEqual(rn.ownerAliases, ['Alex']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(local, 'hall', 'members.json'), 'utf8')).members[0].name, 'Sam');
  assert.deepEqual(st.renameOwner('Alex').ownerAliases, ['Sam'], '돌아가면 그 이름은 별칭에서 빠짐');
  // 권한 단계: 새 멤버는 '보통', 바꿔 저장되고, 이상한 값은 막음
  assert.equal(st.get().workers['클로드'].level, 'normal');
  assert.equal(st.save({ workers: { ...st.get().workers, 클로드: { ...st.get().workers['클로드'], level: 'careful' } } }).workers['클로드'].level, 'careful');
  assert.equal(st.save({ workers: { ...st.get().workers, 클로드: { ...st.get().workers['클로드'], level: 'god' } } }).workers['클로드'].level, 'careful'); // 이상한 값은 무시
});

// 리포트 11-17: 영어 화면은 내 이름 칸이 'Me'라, 첫 멤버를 부르면 이름 바꾸기(다시 켜기)에 멤버 만들기가 묻혔다 → 한 번에
test('첫 멤버 부르기: 내 이름 바꾸기와 멤버 만들기를 한 번에, 프로그램이 없으면 이름도 그대로', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-new3-')));
  const local = path.join(dir, 'local');
  const saved = process.env.USERPROFILE; process.env.USERPROFILE = dir;
  t.after(() => { if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const { createSettings } = require('../settings');
  startHanjip({ local, listen: false, log: () => {} }).stop();
  const members = () => JSON.parse(fs.readFileSync(path.join(local, 'hall', 'members.json'), 'utf8')).members;
  const owner0 = members()[0].name;
  const none = createSettings({ local, root: path.join(__dirname, '..'), findCli: () => null });
  assert.throws(() => none.addMember({ name: 'Claude', kind: 'claude-code', owner: 'Me' }), { code: 'MEMBER_NO_CLI' });
  assert.equal(members().length, 1); assert.equal(members()[0].name, owner0, '프로그램이 없으면 이름도 안 바뀜');
  const st = createSettings({ local, root: path.join(__dirname, '..'), findCli: () => path.join(__dirname, 'fake-claude.js') });
  assert.throws(() => st.addMember({ name: 'Me', kind: 'claude-code', owner: 'Me' }), { code: 'MEMBER_EXISTS' });
  assert.throws(() => st.addMember({ name: 'Claude', kind: 'claude-code', owner: 'a b' }), { code: 'MEMBER_NAME' });
  assert.equal(members()[0].name, owner0);
  const r = st.addMember({ name: 'Claude', kind: 'claude-code', owner: 'Me' });
  assert.equal(r.owner, 'Me'); assert.equal(r.workers.Claude.kind, 'claude-code');
  const m = members(); assert.equal(m.length, 2); assert.equal(m[0].name, 'Me'); assert.equal(m[0].role, 'owner'); assert.equal(m[1].name, 'Claude');
});

// 12-21 새 계정 시험: 같은 PC 다른 윈도 계정의 한집이 그 자리에 있으면 "이미 켜져 있다"며 끝내지 말고 옆자리로
test('화면 자리를 다른 계정의 한집이 쓰면(데이터 폴더 이름표가 다름) 끝내지 않고 다음 자리로', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-acct-')));
  const local = path.join(dir, 'local');
  const saved = process.env.USERPROFILE; process.env.USERPROFILE = dir;
  const http = require('node:http');
  const other = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ seen: true, home: 'ffffffffffffffff' })); });
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  const port = other.address().port;
  startHanjip({ local, listen: false, log: () => {} }).stop();
  const f = path.join(local, 'hanjip.json'), c = JSON.parse(fs.readFileSync(f, 'utf8')); c.port = port; c.door = { enabled: false }; fs.writeFileSync(f, JSON.stringify(c));
  const logs = [];
  const app = startHanjip({ local, listen: true, log: x => logs.push(x) });
  t.after(() => { app.stop(); other.close(); if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  for (let i = 0; i < 40 && app.server.address()?.port !== port + 1; i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(app.server.address()?.port, port + 1);
  assert.ok(!logs.some(x => /이미 켜져/.test(x)), '남의 한집을 내 것으로 보지 않음');
});

test('화면 자리를 다른 프로그램이 쓰면 다음 자리로 옮기고 설정에 적음', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-port-')));
  const local = path.join(dir, 'local');
  const saved = process.env.USERPROFILE; process.env.USERPROFILE = dir;
  const http = require('node:http');
  const other = http.createServer((q, r) => r.end('not hanjip'));
  await new Promise(r => other.listen(0, '127.0.0.1', r));
  const port = other.address().port;
  startHanjip({ local, listen: false, log: () => {} }).stop();
  const f = path.join(local, 'hanjip.json'), c = JSON.parse(fs.readFileSync(f, 'utf8')); c.port = port; c.door = { enabled: false }; fs.writeFileSync(f, JSON.stringify(c));
  const app = startHanjip({ local, listen: true, log: () => {} });
  t.after(() => { app.stop(); other.close(); if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  for (let i = 0; i < 40 && app.server.address()?.port !== port + 1; i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(app.server.address()?.port, port + 1);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).port, port + 1);
});

test('카운슬·기억(0.24 실험): 채팅방에서 디아·세라 카운슬 3단계 → 결론이 기억에, 📌 기억 남기기·지우기, 비밀은 안 받음', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0 }, 세라: { kind: 'codex', exe: path.join(__dirname, 'fake-cli.js'), keepChat: 0 } });
  const api = async (p, body) => JSON.parse((await w.req(p, body ? { method: 'POST', body: JSON.stringify(body) } : {})).body);
  const room = (await api('/api/rooms/create', { kind: 'chat', name: '설계' })).room;
  assert.equal((await api('/api/council/start', { room: 'seratalk', question: 'q', members: ['디아', '세라'] })).error, 'COUNCIL_ROOM');
  const before = (await api('/api/feed?room=' + room.id)).messages.length;
  assert.equal((await api('/api/council/start', { room: room.id, question: 'sk-ant-' + 'k'.repeat(30), members: ['디아', '세라'] })).error, 'SECRET');
  assert.equal((await api('/api/feed?room=' + room.id)).messages.length, before, '비밀처럼 보이는 질문은 방에 안 남음');
  // 앱 경로에서도 call 명단이 rooms.say까지 감(교차 검토): 1단계 글의 부름은 고른 둘만
  const s = await api('/api/council/start', { room: room.id, question: '첫 화면을 어떻게 할까?', members: ['디아', '세라'], chair: '디아' });
  { const first = (await api('/api/feed?room=' + room.id)).messages.find(m => /카운슬 1\/3/.test(m.text)); assert.deepEqual(first.mentions, ['디아', '세라']); }
  assert.equal(s.calls, 5);
  assert.equal((await api('/api/council?room=' + room.id)).status.step, 1);
  try { await until(async () => (await api('/api/feed?room=' + room.id)).messages.some(m => /카운슬 (끝|을 마치지)/.test(m.text)), 20000); } catch (e) { console.log(JSON.stringify((await api('/api/feed?room=' + room.id)).messages.map(m => [m.id, m.from, m.replyTo, String(m.text).slice(0, 60)]))); throw e; }
  const feed = (await api('/api/feed?room=' + room.id)).messages;
  assert.ok(feed.some(m => /카운슬 2\/3/.test(m.text)) && feed.some(m => /^@디아 🏛 카운슬 3\/3/.test(m.text)));
  const mem = await api('/api/memory');
  assert.equal(mem.items[0].kind, 'council'); assert.match(mem.items[0].text, /^질문: 첫 화면을 어떻게 할까\?/);
  // 📌 남기기·지우기
  const add = await api('/api/memory/add', { text: '로고는 영문만', kind: 'decision', roomName: '설계', source: feed[0].id });
  assert.equal(add.ok, true); assert.equal(add.item.by, '방장');
  assert.equal((await api('/api/memory/add', { text: '로고는 영문만', source: feed[0].id })).error, 'MEMORY_DUP');
  assert.equal((await api('/api/memory/add', { text: 'token sk-ant-' + 'x'.repeat(30) })).error, 'MEMORY_SECRET');
  assert.equal((await api('/api/memory?q=' + encodeURIComponent('로고'))).items.length, 1);
  await api('/api/memory/remove', { id: add.item.id });
  await api('/api/memory/clear', {}); assert.equal((await api('/api/memory')).total, 0);
  assert.ok(fs.existsSync(path.join(w.local, 'memory', 'hanjip-memory.sqlite')), '기억은 한집 데이터 폴더에(0.35부터 기억 엔진)');
});

test('자동 진행: 프로젝트 방 PLAN.md를 실제 앱 경로로 한 줄씩 — 담당 → 다른 식구 검토 → 다음, 끝나면 꺼짐', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0 }, 세라: { kind: 'codex', exe: path.join(__dirname, 'fake-cli.js'), keepChat: 0 } });
  const api = async (p, body) => JSON.parse((await w.req(p, body ? { method: 'POST', body: JSON.stringify(body) } : {})).body);
  const room = (await api('/api/rooms/create', { kind: 'project', name: '빗소리' })).room;
  assert.equal((await api('/api/autopilot/set', { room: room.id, on: true })).error, 'AUTOPILOT_PLAN');
  fs.writeFileSync(path.join(room.folder, 'PLAN.md'), '# 빗소리 서재\n- [ ] @디아 창 만들기\n');
  const on = await api('/api/autopilot/set', { room: room.id, on: true, reviewers: ['세라', '디아'] });
  assert.equal(on.on, true);
  await until(async () => !(await api('/api/autopilot?room=' + room.id)).on, 30000);
  const plan = fs.readFileSync(path.join(room.folder, 'PLAN.md'), 'utf8');
  assert.match(plan, /- \[(x|!)\] @디아 창 만들기/);
  const feed = (await api('/api/feed?room=' + room.id)).messages;
  assert.ok(feed.some(m => /^@디아 🤖 자동 진행 · PLAN.md 할 일: 창 만들기/.test(m.text)));
  assert.ok(feed.some(m => /^@세라 🤖 자동 진행 · 검토: 디아가/.test(m.text)), '다른 식구가 검토');
  assert.ok(feed.filter(m => /자동 진행/.test(m.text) && m.role === 'owner').every(m => m.mentions.length === 1), '한 번에 한 식구만');
});

test('끝까지 만들기: 가족방에서 목표만 적으면 새 프로젝트가 생기고 만드는 멤버가 불린다 — 겹쳐 켜기·모르는 멤버·열쇠 든 목표는 거절', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0 } });
  const api = async (p, body) => JSON.parse((await w.req(p, body ? { method: 'POST', body: JSON.stringify(body) } : {})).body);
  assert.equal((await api('/api/finish/start', { goal: '', maker: '디아' })).error, 'FINISH_GOAL'); assert.equal((await api('/api/finish/start', { goal: 'x', maker: '없음' })).error, 'FINISH_MEMBER');
  assert.equal((await api('/api/finish/start', { goal: 'sk-ant-api03-' + 'a'.repeat(90), maker: '디아' })).error, 'SECRET');
  const before = (await api('/api/state')).rooms.length;
  const r = await api('/api/finish/start', { goal: '장 볼 것을 적는 목록, 산 것은 줄 긋기', maker: '디아', checker: '디아' }); assert.equal(r.ok, true, JSON.stringify(r));
  const st = await api('/api/state'); assert.equal(st.rooms.length, before + 1, '거절된 시작은 방을 남기지 않는다'); assert.equal(st.rooms.find(x => x.id === r.room).name, '장 볼 것을 적는 목록');
  assert.match((await api('/api/feed?room=' + r.room)).messages[0].text, /^@디아 만들기 · 장 볼 것을/);
  assert.equal((await api('/api/finish/stop', { room: r.room })).step, 'stopped'); assert.equal((await api('/api/finish?room=' + r.room)).on, false);
  assert.equal((await w.req('/api/finish/shot?room=' + r.room)).status, 404); assert.equal((await w.req('/api/finish/shot?room=../../x')).status, 404);
  assert.equal((await api('/api/finish/open', { room: r.room })).error, 'FINISH_OPEN');
  assert.equal((await api('/api/finish/start', { goal: '장 볼 것을 적는 목록', maker: '디아' })).ok, true); assert.ok((await api('/api/state')).rooms.some(x => x.name === '장 볼 것을 적는 목록 2'), '같은 이름이면 번호를 붙인다');
  for (const x of (await api('/api/state')).rooms.filter(x => /^장 볼/.test(x.name))) await api('/api/finish/stop', { room: x.id });
  await until(async () => (await api('/api/state')).jobs.every(j => !['waiting', 'running'].includes(j.status)), 30000);   // 일이 도는 폴더를 치우지 않게
});

// 0.29 화면 입장(Defense Factory: 같은 PC의 다른 사용자가 주소만 열어 화면 열쇠를 받던 것)
test('화면 입장: 입장권 없이 주소만 열면 열쇠 없는 안내 화면, 입장권은 한 번만, 쿠키 없으면 API도 거절', async t => {
  const w = await world(t);
  const H = { host: `127.0.0.1:${w.port}` };
  // ① 아무것도 없이 열기 → 안내 화면(열쇠 없음)
  const cold = await w.raw('/', H);
  assert.equal(cold.status, 200); assert.ok(!cold.body.includes(w.app.token), '안내 화면에 화면 열쇠가 없어야 함');
  assert.match(cold.body, /Hanjip-Window/); assert.equal(cold.headers['set-cookie'], undefined);
  // ② 화면 열쇠를 어떻게든 알아도 쿠키가 없으면 API 거절
  assert.equal((await w.req('/api/state', { cookie: '' })).status, 403);
  assert.equal((await w.req('/api/settings', { cookie: 'hanjip_s=' + 'f'.repeat(64) })).status, 403, '지어낸 쿠키');
  // ③ 틀린 입장권 → 안내 화면, 쿠키 없음. 입장권 파일은 그대로(틀린 시도로 바뀌지 않음)
  const before = w.ticket(); assert.match(before, /^[0-9a-f]{48}$/);
  const bad = await w.raw('/?t=' + '0'.repeat(48), H);
  assert.equal(bad.headers['set-cookie'], undefined); assert.ok(!bad.body.includes(w.app.token)); assert.equal(w.ticket(), before);
  for (const junk of ['', 'x', '../..', 'a'.repeat(47), 'A'.repeat(48)]) assert.equal((await w.raw('/?t=' + encodeURIComponent(junk), H)).headers['set-cookie'], undefined);
  // ④ 맞는 입장권 → 쿠키 + 주소에서 입장권 지우기(302 → /), 쿠키는 HttpOnly·SameSite=Strict
  const ok = await w.raw('/?t=' + before, H);
  assert.equal(ok.status, 302); assert.equal(ok.headers.location, '/');
  const sc = String(ok.headers['set-cookie'][0]); assert.match(sc, /^hanjip_s=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+$/);
  const cookie = sc.split(';')[0];
  const page = await w.raw('/', { ...H, cookie }); assert.ok(page.body.includes(w.app.token), '들어온 브라우저에는 화면이 나옴');
  assert.equal((await w.req('/api/state', { cookie })).status, 200);
  // ⑤ 같은 입장권은 두 번 못 씀 + 파일의 입장권이 새로 바뀜
  assert.equal((await w.raw('/?t=' + before, H)).headers['set-cookie'], undefined);
  assert.notEqual(w.ticket(), before); assert.match(w.ticket(), /^[0-9a-f]{48}$/);
  // ⑥ 입장권·쿠키 값은 기록·설정 파일에 남지 않음(쿠키는 해시만)
  const sess = fs.readFileSync(path.join(w.local, 'data', 'window-sessions.json'), 'utf8');
  assert.ok(!sess.includes(cookie.split('=')[1])); assert.match(sess, /"h":"[0-9a-f]{64}"/);
  if (process.platform !== 'win32') for (const f of ['open-ticket', 'window-sessions.json']) assert.equal(fs.statSync(path.join(w.local, 'data', f)).mode & 0o077, 0, f + ' 는 나만 읽기');
});

test('화면 입장: 다른 브라우저용 링크는 2분·한 번, 모두 내보내기 뒤에는 옛 쿠키가 안 통함', async t => {
  const w = await world(t);
  const H = { host: `127.0.0.1:${w.port}` };
  assert.equal((await w.req('/api/window-link', { method: 'POST', body: '{}', cookie: '' })).status, 403, '들어온 화면에서만 만들 수 있음');
  const r = JSON.parse((await w.req('/api/window-link', { method: 'POST', body: '{}' })).body);
  assert.equal(r.ok, true); assert.match(r.url, new RegExp(`^http://127\\.0\\.0\\.1:${w.port}/\\?t=[0-9a-f]{48}$`));
  const p = r.url.slice(r.url.indexOf('/?'));
  const first = await w.raw(p, H); assert.equal(first.status, 302); const c2 = String(first.headers['set-cookie'][0]).split(';')[0];
  assert.equal((await w.raw(p, H)).headers['set-cookie'], undefined, '링크는 한 번만');
  assert.equal((await w.req('/api/state', { cookie: c2 })).status, 200);
  assert.equal(JSON.parse((await w.req('/api/window-forget', { method: 'POST', body: '{}' })).body).ok, true);
  assert.equal((await w.req('/api/state', { cookie: c2 })).status, 403);
  assert.equal((await w.req('/api/state')).status, 403, '지금 창도 다시 열어야 함');
  const again = await w.raw('/?t=' + w.ticket(), H); assert.equal(again.status, 302, '시작 파일로는 다시 들어올 수 있음');
});

test('화면 입장: 한집을 다시 켜도 들어와 있던 브라우저는 그대로(쿠키 해시를 파일에 보관), 30일 지나면 끝', () => {
  const { createGate, SESSION_MS, LINK_MS } = require('../core/gate');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-gate-')); let now = 1_000_000;
  const g1 = createGate({ dir: d, now: () => now, guard: () => true });
  const id = g1.newSession(); assert.equal(g1.hasSession(id), true);
  const g2 = createGate({ dir: d, now: () => now, guard: () => true });       // 다시 켬
  assert.equal(g2.hasSession(id), true); assert.equal(g2.hasSession('0'.repeat(64)), false); assert.equal(g2.hasSession(''), false);
  const l = g2.link(); now += LINK_MS + 1; assert.equal(g2.take(l), false, '2분 지난 링크');
  now += SESSION_MS; assert.equal(g2.hasSession(id), false);
  assert.equal(createGate({ dir: d, now: () => now, guard: () => true }).hasSession(id), false);
  for (let i = 0; i < 30; i++) g2.newSession();
  assert.ok(JSON.parse(fs.readFileSync(path.join(d, 'window-sessions.json'), 'utf8')).length <= 20, '기억하는 브라우저 수에 상한');
  // 잠그지 못하면(다른 계정이 읽을 수 있는 위치) 기록에 주의를 남긴다 — 값은 남기지 않음
  const logs = []; const g3 = createGate({ dir: d, now: () => now, guard: () => false, log: m => logs.push(m) });
  assert.equal(g3.locked(), false); assert.ok(logs.some(m => /잠그지 못했어요/.test(m))); assert.ok(!logs.join(' ').match(/[0-9a-f]{48}/));
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('화면 입장: 윈도에서는 입장권 파일을 지금 사용자만 읽게 잠근다(icacls), 다른 곳은 0600', () => {
  const { protect } = require('../core/gate');
  const calls = [];
  assert.equal(protect('D:\\x\\open-ticket', { platform: 'win32', env: { SystemRoot: 'C:\\Windows', USERDOMAIN: 'PC', USERNAME: 'me' }, run: (...a) => calls.push(a) }), true);
  assert.match(calls[0][0], /icacls\.exe$/); assert.deepEqual(calls[0][1], ['D:\\x\\open-ticket', '/inheritance:r', '/grant:r', 'PC\\me:F']);
  assert.deepEqual(calls[1][1], ['D:\\x\\open-ticket', '/remove:g', '*S-1-1-0', '*S-1-5-11', '*S-1-5-32-545']);
  assert.equal(protect('x', { platform: 'win32', env: {}, run: () => { throw new Error('없음'); }, user: () => 'me' }), false);
  if (process.platform === 'win32') {
    // 진짜 윈도: 잠근 뒤 권한 목록에 지금 사용자만 남는지
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-acl-')); const f = path.join(d, 'open-ticket'); fs.writeFileSync(f, 'x');
    assert.equal(protect(f), true);
    const out = String(require('node:child_process').execFileSync('icacls', [f], { encoding: 'utf8' }));
    const who = out.split(/\r?\n/).map(l => l.replace(f, '').trim()).filter(l => /:\(/.test(l));
    const me = os.userInfo().username.toLowerCase();
    assert.ok(who.some(l => l.toLowerCase().includes(me)), out);
    // 남아도 되는 건 나·SYSTEM·Administrators뿐(관리자는 어차피 읽을 수 있음). 넓은 그룹은 없어야 함
    for (const l of who) assert.ok(l.toLowerCase().includes(me) || /NT AUTHORITY\\SYSTEM|BUILTIN\\Administrators/i.test(l), 'unexpected access: ' + out);
    assert.doesNotMatch(out, /Everyone|Authenticated Users|BUILTIN\\Users/i);
    assert.equal(fs.readFileSync(f, 'utf8'), 'x', '나는 여전히 읽을 수 있음');
    fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('한집에서 하나로(12-12): 앱이 듣는 중이어도 한집 안의 몸이 바로 답하고, 앱이 먼저 답한 글엔 또 안 함', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), appFirst: 1 } }, { botCalls: { from: [] }, __start: { appFirstUnitMs: 60e3, listeningForTest: n => n === '디아' } });
  await new Promise(r => setTimeout(r, 150));
  // 1) 앱이 듣는 중 + 옛 '앱 몸 먼저' 설정이 남아 있어도 기다리지 않고 바로 한집 안의 몸이 답한다
  const m1 = w.st.add('방장', '@디아 a.txt에 하나 써 줘');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m1.id), 5000);
  assert.doesNotMatch(w.st.messages.find(x => x.from === '디아' && x.reply_to === m1.id).text, /CLI 대신/);
  // 2) 같은 식구가 앱 입구로 그 글에 먼저 답했으면 한집 안의 몸은 같은 글에 또 답하지 않는다
  await until(() => !w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' }).some(r => r.status === 'running' || r.status === 'queued'), 5000);
  const before = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' }).filter(r => r.status === 'done').length;
  const m2 = w.st.add('방장', '@디아 b.txt에 둘 써 줘');
  w.st.add('디아', '응 내가 할게', { reply_to: m2.id });
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(w.st.messages.filter(x => x.from === '디아' && x.reply_to === m2.id).length, 1, '답은 하나');
  assert.ok(w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' }).filter(r => r.status === 'done').length <= before + 1);
});

test('한집에서 하나로(12-12): 가족방과 1:1이 같은 집 폴더, 대화 원본에 적히고 새 세션엔 지난 대화가 이어 붙음', async t => {
  const w = await world(t, undefined, { botCalls: { from: [] } });
  await new Promise(r => setTimeout(r, 150));
  const m1 = w.st.add('방장', '@디아 기억해 줘: 고래 이름은 별빛');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m1.id));
  const talkDir = path.join(w.local, 'data', 'talk');
  await until(() => fs.existsSync(talkDir) && fs.readdirSync(talkDir).length === 1, 5000);
  const lines = fs.readFileSync(path.join(talkDir, fs.readdirSync(talkDir)[0]), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.ok(lines.some(e => !e.me && /고래 이름은 별빛/.test(e.text) && e.room === '가족방'), '방장 글이 디아 대화 원본에');
  assert.ok(lines.some(e => e.me), '디아 답도 대화 원본에');
  // 세션 번호를 지우면(새 세션) 다음 부름 앞에 지난 대화가 붙는다
  const rows = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' });
  fs.rmSync(path.join(rows[0].folder, '.hanjip', 'chat-session-family.json'), { force: true });
  const m2 = w.st.add('방장', '@디아 고래 이름 뭐였지?');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m2.id), 8000);
  const rows2 = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' });
  assert.equal(rows2.at(-1).folder, rows[0].folder, '같은 집 폴더');
  assert.match(fs.readFileSync(path.join(rows[0].folder, 'handoff.txt'), 'utf8'), /고래 이름은 별빛/, '새 세션 앞에 지난 대화가 이어 붙음');
});

test('설정: 즉시는 앱으로만·앱 몸 먼저와 같이 못 씀, 저장하면 서로 지움', () => {
  const { validateConfig } = require('../settings');
  const base = { owner: '방장', workRoot: path.resolve('/w'), workers: {} };
  const w = x => ({ ...base, workers: { 디아: { kind: 'claude-code', exe: '', ...x } } });
  assert.doesNotThrow(() => validateConfig(w({ cliFirst: true })));
  for (const bad of [{ cliFirst: 'yes' }, { cliFirst: true, appOnly: true }, { cliFirst: true, appFirst: 5 }])
    assert.throws(() => validateConfig(w(bad)), e => e.code === 'CONFIG_FAMILYCHAT');
  assert.throws(() => validateConfig({ ...base, workers: { 일꾼: { kind: 'api', cliFirst: true } } }), e => e.code === 'CONFIG_FAMILYCHAT');
});

test('✍ 피드백 보드: 목록·영상·저장 → 고른 멤버를 방장 이름으로 부름, 플러그인 끄면 막힘', async t => {
  const w = await world(t);
  const rv = path.join(w.work, '_review', 'ep1'); fs.mkdirSync(rv, { recursive: true });
  fs.writeFileSync(path.join(rv, 'v1.mp4'), 'fakevideo');
  const list = JSON.parse((await w.req('/api/feedback')).body);
  assert.equal(list.ready, true); assert.deepEqual(list.videos.map(v => v.v), ['ep1/v1.mp4']);
  const tk = await w.req('/api/feedback/ticket?v=ep1%2Fv1.mp4');
  assert.match(tk.headers['content-security-policy'], /media-src 'self' blob:/);
  const url = JSON.parse(tk.body).url; assert.match(url, /^\/fb-video\/[0-9a-f]{48}$/);
  const vid = await w.raw(url, { host: `127.0.0.1:${w.port}`, cookie: w.session, range: 'bytes=4-' });
  assert.equal(vid.status, 206); assert.equal(vid.headers['content-type'], 'video/mp4'); assert.equal(vid.body, 'video');
  assert.equal((await w.raw(url, { host: `127.0.0.1:${w.port}` })).status, 403, '입장 쿠키 없으면 못 봄');
  assert.equal((await w.req('/api/feedback/ticket?v=..%2F..%2Fx.mp4')).status, 404);
  assert.equal((await w.req('/api/feedback', { token: 'wrong' })).status, 403);
  const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)]).toString('base64');
  const saved = JSON.parse((await w.req('/api/feedback/save', { method: 'POST', body: JSON.stringify({ v: 'ep1/v1.mp4', rev: 0, summary: '좋아', to: '디아', notes: [{ t: 2.5, text: '입 모양', png, drawn: true }] }) })).body);
  assert.equal(saved.ok, true); assert.equal(saved.saved, 1);
  assert.ok(fs.existsSync(path.join(rv, 'v1.mp4.feedback', 'feedback.md')));
  const img = saved.notes[0].image;
  assert.equal((await w.req(`/api/feedback/image?v=ep1%2Fv1.mp4&f=${img}&rev=1`)).status, 200);
  assert.equal((await w.req(`/api/feedback/image?v=ep1%2Fv1.mp4&f=${img}&rev=0`)).status, 409, '다른 판의 그림은 안 줌');
  await until(() => w.st.messages.some(x => x.from === '방장' && /@디아 ✍ 피드백 보드/.test(x.text)));
  const bad = JSON.parse((await w.req('/api/feedback/save', { method: 'POST', body: JSON.stringify({ v: 'ep1/v1.mp4', rev: 1, notes: [{ t: -1 }] }) })).body);
  assert.equal(bad.error, 'FEEDBACK_BAD_NOTES');
  const norev = JSON.parse((await w.req('/api/feedback/save', { method: 'POST', body: JSON.stringify({ v: 'ep1/v1.mp4', notes: [] }) })).body);
  assert.equal(norev.error, 'FEEDBACK_NO_REV');
  await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ packs: { feedback: false } }) });
  assert.equal((await w.req('/api/feedback')).status, 409);
});

test('수신 범위(교차 검토): 한집 1:1 방에서 들은 글은 가족방 새 세션 앞에 안 붙고, 세션도 따로', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0 } }, { botCalls: { from: [] } });
  await new Promise(r => setTimeout(r, 150));
  const room = JSON.parse((await w.req('/api/rooms/create', { method: 'POST', body: JSON.stringify({ kind: 'chat', name: '둘만' }) })).body).room;
  await w.req('/api/send', { method: 'POST', body: JSON.stringify({ room: room.id, text: '@디아 대화: 우리 둘만 아는 얘기 금고번호칠칠' }) });
  await until(async () => JSON.parse((await w.req('/api/feed?room=' + room.id)).body).messages.some(m => m.from === '디아'));
  const m = w.st.add('방장', '@디아 대화 이어서 하자');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id));
  const home = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' }).at(-1).folder;
  assert.match(w.st.messages.find(x => x.from === '디아' && x.reply_to === m.id).text, /^처음 대화/, '가족방은 1:1 세션을 이어 쓰지 않음');
  let ho = ''; try { ho = fs.readFileSync(path.join(home, 'handoff.txt'), 'utf8'); } catch { ho = ''; }
  assert.equal(ho.includes('금고번호칠칠'), false, '1:1 글이 가족방 입력에 없음');
  assert.equal(fs.readdirSync(path.join(home, '.hanjip')).filter(f => /^chat-session/.test(f)).length, 2, '세션 파일은 범위마다');
  // 귓속말 뒤 가족방: 귓속말 글이 다음 가족방 안내(최근 글)·이어 주기에 안 실림(교차 검토)
  const wsp = w.st.add('방장', '@디아 대화 귓속말암호구구', { to: ['디아'] });
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === wsp.id));
  assert.deepEqual(w.st.messages.find(x => x.from === '디아' && x.reply_to === wsp.id).to, ['방장'], '귓속말 답은 보낸 사람에게만');
  fs.rmSync(path.join(home, '.hanjip', 'chat-session-family.json'), { force: true });
  const m3 = w.st.add('방장', '@디아 대화 다시 가족방');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m3.id));
  const guide = fs.readFileSync(path.join(home, 'CLAUDE.md'), 'utf8');
  let ho3 = ''; try { ho3 = fs.readFileSync(path.join(home, 'handoff.txt'), 'utf8'); } catch { ho3 = ''; }
  assert.equal((guide + ho3).includes('귓속말암호구구'), false, '귓속말이 가족방 입력에 없음');
  assert.equal((guide + ho3).includes('금고번호칠칠'), false);
});

test('조용히 넘기지 않음(12-12): 식구 부름이 하루 상한에 닿으면 그 멤버 이름으로 한 줄, 같은 이유는 하루 한 번', async t => {
  const w = await world(t, undefined, { botCalls: { from: ['세라'], perDay: 1 } });
  await new Promise(r => setTimeout(r, 150));
  const a = w.st.add('세라', '@디아 대화 하나');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === a.id));
  const b = w.st.add('세라', '@디아 대화 둘');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === b.id && /오늘 상한\(1번\)/.test(x.text)), 5000);
  const c = w.st.add('세라', '@디아 대화 셋');
  await new Promise(r => setTimeout(r, 800));
  assert.equal(w.st.messages.filter(x => x.from === '디아' && /오늘 상한/.test(x.text)).length, 1, '알림은 하루 한 번');
  assert.equal(w.st.messages.some(x => x.reply_to === c.id), false);
});

test('인계 부름(#160): 앱으로 들어온 멤버가 "@내이름 인계: …"라고 쓰면 PC 안의 자기 몸이 깨어난다 — 켠 집에서만, 보통 자기 언급·잇따른 인계로는 안 깨어난다', async t => {
  const off = await world(t, undefined, { botCalls: { from: ['디아'] } }); await new Promise(r => setTimeout(r, 150));
  const x = off.st.add('디아', '@디아 인계: 대화 하나 이어서'); await new Promise(r => setTimeout(r, 900)); assert.equal(off.st.messages.some(m => m.reply_to === x.id), false, '기본은 꺼짐');
  const w = await world(t, undefined, { botCalls: { from: ['디아'], self: true } }); await new Promise(r => setTimeout(r, 150));
  const n = w.st.add('디아', '나 @디아 대화 중이야'); const a = w.st.add('디아', '@디아 인계: 대화 하나 이어서');
  await until(() => w.st.messages.some(m => m.from === '디아' && m.reply_to === a.id), 8000);
  const b = w.st.add('디아', '@디아 인계: 대화 둘도 이어서'); await new Promise(r => setTimeout(r, 1200));
  assert.equal(w.st.messages.some(m => m.reply_to === b.id || m.reply_to === n.id), false);
});

test('구독 멤버는 하루 상한 없음: dailyJobs가 1이어도 공식 프로그램 멤버는 계속 일한다', async t => {
  const w = await world(t, undefined, { dailyJobs: 1 });
  await new Promise(r => setTimeout(r, 150));
  const a = w.st.add('방장', '@디아 대화 하나');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === a.id));
  const b = w.st.add('방장', '@디아 대화 둘');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === b.id), 8000);
  assert.equal(w.st.messages.some(x => /오늘 작업 상한/.test(x.text)), false);
});

test('상한 알림도 귓속말 범위 안에서만(교차 검토): 귓속말 부름이 상한에 닿으면 보낸 이에게만, 전체방엔 안 보임', async t => {
  const w = await world(t, undefined, { botCalls: { from: ['세라'], perDay: 1 } });
  await new Promise(r => setTimeout(r, 150));
  const a = w.st.add('세라', '@디아 대화 하나');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === a.id));
  const b = w.st.add('세라', '@디아 대화 둘만', { to: ['디아'] });
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === b.id && /오늘 상한/.test(x.text)), 5000);
  const note = w.st.messages.find(x => x.from === '디아' && x.reply_to === b.id);
  assert.deepEqual(note.to, ['세라'], '세 번째 식구에게는 안 보임');
});

test('이어 부르기의 끝(교차 검토): 방장의 새 부름 없이 식구끼리 정한 횟수를 넘으면 멈추고, 방장이 부르면 다시 이어짐', async t => {
  const w = await world(t, undefined, { botCalls: { from: ['세라'], chain: 2 } });
  await new Promise(r => setTimeout(r, 150));
  for (const s of ['하나', '둘']) { const m = w.st.add('세라', '@디아 대화 ' + s); await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id)); }
  const c = w.st.add('세라', '@디아 대화 셋');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === c.id && /이어 불러서 여기서 멈춰요/.test(x.text)), 5000);
  const o = w.st.add('방장', '@디아 대화 방장');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === o.id), 8000);
  const d = w.st.add('세라', '@디아 대화 넷');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === d.id && !/멈춰요/.test(x.text)), 8000);
});

test('없는 주소를 브라우저로 열면 날글자 대신 열쇠 없는 안내 화면(12-12 G5), API는 그대로 거절', async t => {
  const w = await world(t);
  const page = await w.req('/m', { token: null, cookie: '' });
  assert.equal(page.status, 403, 'Accept가 없으면(프로그램 호출) 예전처럼');
  const http = require('node:http');
  const html = await new Promise((res, rej) => http.get({ host: '127.0.0.1', port: w.port, path: '/m', headers: { accept: 'text/html,application/xhtml+xml' } }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res({ status: r.statusCode, body: b, type: r.headers['content-type'] })); }).on('error', rej));
  assert.equal(html.status, 404); assert.match(html.type, /text\/html/); assert.match(html.body, /<title>Hanjip<\/title>/);
  assert.equal(html.body.includes(w.app.token), false, '안내 화면에 열쇠 없음');
  const api = await new Promise((res, rej) => http.get({ host: '127.0.0.1', port: w.port, path: '/api/state', headers: { accept: 'text/html' } }, r => { r.resume(); r.on('end', () => res(r.statusCode)); }).on('error', rej));
  assert.equal(api, 403);
});

test('가볍게 깨우기(기억 토대 2단계): 큰 기억장·이어짐이 있어도 안내문 8천 자 안, 최근 일 한 칸 · 끄면 예전 모양', async t => {
  for (const light of [true, false]) {
    const w = await world(t, undefined, light ? {} : { memory: { lightWake: false } });
    const mem = path.join(w.work, 'memory', '디아'); fs.mkdirSync(mem, { recursive: true });
    const pad = (n, s) => Array.from({ length: n }, (_, i) => `- ${s} ${i} ` + '가'.repeat(90)).join('\n');
    fs.writeFileSync(path.join(mem, 'MEMORY.md'), ['# 디아 기억장', '## 나는', pad(60, '나는 줄'), '## 지금 결정', '### 한집', '- 폰 연결은 끊을 때까지(방장)', pad(40, '한집'),
      '### 바뀐 결정', '- 50만원 실험 취소', '## 다른 몸이 한 일', ...Array.from({ length: 15 }, (_, i) => `- 2026-12-13 10:${String(i).padStart(2, '0')} · CLI 몸 · 일 ${i} ` + '라'.repeat(300))].join('\n'));
    const d = new Date(); const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const cont = path.join(w.work, '노트', '이어짐'); fs.mkdirSync(cont, { recursive: true });
    fs.writeFileSync(path.join(cont, ymd + '.md'), Array.from({ length: 14 }, (_, i) => `- ${String(8 + i).padStart(2, '0')}:00 세라·CLI — 일 ${i} ` + '다'.repeat(250)).join('\n') + '\n');
    for (let i = 0; i < 6; i++) w.st.add('세라', `긴 가족방 글 ${i} ` + '마'.repeat(900));
    const m = w.st.add('방장', '@디아 한집 폰 연결 다시 봐 줘');
    await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id));
    const home = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' }).at(-1).folder;
    const guide = fs.readFileSync(path.join(home, 'CLAUDE.md'), 'utf8');
    if (light) {
      assert.ok([...guide.replace(/\n## 바로 앞 글[\s\S]*?<!-- 앞 글 끝 -->/, '')].length <= 8000, `안내문 ${[...guide].length}자`);
      assert.match(guide, /\n## 최근 일 /); assert.doesNotMatch(guide, /\n## 이어짐 \(/); assert.doesNotMatch(guide, /\n## 가족 전체방 최근 글/);
      if (!/폰 연결은 끊을 때까지/.test(guide)) fs.writeFileSync('/tmp/claude-0/guide-dump.md', guide);
      assert.match(guide, /폰 연결은 끊을 때까지/, '이번 글과 맞는 결정 칸'); assert.match(guide, /50만원 실험 취소/);
      assert.match(guide, /^# 디아 — 한집 작업 폴더 안내\n/, '머리 규칙은 그대로');
      const rec = fs.readFileSync(path.join(w.local, 'data', 'wake-size.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).at(-1);
      assert.equal(rec.name, '디아'); assert.ok(rec.guide <= 8000 + 1000);   // 바로 앞 글(900자) 한 칸은 한도 밖
    } else {
      assert.ok([...guide].length > 12000, `끄면 예전처럼 큼 ${[...guide].length}`);
      assert.match(guide, /\n## 이어짐 \(/); assert.match(guide, /CLI 몸 · 일 14/);
    }
  }
});

test('집 장부(기억 토대 3단계): 모든 식구 안내문에 같은 장부, [장부] 줄은 방장 글과 글자 그대로일 때만 들어감', async t => {
  const w = await world(t);
  const mem = path.join(w.work, 'memory'); fs.mkdirSync(mem, { recursive: true });
  const file = path.join(mem, '장부.md');
  fs.writeFileSync(file, '# 집 장부\n## 지금 결정\n### 한집\n- 12-13 폰 연결은 끊을 때까지(방장)\n### 바뀐 결정\n- 50만원 실험 → 12-10 취소\n');
  const m = w.st.add('방장', '@디아 장부시험: 앞으로 영상은 Flow로만 만들자');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id));
  await until(() => fs.readFileSync(file, 'utf8').includes('앞으로 영상은 Flow로만 만들자'));
  const led = fs.readFileSync(file, 'utf8');
  assert.match(led, /### 한집에서 들어온 결정 [^\n]*\n- \d\d-\d\d \d\d:\d\d 한집: "앞으로 영상은 Flow로만 만들자" \(방장, 한집 #\d+ · 디아가 올림 · 원문 대조\)/);
  assert.doesNotMatch(led, /대충 그렇게 정한 것 같아/, '식구가 바꿔 쓴 말은 안 들어감');
  const home = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' }).at(-1).folder;
  const guide = fs.readFileSync(path.join(home, 'CLAUDE.md'), 'utf8');
  assert.match(guide, /\n## 집 장부 /); assert.match(guide, /50만원 실험 → 12-10 취소/); assert.match(guide, /\[장부\] 영역/);
  assert.equal(fs.readFileSync(path.join(home, '.hanjip', 'ledger.md'), 'utf8').startsWith('# 집 장부'), true, '전문 사본');
  // 식구끼리 부른 글(방장 글 아님)의 [장부] 줄은 안 들어감
  const before = fs.readFileSync(file, 'utf8');
  const b = w.st.add('세라', '@디아 장부시험: 세라가 정한 척하는 문장이야');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === b.id), 4000).catch(() => {});
  await new Promise(r => setTimeout(r, 300));
  assert.equal(fs.readFileSync(file, 'utf8'), before, '식구 글로는 장부가 안 바뀜');
});

test('집 장부: 귓속말·1:1 방에서 방장이 한 말은 모두가 읽는 장부에 안 들어감', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0 } });
  const mem = path.join(w.work, 'memory'); fs.mkdirSync(mem, { recursive: true });
  const file = path.join(mem, '장부.md'); fs.writeFileSync(file, '# 집 장부\n## 지금 결정\n');
  const wsp = w.st.add('방장', '@디아 장부시험: 귓속말로만 정한 비밀 결정', { to: ['디아'] });
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === wsp.id));
  const room = JSON.parse((await w.req('/api/rooms/create', { method: 'POST', body: JSON.stringify({ kind: 'chat', name: '둘만' }) })).body).room;
  await w.req('/api/send', { method: 'POST', body: JSON.stringify({ room: room.id, text: '@디아 장부시험: 둘만 있는 방에서 정한 결정' }) });
  await until(async () => JSON.parse((await w.req('/api/feed?room=' + room.id)).body).messages.some(m => m.from === '디아'));
  await new Promise(r => setTimeout(r, 300));
  const led = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(led, /귓속말로만/); assert.doesNotMatch(led, /둘만 있는 방/);
  assert.equal(led, '# 집 장부\n## 지금 결정\n');
});

test('find-cli(1.15): ANTHROPIC_API_KEY가 있으면 Claude Code 카드에 있다는 것만 알리고 값은 안 보냄(세라 12-18)', async t => {
  const w = await world(t, {});
  const api = async (p, body) => JSON.parse((await w.req(p, { method: 'POST', body: JSON.stringify(body) })).body);
  const saved = process.env.ANTHROPIC_API_KEY; t.after(() => { if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved; });
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal((await api('/api/settings/find-cli', { kind: 'claude-code' })).apiKeyEnv, undefined);
  process.env.ANTHROPIC_API_KEY = 'sk-ant-' + 'x'.repeat(24);
  const r = await api('/api/settings/find-cli', { kind: 'claude-code' });
  assert.equal(r.apiKeyEnv, true); assert.equal(JSON.stringify(r).includes('xxxx'), false, '값은 안 나감');
  assert.equal((await api('/api/settings/find-cli', { kind: 'codex' })).apiKeyEnv, undefined, 'Claude Code만');
});

test('설정 가져오기 미리 보기(1.16, 교차 검토): 가져오기와 같은 크기까지 받아서, 큰 파일도 미리 보기를 건너뛰지 않음', async t => {
  const w = await world(t, {});
  const big = { format: 'hanjip-settings', v: 1, rules: { ask: [], allow: ['배포'] }, workers: {}, pad: 'x'.repeat(30000) };
  const r = JSON.parse((await w.req('/api/settings/import-preview', { method: 'POST', body: JSON.stringify({ data: big }) })).body);
  assert.equal(r.ok, true); assert.equal(r.wider.find(x => x.kind === 'allow').to, '배포');
});

test('공동 작업실: 화면이 보낸 id가 API를 거쳐 지우기까지 그대로 간다(교차 검토), 꺼져 있으면 꺼짐', async t => {
  const got = [];
  const fake = { status: async () => ({ state: { id: 'room-aaa' } }), create: async () => ({ ok: true }), backup: async () => ({ ok: true }), remove: async a => { got.push(a); return { ok: true, backup: 'b.tar' }; }, enableWslArgs: () => [] };
  const w = await world(t, undefined, { __start: { workroomForTest: fake } });
  const api = async (p, body) => JSON.parse((await w.req(p, body ? { method: 'POST', body: JSON.stringify(body) } : {})).body);
  assert.strictEqual((await api('/api/workroom')).enabled, true);
  assert.ok((await api('/api/workroom/remove', { confirm: 'Hanjip-Room', id: 'room-aaa' })).ok);
  assert.deepStrictEqual(got.map(a => ({ confirm: a.confirm, id: a.id })), [{ confirm: 'Hanjip-Room', id: 'room-aaa' }]);
  assert.strictEqual(typeof got[0].quiesce, 'function', '실행 잠금·끄기는 지우기 안에서(대상 확인 뒤) — 교차 검토');
  // 교차 검토: 멈추기·잇기·끄기·바뀐 것·합치기 요청이 길 이름 실수(ReferenceError)로 터지지 않음
  for (const r of ['run-stop', 'run-pause', 'run-resume']) { const x = await w.req('/api/workroom/' + r, { method: 'POST', body: JSON.stringify({ id: 'run-none' }) }); assert.notStrictEqual(x.status, 500, r); assert.strictEqual(JSON.parse(x.body).error, 'WORKROOM_RUN_NONE', r); }
  // 화면: 확인창을 열기 전에 id를 잡아 두고, 그 id를 보낸다
  const ui = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8');
  const h = ui.slice(ui.indexOf("if (k === 'remove') {"), ui.indexOf("if (k === 'remove') {") + 900);
  assert.ok(h.indexOf("const id = WR?.state?.id") >= 0 && h.indexOf("const id = WR?.state?.id") < h.indexOf('await ask('), 'id는 확인창 전에');
  assert.ok(/'\/api\/workroom\/remove', 'POST', \{ confirm: 'Hanjip-Room', id \}/.test(h));
  // 2.0부터 기본 켬(만들기는 사람이 버튼으로), workroom.enabled: false면 꺼짐
  const w2 = await world(t);
  assert.strictEqual(JSON.parse((await w2.req('/api/workroom')).body).enabled, true);
  const w3 = await world(t, undefined, { workroom: { enabled: false } });
  assert.strictEqual(JSON.parse((await w3.req('/api/workroom')).body).enabled, false);
});

// 작업실 다리 입구(2.0 카운슬 12-19): 화면 입장 쿠키 없이 오지만, 표가 맞아야만 — 모르는 표·브라우저·다른 주소는 403
test('/wr-mcp: 모르는 표·브라우저 표시·이 PC 밖 주소는 거절, 깨진 JSON은 400', async t => {
  const w = await world(t);
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
  const host = `127.0.0.1:${w.port}`;
  assert.equal((await w.raw('/wr-mcp', { host, 'x-hanjip-wr': 'ab'.repeat(24) }, 'POST', body)).status, 403);
  assert.equal((await w.raw('/wr-mcp', { host, 'x-hanjip-wr': 'ab'.repeat(24), 'sec-fetch-site': 'cross-site' }, 'POST', body)).status, 403);
  assert.equal((await w.raw('/wr-mcp', { host: 'evil.example:80', 'x-hanjip-wr': 'ab'.repeat(24) }, 'POST', body)).status, 403);
  assert.equal((await w.raw('/wr-mcp', { host }, 'POST', '{nope')).status, 400);
});

test('비상정지는 작업실 실행도 끔(카운슬 P1)', async t => {
  let stopped = 0;
  const fake = { status: async () => ({ state: {} }), enableWslArgs: () => [], exec: { stopAll: async () => { stopped += 1; }, running: () => [{ id: 'r1' }], queue: () => [{ id: 'r2' }] } };
  const w = await world(t, undefined, { __start: { workroomForTest: fake } });
  const r = await w.req('/api/stop', { method: 'POST' });
  assert.equal(r.status, 200); assert.equal(JSON.parse(r.body).workroom, 2); assert.equal(stopped, 1);
  await w.req('/api/resume', { method: 'POST' });
});

// 12-21 새 계정 시험: 부팅 뒤 15분 안에 한집이 여러 번 다시 시작해도 "PC가 다시 켜졌어요" 알림은 한 번만
test('재부팅 알림: 부팅 한 번에 한 번만, 15분 넘으면 안 함, 다음 부팅엔 다시', () => {
  const { bootFresh } = require('../app');
  const files = new Map(); const io = { readFileSync: f => { if (!files.has(f)) throw new Error('없음'); return files.get(f); }, writeFileSync: (f, v) => files.set(f, v) };
  let t = 1_800_000_000_000, up = 120;
  const o = { file: 'boot-told', io, uptime: () => up, now: () => t };
  assert.equal(bootFresh(o), true, '부팅 뒤 첫 시작');
  t += 60_000; up += 60; assert.equal(bootFresh(o), false, '같은 부팅에서 다시 시작');
  t += 300_000; up += 300; assert.equal(bootFresh(o), false);
  up = 20 * 60; assert.equal(bootFresh({ ...o, file: 'other' }), false, '15분 넘으면 알림 없음');
  t += 3_600_000; up = 90; assert.equal(bootFresh(o), true, '다음 부팅엔 다시 알림');
});

test('기획실 적는 법은 방장이 부탁했을 때만: 멤버가 "기획실에 적었어요"라고 해도 "이어서"에는 안 붙고, 방장이 이어 말하면 "더할 때만"으로 붙는다', async t => {
  const w = await world(t); await new Promise(r => setTimeout(r, 150));
  const call = async text => { const m = w.st.add('방장', text); await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id));
    const f = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' })[0].folder; return fs.readFileSync(path.join(f, 'CLAUDE.md'), 'utf8'); };
  w.st.add('세라', '🗓 기획실에 2개를 적었어요. 오른쪽 기획실 탭에서 볼 수 있어요.');
  assert.doesNotMatch(await call('@디아 대화 이어서 해 줘'), /기획실에 적는 법/);
  assert.match(await call('@디아 대화 기획실에 이번 주 계획 적어 줘'), /기획실에 적는 법 \(이 글에서 부탁함/);
  assert.match(await call('@디아 대화 수요일은 장보기'), /더하거나 고치는 말일 때만/);
});
