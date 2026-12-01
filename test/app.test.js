'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { startHanjip, readConfig } = require('../app');
const { createFakeSeratalk } = require('./fake-seratalk');
const HAS_SNS = fs.existsSync(path.join(__dirname, '..', 'plugins', 'sns', 'plugin.json'));

const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '디아', role: 'bot', key: 'b'.repeat(64) },
  { name: '세라', role: 'bot', key: 'c'.repeat(64) }];
async function until(check, ms = 8000) { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 20)); } }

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
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true }); });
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
  assert.match(rows[0].folder, /[\\/]family[\\/]m-[0-9a-f]{10}[\\/]\d{4}-\d{2}-\d{2}$/, '가족방 부름은 식구·날짜별 대화 폴더');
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
  assert.equal((await w.req('/api/send', { method: 'POST', body: JSON.stringify({ text: '@디아 화면에서 보냄' }) })).status, 200);
  assert.deepEqual(w.st.messages.at(-1), { id: w.st.messages.length, from: '방장', role: 'owner', text: '@디아 화면에서 보냄' });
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
  // 대화 속 링크 열기: http(s)만, 브라우저는 정해진 이름만, 없으면 NO_BROWSER
  assert.equal(JSON.parse((await w.req('/api/open-link', { method: 'POST', body: JSON.stringify({ url: 'file:///C:/x' }) })).body).error, 'LINK_URL');
  assert.equal(JSON.parse((await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ browser: 'C:/evil.exe' }) })).body).error, 'PREF_BROWSER');
  assert.equal((await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ browser: 'whale' }) })).status, 200);
  assert.equal(JSON.parse((await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ windowBrowser: 'C:/evil.exe' }) })).body).error, 'PREF_BROWSER');
  const wp = JSON.parse((await w.req('/api/prefs', { method: 'POST', body: JSON.stringify({ windowBrowser: 'chrome', openOnBoot: false }) })).body);
  assert.equal((wp.prefs || wp).windowBrowser, 'chrome'); assert.equal((wp.prefs || wp).openOnBoot, false);
  assert.equal(JSON.parse((await w.req('/api/open-link', { method: 'POST', body: JSON.stringify({ url: 'https://example.com/a?b=1&c=2' }) })).body).error, 'NO_BROWSER', '이 시험 PC엔 웨일 없음');
  assert.equal((await w.req('/api/stop', { method: 'POST' })).status, 200);
  assert.ok(fs.existsSync(path.join(w.local, 'hanjip-stop')));
  assert.equal(JSON.parse((await w.req('/api/state')).body).stopped, true);
  await w.req('/api/resume', { method: 'POST' });
  assert.equal(fs.existsSync(path.join(w.local, 'hanjip-stop')), false);
  assert.equal((await w.req('/api/stop', { method: 'GET' })).status, 405);
});

test('설정 검사: API 모델에 가족 이름 금지, 가족 이름은 그 회사 CLI만', t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-'))); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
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
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8'), /s\.error === 'token'\) \{ location\.reload\(\)/);
});

test('한집_시작 창 열기: 이미 창이 붙어 있으면 안 열고, 없으면 연다', async () => {
  const { openWindow } = require('../pc/process.cjs');
  const runs = [];
  assert.equal(await openWindow({ out: () => {}, run: (...a) => runs.push(a), get: async () => true, waitMs: 500, exists: () => false, spawn: () => { throw new Error('안 엶'); } }), 0);
  assert.equal(runs.length, 0);
  assert.equal(await openWindow({ out: () => {}, run: (...a) => runs.push(a), get: async () => false, waitMs: 300, exists: () => false, spawn: () => { throw new Error('Edge 없음'); } }), 0);
  assert.equal(runs.length, 1); assert.match(runs[0][1].join(' '), /^\/c start "" http:\/\/127\.0\.0\.1:\d+\/(\?t=[0-9a-f]{48})?$/);
  // 0.29: Edge가 있으면 입장권이 붙은 주소로 앱 창을 띄운다(입장권은 내 계정 전용 파일에서 읽음)
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-open-')); fs.mkdirSync(path.join(d, 'data'), { recursive: true });
  fs.writeFileSync(path.join(d, 'data', 'open-ticket'), 'ab'.repeat(24) + '\n'); fs.writeFileSync(path.join(d, 'hanjip.json'), JSON.stringify({ port: 8999 }));
  const spawned = [];
  await openWindow({ env: { HANJIP_LOCAL: d }, out: () => {}, run: () => { throw new Error('cmd 안 씀'); }, get: async () => false, waitMs: 0, exists: () => true, spawn: (...a) => { spawned.push(a); return { unref() {} }; } });
  assert.equal(spawned.length, 1); assert.deepEqual(spawned[0][1], [`--app=http://127.0.0.1:8999/?t=${'ab'.repeat(24)}`, '--window-size=1320,860']);
  fs.rmSync(d, { recursive: true, force: true });
});

// 1.1.2(19:22): 다른 탭이 한집 화면을 열어 두고 있어도 Hanjip-Window.bat은 창을 연다
test('한집_창(window-now): 이미 화면이 붙어 있다고 나와도 항상 창을 엶 · 새로 켤 때(window)는 붙은 창이 있으면 안 엶', async () => {
  const { main } = require('../pc/process.cjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-now-'));
  const mk = () => { const sp = []; return { sp, o: { env: { HANJIP_LOCAL: d }, out: () => {}, root: d, run: () => {}, spawn: (...a) => { sp.push(a); return { unref() {} }; }, bootWindow: { get: async () => true, exists: () => true } } }; };
  const h = mk(); assert.equal(await main(['window-now'], h.o), 0);
  assert.equal(h.sp.length, 1); assert.match(h.sp[0][1][0], /^--app=http:\/\/127\.0\.0\.1:8740\//);
  const { openWindow } = require('../pc/process.cjs'); const sp2 = [];
  await openWindow({ env: { HANJIP_LOCAL: d }, out: () => {}, run: () => {}, get: async () => true, waitMs: 300, exists: () => true, spawn: (...a) => { sp2.push(a); return { unref() {} }; } });
  assert.equal(sp2.length, 0);
  fs.rmSync(d, { recursive: true, force: true });
});

// 1.1.1: 한집 창 브라우저 고르기 + 윈도 켤 때 창도 열기
test('한집 창 브라우저: 설정에서 고른 웨일·크롬이 설치돼 있으면 그걸로 앱 창, 없으면 예전대로 엣지', async () => {
  const { openWindow } = require('../pc/process.cjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-win-'));
  const env = { HANJIP_LOCAL: d, ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\LA' };
  const open = async (pref, has) => { fs.writeFileSync(path.join(d, 'prefs.json'), JSON.stringify(pref)); const sp = [];
    await openWindow({ env, out: () => {}, run: () => { throw new Error('cmd 안 씀'); }, get: async () => false, waitMs: 0, exists: f => has.some(h => String(f).endsWith(h)), spawn: (...a) => { sp.push(a); return { unref() {} }; } });
    return sp; };
  let sp = await open({ windowBrowser: 'whale' }, ['whale.exe', 'msedge.exe']);
  assert.equal(sp.length, 1); assert.match(sp[0][0], /Naver Whale\\Application\\whale\.exe$/); assert.match(sp[0][1][0], /^--app=http:\/\/127\.0\.0\.1:8740\//);
  sp = await open({ windowBrowser: 'chrome' }, ['chrome.exe', 'msedge.exe']); assert.match(sp[0][0], /Google\\Chrome\\Application\\chrome\.exe$/);
  sp = await open({ windowBrowser: 'chrome' }, ['msedge.exe']); assert.match(sp[0][0], /msedge\.exe$/, '고른 게 없으면 엣지');
  sp = await open({ windowBrowser: 'C:\\evil.exe' }, ['msedge.exe', 'evil.exe']); assert.match(sp[0][0], /msedge\.exe$/, '정해진 이름만');
  sp = await open({}, ['whale.exe', 'msedge.exe']); assert.match(sp[0][0], /msedge\.exe$/, '기본은 엣지');
  fs.rmSync(d, { recursive: true, force: true });
});

test('윈도 켤 때(boot): 한집을 켜고 창도 열되 설정으로 끌 수 있음 · 자동 시작 파일은 boot로, 예전 파일은 한 번 바꿔 줌', async () => {
  const { main } = require('../pc/process.cjs');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-boot-')), local = path.join(d, 'local'); fs.mkdirSync(local, { recursive: true });
  const env = { HANJIP_LOCAL: local, APPDATA: path.join(d, 'appdata'), 'ProgramFiles(x86)': 'C:\\PF86' };
  const mk = () => { const sp = []; return { sp, o: { env, out: () => {}, root: d, node: 'C:\\node\\node.exe', run: () => {}, spawn: (...a) => { sp.push(a); return { unref() {} }; }, bootWindow: { waitMs: 0, get: async () => false, exists: () => true } } }; };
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
  fs.rmSync(d, { recursive: true, force: true });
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
  t.after(() => { try { app.stop(); } catch { /* 못 켰으면 없음 */ } if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true }); });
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
  t.after(() => { if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true }); });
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
  t.after(() => { if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true }); });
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
  t.after(() => { app.stop(); other.close(); if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true }); });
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
  fs.rmSync(d, { recursive: true, force: true });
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
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('앱 몸 먼저: 그 글에 앱 답장이 없으면 CLI 몸이 한 번 대신, 앱이 그 글에 답장하면 CLI 안 깨움', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), appFirst: 1 } }, { botCalls: { from: [] }, __start: { appFirstUnitMs: 300 } });
  await new Promise(r => setTimeout(r, 150));
  const memDir = path.join(w.work, 'memory', '디아'); fs.mkdirSync(memDir, { recursive: true });
  fs.writeFileSync(path.join(memDir, 'MEMORY.md'), '# 디아 기억장\n\n## 다른 몸이 한 일\n');
  // 1) 앱이 다른 글만 씀 → 답 아님 → CLI가 대신
  const m1 = w.st.add('방장', '@디아 a.txt에 하나 써 줘');
  await new Promise(r => setTimeout(r, 60)); w.st.add('디아', '다른 얘기');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m1.id), 15000);
  await until(() => /가족방 #\d+ 부름에 앱 몸이 비어 대신 답함/.test(fs.readFileSync(path.join(memDir, 'MEMORY.md'), 'utf8')), 5000);
  // 2) 앱이 그 글에 답장 → CLI 안 깨움
  const before = w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' }).length;
  const m2 = w.st.add('방장', '@디아 b.txt에 둘 써 줘');
  await new Promise(r => setTimeout(r, 60)); w.st.add('디아', '응 내가 할게', { reply_to: m2.id });
  await new Promise(r => setTimeout(r, 900));
  assert.equal(w.app.queue.list({ id: 'owner', name: '방장', role: 'owner' }).length, before, '앱이 답장했으니 일 없음');
});

test('앱 몸 먼저: 앱이 듣고만 있고 그 글에 답장이 없으면 CLI 답장과 기억 기록이 한 번(교차 검토)', async t => {
  const w = await world(t, { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), appFirst: 1 } }, { botCalls: { from: [] }, __start: { appFirstUnitMs: 300, listeningForTest: n => n === '디아' } });
  await new Promise(r => setTimeout(r, 150));
  const memDir = path.join(w.work, 'memory', '디아'); fs.mkdirSync(memDir, { recursive: true });
  fs.writeFileSync(path.join(memDir, 'MEMORY.md'), '## 다른 몸이 한 일\n');
  const m = w.st.add('방장', '@디아 c.txt에 셋 써 줘');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id), 15000);
  await until(() => /#\d+ 부름에 앱 몸이 비어 대신 답함/.test(fs.readFileSync(path.join(memDir, 'MEMORY.md'), 'utf8')), 5000);
  await new Promise(r => setTimeout(r, 600));
  assert.equal(w.st.messages.filter(x => x.from === '디아' && x.reply_to === m.id).length, 1);
  assert.equal((fs.readFileSync(path.join(memDir, 'MEMORY.md'), 'utf8').match(/대신 답함/g) || []).length, 1);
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
