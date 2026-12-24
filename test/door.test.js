'use strict';
const crypto = require('node:crypto');
// 한집 바깥 문(세라톡 이사, ): 같은 주소·열쇠로 MCP·REST, 손님·틀린 열쇠 거절, 속도 제한, 기록에 열쇠 없음,
// 방장 폰(세션 쿠키·좁은 길·CSRF), 이사·되돌리기 도구.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createDoor } = require('../door');
const { createStore } = require('../hall/store');
const { createTools } = require('../hall/tools');

const K = c => c.repeat(64);
const MEMBERS = [{ id: 'o', name: '방장', role: 'owner', key: K('a') }, { id: 'd', name: '디아', role: 'bot', key: K('b') },
  { id: 's', name: '세라', role: 'bot', key: K('c') }, { id: 'g', name: '손님', role: 'guest', key: K('d') }, { id: 'x', name: '쉼', role: 'bot', key: K('e'), disabled: true }];

async function setup(t, { perMinute = 90, phone = null, phoneDays } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-door-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data'));
  const members = () => MEMBERS.filter(m => m.role !== 'guest').map(({ key, ...m }) => m);
  const tools = createTools(store, members);
  const ui = path.join(d, 'm.html'); fs.writeFileSync(ui, '<p>폰</p>');
  const door = createDoor({ hallDir: d, store, tools, perMinute, phone, uiFile: ui, ...(phoneDays ? { phoneDays } : {}) });
  await new Promise(r => door.server.listen(0, '127.0.0.1', r)); t.after(() => door.server.close());
  const base = `http://127.0.0.1:${door.server.address().port}`;
  return { d, store, door, base };
}
const mcp = (base, key, body) => fetch(`${base}/mcp/${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('MCP: 같은 주소(/mcp/열쇠)로 check_in·send_message, 손님·꺼진 식구·틀린 열쇠는 404', async t => {
  const { base, store, d } = await setup(t);
  let r = await (await mcp(base, K('b'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).json();
  assert.equal(r.result.serverInfo.name, 'hanjip'); assert.match(r.result.instructions, /check_in부터/);
  r = await (await mcp(base, K('b'), { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  const names = r.result.tools.map(x => x.name);
  assert.deepEqual(names, ['check_in', 'send_message', 'wait_for_messages', 'read_messages', 'list_tasks', 'add_task', 'update_task', 'update_my_profile']);
  assert.ok(!names.includes('read_cage') && !names.includes('queue_add'));
  r = await (await mcp(base, K('b'), { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'send_message', arguments: { text: '이사 왔어 @세라' } } })).json();
  assert.match(r.result.content[0].text, /^보냄: #1/);
  r = await (await mcp(base, K('c'), { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'check_in', arguments: {} } })).json();
  assert.match(r.result.content[0].text, /너를 부른 글 1개[\s\S]*이사 왔어[\s\S]*한집 가족방[\s\S]*너는 세라/);
  r = await (await mcp(base, K('c'), { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'send_message', arguments: { text: 'x', room: 'cage' } } })).json();
  assert.equal(r.result.isError, true);
  // 비공개 글은 받는 사람만
  await (await mcp(base, K('b'), { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'send_message', arguments: { text: '비밀', to: ['방장'] } } })).json();
  r = await (await mcp(base, K('c'), { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'read_messages', arguments: {} } })).json();
  assert.doesNotMatch(r.result.content[0].text, /비밀/);
  for (const k of [K('d'), K('e'), K('f')]) assert.equal((await mcp(base, k, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 404, k[0]);
  assert.equal((await fetch(`${base}/mcp/xyz`, { method: 'POST' })).status, 404);
  assert.equal(store.messages.length, 2);
  const log = fs.readFileSync(path.join(d, 'access.log'), 'utf8');
  assert.match(log, /디아 mcp:tools\/call:send_message/);
  for (const m of MEMBERS) assert.ok(!log.includes(m.key), '기록에 열쇠 없음');
});

test('REST /api/v1: Bearer 열쇠, 할 일 권한은 세라톡과 같음, 틀리면 401', async t => {
  const { base } = await setup(t);
  const rest = (key, tool, body) => fetch(`${base}/api/v1/${tool}`, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let r = await rest(K('b'), 'add_task', { title: '이사 확인', take: true });
  assert.equal(r.status, 200); assert.match((await r.json()).text, /#1 \[taken\][\s\S]*디아/);
  r = await rest(K('c'), 'update_task', { task_id: 1, status: 'done' }); assert.equal(r.status, 403, '남의 일은 못 바꿈');
  r = await rest(K('b'), 'update_task', { task_id: 1, assignee: '세라' }); assert.equal(r.status, 403, '담당 바꾸기는 방장만');
  assert.equal((await rest(K('a'), 'update_task', { task_id: 1, assignee: '세라' })).status, 401, '방장 열쇠는 문(REST·MCP)에서 안 받음 — 방장은 한집 화면·폰으로');
  assert.equal((await mcp(base, K('a'), { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 404);
  assert.equal((await rest(K('f'), 'list_tasks', {})).status, 401);
  assert.equal((await fetch(`${base}/api/v1/list_tasks`, { headers: { authorization: 'Bearer ' + K('b') } })).status, 405);
  assert.equal((await fetch(`${base}/admin/keys`)).status, 404, '열쇠 화면 같은 건 없음');
  assert.equal((await fetch(`${base}/`)).status, 404);
});

test('속도 제한: 식구마다 분당 상한', async t => {
  const { base } = await setup(t, { perMinute: 3 });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await mcp(base, K('b'), { jsonrpc: '2.0', id: i, method: 'ping' })).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  assert.equal((await mcp(base, K('c'), { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 200, '다른 식구는 따로');
});

test('방장 폰: /o/방장열쇠는 막힘, 1회용 /p/ → 세션 쿠키(열쇠 아님) → /m, 좁은 길만, 다른 사이트 요청 거절', async t => {
  const calls = [], T = 'e'.repeat(63) + 'f'; let used = false;
  const phone = { state: () => ({ owner: '방장', rooms: [], review: [], running: [], automations: [] }), feed: room => (room === 'r1' ? [{ id: 1, text: 'hi' }] : null),
    finish: { status: id => ({ step: id === 'r1' ? 'done' : '' }), shot: () => null },
    call: async (p, j) => { calls.push([p, j]); return { ok: true }; }, pairOk: tok => tok === T && !used, pairTake: tok => (tok === T && !used ? (used = true) : false) };
  const { base, d } = await setup(t, { phone });
  assert.equal((await fetch(`${base}/m`)).status, 404, '쿠키 없으면 없는 척');
  assert.equal((await fetch(`${base}/o/${K('a')}`, { redirect: 'manual' })).status, 404, '예전 방장 열쇠 주소는 막힘(교차 검토)');
  assert.equal((await fetch(`${base}/o/${K('b')}`, { redirect: 'manual' })).status, 404);
  const r = await fetch(`${base}/p/${T}`, { method: 'POST', headers: { 'x-hanjip-door': '1' } });
  assert.equal(r.status, 200);
  const set = r.headers.get('set-cookie'); assert.match(set, /^__Host-hj_m=[a-f0-9]{64}; HttpOnly; Secure; SameSite=Lax; Path=\//);
  assert.ok(!set.includes(K('a')), '쿠키에 열쇠 없음');
  assert.ok(!fs.readFileSync(path.join(d, 'phone-sessions.json'), 'utf8').includes(set.split(';')[0].split('=')[1]), '세션 파일엔 해시만');
  const ck = { cookie: set.split(';')[0] };
  assert.equal(await (await fetch(`${base}/m`, { headers: ck })).text(), '<p>폰</p>');
  assert.equal((await (await fetch(`${base}/m/api/state`, { headers: ck })).json()).owner, '방장');
  assert.deepEqual((await (await fetch(`${base}/m/api/feed?room=r1`, { headers: ck })).json()).messages, [{ id: 1, text: 'hi' }]);
  // 끝까지 만들기: 폰에선 맡기기·진행·결과까지(여는 길은 없음)
  assert.equal((await (await fetch(`${base}/m/api/finish?room=r1`, { headers: ck })).json()).step, 'done'); assert.equal((await fetch(`${base}/m/api/finish?room=r1`)).status, 404); assert.equal((await fetch(`${base}/m/api/finish/shot?room=r1`, { headers: ck })).status, 404);
  assert.equal((await fetch(`${base}/m/api/finish/open`, { method: 'POST', headers: { ...ck, 'x-hanjip-door': '1' }, body: '{}' })).status, 404);
  const post = (p, body, extra = {}) => fetch(`${base}/m/api/${p}`, { method: 'POST', headers: { ...ck, 'content-type': 'application/json', 'x-hanjip-door': '1', ...extra }, body: JSON.stringify(body) });
  assert.equal((await post('send', { room: 'r1', text: '폰에서' })).status, 200);
  assert.equal((await post('send', { room: 'r1', text: 'x' }, { 'x-hanjip-door': '' })).status, 403, '우리 화면 머리글 없으면 거절');
  assert.equal((await post('send', { room: 'r1', text: 'x' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  for (const p of ['settings/save', 'settings/key', 'update/apply', 'rooms/delete', 'restart', 'stop', 'avatar']) assert.equal((await post(p, {})).status, 404, p);
  // 6단계: 결정 고르기·작업실 실행 멈추기·잇기·끄기는 폰에서 되고, 지우기·합치기·되살리기·되돌리기는 PC에서만
  for (const p of ['decisions/decide', 'workroom/run-stop', 'workroom/run-pause', 'workroom/run-resume']) assert.equal((await post(p, { id: 1 })).status, 200, p);
  assert.ok(calls.some(c => c[0] === '/api/decisions/decide'));
  for (const p of ['workroom/remove', 'workroom/cell-merge', 'workroom/restore', 'workroom/cell-undo', 'workroom/create', 'hand/login', 'decisions/cancel']) assert.equal((await post(p, {})).status, 404, p);
  assert.deepEqual(calls.map(c => c[0]), ['/api/send', '/api/decisions/decide', '/api/workroom/run-stop', '/api/workroom/run-pause', '/api/workroom/run-resume']);
  // 방장 열쇠를 바꾸면 폰 로그인도 풀림
  const changed = MEMBERS.map(m => (m.role === 'owner' ? { ...m, key: K('9') } : m));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: changed }));
  assert.equal((await fetch(`${base}/m/api/state`, { headers: ck })).status, 404, '열쇠 바꾸면 세션 무효');
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  assert.equal((await fetch(`${base}/m/api/state`, { headers: ck })).status, 200);
  assert.equal((await fetch(`${base}/m/api/logout`, { method: 'POST', headers: ck })).status, 403, '로그아웃도 우리 화면만');
  assert.equal((await post('logout', {})).status, 200);
  assert.equal((await fetch(`${base}/m/api/state`, { headers: ck })).status, 404, '로그아웃 뒤엔 없음');
});


test('한집 전체: 문 켜면 화면 전체방이 한집 안 가족방에 붙고, 클라우드 식구 글이 화면에 보임', async t => {
  const { startHanjip } = require('../app');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-full-'));   // 지우기는 한집을 끈 뒤에(윈도: 열린 기억 파일)
  const local = path.join(d, 'local'), hall = path.join(local, 'hall');
  fs.mkdirSync(path.join(hall, 'data'), { recursive: true });
  fs.writeFileSync(path.join(hall, 'members.json'), JSON.stringify({ members: MEMBERS }));
  fs.writeFileSync(path.join(hall, 'data', 'messages.jsonl'), JSON.stringify({ id: 900, ts: '2026-11-08T14:00:00Z', from: '디아', role: 'bot', text: '세라톡 시절 글', mentions: [] }) + '\n');
  const port = 21000 + Math.floor(Math.random() * 20000);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ windowGate: false, owner: '방장', workRoot: path.join(d, 'w'), port: 0, door: { enabled: true, port },
    seratalk: { url: `http://127.0.0.1:${port}`, local: hall }, workers: { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js') } } }));
  const app = startHanjip({ local, listen: false, log: () => {} });
  t.after(() => { app.stop(); fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  await new Promise(r => app.door.server.listen(port, '127.0.0.1', r));
  // 클라우드 세라가 문으로 글을 씀
  const r = await (await mcp(`http://127.0.0.1:${port}`, K('c'), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_message', arguments: { text: '한집 문 잘 열렸네' } } })).json();
  assert.match(r.result.content[0].text, /^보냄: #901/, '세라톡 글 번호를 이어감');
  // 한집 화면 창구가 가져옴
  let feed = [];
  for (let i = 0; i < 40 && !feed.some(m => /문 잘 열렸네/.test(m.text)); i++) { await new Promise(r2 => setTimeout(r2, 150)); feed = app.channel.feed(); }
  assert.ok(feed.some(m => m.id === 901 && m.from === '세라'), '화면 전체방에 보임');
  // 📱 폰 연결: 방장 열쇠는 안 나가고 10분·1회용 주소만, GET은 버튼 화면(안 닳음), POST에서 한 번만(교차 검토)
  const link = app.hall.phoneLink();
  assert.match(link.url, /^http:\/\/127\.0\.0\.1:\d+\/p\/[a-f0-9]{64}$/); assert.equal(link.url.includes(K('a')), false, '방장 열쇠 아님');
  // 바깥 주소가 없는 집은 outside가 거짓이고(화면이 QR 대신 안내), 주소의 문 번호는 실제로 연 번호
  assert.equal(link.outside, link.url.startsWith('https://')); if (!link.outside) assert.ok(link.url.startsWith(`http://127.0.0.1:${port}/`));
  const tok = link.url.split('/p/')[1], P = `http://127.0.0.1:${port}/p/${tok}`;
  const page = await fetch(P, { headers: { 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8' } }); assert.equal(page.status, 200); assert.match(await page.text(), /이 폰 연결하기/);
  assert.match(await (await fetch(P, { headers: { 'accept-language': 'ja-JP' } })).text(), /このスマホをつなぐ/, '폰 언어로(세라 12-18)');
  const en = await (await fetch(P, { headers: { 'accept-language': 'zh-CN,zh;q=0.9' } })).text();
  assert.match(en, /Connect this phone/, '없는 언어는 영어'); assert.doesNotMatch(en, /방장/, '확인 화면에 이름 없음');
  assert.equal((await fetch(P)).status, 200, '미리보기가 여러 번 열어도 안 닳음');
  assert.equal((await fetch(P, { method: 'POST' })).status, 403, '머리글 없으면 거절');
  const ok = await fetch(P, { method: 'POST', headers: { 'x-hanjip-door': '1' } });
  assert.equal(ok.status, 200); const ck = ok.headers.get('set-cookie'); assert.match(ck, /__Host-hj_m=[a-f0-9]{64}; HttpOnly; Secure/);
  const mpage = await fetch(`http://127.0.0.1:${port}/m`, { headers: { cookie: ck.split(';')[0] } }); assert.equal(mpage.status, 200, '연결된 폰은 /m 열림');
  assert.match(await mpage.text(), /root\.HJMD = api/, '폰 화면에도 글 꾸미기');
  assert.equal((await fetch(P, { method: 'POST', headers: { 'x-hanjip-door': '1' } })).status, 404, '두 번째는 안 됨');
  assert.equal((await fetch(P)).status, 404, '쓴 주소는 화면도 없음');
  assert.equal((await fetch(`http://127.0.0.1:${port}/p/${'f'.repeat(64)}`)).status, 404);
  // 안 쓴 주소도 방장 열쇠를 바꾸면 무효(교차 검토)
  const tok2 = app.hall.phoneLink().url.split('/p/')[1];
  fs.writeFileSync(path.join(hall, 'members.json'), JSON.stringify({ members: MEMBERS.map(m => (m.role === 'owner' ? { ...m, key: K('9') } : m)) }));
  assert.equal((await fetch(`http://127.0.0.1:${port}/p/${tok2}`, { method: 'POST', headers: { 'x-hanjip-door': '1' } })).status, 404, '열쇠 바뀐 뒤엔 못 씀');
  fs.writeFileSync(path.join(hall, 'members.json'), JSON.stringify({ members: MEMBERS }));
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/phone-link`, { method: 'POST' })).status, 404, '바깥 문으로는 안 열림');
  // 🔔 폰 알림: 서비스워커(/m 범위)·공개 열쇠·구독, 세라가 @방장 하면 알림(내용 없이 누가·어디만)
  const cookieHdr = { cookie: ck.split(';')[0] };
  const sw = await fetch(`http://127.0.0.1:${port}/m/sw.js`, { headers: cookieHdr }); assert.equal(sw.status, 200); assert.equal(sw.headers.get('service-worker-allowed'), '/m');
  assert.equal((await fetch(`http://127.0.0.1:${port}/m/sw.js`)).status, 404, '로그인 안 한 폰은 없음');
  const pk = await (await fetch(`http://127.0.0.1:${port}/m/api/push-key`, { headers: cookieHdr })).json(); assert.match(pk.key, /^[A-Za-z0-9_-]{87}$/);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/t1', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  assert.equal((await fetch(`http://127.0.0.1:${port}/m/api/push-on`, { method: 'POST', headers: cookieHdr, body: JSON.stringify({ sub }) })).status, 403, '머리글 없으면 거절');
  const on = await fetch(`http://127.0.0.1:${port}/m/api/push-on`, { method: 'POST', headers: { ...cookieHdr, 'x-hanjip-door': '1' }, body: JSON.stringify({ sub }) });
  assert.equal(on.status, 200); assert.equal(app.push.count(), 1);
  const notes = []; app.push.send = async n => { notes.push(n); return { sent: 1 }; };
  await mcp(`http://127.0.0.1:${port}`, K('c'), { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { text: '그냥 혼잣말' } } });
  await mcp(`http://127.0.0.1:${port}`, K('c'), { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'send_message', arguments: { text: '@방장 이거 봐줘 비밀 내용' } } });
  await mcp(`http://127.0.0.1:${port}`, K('c'), { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'send_message', arguments: { text: '@방장 또' } } });
  assert.equal(notes.length, 1, '부른 글만, 같은 식구는 20초에 한 번');
  assert.equal(notes[0].body, '세라 → 방장 · 가족방'); assert.equal(JSON.stringify(notes).includes('비밀'), false, '내용은 안 보냄');
  // ⚙ 앱으로 참여하는 식구: 한집 식구 카드가 없는 봇만(꺼진 봇·손님 빼고), 열쇠 없이
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const wp = app.server.address().port;
  const am = await (await fetch(`http://127.0.0.1:${wp}/api/app-members`, { headers: { 'x-hanjip-token': app.token } })).json();
  assert.deepEqual(am.members.map(m => m.name), ['세라']); assert.equal(am.members[0].status, 'listening', '방금 글 쓴 세라');
  assert.equal(JSON.stringify(am).includes(K('c')), false, '열쇠 없음');
  const off = await fetch(`http://127.0.0.1:${port}/m/api/push-off`, { method: 'POST', headers: { ...cookieHdr, 'x-hanjip-door': '1' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
  assert.equal(off.status, 200); assert.equal(app.push.count(), 0);
});

test('검토 반영: 묶음은 5개까지·상한에 셈, 기다리기 2개까지, 글쓰기 분당 상한, 기록은 아는 이름만, 오류에 경로 없음', async t => {
  const { base, d, store, door } = await setup(t, { perMinute: 12 });
  const batch = n => Array.from({ length: n }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping' }));
  assert.equal((await mcp(base, K('b'), batch(6))).status, 429, '6개 묶음 거절');
  assert.equal((await mcp(base, K('b'), batch(5))).status, 200);
  assert.equal((await mcp(base, K('b'), batch(5))).status, 200);
  assert.equal((await mcp(base, K('b'), batch(5))).status, 429, '묶음 안 하나하나가 상한에 셈(12/분)');
  // 이상한 method·이름은 기록에 그대로 안 남음
  await mcp(base, K('c'), { jsonrpc: '2.0', id: 1, method: 'x'.repeat(5000) + '\nFAKE line', params: { name: '\nevil' } });
  const log = fs.readFileSync(path.join(d, 'access.log'), 'utf8');
  assert.ok(!log.includes('FAKE') && !log.includes('xxxxxxxxxx'), '모르는 이름은 ? 로'); assert.match(log, /세라 mcp:\?/);
  assert.ok(log.split('\n').every(l => l.length < 140));
  // 기다리기 동시 2개까지
  const call = (key, name, args = {}, id = 1) => mcp(base, key, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }).then(r => r.json());
  const w1 = call(K('c'), 'wait_for_messages', { timeout_seconds: 2 }, 1), w2 = call(K('c'), 'wait_for_messages', { timeout_seconds: 2 }, 2);
  await new Promise(r => setTimeout(r, 100));
  assert.equal(door.isListening('세라'), true, '몸 하나: 대기가 열려 있으면 듣는 중'); assert.equal(door.isListening('디아'), false);
  const w3 = await call(K('c'), 'wait_for_messages', { timeout_seconds: 2 }, 3);
  assert.equal(w3.result.isError, true); assert.match(w3.result.content[0].text, /이미 기다리는 중/);
  await Promise.all([w1, w2]);
  assert.equal(door.isListening('세라'), true, '막 끝난 10초는 다음 대기 사이로 봄');
  // 오류 메시지: 아는 코드만 그대로, 나머지(파일 오류 등)는 일반 문구
  const orig = store.addMessage; store.addMessage = () => { throw Object.assign(new Error("EPERM: open 'C:\\Work\\x\\messages.jsonl'"), { code: 'EPERM' }); };
  const e = await call(K('c'), 'send_message', { text: 'x' }, 9);
  store.addMessage = orig;
  assert.equal(e.result.content[0].text, '안 됐어: 처리하지 못했어');
});

test('글쓰기 상한: 식구당 분당 20개', async t => {
  const { base } = await setup(t, { perMinute: 1000 });
  let last;
  for (let i = 0; i < 21; i++) last = await (await mcp(base, K('b'), { jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'send_message', arguments: { text: 'm' + i } } })).json();
  assert.equal(last.result.isError, true); assert.match(last.result.content[0].text, /너무 많이/);
});

test('앱 연결 주소: 봇 식구만(방장·손님·꺼진 이는 안 됨), 기록엔 열쇠 없이 이름만', async t => {
  const { startHanjip } = require('../app');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-al-'));   // 지우기는 한집을 끈 뒤에(윈도: 열린 기억 파일)
  const local = path.join(d, 'local'), hall = path.join(local, 'hall'); fs.mkdirSync(path.join(hall, 'data'), { recursive: true });
  fs.writeFileSync(path.join(hall, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const port = 21000 + Math.floor(Math.random() * 20000), logs = [];
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ windowGate: false, owner: '방장', workRoot: path.join(d, 'w'), port: 0, door: { enabled: true, port, publicUrl: 'https://door.example' },
    seratalk: { url: `http://127.0.0.1:${port}`, local: hall }, workers: { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js') } } }));
  const app = startHanjip({ local, listen: false, log: l => logs.push(l) }); t.after(() => { app.stop(); fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  // 0.30: 주소에는 멤버의 진짜 열쇠가 아니라 그 연결에만 쓰는 열쇠
  const url = app.hall.appLink('세라').url, tok = url.split('/mcp/')[1];
  assert.match(url, /^https:\/\/door\.example\/mcp\/[a-f0-9]{64}$/);
  assert.notEqual(tok, K('c'));
  for (const n of ['방장', '손님', '쉼', '없는이']) assert.equal(app.hall.appLink(n), null, n);
  assert.ok(logs.some(l => l === '앱 연결 주소 복사: 세라') && !logs.some(l => l.includes(K('c')) || l.includes(tok)));
  // 파일엔 해시만(주소를 다시 만들 수 없음)
  const saved = fs.readFileSync(path.join(hall, 'app-links.json'), 'utf8');
  assert.ok(!saved.includes(tok) && !saved.includes(K('c')));
  assert.equal(app.hall.appLinkCount('세라'), 1);
  assert.deepEqual(app.hall.appUnlink('세라'), { removed: 1 });
  assert.equal(app.hall.appLinkCount('세라'), 0);
  assert.equal(app.hall.appUnlink('없는이'), null);
});

// Defense Factory 11-16 남은 지적: 앱 연결 주소에 멤버의 진짜 열쇠가 들어가던 것 → 연결 전용 열쇠(따로 끊기·안 쓰면 만료·파일엔 해시만)
test('앱 연결 전용 열쇠: MCP 두 길로만 통하고, 끊으면 바로 안 되고, REST·꺼진 식구·방장은 안 됨. 옛 주소(멤버 열쇠)는 설정으로 막을 수 있음', async t => {
  const { createAppLinks } = require('../hall/app-links');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-link-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data'));
  const tools = createTools(store, () => MEMBERS.filter(m => m.role !== 'guest').map(({ key, ...m }) => m));
  let clock = Date.now(), allowOld = true; const logs = [];
  const links = createAppLinks({ file: path.join(d, 'app-links.json'), now: () => clock });
  const door = createDoor({ hallDir: d, store, tools, links, urlKey: () => allowOld, log: l => logs.push(l), uiFile: path.join(d, 'm.html') });
  await new Promise(r => door.server.listen(0, '127.0.0.1', r)); t.after(() => door.server.close());
  const base = `http://127.0.0.1:${door.server.address().port}`;
  const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} };
  const bearer = key => fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(init) });
  const tok = links.issue('s');
  // 주소 길·머리말 길 둘 다, 그 식구 이름으로
  assert.equal((await mcp(base, tok, init)).status, 200);
  assert.equal((await bearer(tok)).status, 200);
  const sent = await (await mcp(base, tok, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'send_message', arguments: { text: '연결 열쇠로 씀' } } })).json();
  assert.match(sent.result.content[0].text, /보냄/);
  assert.equal(store.messages.at(-1).from, '세라');
  // REST(/api/v1)는 연결 열쇠로 안 됨 — MCP 길만
  assert.equal((await fetch(`${base}/api/v1/list_tasks`, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: '{}' })).status, 401);
  // 방장·꺼진 식구·손님 앞으로 만든 열쇠는 통하지 않음
  for (const id of ['o', 'x', 'g']) assert.equal((await mcp(base, links.issue(id), init)).status, 404, id);
  // 끊으면 바로 안 됨(멤버 열쇠는 그대로 됨)
  assert.equal(links.revoke('s'), 1);
  assert.equal((await mcp(base, tok, init)).status, 404);
  assert.equal((await bearer(tok)).status, 401);
  assert.deepEqual(door.status().oldUrl, []);
  assert.equal((await mcp(base, K('c'), init)).status, 200);
  assert.deepEqual(door.status().oldUrl, ['세라'], '옛 주소를 쓰는 식구 이름만 기억');
  assert.ok(logs.some(l => l.includes('세라') && l.includes('옛 연결')) && !logs.some(l => l.includes(K('c'))));
  // 옛 주소 막기: 주소에 멤버 열쇠는 404, 머리말로는 그대로, 연결 열쇠 주소는 그대로
  allowOld = false;
  assert.equal((await mcp(base, K('c'), init)).status, 404);
  assert.equal((await bearer(K('c'))).status, 200);
  const tok2 = links.issue('s');
  assert.equal((await mcp(base, tok2, init)).status, 200);
  // 90일 안 쓰면 스스로 끊김, 쓰는 동안은 이어짐
  clock += 89 * 86400e3; assert.equal((await mcp(base, tok2, init)).status, 200);
  clock += 89 * 86400e3; assert.equal((await mcp(base, tok2, init)).status, 200, '쓴 날부터 다시 90일');
  clock += 91 * 86400e3; assert.equal((await mcp(base, tok2, init)).status, 404);
  // 한 식구에 3개까지(가장 오래 안 쓴 것부터 끊김), 다시 켜도 남아 있음
  const many = [1, 2, 3, 4].map(() => links.issue('d'));
  assert.equal(links.count('d'), 3);
  assert.equal((await mcp(base, many[0], init)).status, 404);
  const again = createAppLinks({ file: path.join(d, 'app-links.json'), now: () => clock });
  assert.equal(again.find(many[3]), 'd');
  assert.equal(again.find('zz'), null); assert.equal(again.find(K('b')), null);
});

// Defense Factory 11-16: 봇 글이 끝없이 쌓이고, 오래 떠나 있던 식구가 안 읽은 글 전부를 한 번에 받던 것
test('글 상한: 봇은 하루 개수·크기 상한, 방장은 없음. 안 읽은 글은 최근 것만 돌려주고 전체 수를 알려 줌', async t => {
  const { store, d } = await setup(t);
  const { DAILY_MSGS, DAILY_BYTES, UNREAD_MAX } = require('../hall/store');
  const all = MEMBERS.filter(m => m.role !== 'guest');
  const [yun, dia, sera] = all;
  for (let i = 0; i < DAILY_MSGS; i++) store.addMessage(dia, { text: `글 ${i}` }, all);
  assert.throws(() => store.addMessage(dia, { text: '하나 더' }, all), e => e.code === 'DAILY_LIMIT');
  assert.equal(store.dailyUse(dia).n, DAILY_MSGS);
  store.addMessage(yun, { text: '방장은 상한 없음' }, all);
  store.addMessage(sera, { text: '다른 식구는 자기 몫이 따로' }, all);
  // 크기 상한: 큰 글 몇 개로 닿음(개수는 남아 있어도)
  const big = '가'.repeat(7000);                                   // 약 21KB
  let wrote = 0;
  assert.throws(() => { for (let i = 0; i < 200; i++) { store.addMessage(sera, { text: big }, all); wrote++; } }, e => e.code === 'DAILY_LIMIT');
  assert.ok(wrote > 10 && wrote < 200 && store.dailyUse(sera).bytes <= DAILY_BYTES, `wrote ${wrote}`);
  // 세라는 디아 글 600개 + 방장 글을 안 읽음 → 최근 UNREAD_MAX개만, total 은 전체
  const un = store.unread(sera);
  assert.equal(un.length, UNREAD_MAX); assert.equal(un.total, DAILY_MSGS + 1);
  assert.equal(un[un.length - 1].text, '방장은 상한 없음', '가장 최근 글이 끝에');
  assert.ok(un[0].id < un[1].id, '오래된 것부터 순서대로');
  // 다시 켜도(파일에서 다시 읽어도) 오늘 쓴 만큼이 이어짐
  const again = createStore(path.join(d, 'data'));
  assert.equal(again.dailyUse(dia).n, DAILY_MSGS);
  assert.throws(() => again.addMessage(dia, { text: '다시 켠 뒤에도' }, all), e => e.code === 'DAILY_LIMIT');
});

// Defense Factory 11-16: 열쇠가 주소(/mcp/<열쇠>)에 들어가 터널·프록시 기록에 남던 것 → 머리말로 보내는 길
test('MCP: 주소에 열쇠 없이 POST /mcp + Authorization: Bearer 로도 됨, 틀리면 401, 손님·꺼진 식구는 안 됨', async t => {
  const { base } = await setup(t);
  const call = (key, body) => fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(body) });
  const ok = await call(K('b'), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_in', arguments: {} } });
  assert.equal(ok.status, 200); assert.match(JSON.stringify(await ok.json()), /너는 디아/);
  for (const bad of [null, K('9'), 'x', K('d'), K('e')]) assert.equal((await call(bad, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).status, 401, String(bad).slice(0, 4));
});

// "폰 연결에 제한을 두지 말고, 사용자 책임": 연결은 끊을 때까지. 기한을 두고 싶은 집만 door.phoneDays.
test('방장 폰: 연결은 기한 없이(끊을 때까지) — 쿠키는 400일씩 새로, 끊으면 바로 끝, phoneDays를 두면 그 날수만', async t => {
  const mk = () => { let used = false; const T = 'e'.repeat(63) + 'f'; return { T, phone: { state: () => ({ owner: '방장' }), pairOk: tok => tok === T && !used, pairTake: tok => (tok === T && !used ? (used = true) : false) } }; };
  const a = mk(), { base, d, door } = await setup(t, { phone: a.phone });
  const r = await fetch(`${base}/p/${a.T}`, { method: 'POST', headers: { 'x-hanjip-door': '1' } });
  const set = r.headers.get('set-cookie'); assert.match(set, /Max-Age=34560000$/, '브라우저 한도인 400일');
  const file = () => Object.values(JSON.parse(fs.readFileSync(path.join(d, 'phone-sessions.json'), 'utf8')));
  assert.equal(file()[0].exp, 0, '파일에 끝나는 날 없음'); assert.equal(door.phones.list()[0].exp, '', '목록에도 끝나는 날 없음');
  const ck = { cookie: set.split(';')[0] };
  const page = await fetch(`${base}/m`, { headers: ck }); assert.equal(page.status, 200);
  assert.match(page.headers.get('set-cookie') || '', /^__Host-hj_m=[a-f0-9]{64}; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=34560000$/, '폰 화면을 열 때마다 400일을 새로');
  assert.equal(page.headers.get('set-cookie').split(';')[0], ck.cookie, '같은 연결 그대로(새 열쇠를 만들지 않음)');
  assert.equal(door.phones.revoke('all'), 1); assert.equal((await fetch(`${base}/m`, { headers: ck })).status, 404, '끊으면 바로 못 들어옴');
  // 기한을 둔 집
  const b = mk(), two = await setup(t, { phone: b.phone, phoneDays: () => 7 });
  const r2 = await fetch(`${two.base}/p/${b.T}`, { method: 'POST', headers: { 'x-hanjip-door': '1' } });
  const age = Number(/Max-Age=(\d+)$/.exec(r2.headers.get('set-cookie'))[1]); assert.ok(age > 7 * 86400 - 60 && age <= 7 * 86400);
  assert.ok(two.door.phones.list()[0].exp, '끝나는 날이 있음');
  const p2 = await fetch(`${two.base}/m`, { headers: { cookie: r2.headers.get('set-cookie').split(';')[0] } }); assert.equal(p2.status, 200); assert.equal(p2.headers.get('set-cookie'), null, '기한을 둔 연결은 늘리지 않음');
});

// 세라 12-13: 기한 없는 연결이라, 끊기를 파일에 못 적으면 "끊었다"고 말하지 않는다(다시 켜면 되살아나니까). 그리고 알림용 "살아 있나" 확인.
test('방장 폰: 끊기는 파일에 적힌 뒤에만 성공, 살아 있는 연결만 alive', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-door-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data')), tools = createTools(store, () => MEMBERS.filter(m => m.role !== 'guest').map(({ key, ...m }) => m));
  let used = false, broken = false; const T = 'e'.repeat(63) + 'f', lines = [];
  let blind = false;
  const io = { ...fs, writeFileSync: (f, ...a) => { if (broken && String(f).includes('phone-sessions')) throw Object.assign(new Error('disk'), { code: 'ENOSPC' }); return fs.writeFileSync(f, ...a); },
    readFileSync: (f, ...a) => { if (blind && String(f).endsWith('phone-sessions.json')) throw Object.assign(new Error('io'), { code: 'EIO' }); return fs.readFileSync(f, ...a); } };
  const ui = path.join(d, 'm.html'); fs.writeFileSync(ui, '<p>폰</p>');
  const door = createDoor({ hallDir: d, store, tools, io, uiFile: ui, log: l => lines.push(l), phone: { state: () => ({ owner: '방장' }), pairOk: tok => tok === T && !used, pairTake: tok => (tok === T && !used ? (used = true) : false) } });
  await new Promise(r => door.server.listen(0, '127.0.0.1', r)); t.after(() => door.server.close());
  const base = `http://127.0.0.1:${door.server.address().port}`;
  const set = (await fetch(`${base}/p/${T}`, { method: 'POST', headers: { 'x-hanjip-door': '1' } })).headers.get('set-cookie'), ck = { cookie: set.split(';')[0] };
  const h = crypto.createHash('sha256').update(ck.cookie.split('=')[1]).digest('hex');
  assert.equal(door.phones.alive(h), true); assert.equal(door.phones.alive('f'.repeat(64)), false); assert.equal(door.phones.alive(''), false);
  broken = true;
  assert.throws(() => door.phones.revoke('all'), e => e.code === 'PHONE_SAVE');
  assert.equal(door.phones.list().length, 1, '못 적었으면 목록에 그대로(다시 누를 수 있게)');
  assert.equal((await fetch(`${base}/m`, { headers: ck })).status, 200, '아직 연결돼 있음 — 화면도 그렇게 보여야 함');
  assert.ok(lines.some(l => /끊기를 파일에 적지 못했어요/.test(l)));
  // 폰에서 누르는 로그아웃도 같다: 못 적으면 500, 쿠키는 그대로
  const out = await fetch(`${base}/m/api/logout`, { method: 'POST', headers: { ...ck, 'x-hanjip-door': '1' } });
  assert.equal(out.status, 500); assert.equal(out.headers.get('set-cookie'), null); assert.equal((await fetch(`${base}/m`, { headers: ck })).status, 200);
  broken = false;
  // 파일을 못 읽을 때: 들어오는 쪽은 막고, 끊기는 "못 끊었다"고 알림. 읽기가 돌아오면 그대로 한 대
  blind = true; fs.utimesSync(path.join(d, 'phone-sessions.json'), new Date(), new Date(Date.now() + 5000));
  assert.equal((await fetch(`${base}/m`, { headers: ck })).status, 404, '못 읽는 동안은 못 들어옴');
  assert.throws(() => door.phones.revoke('all'), e => e.code === 'PHONE_SAVE'); assert.equal(door.phones.alive(h), false);
  blind = false;
  assert.equal(door.phones.list().length, 1, '읽기가 돌아오면 그 폰이 그대로 보임'); assert.equal((await fetch(`${base}/m`, { headers: ck })).status, 200);
  assert.equal(door.phones.revoke('all'), 1); assert.equal(door.phones.alive(h), false);
  assert.equal((await fetch(`${base}/m`, { headers: ck })).status, 404);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'phone-sessions.json'), 'utf8')), {});
});

// 교차 검토 P1(12-21): 다른 윈도 계정의 한집이 문을 쓰고 있으면 다시 시도하지 않는다 — 그 집이 꺼진 뒤 문을 잡아 그 집 열쇠를 받지 않게
test('문 자리: 내 옛 프로세스(같은 이름표)일 때만 다시 시도 — 다른 집·모름·확인 중 꺼짐이면 멈춤', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-door2-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data')), tools = createTools(store, () => []);
  const http = require('node:http');
  // 다른 집 문 흉내: /health가 다른 이름표를 냄
  const other = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ ok: true, door: 'hanjip', home: 'bbbbbbbbbbbbbbbb' })); });
  await new Promise(r => other.listen(0, '127.0.0.1', r)); t.after(() => other.close());
  const port = other.address().port;
  const logs = [];
  const door = createDoor({ hallDir: d, store, tools, home: 'aaaaaaaaaaaaaaaa', log: l => logs.push(l), uiFile: path.join(d, 'm.html') });
  t.after(() => door.close());
  door.open(port);
  for (let i = 0; i < 30 && !door.status().otherHouse; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(door.status().otherHouse, true);
  assert.equal(door.status().open, false);
  assert.ok(logs.some(l => /다른 윈도 계정의 한집/.test(l) && /다시 시도 안 함/.test(l)));
  assert.ok(!logs.some(l => /20초마다 다시/.test(l)), '다른 집이면 다시 시도 안 함');
  // 내 /health는 내 이름표를 냄
  await new Promise(r => door.server.listen(0, '127.0.0.1', r));
  const h = await (await fetch(`http://127.0.0.1:${door.server.address().port}/health`)).json();
  assert.equal(h.home, 'aaaaaaaaaaaaaaaa');
  // 모르는 프로그램이면 다시 시도 안 함(교차 검토: 확인 못 하면 멈춤)
  const plain = http.createServer((q, r) => r.end('old'));
  await new Promise(r => plain.listen(0, '127.0.0.1', r)); t.after(() => plain.close());
  const logs2 = [];
  const door2 = createDoor({ hallDir: d, store, tools, home: 'aaaaaaaaaaaaaaaa', log: l => logs2.push(l), uiFile: path.join(d, 'm.html') });
  t.after(() => door2.close());
  door2.open(plain.address().port);
  for (let i = 0; i < 30 && !door2.status().blocked; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(door2.status().blocked, true); assert.equal(door2.status().otherHouse, false);
  assert.ok(!logs2.some(l => /다시$|20초 뒤 다시/.test(l)), '확인 못 하면 다시 시도 안 함');
  // 확인 도중 상대가 꺼지면(응답 없음) 멈춤 — peek이 null을 돌려주는 경우
  const logs3 = [];
  const door3 = createDoor({ hallDir: d, store, tools, home: 'aaaaaaaaaaaaaaaa', log: l => logs3.push(l), uiFile: path.join(d, 'm.html'), peek: async () => null });
  t.after(() => door3.close());
  door3.open(port);
  for (let i = 0; i < 30 && !door3.status().blocked; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(door3.status().blocked, true);
  // 내 옛 프로세스(같은 이름표)면 다시 시도
  const logs4 = [];
  const door4 = createDoor({ hallDir: d, store, tools, home: 'aaaaaaaaaaaaaaaa', log: l => logs4.push(l), uiFile: path.join(d, 'm.html'), peek: async () => ({ door: 'hanjip', home: 'aaaaaaaaaaaaaaaa' }) });
  t.after(() => door4.close());
  door4.open(port);
  for (let i = 0; i < 30 && !logs4.length; i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(logs4.some(l => /20초 뒤 다시/.test(l))); assert.equal(door4.status().blocked, false);
});
