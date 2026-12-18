'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { loadProviders, resolveProvider, checkProvider } = require('../core/providers/registry');
const { createKeyStore } = require('../core/keys');
const { runChatLoop } = require('../core/providers/chat-loop');
const { main } = require('../pc/hanjip_keys.cjs');

const tmp = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'c1-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return d; };
const write = (dir, data) => { const f = path.join(dir, 'p.json'); fs.writeFileSync(f, JSON.stringify(data)); return f; };

test('shipped registry loads: https only, one host each, no secrets in the file', () => {
  const list = loadProviders();
  assert.ok(list.length >= 1 && list.some(p => p.name === 'venice'));
  for (const p of list) { assert.match(p.baseUrl, /^https:\/\//); assert.equal(new URL(p.baseUrl).hostname, p.host); }
  const raw = fs.readFileSync(path.join(__dirname, '..', 'config', 'providers.json'), 'utf8');
  assert.doesNotMatch(raw, /"(key|apiKey|token|secret)"\s*:/i);
});

test('registry refuses http, IPs, ports, credentials, query, odd names and duplicates — whole file', t => {
  const dir = tmp(t);
  const bad = ['http://api.example.com/v1', 'https://127.0.0.1/v1', 'https://[::1]/v1', 'https://api.example.com:8443/v1',
    'https://u:p@api.example.com/v1', 'https://api.example.com/v1?x=1', 'https://api.example.com/v1#f', 'https://localhost/v1', 'ftp://a.b/'];
  for (const baseUrl of bad) {
    assert.equal(checkProvider({ name: 'x1', baseUrl }), null, baseUrl);
    assert.throws(() => loadProviders(write(dir, { providers: [{ name: 'ok', baseUrl: 'https://a.example.com/v1' }, { name: 'x1', baseUrl }] })), { code: 'PROVIDER_REGISTRY' });
  }
  for (const name of ['', 'A', '../x', 'x', 'a b', 'a'.repeat(40)]) assert.equal(checkProvider({ name, baseUrl: 'https://a.example.com' }), null, name);
  assert.throws(() => loadProviders(write(dir, { providers: [{ name: 'ok', baseUrl: 'https://a.example.com' }, { name: 'ok', baseUrl: 'https://b.example.com' }] })), { code: 'PROVIDER_REGISTRY' });
  assert.throws(() => loadProviders(path.join(dir, 'missing.json')), { code: 'PROVIDER_REGISTRY' });
  const r = resolveProvider(loadProviders(), 'venice');
  assert.deepEqual({ ...r }, { name: 'venice', provider: 'venice', baseUrl: 'https://api.venice.ai/api/v1' });
  assert.throws(() => resolveProvider(loadProviders(), 'nope'), { code: 'PROVIDER_UNKNOWN' });
});

const https = require('node:https');
let keyReads = 0;
const base = { model: 'm', executeTool: async () => ({}), readKey: () => { keyReads++; return 'k'.repeat(24); }, maxCost: 1,
  tokenPriceCeiling: 0.0001, prompt: 'hi', limits: { milliseconds: 3000, retries: 0 } };
const venice = { provider: 'venice', baseUrl: 'https://api.venice.ai/api/v1' };

test('chat-loop gate: real mode is bound to the shipped registry; caller cannot widen it; key never read on refusal', async () => {
  keyReads = 0;
  const cases = [
    { ...venice, baseUrl: 'http://api.venice.ai/api/v1' },                       // http
    { ...venice, baseUrl: 'https://evil.example.com/api/v1' },                  // other host
    { ...venice, baseUrl: 'https://api.venice.ai/other/v1' },                   // other path on the right host
    { ...venice, baseUrl: 'https://api.venice.ai:444/api/v1' },                 // port
    { provider: 'nope', baseUrl: 'https://api.venice.ai/api/v1' },              // unknown provider
    { baseUrl: 'https://api.venice.ai/api/v1' },                                // no provider
    { ...venice, baseUrl: 'https://localhost/v1', allowHosts: ['localhost'] },  // old-style allowHosts is ignored
    { provider: 'venice', baseUrl: 'https://127.0.0.1/v1', allowHosts: ['127.0.0.1'] },
    { baseUrl: 'http://127.0.0.1:9/v1' },                                       // local http without synthetic
    { ...venice, synthetic: true },                                             // synthetic must be local
    { ...venice, providers: [{ name: 'venice', baseUrl: 'https://evil.example.com', host: 'evil.example.com' }], baseUrl: 'https://evil.example.com' },
  ];
  for (const c of cases) await assert.rejects(runChatLoop({ ...base, ...c }), { code: 'PROVIDER_CONFIG' }, JSON.stringify(c));
  assert.equal(keyReads, 0, 'refused before the key reader ever ran');
});

test('chat-loop real mode sends https to the registry host only (https.request stubbed, no network)', async t => {
  const original = https.request; let seen;
  https.request = (url, opts, cb) => { seen = { host: url.hostname, protocol: url.protocol, auth: !!opts.headers.authorization };
    const { EventEmitter } = require('node:events'); const req = new EventEmitter();
    req.end = () => process.nextTick(() => req.emit('error', Object.assign(new Error('x'), { code: 'ECONNREFUSED' })));
    req.destroy = () => {}; return req; };
  t.after(() => { https.request = original; });
  keyReads = 0;
  await assert.rejects(runChatLoop({ ...base, ...venice, baseUrl: 'https://api.venice.ai/api/v1/' }), { code: 'PROVIDER_NETWORK' });
  assert.deepEqual(seen, { host: 'api.venice.ai', protocol: 'https:', auth: true });
  assert.equal(keyReads, 1);
});

test('key store: DPAPI only on Windows, validated names, decrypt output checked, nothing echoed', t => {
  const dir = tmp(t), calls = [];
  const run = (exe, args) => { calls.push([exe, args]); return '  sk-test-0123456789abcdef  \r\n'; };
  const store = createKeyStore({ dir, platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, run });
  assert.throws(() => store.read('venice'), { code: 'KEY_MISSING' });
  fs.writeFileSync(store.file('venice'), 'blob');
  assert.equal(store.read('venice'), 'sk-test-0123456789abcdef');
  assert.match(calls[0][0], /powershell\.exe$/);
  assert.ok(calls[0][1].at(-1).includes("'" + path.join(dir, 'venice.dpapi') + "'"));
  assert.equal(typeof store.reader('venice'), 'function');
  for (const name of ['../x', 'Venice', 'a b', '', 'x']) assert.throws(() => store.file(name), { code: 'KEY_NAME' });
  assert.throws(() => store.has('../evil'), { code: 'KEY_NAME' });
  const linux = createKeyStore({ dir, platform: 'linux', run });
  assert.throws(() => linux.read('venice'), { code: 'KEY_PLATFORM' });
  for (const out of ['short', 'has space inside the key value', 'x'.repeat(300)]) {
    const s = createKeyStore({ dir, platform: 'win32', env: {}, run: () => out });
    assert.throws(() => s.read('venice'), { code: 'KEY_BAD' });
  }
  const broken = createKeyStore({ dir, platform: 'win32', env: {}, run: () => { throw new Error('ps said: secret-ish detail'); } });
  assert.throws(() => broken.read('venice'), e => e.code === 'KEY_DECRYPT' && !e.message.includes('secret'));
  const [exe, args] = store.setCommand('venice', "붙여 넣기 '확인'\n");
  assert.match(exe, /powershell\.exe$/);
  assert.match(args.at(-1), /Read-Host '붙여 넣기 ''확인'' ' -AsSecureString/);
  assert.match(args.at(-1), /ConvertFrom-SecureString \$s \| Set-Content -LiteralPath '.*venice\.dpapi'/);
  assert.equal(store.remove('venice'), true);
  assert.equal(store.has('venice'), false);
  assert.equal(store.remove('venice'), false, 'missing = false');
  fs.writeFileSync(store.file('venice'), 'blob');
  const locked = createKeyStore({ dir, platform: 'win32', env: {}, run,
    io: { ...fs, unlinkSync: () => { throw Object.assign(new Error('EACCES: secret path'), { code: 'EACCES' }); } } });
  assert.throws(() => locked.remove('venice'), e => e.code === 'KEY_REMOVE' && !e.message.includes('secret'));
  assert.equal(store.has('venice'), true, 'still there');
  fs.unlinkSync(store.file('venice'));
});

test('key tool: status, set and remove flows with fake console; key value never handled by Node', async t => {
  const dir = tmp(t), lines = [];
  const store = createKeyStore({ dir, platform: 'win32', env: {}, run: () => '' });
  const providers = loadProviders();
  const opts = (answers, extra = {}) => ({ out: l => lines.push(l), store, providers, ask: async () => answers.shift(), ...extra });
  assert.equal(await main(['status'], opts([])), 0);
  assert.ok(lines.some(l => /Venice: 키 없음/.test(l)));
  let spawned;
  const spawn = (exe, args) => { spawned = args; fs.writeFileSync(store.file('venice'), 'blob'); return { status: 0 }; };
  const i = providers.findIndex(p => p.name === 'venice') + 1;
  assert.equal(await main(['set'], opts([String(i)], { spawn })), 0);
  assert.ok(spawned.at(-1).includes('-AsSecureString'));
  assert.ok(lines.some(l => /Venice 키를 저장했어요/.test(l)));
  assert.equal(await main(['set'], opts(['99'], { spawn })), 1, 'bad number cancels');
  assert.equal(await main(['set'], opts([String(i)], { spawn: () => ({ status: 3 }) })), 1, 'PowerShell refusal reported');
  assert.equal(await main(['remove'], opts([String(i), 'n'])), 1, 'remove needs y');
  assert.equal(store.has('venice'), true);
  const locked = { ...store, remove: () => { throw Object.assign(new Error(), { code: 'KEY_REMOVE' }); } };
  assert.equal(await main(['remove'], { ...opts([String(i), 'y']), store: locked }), 1, 'locked file → failure, not "no key"');
  assert.ok(lines.some(l => /Venice 키를 지우지 못했어요/.test(l)));
  assert.equal(await main(['remove'], opts([String(i), 'y'])), 0);
  assert.equal(store.has('venice'), false);
  assert.equal(await main(['nope'], opts([])), 2);
});
