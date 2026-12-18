'use strict';
// 1.8 MCP 두 시대("공개 전에 바로"): 옛 initialize 그대로, 새 판(2026-07-28)은 요청마다 _meta·server/discover·resultType,
// 판 다르면 -32022, 머리말 어긋나면 -32020, 결정 질문은 켜 둔 멤버만 앱 창 선택지(위조·다른 멤버·두 번 쓰기 거절).
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createDoor } = require('../door');
const { createStore } = require('../hall/store');
const { createTools } = require('../hall/tools');
const { createGates } = require('../core/gates');

const K = c => c.repeat(64);
const MEMBERS = [{ id: 'o', name: '방장', role: 'owner', key: K('a') }, { id: 'd', name: '디아', role: 'bot', key: K('b') }, { id: 's', name: '세라', role: 'bot', key: K('c') }];
const V = '2026-07-28';

async function setup(t, { appDecide = () => true } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-door-m-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const store = createStore(path.join(d, 'data'));
  const members = () => MEMBERS.map(({ key, ...m }) => m);
  const gates = createGates({ file: path.join(d, 'gates.json') });
  const tools = createTools(store, members, { decisions: gates });
  const said = [];
  const decisions = { list: o => gates.list(o), decide: async (id, o) => { const g = gates.decide(id, o); said.push(`@${g.by} 결정 #${g.id}: ${g.decided.choice}`); return g; } };
  const door = createDoor({ hallDir: d, store, tools, decisions, appDecide });
  await new Promise(r => door.server.listen(0, '127.0.0.1', r)); t.after(() => door.server.close());
  return { base: `http://127.0.0.1:${door.server.address().port}`, gates, said };
}
const meta = (caps = {}) => ({ 'io.modelcontextprotocol/protocolVersion': V, 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': caps });
const post = async (base, key, body, headers = {}) => { const r = await fetch(`${base}/mcp/${key}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json() }; };
const call = (base, key, id, params, caps) => post(base, key, { jsonrpc: '2.0', id, method: 'tools/call', params: { ...params, _meta: meta(caps) } }, { 'MCP-Protocol-Version': V, 'Mcp-Method': 'tools/call', 'Mcp-Name': params.name });

test('옛 앱: initialize 악수·결과에 resultType 없음, server/discover는 모름', async t => {
  const { base } = await setup(t);
  let { j } = await post(base, K('b'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(j.result.protocolVersion, '2025-06-18'); assert.equal(j.result.resultType, undefined); assert.match(j.result.instructions, /check_in부터/);
  ({ j } = await post(base, K('b'), { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }));
  assert.equal(j.result.protocolVersion, '2025-06-18');
  ({ j } = await post(base, K('b'), { jsonrpc: '2.0', id: 3, method: 'server/discover' }));
  assert.equal(j.error.code, -32601);
});

test('새 앱: server/discover·tools/list에 resultType complete, 판·머리말 검사, 모르는 방법 404', async t => {
  const { base } = await setup(t);
  let { status, j } = await post(base, K('b'), { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta() } }, { 'MCP-Protocol-Version': V, 'Mcp-Method': 'server/discover' });
  assert.equal(status, 200); assert.equal(j.result.resultType, 'complete'); assert.equal(j.result.supportedVersions[0], V);
  assert.equal(j.result._meta['io.modelcontextprotocol/serverInfo'].name, 'hanjip');
  ({ j } = await post(base, K('b'), { jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: meta() } }));
  assert.equal(j.result.resultType, 'complete'); assert.ok(j.result.tools.some(x => x.name === 'ask_owner_decision'));
  ({ status, j } = await post(base, K('b'), { jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta: { ...meta(), 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } }));
  assert.equal(status, 400); assert.equal(j.error.code, -32022); assert.ok(j.error.data.supported.includes(V)); assert.equal(j.error.data.requested, '2099-01-01');
  ({ status, j } = await post(base, K('b'), { jsonrpc: '2.0', id: 4, method: 'tools/list', params: { _meta: meta() } }, { 'MCP-Protocol-Version': '2025-06-18' }));
  assert.equal(status, 400); assert.equal(j.error.code, -32020);
  ({ status, j } = await post(base, K('b'), { jsonrpc: '2.0', id: 5, method: 'tools/list', params: { _meta: meta() } }, { 'Mcp-Method': 'tools/call' }));
  assert.equal(status, 400); assert.equal(j.error.code, -32020);
  ({ status, j } = await post(base, K('b'), { jsonrpc: '2.0', id: 6, method: 'nope/what', params: { _meta: meta() } }));
  assert.equal(status, 404); assert.equal(j.error.code, -32601);
  ({ j } = await call(base, K('b'), 7, { name: 'send_message', arguments: { text: '새 판 인사' } }));
  assert.equal(j.result.resultType, 'complete'); assert.match(j.result.content[0].text, /^보냄: #1/);
});

const ASK = { name: 'ask_owner_decision', arguments: { question: '제목을 뭘로 할까?', options: ['가', '나'], detail: '썸네일용' } };
const EL = { elicitation: { form: {} } };

test('결정 질문: 앱 창 선택지 → 고르면 결정 기록·가족방 글, 같은 상태 두 번은 거절', async t => {
  const { base, gates, said } = await setup(t);
  let { j } = await call(base, K('b'), 1, ASK, EL);
  assert.equal(j.result.resultType, 'input_required', JSON.stringify(j));
  const ir = j.result.inputRequests.decision;
  assert.equal(ir.method, 'elicitation/create'); assert.equal(ir.params.mode, 'form');
  assert.deepEqual(ir.params.requestedSchema.properties.choice.enum, ['가', '나']); assert.match(ir.params.message, /제목을 뭘로 할까\?[\s\S]*썸네일용/);
  const state = j.result.requestState;
  assert.equal(gates.list().length, 1, '관문은 먼저 열림(앱 창을 닫아도 한집 화면에 남음)');
  // 다른 멤버가 상태를 가져다 쓰면 거절
  ({ j } = await call(base, K('c'), 2, { ...ASK, requestState: state, inputResponses: { decision: { action: 'accept', content: { choice: '가' } } } }, EL));
  assert.equal(j.result.isError, true); assert.equal(gates.list().length, 1);
  // 선택지에 없는 답 거절
  ({ j } = await call(base, K('b'), 3, { ...ASK, requestState: state, inputResponses: { decision: { action: 'accept', content: { choice: '다' } } } }, EL));
  assert.equal(j.result.isError, true); assert.equal(gates.list().length, 1);
  ({ j } = await call(base, K('b'), 4, { ...ASK, requestState: state, inputResponses: { decision: { action: 'accept', content: { choice: '나' } } } }, EL));
  assert.equal(j.result.resultType, 'complete'); assert.match(j.result.content[0].text, /결정 #1: 나/);
  assert.equal(gates.list().length, 0); assert.deepEqual(said, ['@디아 결정 #1: 나']);
  ({ j } = await call(base, K('b'), 5, { ...ASK, requestState: state, inputResponses: { decision: { action: 'accept', content: { choice: '가' } } } }, EL));
  assert.equal(j.result.isError, true); assert.match(j.result.content[0].text, /이미 정해졌어/);
  assert.equal(gates.list({ all: true })[0].decided.choice, '나');
});

test('결정 질문: 위조 상태·거절(decline)·기능 꺼짐·elicitation 없는 앱은 옛 길', async t => {
  const { base, gates } = await setup(t, { appDecide: m => m.name === '세라' });
  // 디아는 꺼짐 → 평소처럼 글만
  let { j } = await call(base, K('b'), 1, ASK, EL);
  assert.equal(j.result.resultType, 'complete'); assert.match(j.result.content[0].text, /결정 관문 #1 올림/);
  // elicitation 안 밝힌 앱 → 옛 길
  ({ j } = await call(base, K('c'), 2, ASK, {}));
  assert.equal(j.result.resultType, 'complete'); assert.match(j.result.content[0].text, /결정 관문 #2 올림/);
  ({ j } = await call(base, K('c'), 3, ASK, EL));
  const state = j.result.requestState;
  const [body, mac] = state.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), g: 1 })).toString('base64url') + '.' + mac;
  ({ j } = await call(base, K('c'), 4, { ...ASK, requestState: forged, inputResponses: { decision: { action: 'accept', content: { choice: '가' } } } }, EL));
  assert.equal(j.result.isError, true);
  ({ j } = await call(base, K('c'), 5, { ...ASK, requestState: 'x.y', inputResponses: { decision: { action: 'accept', content: { choice: '가' } } } }, EL));
  assert.equal(j.result.isError, true);
  ({ j } = await call(base, K('c'), 6, { ...ASK, requestState: state, inputResponses: { decision: { action: 'decline' } } }, EL));
  assert.notEqual(j.result.isError, true); assert.match(j.result.content[0].text, /열린 채로 남음/);
  assert.equal(gates.list().length, 3, '아무것도 정해지지 않음');
});

// 1.9 연결된 폰 목록·끊기(Orca에서 배움): 만료 안 된 것만, 해시 앞 12자로 하나씩 또는 모두
test('연결된 폰: 목록은 만료 안 된 것만, 하나 끊기·모두 끊기', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-phones-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'members.json'), JSON.stringify({ members: MEMBERS }));
  const now = Date.now();
  fs.writeFileSync(path.join(d, 'phone-sessions.json'), JSON.stringify({
    ['a'.repeat(64)]: { owner: 'o', exp: now + 1e6, made: new Date(now).toISOString(), how: 'pair', device: 'Android · Chrome' },
    ['b'.repeat(64)]: { owner: 'o', exp: now + 1e6, made: new Date(now).toISOString(), how: 'pair' },
    ['c'.repeat(64)]: { owner: 'o', exp: now - 1, made: new Date(now).toISOString(), how: 'pair', device: 'old' } }));
  const store = createStore(path.join(d, 'data'));
  const door = createDoor({ hallDir: d, store, tools: createTools(store, () => MEMBERS) });
  const list = door.phones.list();
  assert.deepEqual(list.map(p => p.id).sort(), ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']);
  assert.equal(list.find(p => p.id === 'aaaaaaaaaaaa').device, 'Android · Chrome'); assert.equal(list.find(p => p.id === 'bbbbbbbbbbbb').device, '?');
  assert.equal(door.phones.revoke('zz'), 0, '이상한 번호는 아무것도 안 끊음');
  assert.equal(door.phones.revoke('aaaaaaaaaaaa'), 1); assert.deepEqual(door.phones.list().map(p => p.id), ['bbbbbbbbbbbb']);
  assert.ok(door.phones.revoke('all') >= 1); assert.deepEqual(door.phones.list(), []);
});
