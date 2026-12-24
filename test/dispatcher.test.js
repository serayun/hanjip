'use strict';
const { linkDir } = require('./_link');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { createQueue } = require('../core/queue');
const { createDispatcher } = require('../core/dispatcher');
const { createMediatedWorker } = require('../core/workers/mediated');
const { createPermissions } = require('../core/permissions');

const people = [{ id: 'u', name: '방장', role: 'owner' }, { id: 'd', name: '디아', role: 'bot' },
  { id: 's', name: '세라', role: 'bot' }];
const owner = people[0];
const complete = { startSha: 'a1', endSha: 'b2', changedFiles: ['hello.txt'], commands: [] };

function setup(t, options = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const workRoot = path.join(dir, 'work'); fs.mkdirSync(workRoot);
  const queue = createQueue(path.join(dir, 'data'), () => people, { warn: () => {} });
  const posts = [], errors = [];
  const messages = { 7: { from: '방장', text: 'hello.txt 만들어 줘' }, 8: { from: '방장', text: '두 번째' },
    9: { from: '세라', text: '@디아 봐 줘' }, ...options.messages };
  const dispatcher = createDispatcher({ queue, members: () => people, workRoot, locale: 'ko',
    post: (who, body) => posts.push({ who: who.name, ...body }), getMessage: id => messages[id],
    onError: code => errors.push(code), ...options.dispatcher });
  return { dir, workRoot, queue, posts, errors, messages, dispatcher, rows: () => queue.list(owner) };
}
async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 5)); }
}

test('wake → queue → worker → completed → one reply with answer and status line', async t => {
  const seen = [];
  const s = setup(t, { dispatcher: { workers: { 디아: async job => { seen.push(job); fs.mkdirSync(job.folder);
    return { summary: '만들었어!', evidence: complete }; } } } });
  assert.equal(s.dispatcher.wake('디아', 7), true);
  await until(() => s.posts.length === 1);
  const [row] = s.rows();
  assert.equal(row.status, 'completed');
  assert.equal(row.title, '가족방 #7');
  assert.equal(row.folder, path.join(s.workRoot, 'job-7'));
  assert.equal(seen[0].messageId, 7);
  assert.equal(s.posts[0].who, '디아');
  assert.equal(s.posts[0].reply_to, 7);
  assert.match(s.posts[0].text, /^만들었어!\n\n디아 · 작업 #1 완료 · 바뀐 파일 1/);
  assert.match(fs.readFileSync(path.join(row.folder, 'report.md'), 'utf8'), /hello\.txt/);
});

test('missing evidence or worker incident is reported as review, never as done', async t => {
  const s = setup(t, { dispatcher: { workers: { 디아: async ({ messageId }) => messageId === 7
    ? { summary: '시험 통과했어', evidence: { changedFiles: [] } }
    : { summary: 'ok', evidence: { ...complete, review: true } } } } });
  s.dispatcher.wake('디아', 7); s.dispatcher.wake('디아', 8);
  await until(() => s.posts.length === 2);
  assert.deepEqual(s.rows().map(r => r.status), ['review', 'review']);
  for (const p of s.posts) assert.match(p.text, /🔴 디아 · 작업 #\d 확인 필요/);
});

test('members without a worker, owners and unknown names are never queued', t => {
  const s = setup(t, { dispatcher: { workers: { 디아: async () => ({}) } } });
  assert.equal(s.dispatcher.wake('세라', 7), false);
  assert.equal(s.dispatcher.wake('방장', 7), false);
  assert.equal(s.dispatcher.wake('없음', 7), false);
  assert.equal(s.dispatcher.wake('디아', 0), false);
  assert.equal(s.dispatcher.wake('디아', '7'), false);
  assert.equal(s.rows().length, 0);
});

test('same sender → same member cooldown and duplicate message protection', async t => {
  let gate, release = false;
  const done = { summary: 'x', evidence: complete };
  const s = setup(t, { messages: { 10: { from: '방장' }, 11: { from: '방장' }, 12: { from: '방장' } },
    dispatcher: { cooldown: { ownerExempt: false, windowMs: 600000, max: 3 }, workers: { 디아: () => release ? done : new Promise(r => { gate = r; }) } } });
  assert.equal(s.dispatcher.wake('디아', 7), true);
  assert.equal(s.dispatcher.wake('디아', 7), false, 'duplicate message');
  assert.equal(s.dispatcher.wake('디아', 8), true);
  assert.equal(s.dispatcher.wake('디아', 9), true, 'different sender has its own bucket');
  assert.equal(s.dispatcher.wake('디아', 10), true);
  assert.equal(s.dispatcher.wake('디아', 11), false, 'fourth from 방장 within window');
  assert.match(s.posts.at(-1).text, /^⏸ 너무 자주 불러서/, '방장에게 건너뛴 걸 한 번 알림'); assert.equal(s.posts.at(-1).reply_to, 11);
  assert.equal(s.dispatcher.wake('디아', 12), false); assert.equal(s.posts.length, 1, '알림은 한 번만');
  await until(() => gate);
  release = true; gate(done);
  await until(() => s.posts.length === 5); // drain: every queued job finishes before the test ends
});

test('대화 모드는 10분에 30번까지(일감은 3번), 방장 1:1 말 주고받기가 씹히지 않게', async t => {
  const msgs = {}; for (let i = 20; i < 60; i++) msgs[i] = { from: '방장', text: '얘기 ' + i };
  const s = setup(t, { messages: msgs, dispatcher: { cooldown: { ownerExempt: false }, chatFor: id => id >= 20, workers: { 디아: async () => ({ summary: 'ok', evidence: complete }) } } });
  let ok = 0; for (let i = 20; i < 52; i++) if (s.dispatcher.wake('디아', i)) ok++;
  assert.equal(ok, 30);
  await until(() => s.posts.filter(p => !/^⏸/.test(p.text)).length === 30);
});

test('one job at a time, in queue order', async t => {
  let running = 0, peak = 0; const order = [];
  const s = setup(t, { dispatcher: { workers: { 디아: async ({ messageId }) => {
    running++; peak = Math.max(peak, running); order.push(messageId);
    await new Promise(r => setTimeout(r, 20)); running--; return { summary: 'ok', evidence: complete }; } } } });
  s.dispatcher.wake('디아', 7); s.dispatcher.wake('디아', 8); s.dispatcher.wake('디아', 9);
  await until(() => s.posts.length === 3);
  assert.equal(peak, 1);
  assert.deepEqual(order, [7, 8, 9]);
});

test('different members work at the same time; each member keeps one-at-a-time order; overall cap', async t => {
  let running = 0, peak = 0; const seen = { 디아: [], 세라: [] }, live = { 디아: 0, 세라: 0 }, livePeak = { 디아: 0, 세라: 0 };
  const job = name => async ({ messageId }) => {
    running++; live[name]++; peak = Math.max(peak, running); livePeak[name] = Math.max(livePeak[name], live[name]); seen[name].push(messageId);
    await new Promise(r => setTimeout(r, 40)); running--; live[name]--; return { summary: 'ok', evidence: complete }; };
  const s = setup(t, { messages: { 10: { from: '방장', text: '@세라 a' }, 11: { from: '방장', text: '@세라 b' } },
    dispatcher: { workers: { 디아: job('디아'), 세라: job('세라') } } });
  s.dispatcher.wake('디아', 7); s.dispatcher.wake('세라', 10); s.dispatcher.wake('디아', 8); s.dispatcher.wake('세라', 11);
  await until(() => s.posts.length === 4);
  assert.equal(peak, 2, '디아와 세라가 동시에');
  assert.deepEqual(livePeak, { 디아: 1, 세라: 1 }, '같은 식구는 하나씩');
  assert.deepEqual(seen, { 디아: [7, 8], 세라: [10, 11] }, '식구별 순서 유지');
  const one = setup(t, { messages: { 10: { from: '방장', text: 'x' } }, dispatcher: { maxParallel: 1, workers: { 디아: job('디아'), 세라: job('세라') } } });
  running = 0; peak = 0;
  one.dispatcher.wake('디아', 7); one.dispatcher.wake('세라', 10);
  await until(() => one.posts.length === 2);
  assert.equal(peak, 1, '상한 1이면 한 번에 하나');
});

test('owner cancel aborts the running worker; no reply, cancelled stays cancelled', async t => {
  let aborted = false;
  const s = setup(t, { dispatcher: { workers: { 디아: ({ signal }) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error(), { code: 'PROVIDER_CANCELLED' })); })) } } });
  s.dispatcher.wake('디아', 7);
  await until(() => s.rows()[0]?.status === 'running');
  const row = s.rows()[0];
  s.queue.update(owner, { id: row.id, status: 'cancelled', expected_updated: row.updated });
  s.dispatcher.sync();
  await until(() => aborted && s.dispatcher.running === null);
  assert.equal(s.rows()[0].status, 'cancelled');
  assert.equal(s.posts.length, 0);
});

test('emergency switch: no new work, running job aborted, unknown switch state counts as stopped', async t => {
  let stop = false, aborted = false;
  const s = setup(t, { dispatcher: { isStopped: () => stop, workers: { 디아: ({ signal }) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => { aborted = true; reject(new Error('stop')); })) } } });
  s.dispatcher.wake('디아', 7);
  await until(() => s.dispatcher.running !== null);
  stop = true; s.dispatcher.sync();
  await until(() => aborted && s.dispatcher.running === null);
  assert.equal(s.dispatcher.wake('디아', 8), false);
  assert.equal(s.rows()[0].status, 'review', 'interrupted work is left for review, not done');
  const broken = setup(t, { dispatcher: { isStopped: () => { throw Error(); }, workers: { 디아: async () => ({}) } } });
  assert.equal(broken.dispatcher.wake('디아', 7), false);
});

test('job time limit aborts a stuck worker and leaves it for review', async t => {
  const s = setup(t, { dispatcher: { timeoutMs: 30, workers: { 디아: ({ signal }) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(Object.assign(new Error(), { code: 'PROVIDER_CANCELLED' })))) } } });
  s.dispatcher.wake('디아', 7);
  await until(() => s.posts.length === 1);
  assert.equal(s.rows()[0].status, 'review');
  // 시간 제한으로 끊긴 건 코드가 아니라 쉬운 말로(왜 멈췄는지·파일은 남았는지·어떻게 잇는지)
  assert.match(s.posts[0].text, /시간 제한\(\d+분\)에 걸려 멈췄어요/); assert.match(s.posts[0].text, /이어서 해 줘/);
  assert.doesNotMatch(s.posts[0].text, /PROVIDER_CANCELLED/);
});

// 프로젝트 방의 긴 일은 더 긴 제한 — 일마다 timeoutFor가 정하고, 멤버에게도 그 값을 넘김
test('일마다 다른 시간 제한: timeoutFor가 주는 값으로 끊고, 일꾼에게 limitMs로 알려 줌. 0이면 기본값', async t => {
  let got = null;
  const s = setup(t, { dispatcher: { timeoutMs: 60000, timeoutFor: () => 40, workers: { 디아: ({ signal, limitMs }) => { got = limitMs; return new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(Object.assign(new Error(), { code: 'PROVIDER_CANCELLED' })))); } } } });
  s.dispatcher.wake('디아', 7);
  await until(() => s.posts.length === 1);
  assert.equal(got, 40); assert.match(s.posts[0].text, /시간 제한/);
  let base = null;
  const s2 = setup(t, { dispatcher: { timeoutMs: 54321, timeoutFor: () => 0, workers: { 디아: async ({ limitMs }) => { base = limitMs; return { summary: 'ok', evidence: { changedFiles: [] } }; } } } });
  s2.dispatcher.wake('디아', 7);
  await until(() => base !== null);
  assert.equal(base, 54321);
  // 교차 검토: 타이머 한계를 넘는 값은 여섯 시간에서 자름(1ms로 바뀌지 않게)
  let big = null;
  const s3 = setup(t, { dispatcher: { timeoutFor: () => 2147483648, workers: { 디아: async ({ limitMs }) => { big = limitMs; return { summary: 'ok', evidence: { changedFiles: [] } }; } } } });
  s3.dispatcher.wake('디아', 7);
  await until(() => big !== null);
  assert.equal(big, 24 * 3600e3);
});

test('worker failure: review with a code only, no model text or error message leaks', async t => {
  const s = setup(t, { dispatcher: { workers: { 디아: async () => {
    throw Object.assign(new Error('sk-secret-detail-should-not-appear'), { code: 'PROVIDER_HTTP' }); } } } });
  s.dispatcher.wake('디아', 7);
  await until(() => s.posts.length === 1);
  assert.equal(s.rows()[0].status, 'review');
  assert.match(s.posts[0].text, /^🔴 디아 · 작업 #1 멈춤\(PROVIDER_HTTP\)/);
  assert.equal(JSON.stringify([s.posts, s.rows()]).includes('sk-secret'), false);
});

test('report copy never follows a swapped job folder', async t => {
  const s = setup(t, { dispatcher: { workers: { 디아: async ({ folder }) => {
    const outside = path.join(s.dir, 'outside'); fs.mkdirSync(outside); linkDir(outside, folder);
    return { summary: 'ok', evidence: complete }; } } } });
  s.dispatcher.wake('디아', 7);
  await until(() => s.posts.length === 1);
  assert.equal(fs.existsSync(path.join(s.dir, 'outside', 'report.md')), false);
});

test('end to end: mediated worker writes inside the job folder through the synthetic provider', async t => {
  const replies = [
    { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function',
      function: { name: 'write_file', arguments: JSON.stringify({ path: 'hello.txt', content: 'hi 방장' }) } }] } }] },
    { usage: { total_tokens: 10 }, choices: [{ message: { role: 'assistant', content: 'hello.txt 만들었어 💜' } }] }];
  const prompts = [];
  const server = http.createServer((req, res) => { let body = ''; req.on('data', d => { body += d; });
    req.on('end', () => { prompts.push(JSON.parse(body)); res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(replies[prompts.length - 1])); }); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  let s; let shot = 0;
  const lazy = { 디아: (...a) => worker(...a) };
  s = setup(t, { dispatcher: { workers: lazy } });
  const permissions = createPermissions({ folders: [{ path: s.workRoot, write: true }] });
  const worker = createMediatedWorker({ permissions, locale: 'ko', readMessage: id => s.messages[id],
    snapshot: () => ({ sha: 'sha-' + (++shot), added: 1, deleted: 0 }),
    chat: { synthetic: true, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'synthetic',
      prefix: { rules: 'rules', personality: '디아', notes: '' }, readKey: () => 'synthetic-key-0123456789',
      maxCost: 100, tokenPriceCeiling: 0.0001, limits: { tokens: 100000 } } });
  s.dispatcher.wake('디아', 7);
  await until(() => s.posts.length === 1);
  const job = path.join(s.workRoot, 'job-7');
  assert.equal(fs.readFileSync(path.join(job, 'hello.txt'), 'utf8'), 'hi 방장');
  assert.equal(s.rows()[0].status, 'completed');
  assert.match(s.posts[0].text, /^hello\.txt 만들었어 💜\n\n디아 · 작업 #1 완료 · 바뀐 파일 1/);
  assert.match(prompts[0].messages.at(-1).content, /가족방 #7 · 방장\]\nhello\.txt 만들어 줘/);
  assert.equal(fs.existsSync(path.join(job, '.mediated-lock')), false, 'lock released');
});

test('mediated worker refuses cage messages, empty text and folders outside permission', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mw-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const permissions = createPermissions({ folders: [{ path: dir, write: true }] }, { platform: 'linux' });
  const messages = { 1: { text: 'hi', room: 'cage' }, 2: { text: '  ' }, 3: { text: 'ok' } };
  const worker = createMediatedWorker({ permissions, chat: {}, readMessage: id => messages[id], runLoop: async () => ({ text: '' }) });
  await assert.rejects(worker({ messageId: 1, folder: path.join(dir, 'a') }), { code: 'WORKER_MESSAGE' });
  await assert.rejects(worker({ messageId: 2, folder: path.join(dir, 'a') }), { code: 'WORKER_MESSAGE' });
  await assert.rejects(worker({ messageId: 3, folder: path.join(os.tmpdir(), 'elsewhere-job') }), { code: 'WORKER_FOLDER' });
  assert.throws(() => createMediatedWorker({ chat: {} }), { code: 'WORKER_CONFIG' });
});

test('replies keep the original audience: private stays private, unknown goes to owner only', async t => {
  const s = setup(t, { messages: { 20: { from: '방장', to: ['디아'] }, 21: { from: '세라', to: ['디아', '방장'] },
    23: { from: '디아', to: ['디아'] }, 24: { from: '방장', room: 'cage' } },
    dispatcher: { workers: { 디아: async () => ({ summary: 'ok', evidence: complete }) } } });
  for (const id of [20, 21, 22, 23]) assert.equal(s.dispatcher.wake('디아', id), true);
  assert.equal(s.dispatcher.wake('디아', 24), false, 'cage text never becomes work');
  await until(() => s.rows().every(r => r.status !== 'waiting' && r.status !== 'running') && s.rows().length === 4);
  const by = Object.fromEntries(s.posts.map(p => [p.reply_to, p.to]));
  assert.deepEqual(by[20], ['방장']);
  assert.deepEqual(by[21].sort(), ['세라', '방장'].sort());
  assert.deepEqual(by[22], ['방장'], 'missing envelope → owner only');
  assert.equal(23 in by, false, 'empty private audience → no post at all');
  assert.ok(s.errors.includes('DISPATCHER_NO_AUDIENCE'));
});

test('emergency state must be an explicit false: undefined, null, strings and throws all stop', t => {
  for (const value of [undefined, null, 'unknown', 0, 'false']) {
    const s = setup(t, { dispatcher: { isStopped: () => value, workers: { 디아: async () => ({}) } } });
    assert.equal(s.dispatcher.wake('디아', 7), false, String(value));
  }
});

test('pause → resume runs the job again (no stuck running row), also when resumed before the worker stopped', async t => {
  let calls = 0; const finish = [];
  const s = setup(t, { dispatcher: { workers: { 디아: ({ signal }) => { calls++;
    return new Promise((resolve, reject) => { finish.push(resolve);
      signal.addEventListener('abort', () => setTimeout(() => reject(Object.assign(new Error(), { code: 'PROVIDER_CANCELLED' })), 20)); }); } } } });
  const set = status => { const r = s.rows()[0]; s.queue.update(owner, { id: r.id, status, expected_updated: r.updated }); s.dispatcher.sync(); };
  s.dispatcher.wake('디아', 7);
  await until(() => calls === 1);
  set('paused');
  await until(() => s.dispatcher.running === null);
  assert.equal(s.rows()[0].status, 'paused');
  set('running');                               // resume after the worker stopped
  await until(() => calls === 2);
  set('paused'); set('running');                // resume before the worker noticed the pause
  await until(() => calls === 3);
  finish.at(-1)({ summary: 'ok', evidence: complete });
  await until(() => s.posts.length === 1);
  assert.equal(s.rows()[0].status, 'completed');
  assert.equal(s.dispatcher.running, null);
});

test('restart: a saved running row is parked as paused, never re-run until the owner resumes it', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-restart-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const workRoot = path.join(dir, 'work'); fs.mkdirSync(workRoot);
  const q1 = createQueue(path.join(dir, 'q'), () => people, { warn: () => {} });
  const row = q1.add(people[1], { title: '세라톡 #7', assignee: '디아', folder: path.join(workRoot, 'job-7') });
  q1.update(people[1], { id: row.id, status: 'running', expected_updated: row.updated }); // old process died here
  let calls = 0; const posts = [];
  const q2 = createQueue(path.join(dir, 'q'), () => people, { warn: () => {} });
  const d = createDispatcher({ queue: q2, members: () => people, workRoot, locale: 'ko',
    getMessage: () => ({ from: '방장' }), post: (w, b) => posts.push(b),
    workers: { 디아: async () => { calls++; return { summary: 'ok', evidence: complete }; } } });
  await until(() => q2.list(owner)[0].status === 'paused');
  d.sync(); await new Promise(r => setTimeout(r, 30)); await d.idle();
  assert.equal(calls, 0, 'no automatic re-run after restart');
  const parked = q2.list(owner)[0];
  q2.update(owner, { id: parked.id, status: 'running', expected_updated: parked.updated }); // owner resumes
  d.sync();
  await until(() => posts.length === 1);
  assert.equal(calls, 1);
  assert.equal(q2.list(owner)[0].status, 'completed');
});

test('봇 부름: 연결기가 확인한 봇 부름(allowBot)만 일이 되고, 나머지 봇 글은 그대로 막힘', async t => {
  const ran = [];
  const worker = async job => { ran.push(job.messageId); fs.mkdirSync(job.folder); return { summary: '답', evidence: complete }; };
  const s = setup(t, { messages: { 10: { from: '디아', to: [], mentions: ['세라'], botCall: true }, 11: { from: '디아', to: [], mentions: ['세라'] } },
    dispatcher: { workers: { 세라: worker }, requireDirect: true, ownerOnly: true, allowBot: env => env.botCall === true } });
  assert.equal(s.dispatcher.wake('세라', 11), false, '확인 안 된 봇 글');
  assert.equal(s.dispatcher.wake('세라', 10), true);
  await until(() => s.posts.length === 1);
  assert.equal(s.rows()[0].status, 'completed');
  const s2 = setup(t, { messages: { 10: { from: '디아', to: [], mentions: ['세라'], botCall: true } },
    dispatcher: { workers: { 세라: worker }, requireDirect: true, ownerOnly: true, allowBot: () => { throw new Error('x'); } } });
  assert.equal(s2.dispatcher.wake('세라', 10), false, '판단 오류면 막음');
});

test('모임 진행자(chairFor): 열린 모임의 @ 없는 방장 글은 진행자만 깨우고, 다른 식구·판단 오류는 원래대로', async t => {
  const ran = [];
  const worker = name => async job => { ran.push(name + job.messageId); fs.mkdirSync(job.folder); return { summary: '답', evidence: complete }; };
  const s = setup(t, { messages: { 20: { from: '방장', to: [], mentions: [] } },
    dispatcher: { workers: { 디아: worker('디아'), 세라: worker('세라') }, requireDirect: true, ownerOnly: true, chairFor: id => (id === 20 ? '디아' : null) } });
  assert.equal(s.dispatcher.wake('세라', 20), false, '진행자가 아닌 식구');
  assert.equal(s.dispatcher.wake('디아', 20), true);
  await until(() => s.posts.length === 1);
  assert.deepEqual(ran, ['디아20']);
  const s2 = setup(t, { messages: { 21: { from: '방장', to: [], mentions: [] } },
    dispatcher: { workers: { 디아: worker('디아') }, requireDirect: true, ownerOnly: true, chairFor: () => { throw new Error('x'); } } });
  assert.equal(s2.dispatcher.wake('디아', 21), false, '판단 오류면 원래대로');
  const s3 = setup(t, { messages: { 22: { from: '세라', to: [], mentions: [] } },
    dispatcher: { workers: { 디아: worker('디아') }, requireDirect: true, ownerOnly: true, chairFor: () => '디아' } });
  assert.equal(s3.dispatcher.wake('디아', 22), false, '방장 글이 아니면(ownerOnly) 진행자도 안 깨움');
});

test('한 글로 둘을 부르면 각자 다른 작업 폴더', async t => {
  const done = async job => { fs.mkdirSync(job.folder); return { summary: '답', evidence: complete }; };
  const s = setup(t, { dispatcher: { workers: { 디아: done, 세라: done } } });
  assert.equal(s.dispatcher.wake('디아', 7), true); assert.equal(s.dispatcher.wake('세라', 7), true);
  const f = s.rows().map(r => path.basename(r.folder)).sort();
  assert.deepEqual(f, ['job-7', 'job-7-2']);
  await until(() => s.posts.length === 2);
});

test('가족방 대화 모드: 답만 올리고 보고 꼬리 없음, 식구별 대화 폴더', async t => {
  const seen = [];
  const worker = async job => { seen.push(job.folder); fs.mkdirSync(job.folder, { recursive: true }); return { summary: '응, 그렇게 하자!', evidence: { ...complete, changedFiles: seen.length > 1 ? complete.changedFiles : [] } }; };
  const s = setup(t, { messages: { 7: { from: '방장', to: [], mentions: ['세라'] }, 8: { from: '방장', to: [], mentions: ['세라'] } }, dispatcher: { workers: { 세라: worker }, chatFor: () => true, folderFor: (id, who) => path.join(s.workRoot, 'family', who + '-day') } });
  assert.equal(s.dispatcher.wake('세라', 7), true);
  await until(() => s.posts.length === 1);
  assert.equal(s.posts[0].text, '응, 그렇게 하자!');
  assert.equal(path.basename(seen[0]), '세라-day');
  assert.equal(s.dispatcher.wake('세라', 8), true);
  await until(() => s.posts.length === 2);
  assert.match(s.posts[1].text, /^응, 그렇게 하자!\n\n\(세라 · 바뀐 파일 1 · 작업 #2\)$/, '파일을 바꿨으면 짧은 꼬리');
});

test('긴 답은 7000자까지, 넘치면 줄·빈칸에서 자르고 "이어서" 안내(링크 끊김)', async t => {
  const long = '가'.repeat(5000) + '\n' + 'https://x.com/' + 'a'.repeat(3000);
  const s = setup(t, { messages: { 70: { from: '방장', text: '길게' } }, dispatcher: { workers: { 디아: async () => ({ summary: long, evidence: complete }) } } });
  s.dispatcher.wake('디아', 70);
  await until(() => s.posts.length === 1);
  const txt = s.posts[0].text;
  assert.ok(txt.length < 8000); assert.match(txt, /…\(길어서 여기까지/); assert.doesNotMatch(txt, /https:\/\/x\.com\/a/, '주소 중간에서 안 자름');
});

test('몸 하나: 시작 직전 앱으로 듣는 중이면 일 안 하고 답 안 올림, 그사이 앱이 답했으면 늦은 답은 기록에만', async t => {
  let ran = 0;
  const a = setup(t, { dispatcher: { skipJob: (n, id) => n === '디아' && id === 7,
    workers: { 디아: async job => { ran++; fs.mkdirSync(job.folder, { recursive: true }); return { summary: '답', evidence: complete }; } } } });
  a.dispatcher.wake('디아', 7);
  await until(() => a.rows()[0]?.status === 'completed');
  assert.equal(ran, 0); assert.equal(a.posts.length, 0); assert.match(a.rows()[0].report, /앱이 답함/);
  const b = setup(t, { dispatcher: { skipPost: () => true,
    workers: { 디아: async job => { fs.mkdirSync(job.folder, { recursive: true }); return { summary: '늦은 답', evidence: complete }; } } } });
  b.dispatcher.wake('디아', 7);
  await until(() => b.rows()[0]?.status === 'completed');
  await new Promise(r => setTimeout(r, 50));
  assert.equal(b.posts.length, 0); assert.ok(b.errors.includes('DISPATCHER_DUP_ANSWER'));
});

// 자동 진행은 담당·검토를 번갈아 불러 10분 3번 창에 늘 걸리고, 건너뜀 뒤엔 멈춤 → 스스로 속도를 지키는 부름(paced)은 창 상한에서 뺌
test('paced(자동 진행) 부름은 10분 창 상한에 안 걸림, 보통 부름은 그대로', async t => {
  const done = { summary: 'x', evidence: complete };
  const s = setup(t, { messages: { 20: { from: '방장' }, 21: { from: '방장' }, 22: { from: '방장' }, 23: { from: '방장' }, 24: { from: '방장' } },
    dispatcher: { cooldown: { ownerExempt: false, windowMs: 600000, max: 3 }, paced: id => id >= 23, workers: { 디아: async job => { fs.mkdirSync(job.folder, { recursive: true }); return done; } } } });
  for (const id of [20, 21, 22]) assert.equal(s.dispatcher.wake('디아', id), true);
  assert.equal(s.dispatcher.wake('디아', 23), true, '자동 진행 부름은 넷째여도 받음');
  assert.equal(s.dispatcher.wake('디아', 24), true);
  assert.ok(!s.posts.some(p => /너무 자주/.test(p.text)));
  await until(() => s.posts.length === 5);
});

// 교차 검토: paced 부름(카운슬 7번 등)을 창 집계에 넣으면 바로 뒤의 보통 부름이 건너뛰어짐
test('paced 부름은 10분 창 집계에도 안 들어감 — 뒤이은 보통 부름 3번은 그대로 받고 넷째만 건너뜀', async t => {
  const done = { summary: 'x', evidence: complete };
  const msgs = {}; for (let id = 30; id <= 40; id++) msgs[id] = { from: '방장' };
  const s = setup(t, { messages: msgs,
    dispatcher: { cooldown: { ownerExempt: false, windowMs: 600000, max: 3 }, paced: id => id <= 36, workers: { 디아: async job => { fs.mkdirSync(job.folder, { recursive: true }); return done; } } } });
  for (let id = 30; id <= 36; id++) assert.equal(s.dispatcher.wake('디아', id), true, 'paced ' + id);
  for (const id of [37, 38, 39]) assert.equal(s.dispatcher.wake('디아', id), true, '보통 ' + id);
  assert.equal(s.dispatcher.wake('디아', 40), false, '보통 넷째는 건너뜀');
  await until(() => s.posts.some(p => /너무 자주/.test(p.text)) && s.posts.length >= 11);
});

// Defense Factory 11-16: 답에 열쇠 모양이 있으면 방에 안 올림(봇이 부른 일로 비밀이 새는 길)
test('답에 열쇠·비밀번호 모양이 있으면 방에는 가린 안내만', async t => {
  const fake = 'sk-' + 'ant-' + 'x'.repeat(30);
  const s = setup(t, { dispatcher: { workers: { 디아: async job => { fs.mkdirSync(job.folder); return { summary: `찾았어: ${fake}`, evidence: complete }; } } } });
  assert.equal(s.dispatcher.wake('디아', 7), true);
  await until(() => s.posts.length === 1);
  assert.ok(!s.posts[0].text.includes(fake), '값이 방에 안 나감');
  assert.match(s.posts[0].text, /열쇠·비밀번호처럼 보이는 내용/);
});

test('답 가림(교차 검토): SHA-256 지문은 그대로, 이 집 실제 열쇠는 가림', async t => {
  const digest = 'a'.repeat(64), key = 'b'.repeat(64);
  const s = setup(t, { messages: { 7: { from: '방장' }, 8: { from: '방장' } }, dispatcher: { knownSecrets: () => [key], workers: { 디아: async job => { fs.mkdirSync(job.folder, { recursive: true }); return { summary: job.messageId === 7 ? `sha256 ${digest}` : `열쇠 ${key}`, evidence: complete }; } } } });
  s.dispatcher.wake('디아', 7); await until(() => s.posts.length === 1);
  assert.ok(s.posts[0].text.includes(digest), '지문은 보임');
  s.dispatcher.wake('디아', 8); await until(() => s.posts.length === 2);
  assert.ok(!s.posts[1].text.includes(key), '실제 열쇠는 가림');
});

// Defense Factory 11-16 남은 지적(봇 호출 격리): 일꾼에게 누가 불렀는지 알려 줌 — 방장 글이 확실할 때만 owner
test('누가 불렀나: 방장 글은 owner, 가족 식구가 부르면 family, 명단에 없는 보낸 이·자기 자신은 bot, 앱에서 넘긴 인계는 family', async t => {
  const seen = [];
  const worker = async job => { seen.push([job.messageId, job.caller]); fs.mkdirSync(job.folder, { recursive: true }); return { summary: '답', evidence: complete }; };
  const s = setup(t, { messages: { 10: { from: '디아', to: [], mentions: ['세라'], botCall: true }, 12: { from: '방장', to: [], mentions: ['세라'] }, 14: { from: '낯선이', to: [], mentions: ['세라'], botCall: true }, 16: { from: '세라', to: [], mentions: ['세라'], botCall: true }, 18: { from: '세라', to: [], mentions: ['세라'], botCall: true, hand: true } },
    dispatcher: { workers: { 세라: worker }, requireDirect: true, ownerOnly: true, allowBot: env => env.botCall === true } });
  assert.equal(s.dispatcher.wake('세라', 12), true);
  await until(() => s.posts.length === 1);
  assert.equal(s.dispatcher.wake('세라', 10), true);
  await until(() => s.posts.length === 2);
  assert.equal(s.dispatcher.wake('세라', 14), true);
  await until(() => s.posts.length === 3);
  assert.equal(s.dispatcher.wake('세라', 16), true);
  await until(() => s.posts.length === 4);
  assert.equal(s.dispatcher.wake('세라', 18), true);
  await until(() => s.posts.length === 5);
  assert.deepEqual(seen, [[12, 'owner'], [10, 'family'], [14, 'bot'], [16, 'bot'], [18, 'family']], '인계(hand)로 확인된 자기 부름만 가족 권한');
});

test('1.0 끄기(shutdown): 하던 일은 멈추고, 줄 서 있던 다음 일은 시작하지 않고, 새 부름도 안 받음', async t => {
  const started = [];
  const s = setup(t, { dispatcher: { workers: { 디아: ({ messageId, signal }) => new Promise((resolve, reject) => {
    started.push(messageId); signal.addEventListener('abort', () => reject(Object.assign(new Error('stop'), { code: 'PROVIDER_CANCELLED' }))); }) } } });
  s.dispatcher.wake('디아', 7); s.dispatcher.wake('디아', 8);
  await until(() => started.length === 1);
  s.dispatcher.shutdown();
  await until(() => s.dispatcher.runningIds.length === 0);
  await new Promise(r => setTimeout(r, 80));
  assert.deepEqual(started, [7], '두 번째 일이 시작되면 안 됨');
  assert.equal(s.dispatcher.wake('디아', 9), false, '끄는 중엔 새 부름을 안 받음');
  assert.equal(s.rows().some(r => r.status === 'running'), false);
});

test('1.0 끄기: 준비(beforeJob) 중에 끄면 준비가 끝나도 실행기를 부르지 않음', async t => {
  let release, called = 0;
  const s = setup(t, { dispatcher: { beforeJob: () => new Promise(r => { release = r; }), workers: { 디아: async () => { called++; return { summary: 'x', evidence: complete }; } } } });
  s.dispatcher.wake('디아', 7);
  await until(() => typeof release === 'function');
  s.dispatcher.shutdown(); release();
  await until(() => s.dispatcher.runningIds.length === 0);
  assert.equal(called, 0);
});

test('방장이 직접 부른 일은 10분 창 상한 없음("플랜으로 하는데 무슨 문제야"), 다른 보낸 이는 그대로', async t => {
  const msgs = {}; for (let i = 70; i < 78; i++) msgs[i] = { from: '방장', text: '일 ' + i };
  const s = setup(t, { messages: msgs, dispatcher: { cooldown: { windowMs: 600000, max: 3 }, workers: { 디아: async job => { fs.mkdirSync(job.folder, { recursive: true }); return { summary: 'ok', evidence: complete }; } } } });
  let ok = 0; for (let i = 70; i < 76; i++) if (s.dispatcher.wake('디아', i)) ok++;
  assert.equal(ok, 6, '방장 부름 여섯 번 다 받음');
  await until(() => s.posts.filter(p => !/^⏸/.test(p.text)).length === 6);
  assert.ok(!s.posts.some(p => /너무 자주/.test(p.text)));
});

test('끝난 까닭(12-12): 한집이 일마다 end를 적는다 — 끝남·증거 확인·멤버가 일부라 적음·프로그램 사고·오류로 멈춤·시간 제한', async t => {
  const worker = async ({ messageId, signal }) => {
    if (messageId === 7) return { summary: '만들었어!', evidence: complete };
    if (messageId === 8) return { summary: '시험 통과했어', evidence: { changedFiles: [] } };
    if (messageId === 9) return { summary: 'ok', evidence: { ...complete, review: true } };
    if (messageId === 10) throw Object.assign(new Error('x'), { code: 'PROVIDER_HTTP' });
    if (messageId === 12) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error(), { code: 'PROVIDER_CANCELLED' }))));
    return { summary: '반만 했어\n\n결과: 일부 · 한 일: 하나 · 남은 것: 둘 · 바뀐 파일: 0', evidence: complete };
  };
  const by = {};
  for (const ids of [[7, 8, 9], [10, 11, 12]]) {   // 10분 창에 일감 3번까지라 둘로 나눔
    const s = setup(t, { dispatcher: { timeoutFor: row => (/#12$/.test(row.title) ? 30 : 0), workers: { 디아: worker } } });
    for (const id of ids) s.dispatcher.wake('디아', id);
    await until(() => s.posts.length === 3);
    for (const r of s.rows()) by[Number(r.title.replace(/\D/g, ''))] = r.end;
  }
  assert.equal(by[7], 'done'); assert.equal(by[8], 'evidence'); assert.equal(by[9], 'incident'); assert.equal(by[10], 'failed'); assert.equal(by[12], 'timeout');
  assert.ok(['result', 'evidence'].includes(by[11]), '멤버가 일부라고 적은 일은 끝남이 아님: ' + by[11]);
});

test('작업실에서 일했으면 "실제로 바뀐 파일 없음"으로 잡지 않고 작업실 창을 가리킴(12-20 초보 시험)', async t => {
  const worker = async ({ messageId }) => {
    const sum = '+1 단추 만들었어\n\n결과: 성공 · 한 일: 단추 · 남은 것: 없음 · 바뀐 파일: 1';
    if (messageId === 7) return { summary: sum, evidence: { ...complete, changedFiles: [], workroom: ['workroom_cell', 'workroom_run'] } };
    return { summary: sum, evidence: { ...complete, changedFiles: [] } };
  };
  const s = setup(t, { dispatcher: { workers: { 디아: worker } } });
  s.dispatcher.wake('디아', 7); s.dispatcher.wake('디아', 8);
  await until(() => s.posts.length === 2);
  const p7 = s.posts.find(p => /#\d+/.test(p.text) && /작업실/.test(p.text)), p8 = s.posts.find(p => p !== p7);
  assert.ok(p7, '작업실 안내가 붙음'); assert.ok(!/실제로 바뀐 파일이 없음/.test(p7.text));
  assert.match(p8.text, /실제로 바뀐 파일이 없음/, '작업실을 안 쓴 일은 예전처럼 대조');
});

test('끝까지 만들기: "못 돌려 봐서 일부"는 한집이 이어서 확인하니 완료로, 실패와 보통 일의 일부는 확인 필요(12-23)', async t => {
  let say = 'partial', house = true;
  const worker = async job => { fs.mkdirSync(job.folder, { recursive: true }); return { summary: `Made it.\n\nResult: ${say} · Did: x · Left: try it · Files changed: 1`, evidence: complete }; };
  const msg = { from: '방장', to: [], mentions: ['세라'] }, s = setup(t, { messages: { 1: msg, 2: msg, 3: msg }, dispatcher: { workers: { 세라: worker }, requireDirect: true, selfChecked: () => house } });
  const run = async (id, n) => { assert.equal(s.dispatcher.wake('세라', id), true); await until(() => s.posts.length === n); return s.rows().find(r => r.id === n).status; };
  assert.equal(await run(1, 1), 'completed'); say = 'failed'; assert.equal(await run(2, 2), 'review'); say = 'partial'; house = false; assert.equal(await run(3, 3), 'review');
});
