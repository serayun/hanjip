'use strict';
// 12-16: 윈도 CI가 시험 4개를 동시에 돌리면서 바빠져 기다림 8초 → 20초, 폴더 지우기는 잠깐 잠겨 있으면 다시 시도(EBUSY)
// Antigravity(agy): 11-19~12-05엔 한집이 띄우지 않았다. 구글 약관 11-30 개정(다른 하네스에서 공식 CLI 호출·headless·MCP 허용) 뒤
// "응 풀자" — 실행 파일이 있으면 다른 CLI 식구처럼 깨우고, 없으면 예전처럼 앱으로만.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { startHanjip } = require('../app');
const { createSettings, agyPolicy } = require('../settings');
const { createFakeSeratalk } = require('./fake-seratalk');

const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '디아', role: 'bot', key: 'b'.repeat(64) },
  { name: '지니', role: 'bot', key: 'c'.repeat(64) }];
const fakeClaude = path.join(__dirname, 'fake-claude.js');
async function until(check, ms = 20000) { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 20)); } }

// 실행되면 표시 파일을 남기는 가짜 agy — 한집이 띄우면 바로 들킨다
function spyAgy(dir) {
  const mark = path.join(dir, 'agy-ran');
  const exe = path.join(dir, 'agy-spy.js');
  fs.writeFileSync(exe, `require('node:fs').writeFileSync(${JSON.stringify(mark)}, 'ran'); process.stdout.write('{"status":"SUCCESS","response":"agy answered"}');\n`);
  return { exe, ran: () => fs.existsSync(mark) };
}

async function world(t, 지니) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-agy-')));
  const spy = spyAgy(dir);
  const st = createFakeSeratalk(members); const url = await st.listen();
  const stLocal = path.join(dir, 'st'); fs.mkdirSync(stLocal);
  fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ port: 8730, members }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ owner: '방장', workRoot: path.join(dir, 'work'), port: 0, seratalk: { url, local: stLocal },
    workers: { 디아: { kind: 'claude-code', exe: fakeClaude, keepChat: 0 }, 지니: { kind: 'agy', exe: spy.exe, keepChat: 0, ...지니 } } }));
  const lines = [];
  const app = startHanjip({ local, listen: false, log: l => lines.push(l) });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  return { st, spy, lines, local, app };
}

test('정책: 실행 파일이 있으면 그대로(계속 참여·대체 연결만 지움), 없으면 앱으로만, 가족방 API 길이면 앱으로만 아님', () => {
  const full = { kind: 'agy', exe: 'x', appFirst: 5 };
  assert.deepEqual(agyPolicy(full), full);
  assert.deepEqual(agyPolicy({ ...full, attend: 'always', apiFallback: true }), full, '계속 참여·대체 연결은 비상정지·앱 몸 먼저를 안 거쳐서 계속 지움(교차 검토)');
  assert.deepEqual(agyPolicy({ kind: 'agy', exe: '', appFirst: 5 }), { kind: 'agy', exe: '', appOnly: true });
  assert.deepEqual(agyPolicy({ kind: 'agy', exe: '', familyChat: true }), { kind: 'agy', exe: '', familyChat: true });
  const cc = { kind: 'claude-code', exe: 'x', appOnly: false };
  assert.equal(agyPolicy(cc), cc, '다른 프로그램은 그대로');
});

test('실행 파일이 있는 지니: @지니에 한집이 agy를 띄움(다른 식구처럼)', async t => {
  const w = await world(t, {});
  await until(() => w.st.calls.some(c => c.tool === 'read_messages' && c.who === '지니')); // 첫 읽기 뒤에 글(바쁜 윈도에서 0.15초로는 모자람)
  w.st.add('방장', '@지니 안녕');
  await until(() => w.spy.ran());
  assert.ok(!w.lines.some(l => l.includes('지니: 앱으로만 연결')));
});

test('앱으로만으로 둔 지니: 한집이 agy를 띄우지 않음, 다른 식구는 그대로', async t => {
  const w = await world(t, { appOnly: true });
  await until(() => w.st.calls.some(c => c.tool === 'read_messages' && c.who === '디아')); // 첫 읽기 뒤에 글(바쁜 윈도에서 0.15초로는 모자람)
  w.st.add('방장', '@지니 안녕');
  const m = w.st.add('방장', '@디아 hello.txt에 안녕 윤아 써 줘');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id));
  await new Promise(r => setTimeout(r, 300));
  assert.equal(w.spy.ran(), false, 'agy 실행 없음');
  assert.ok(w.lines.some(l => l.includes('지니: 앱으로만 연결')));
  // 한집 방에서도 부를 수 있는 명단에 남음(앱으로 전달 길, 교차 검토)
  const dm = w.app.rooms.create({ kind: 'dm', with: '지니' });
  assert.equal(dm.with, '지니');
  try { await w.app.rooms.say(dm.id, '안녕'); } catch { /* 문이 없는 시험에선 전달 못 해도 됨 */ }
  await new Promise(r => setTimeout(r, 200));
  assert.equal(w.spy.ran(), false, '방에서 불러도 agy는 안 띄움');
});

test('설정: Antigravity 멤버 — CLI가 있으면 다른 식구처럼, 없으면 앱으로만 · 앱 몸 먼저 저장', t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-agyst-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const stLocal = path.join(dir, 'st'); fs.mkdirSync(stLocal);
  fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ members: [members[0]] }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ owner: '방장', workRoot: path.join(dir, 'work'), port: 0, seratalk: { url: 'http://127.0.0.1:8730', local: stLocal }, workers: {} }));
  const exe = path.join(dir, 'agy.exe'); fs.writeFileSync(exe, '');
  let found = '';
  const s = createSettings({ local, root: dir, platform: 'linux', env: {}, findCli: k => (k === 'agy' ? found : '') });
  const g = s.addMember({ name: '제미', kind: 'agy' });
  assert.equal(g.workers.제미.appOnly, true, 'CLI가 없으면 앱으로만');
  assert.equal(JSON.parse(fs.readFileSync(path.join(stLocal, 'members.json'), 'utf8')).members.some(m => m.name === '제미'), true, '가족방 열쇠는 만듦(앱 연결용)');
  found = exe;
  const g1 = s.addMember({ name: '리나', kind: 'agy' });
  assert.equal(g1.workers.리나.appOnly, false, 'CLI가 있으면 한집이 깨움');
  assert.equal(g1.workers.리나.exe, exe);
  const g2 = s.save({ workers: { 제미: { kind: 'agy', exe, appOnly: false, appFirst: 5 }, 리나: { kind: 'agy', exe, appOnly: true, appFirst: 5 } } });
  assert.equal(g2.workers.제미.appOnly, false); assert.equal(g2.workers.제미.appFirst, 5, '앱 몸 먼저 5분');
  const raw = JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8')).workers;
  assert.equal(raw.리나.appOnly, true); assert.equal(raw.리나.appFirst, undefined, '앱으로만이면 앱 몸 먼저는 지움');
  const g3 = s.save({ workers: { 제미: { kind: 'agy', exe, appFirst: 0 } } });
  assert.equal(g3.workers.제미.appFirst, undefined);
});
