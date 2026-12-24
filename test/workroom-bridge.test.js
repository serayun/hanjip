'use strict';
// 작업실 다리(2.0 카운슬 12-19 세라 P1): 1회용 표, 작업실 도구 다섯만, 끝난 표·모르는 표는 거절, 다리 프로그램은 표를 머리글로만 넘김
const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http'), path = require('node:path'), { spawn } = require('node:child_process');
const { createWorkroomBridge, WR_TOOL_NAMES } = require('../core/workroom/bridge');
const { WR_TOOL_NAMES: CLI_NAMES } = require('../core/workers/cli-agent');

const fakeTools = calls => ({
  list: () => [{ name: 'send_message' }, ...WR_TOOL_NAMES.map(name => ({ name }))],
  call: async (member, name, args) => { calls.push({ member, name, args }); if (args.boom) throw new Error('터짐'); return `ok ${name}`; },
});

test('작업실 다리: 준비 전엔 표 없음, 표마다 멤버 이름, 작업실 도구만 보이고 불림, 끝나면·만료되면 거절', async () => {
  let ready = false, t = 1000; const calls = [];
  const b = createWorkroomBridge({ ready: () => ready, exec: {}, tools: fakeTools(calls), port: () => 5555, root: '/r', now: () => t });
  assert.equal(b.forJob('디아', 60e3), null, '작업실 준비 전엔 표 없음');
  ready = true;
  const j = b.forJob('디아', 60e3);
  assert.match(j.ticket, /^[a-f0-9]{48}$/); assert.equal(j.url, 'http://127.0.0.1:5555/wr-mcp'); assert.equal(j.bridge, path.join('/r', 'pc', 'wr-bridge.cjs'));
  assert.equal(await b.handle('0'.repeat(48), { id: 1, method: 'ping' }), null, '모르는 표');
  assert.equal(await b.handle('x', { id: 1, method: 'ping' }), null);
  const init = await b.handle(j.ticket, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.result.serverInfo.name, 'hanjip-workroom');
  const list = await b.handle(j.ticket, { id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map(x => x.name), WR_TOOL_NAMES, '가족방 도구는 안 보임');
  const no = await b.handle(j.ticket, { id: 3, method: 'tools/call', params: { name: 'send_message', arguments: {} } });
  assert.equal(no.error.code, -32602); assert.equal(calls.length, 0);
  const yes = await b.handle(j.ticket, { id: 4, method: 'tools/call', params: { name: 'workroom_run', arguments: { command: 'ls' } } });
  assert.equal(yes.result.content[0].text, 'ok workroom_run'); assert.deepEqual(calls[0].member, { name: '디아', role: 'bot' });
  const err = await b.handle(j.ticket, { id: 5, method: 'tools/call', params: { name: 'workroom_read', arguments: { boom: 1 } } });
  assert.equal(err.result.isError, true);
  assert.deepEqual(j.used().sort(), ['workroom_read', 'workroom_run'], '이 일에서 쓴 작업실 도구를 기억(12-20)');
  ready = false;
  const paused = await b.handle(j.ticket, { id: 6, method: 'tools/call', params: { name: 'workroom_run', arguments: {} } });
  assert.equal(paused.result.isError, true, '일하는 중 작업실을 멈추면 도구도 멈춤'); assert.equal(calls.length, 2);
  ready = true;
  const note = await b.handle(j.ticket, { method: 'notifications/initialized' });
  assert.equal(note.id, undefined);
  j.done(); assert.equal(await b.handle(j.ticket, { id: 7, method: 'ping' }), null, '일이 끝나면 표를 거둠');
  const k = b.forJob('세라', 60e3); t += 60e3 + 10 * 60e3 + 1;
  assert.equal(await b.handle(k.ticket, { id: 8, method: 'ping' }), null, '만료된 표'); assert.equal(b.size(), 0);
  assert.deepEqual(CLI_NAMES, WR_TOOL_NAMES, '멤버 허용 목록과 다리 도구 이름이 같음');
});

test('다리 프로그램: 표는 머리글로, 알림엔 답 없음, 403이면 오류 답, 이 PC 밖 주소는 거절', async t => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
      const msg = JSON.parse(body); seen.push({ ticket: req.headers['x-hanjip-wr'], msg, path: req.url });
      if (msg.method === 'deny') { res.writeHead(403); return res.end('{}'); }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id ?? null, result: { echo: msg.method } }));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const ticket = 'cd'.repeat(24);
  const run = (env, lines) => new Promise(resolve => {
    const c = spawn(process.execPath, [path.join(__dirname, '..', 'pc', 'wr-bridge.cjs')], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; c.stdout.on('data', d => { out += d; });
    c.on('close', code => resolve({ code, lines: out.split('\n').filter(Boolean).map(l => JSON.parse(l)) }));
    (async () => { for (const l of lines) { c.stdin.write(l + '\n'); await new Promise(r => setTimeout(r, 80)); } c.stdin.end(); })();
  });
  const url = `http://127.0.0.1:${srv.address().port}/wr-mcp`;
  const r = await run({ HANJIP_WR_URL: url, HANJIP_WR_TICKET: ticket }, [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }), JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'deny' }), 'not json']);
  assert.equal(r.code, 0);
  assert.deepEqual(r.lines.map(l => l.id), [1, 2], '알림·깨진 줄엔 답 없음');
  assert.equal(r.lines[0].result.echo, 'initialize'); assert.equal(r.lines[1].error.code, -32000);
  assert.ok(seen.every(s => s.ticket === ticket && s.path === '/wr-mcp'));
  const far = await run({ HANJIP_WR_URL: 'http://example.com/wr-mcp', HANJIP_WR_TICKET: ticket }, []);
  assert.equal(far.code, 2, '이 PC 밖 주소로는 안 감');
  const badT = await run({ HANJIP_WR_URL: url, HANJIP_WR_TICKET: 'short' }, []);
  assert.equal(badT.code, 2);
});

test('다리: 웹투게더를 켠 집이면 작업실이 없어도 그 도구만 열리고, 끄면 바로 닫힌다(12-22)', async () => {
  let on = false; const calls = [], hand = { on: () => on, TOOLS: [{ name: 'browser_open', inputSchema: {} }], call: async (m, n, a) => { calls.push([m.name, n, a.url]); return '열었어'; } };
  const b = createWorkroomBridge({ ready: () => false, hand, root: '/r' }); assert.equal(b.forJob('디아', 60e3), null, '꺼져 있으면 표 없음');
  on = true; const j = b.forJob('디아', 60e3); assert.deepEqual([j.names, j.room, j.hand], [['browser_open'], false, true]);
  const ask = (method, params) => b.handle(j.ticket, { jsonrpc: '2.0', id: 1, method, params });
  assert.deepEqual((await ask('tools/list')).result.tools.map(t => t.name), ['browser_open']);
  assert.equal((await ask('tools/call', { name: 'browser_open', arguments: { url: 'https://a.example' } })).result.content[0].text, '열었어'); assert.deepEqual(calls, [['디아', 'browser_open', 'https://a.example']]);
  assert.ok((await ask('tools/call', { name: 'send_message', arguments: {} })).error, '가족방 도구는 여전히 닫힘'); assert.equal((await ask('tools/call', { name: 'workroom_run', arguments: {} })).result.isError, true);
  assert.deepEqual(j.used(), [], '웹 일은 작업실에서 한 일로 안 침'); on = false; assert.equal((await ask('tools/call', { name: 'browser_open', arguments: {} })).result.isError, true); j.done(); assert.equal(await ask('tools/list'), null);
});
