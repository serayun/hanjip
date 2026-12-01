'use strict';
// Antigravity(agy)는 한집이 실행하지 않는다: 앱에서 MCP로만. 가족방 대화를 API 키로 받는 길만 남김.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { startHanjip } = require('../app');
const { createSettings, agyPolicy } = require('../settings');
const { createFakeSeratalk } = require('./fake-seratalk');

const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '디아', role: 'bot', key: 'b'.repeat(64) },
  { name: '지니', role: 'bot', key: 'c'.repeat(64) }];
const fakeClaude = path.join(__dirname, 'fake-claude.js');
async function until(check, ms = 8000) { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 20)); } }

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
    workers: { 디아: { kind: 'claude-code', exe: fakeClaude, keepChat: 0 }, 지니: { kind: 'agy', exe: spy.exe, ...지니 } } }));
  const lines = [];
  const app = startHanjip({ local, listen: false, log: l => lines.push(l) });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { st, spy, lines, local };
}

test('정책: agy는 계속 참여·대체 연결을 지우고, 가족방 API 길이 없으면 앱으로만', () => {
  assert.deepEqual(agyPolicy({ kind: 'agy', exe: 'x', attend: 'always', apiFallback: true }), { kind: 'agy', exe: 'x', appOnly: true });
  assert.deepEqual(agyPolicy({ kind: 'agy', exe: 'x', familyChat: true, appOnly: true }), { kind: 'agy', exe: 'x', familyChat: true });
  const cc = { kind: 'claude-code', exe: 'x', appOnly: false };
  assert.equal(agyPolicy(cc), cc, '다른 프로그램은 그대로');
});

test('옛 설정(계속 참여 항상)이어도 @지니에 한집이 agy를 띄우지 않음, 다른 식구는 그대로', async t => {
  const w = await world(t, { attend: 'always', apiFallback: true });
  await new Promise(r => setTimeout(r, 150));
  w.st.add('방장', '@지니 안녕');
  const m = w.st.add('방장', '@디아 hello.txt에 안녕 윤아 써 줘');
  await until(() => w.st.messages.some(x => x.from === '디아' && x.reply_to === m.id));
  await new Promise(r => setTimeout(r, 300));
  assert.equal(w.spy.ran(), false, 'agy 실행 없음');
  assert.ok(!w.st.messages.some(x => x.from === '지니'), '앱으로만 — 한집이 대신 답하지 않음');
  assert.ok(w.lines.some(l => l.includes('지니: 앱으로만 연결')));
  assert.ok(!w.lines.some(l => l.includes('계속 참여 켬')));
});

test('가족방 API 길을 켰어도 Gemini CLI·키가 없으면 agy 대신 "앱에서 해 줘" 한 줄만', async t => {
  const w = await world(t, { familyChat: true });
  await new Promise(r => setTimeout(r, 150));
  const m = w.st.add('방장', '@지니 이 폴더 정리해 줘');
  await until(() => w.st.messages.some(x => x.from === '지니' && x.reply_to === m.id));
  const r = w.st.messages.find(x => x.from === '지니' && x.reply_to === m.id);
  assert.match(r.text, /Antigravity를 대신 실행하지 않아요/);
  assert.equal(w.spy.ran(), false);
});

test('설정: Antigravity 멤버 만들기는 프로그램 없이 앱으로만, 저장해도 agy 실행 칸은 안 남음', t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-agyst-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stLocal = path.join(dir, 'st'); fs.mkdirSync(stLocal);
  fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ members: [members[0]] }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ owner: '방장', workRoot: path.join(dir, 'work'), port: 0, seratalk: { url: 'http://127.0.0.1:8730', local: stLocal }, workers: {} }));
  const asked = [];
  const s = createSettings({ local, root: dir, platform: 'linux', env: {}, findCli: k => { asked.push(k); return ''; } });
  const g = s.addMember({ name: '제미', kind: 'agy' });
  assert.deepEqual(asked, [], 'agy 프로그램을 찾지 않음');
  assert.equal(g.workers.제미.appOnly, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(stLocal, 'members.json'), 'utf8')).members.some(m => m.name === '제미'), true, '가족방 열쇠는 만듦(앱 연결용)');
  const g2 = s.save({ workers: { 제미: { kind: 'agy', exe: '', appOnly: false, attend: 'always', apiFallback: true } } });
  assert.equal(g2.workers.제미.appOnly, true, '끌 수 없음');
  assert.equal(g2.workers.제미.attend, 'off'); assert.equal(g2.workers.제미.apiFallback, false);
  const raw = JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8')).workers.제미;
  assert.equal(raw.attend, undefined); assert.equal(raw.apiFallback, undefined);
  const g3 = s.save({ workers: { 제미: { kind: 'agy', exe: '', familyChat: true } } });
  assert.equal(g3.workers.제미.appOnly, false, '가족방 API 길을 켜면 한집이 가족방 글에만 답함');
});
