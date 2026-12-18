'use strict';
// 1.7 이 PC 앱에 바로 연결: .mcpb 묶음·다리 프로그램·앱별 한 줄
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const { mcpb, snippets, localUrl, crc32 } = require('../core/app-connect');

test('crc32·주소', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xCBF43926);
  assert.equal(localUrl(8730, 'a'.repeat(64)), 'http://127.0.0.1:8730/mcp/' + 'a'.repeat(64));
});

test('.mcpb는 열리는 ZIP이고 manifest에 다리·주소가 있음', t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-mcpb-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const url = localUrl(8730, 'b'.repeat(64));
  const p = mcpb({ name: '제이미', url, version: '1.7.0' });
  assert.match(p.file, /^hanjip-[a-z0-9]+\.mcpb$/);
  fs.writeFileSync(path.join(d, 'x.zip'), p.data);
  let unzip = true; try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); } catch { unzip = false; }
  if (unzip) {
    execFileSync('unzip', ['-q', 'x.zip', '-d', 'out'], { cwd: d });
    const man = JSON.parse(fs.readFileSync(path.join(d, 'out', 'manifest.json'), 'utf8'));
    assert.equal(man.server.mcp_config.env.HANJIP_URL, url);
    assert.equal(man.server.entry_point, 'server/index.js');
    assert.ok(fs.existsSync(path.join(d, 'out', 'server', 'index.js')));
  }
});

test('다리 프로그램: stdio 한 줄 → 한집 문 POST → 답 한 줄, 알림엔 답 없음, 한집이 꺼져 있으면 오류 답', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-br-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const got = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { got.push({ path: req.url, body: JSON.parse(b) }); const m = JSON.parse(b);
    if (m.id === undefined) { res.writeHead(202); return res.end(); } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { ok: m.method } })); }); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.address().port}/mcp/${'c'.repeat(64)}`;
  const { BRIDGE } = require('../core/app-connect'); fs.writeFileSync(path.join(d, 'index.js'), BRIDGE);
  // 답이 want줄 모일 때까지 기다림(최대 8초). 예전엔 0.7초 고정이라, 바쁜 윈도(시험 4개 동시)에선 꺼진 포트 연결 실패가 늦게 와서 혼자 걸렸다(12-16)
  const run = (u, lines, want) => new Promise(resolve => {
    const ch = spawn(process.execPath, [path.join(d, 'index.js')], { env: { ...process.env, HANJIP_URL: u } }); let out = '';
    const parse = () => out.trim().split('\n').filter(Boolean).map(x => JSON.parse(x));
    const done = () => { clearTimeout(tm); ch.kill(); resolve(parse()); };
    const tm = setTimeout(done, 8000);
    ch.stdout.on('data', c => { out += c; if (out.split('\n').filter(Boolean).length >= want) setTimeout(done, 100); }); for (const l of lines) ch.stdin.write(l + '\n');
  });
  const outs = await run(url, ['{"jsonrpc":"2.0","id":1,"method":"initialize"}', '{"jsonrpc":"2.0","method":"notifications/initialized"}', '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'], 2);
  assert.deepEqual(outs.map(o => o.id).sort(), [1, 2]);
  assert.equal(got[0].path, '/mcp/' + 'c'.repeat(64));
  const dead = await run('http://127.0.0.1:9/mcp/x', ['{"jsonrpc":"2.0","id":5,"method":"ping"}'], 1);
  assert.equal(dead[0].id, 5); assert.match(dead[0].error.message, /한집/);
});

test('앱별 한 줄: 주소가 들어가고 VS Code·Cursor 링크 모양', () => {
  const url = localUrl(8730, 'd'.repeat(64));
  const s = snippets({ name: 'Claude', url });
  assert.equal(s.claudeCode, `claude mcp add --transport http hanjip-claude "${url}"`);
  assert.ok(s.vscode.startsWith('vscode:mcp/install?')); assert.equal(JSON.parse(decodeURIComponent(s.vscode.split('?')[1])).url, url);
  assert.equal(JSON.parse(Buffer.from(new URL(s.cursor.replace('cursor://', 'https://')).searchParams.get('config'), 'base64').toString()).url, url);
  assert.match(s.codex, /^\[mcp_servers\.hanjip_claude\]\nurl = "http:\/\/127\.0\.0\.1:8730\/mcp\/d+"$/);
});
