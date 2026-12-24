'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { startHanjip } = require('../app');
const { createSettings } = require('../settings');
const { createKeyStore } = require('../core/keys');
const { createFakeSeratalk } = require('./fake-seratalk');

const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '디아', role: 'bot', key: 'b'.repeat(64) },
  { name: '일꾼', role: 'bot', key: 'c'.repeat(64) }];
const fakeExe = path.join(__dirname, 'fake-claude.js');

function setupDir(t, keep = false) {   // keep: 지우기는 부른 쪽이(한집을 끈 뒤에 — 윈도에서 열린 기억 파일)
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-st-')));
  if (!keep) t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const stLocal = path.join(dir, 'st'); fs.mkdirSync(stLocal);
  fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ members }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ windowGate: false, owner: '방장', workRoot: path.join(dir, 'work'), port: 0,
    seratalk: { url: 'http://127.0.0.1:8730', local: stLocal }, keysDir: path.join(dir, 'keys'),
    workers: { 디아: { kind: 'claude-code', exe: fakeExe } } }));
  return { dir, local, stLocal };
}
// 가짜 PowerShell: 표준 입력으로 받은 값을 DPAPI 대신 파일에 그대로(시험용) 쓴다
const fakeRun = seen => (exe, args, opts) => { seen.push({ args: args.join(' '), input: opts.input });
  const m = args.join(' ').match(/-LiteralPath '([^']+)'/); fs.writeFileSync(m[1], 'blob'); return ''; };

test('설정 읽기: 비밀 없음(세라톡 열쇠·키 값 없이 있음/없음만)', t => {
  const { local, dir } = setupDir(t);
  const s = createSettings({ local, root: dir, platform: 'win32', env: {} });
  const g = s.get();
  assert.equal(g.workers.디아.exe, fakeExe);
  assert.deepEqual(g.bots, ['디아', '일꾼']);
  assert.ok(g.providers.some(p => p.name === 'venice' && p.key === false));
  assert.doesNotMatch(JSON.stringify(g), /aaaa|bbbb|cccc/);
});

test('설정 저장: 검사 통과한 것만, 가족 이름·세라톡 밖 주소·없는 이름·없는 실행 파일은 거절', t => {
  const { local, dir } = setupDir(t);
  const s = createSettings({ local, root: dir, platform: 'linux', env: {} });
  const before = fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8');
  const bad = (patch, code) => assert.throws(() => s.save(patch), e => e.code === code, code);
  bad({ workers: { 일꾼: { kind: 'api', provider: 'nope', model: 'x' } } }, 'CONFIG_PROVIDER');
  bad({ workers: { 손님: { kind: 'api', provider: 'venice', model: 'x' } } }, 'CONFIG_NOT_MEMBER');
  bad({ workers: { 디아: { kind: 'claude-code', exe: path.join(dir, 'none.exe') } } }, 'CONFIG_EXE');
  bad({ seratalk: { url: 'https://evil.example/' } }, 'CONFIG_SERATALK_URL');
  bad({ workRoot: 'relative/path' }, 'CONFIG_WORKROOT');
  bad({ dailyJobs: -1 }, 'CONFIG_DAILYJOBS');
  assert.equal(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8'), before, '거절되면 파일 그대로');
  assert.equal(s.save({ dailyJobs: 0 }).dailyJobs, 0, '0 = 상한 없음');

  const g = s.save({ dailyJobs: 7, jobMinutes: 30, seratalk: { url: 'http://127.0.0.1:9999/' },
    workers: { 디아: { kind: 'claude-code', exe: fakeExe }, 일꾼: { kind: 'api', provider: 'venice', model: 'z-ai-glm-5-3' } } });
  assert.equal(g.dailyJobs, 7);
  const saved = JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8'));
  assert.equal(saved.seratalk.url, 'http://127.0.0.1:9999');
  assert.deepEqual(saved.workers.일꾼, { kind: 'api', provider: 'venice', model: 'z-ai-glm-5-3' });
  assert.equal(saved.owner, '방장', '모르는 칸은 그대로');
});

test('키: 표준 입력으로만 넘기고(명령줄에 값 없음) 있음으로 바뀜, 지우기', t => {
  const { local, dir } = setupDir(t);
  const seen = [];
  const keyStore = createKeyStore({ dir: path.join(dir, 'keys'), platform: 'win32', env: {}, run: fakeRun(seen) });
  const s = createSettings({ local, root: dir, platform: 'win32', env: {}, keyStore });
  const secret = 'sk-test-' + 'x'.repeat(30);
  assert.throws(() => s.setKey('venice', 'short'), e => e.code === 'KEY_BAD');
  assert.throws(() => s.setKey('../x', secret), e => e.code === 'KEY_PROVIDER');
  s.setKey('venice', secret);
  assert.equal(seen.length, 1); assert.equal(seen[0].input, secret); assert.ok(!seen[0].args.includes(secret));
  assert.equal(s.get().providers.find(p => p.name === 'venice').key, true);
  assert.equal(s.removeKey('venice'), true);
  assert.equal(s.get().providers.find(p => p.name === 'venice').key, false);
});

test('자동 시작: 윈도에서만, 시작 프로그램 파일에 지금 node 경로', t => {
  const { local, dir } = setupDir(t);
  const env = { APPDATA: path.join(dir, 'appdata') };
  const s = createSettings({ local, root: dir, platform: 'win32', env, execPath: 'C:\\node\\node.exe' });
  s.autostart(true);
  const f = path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'hanjip.cmd');
  assert.match(fs.readFileSync(f, 'utf8'), /C:\\node\\node\.exe/);
  assert.equal(s.get().autostart, true);
  s.autostart(false); assert.equal(s.get().autostart, false);
  assert.throws(() => createSettings({ local, root: dir, platform: 'linux', env }).autostart(true), e => e.code === 'AUTOSTART_PLATFORM');
});

test('화면 경로: 토큰 필요, 저장 오류는 코드만, 다시 시작은 일하는 중이면 미룸', async t => {
  const { local, dir, stLocal } = setupDir(t, true);
  const st = createFakeSeratalk(members); const url = await st.listen();
  const cfg = JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8')); cfg.seratalk = { url, local: stLocal }; cfg.windowGate = false;   // 이 시험은 화면 열쇠·설정 경로를 본다(입장 시험은 app.test)
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify(cfg));
  let restarted = 0;
  const app = startHanjip({ local, listen: false, log: () => {}, restart: () => { restarted++; } });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });   // 끈 뒤에 지움(윈도)
  const req = (p, { method = 'GET', token = app.token, body } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...(token ? { 'x-hanjip-token': token } : {}) } }, res => {
      let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(b) }));
    }); r.on('error', reject); if (body) r.write(body); r.end();
  });
  assert.equal((await req('/api/settings', { token: '' })).status, 403);
  const g = await req('/api/settings'); assert.equal(g.status, 200); assert.ok(g.body.workers.디아);
  assert.doesNotMatch(JSON.stringify(g.body), /aaaa|bbbb/);
  const bad = await req('/api/settings/save', { method: 'POST', body: JSON.stringify({ workers: { 손님: { kind: 'api', provider: 'venice', model: 'm' } } }) });
  assert.equal(bad.status, 400); assert.equal(bad.body.error, 'CONFIG_NOT_MEMBER'); assert.equal(bad.body.name, '손님');
  const ok = await req('/api/settings/save', { method: 'POST', body: JSON.stringify({ dailyJobs: 9 }) });
  assert.equal(ok.status, 200); assert.equal(ok.body.settings.dailyJobs, 9);
  assert.equal(app.dispatcher.running, null);
  const r1 = await req('/api/restart', { method: 'POST' });
  assert.equal(r1.status, 200);
  await new Promise(r => setTimeout(r, 300));
  assert.equal(restarted, 1);
  void dir;
});

test('기본 설정: 저장되고 디아 작업 폴더 안내 맨 아래(규칙 다음)에 붙음, 1000자 넘으면 거절', t => {
  const { local, dir } = setupDir(t);
  const s = createSettings({ local, root: dir, platform: 'linux', env: {} });
  assert.throws(() => s.save({ workers: { 디아: { kind: 'claude-code', exe: fakeExe, tone: 'x'.repeat(1001) } } }), e => e.code === 'CONFIG_TONE');
  const g = s.save({ workers: { 디아: { kind: 'claude-code', exe: fakeExe, tone: '  방장이라 부르고 다정한 반말로\r\n' } } });
  assert.equal(g.workers.디아.tone, '방장이라 부르고 다정한 반말로');
  const { GUIDE } = require('../core/workers/claude-code');
  const guide = GUIDE('디아', g.workers.디아.tone);
  assert.ok(guide.indexOf('## 기본 설정') > guide.indexOf('폴더 밖의 파일'), '규칙이 먼저');
  assert.doesNotMatch(GUIDE('디아'), /## 기본 설정/);
});

test('세라(Codex)·지니(Gemini CLI) 넣기: 실행 파일 있어야, 지니가 들어오면 세라톡 "지니 부르면 오기"는 끔(다른 칸 그대로)', t => {
  const { local, dir, stLocal } = setupDir(t);
  fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ members: [...members, { name: '세라', role: 'bot', key: 'd'.repeat(64) }, { name: '지니', role: 'bot', key: 'e'.repeat(64) }] }));
  fs.writeFileSync(path.join(stLocal, 'jinny.json'), JSON.stringify({ model: 'gemini-x', onCall: true }));
  const s = createSettings({ local, root: dir, platform: 'linux', env: {} });
  assert.throws(() => s.save({ workers: { 세라: { kind: 'codex', exe: path.join(dir, 'none.js') } } }), e => e.code === 'CONFIG_EXE');
  const g = s.save({ workers: { 디아: { kind: 'claude-code', exe: fakeExe }, 세라: { kind: 'codex', exe: fakeExe }, 지니: { kind: 'gemini-cli', exe: fakeExe } } });
  assert.equal(g.jinnyOnCallOff, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(stLocal, 'jinny.json'), 'utf8')), { model: 'gemini-x', onCall: false });
  assert.deepEqual(g.workers.세라, { kind: 'codex', exe: fakeExe, tone: '', keepChat: 5, appOnly: false });
  assert.equal(s.save({ dailyJobs: 5 }).jinnyOnCallOff, false, '이미 꺼져 있으면 그대로');
  assert.equal(s.findCli('grok'), '');
  const g2 = s.save({ workers: { 디아: { kind: 'claude-code', exe: fakeExe }, 지니: { kind: 'agy', exe: fakeExe } } });
  assert.equal(g2.workers.지니.kind, 'agy', '지니는 Antigravity도 됨');
});

// 명단에 없는 채로 이미 있던 멤버가 있으면 멤버 탭 저장이 통째로 "가족방에 없는 이름"으로 실패했다 — 새 이름만 검사
test('설정 저장: 이미 있던 멤버는 가족방 명단에 없어도 저장 막지 않음(새 이름만 검사)', t => {
  const { local, dir } = setupDir(t);
  const f = path.join(local, 'hanjip.json'); const c = JSON.parse(fs.readFileSync(f, 'utf8'));
  c.workers.아스트라 = { kind: 'api', provider: 'venice', model: 'x' }; fs.writeFileSync(f, JSON.stringify(c));
  const s = createSettings({ local, root: dir, platform: 'linux', env: {} });
  const all = s.get().workers;
  assert.doesNotThrow(() => s.save({ dailyJobs: 7, workers: Object.fromEntries(Object.entries(all).map(([n, w]) => [n, { ...w, kind: w.kind }])) }));
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).dailyJobs, 7);
  assert.throws(() => s.save({ workers: { ...all, 손님: { kind: 'api', provider: 'venice', model: 'x' } } }), e => e.code === 'CONFIG_NOT_MEMBER');
});
