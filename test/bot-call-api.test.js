'use strict';
// 봇이 API 일꾼 부르기(22:49 "잠금 제한을 풀어", 12-21 "다 풀어"): 기본은 깨움, botCalls.api = false면 잠김, 하루 상한(apiPerDay)은 적었을 때만
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { startHanjip } = require('../app');
const { createFakeSeratalk } = require('./fake-seratalk');

const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '디아', role: 'bot', key: 'b'.repeat(64) },
  { name: '일꾼', role: 'bot', key: 'd'.repeat(64) }];
async function until(check, ms = 8000) { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 20)); } }

async function world(t, botCalls) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-botapi-')));
  const st = createFakeSeratalk(members); const url = await st.listen();
  const stLocal = path.join(dir, 'st'); fs.mkdirSync(stLocal);
  fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ port: 8730, members }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ owner: '방장', workRoot: path.join(dir, 'work'), port: 0, seratalk: { url, local: stLocal },
    workers: { 일꾼: { kind: 'api', provider: 'openai', model: 'gpt-x' } }, botCalls }));
  let calls = 0; const lines = [];
  const app = startHanjip({ local, listen: false, log: l => lines.push(l), workerFactories: { 일꾼: () => async () => { calls++; return { summary: '시험 답', evidence: { changedFiles: [], commands: [], review: false } }; } } });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  await new Promise(r => setTimeout(r, 150));
  return { st, lines, calls: () => calls };
}

test('botCalls.api = false: 디아가 @일꾼 불러도 API 일꾼은 안 깨움(부터 기본은 깨움)', async t => {
  const w = await world(t, { from: ['디아'], api: false });
  w.st.add('디아', '@일꾼 시험 돌려 줘');
  await until(() => w.lines.some(l => l.includes('API 일꾼은 봇 부름으로 안 깨움')));
  assert.equal(w.calls(), 0);
  assert.ok(w.lines.some(l => l.includes('API 일꾼은 봇 부름으로 안 깨움')));
});

test('botCalls.api = true: 디아가 부르면 깨우고, 방장이 apiPerDay를 적었을 때만 거기서 멈춤', async t => {
  const w = await world(t, { from: ['디아'], api: true, apiPerDay: 1 });
  const m = w.st.add('디아', '@일꾼 시험 1 돌려 줘');
  await until(() => w.st.messages.some(x => x.from === '일꾼' && x.reply_to === m.id));
  assert.equal(w.calls(), 1);
  w.st.add('디아', '@일꾼 시험 2 돌려 줘');
  await until(() => w.lines.some(l => l.includes('봇이 부르는 API 일꾼 오늘 상한 도달')));
  assert.equal(w.calls(), 1, '오늘 상한 1');
  assert.ok(w.lines.some(l => l.includes('봇이 부르는 API 일꾼 오늘 상한 도달')));
});

test('botCalls.api = true, apiPerDay 없음: 상한 없이 계속 깨움', async t => {
  const w = await world(t, { from: ['디아'], api: true });
  const a = w.st.add('디아', '@일꾼 시험 1');
  await until(() => w.st.messages.some(x => x.from === '일꾼' && x.reply_to === a.id));
  const b = w.st.add('디아', '@일꾼 시험 2');
  await until(() => w.st.messages.some(x => x.from === '일꾼' && x.reply_to === b.id));
  assert.equal(w.calls(), 2);
});

test('기본(botCalls에 api 없음): 디아가 부르면 API 일꾼도 깨움("다 풀어")', async t => {
  const w = await world(t, { from: ['디아'] });
  const m = w.st.add('디아', '@일꾼 시험 돌려 줘');
  await until(() => w.st.messages.some(x => x.from === '일꾼' && x.reply_to === m.id));
  assert.equal(w.calls(), 1);
});
