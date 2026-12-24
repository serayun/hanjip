'use strict';
// 조용한 무응답 기록(1.15 처음 10분): 방장이 직접 부른 글에 일도 알림도 없으면 기록 + 한 줄
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const NR = require('../core/no-reply');
const { startHanjip } = require('../app');
const { createFakeSeratalk } = require('./fake-seratalk');

test('기록은 시각·이름·이유 코드만, 이상한 이유는 silent, 7일 셈', t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-nr-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const f = path.join(d, 'data', 'no-reply.jsonl');
  assert.equal(NR.record(f, { member: '디아', why: 'stopped' }), true);
  NR.record(f, { member: '디아', why: '키=sk-abc 대화 원문' });
  NR.record(f, { member: '세라', why: 'no-program' }, { now: () => new Date(Date.now() - 9 * 864e5) });
  const lines = fs.readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(Object.keys(lines[0]).sort(), ['at', 'member', 'why']);
  assert.equal(lines[1].why, 'silent');
  assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /sk-abc|원문/);
  const n = NR.tally(f);
  assert.equal(n.total, 2); assert.deepEqual(n.byWhy, { stopped: 1, silent: 1 }); assert.deepEqual(n.byMember, { 디아: 2 });
  assert.equal(NR.record(f, { member: '' }), false);
});

const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '일꾼', role: 'bot', key: 'd'.repeat(64) }];
async function until(check, ms = 8000) { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 20)); } }
test('비상정지 중에 방장이 @일꾼을 부르면: 조용히 끝나지 않고 기록 + 일꾼 이름으로 한 줄', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-nr-')));
  const st = createFakeSeratalk(members); const url = await st.listen();
  const stLocal = path.join(dir, 'st'); fs.mkdirSync(stLocal);
  fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ port: 8730, members }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ owner: '방장', workRoot: path.join(dir, 'work'), port: 0, seratalk: { url, local: stLocal },
    workers: { 일꾼: { kind: 'api', provider: 'openai', model: 'gpt-x' } } }));
  let calls = 0; const lines = [];
  const app = startHanjip({ local, listen: false, log: l => lines.push(l), workerFactories: { 일꾼: () => async () => { calls++; return { summary: 'x', evidence: { changedFiles: [], commands: [], review: false } }; } } });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  await new Promise(r => setTimeout(r, 150));
  fs.writeFileSync(path.join(local, 'hanjip-stop'), '1');
  st.add('방장', '@일꾼 시험 돌려 줘');
  await until(() => st.messages.some(m => m.from === '일꾼' && /비상정지/.test(m.text)));
  assert.equal(calls, 0);
  const rec = fs.readFileSync(path.join(local, 'data', 'no-reply.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(rec.at(-1).member, '일꾼'); assert.equal(rec.at(-1).why, 'stopped');
  assert.doesNotMatch(JSON.stringify(rec), /시험 돌려/);
});
