'use strict';
// 한집 아이기스 0.38.3: 구독 멤버(회사 CLI)로 찾기·뒤집기. 읽기 전용 실행 옵션, 비밀 가린 사본, 다른 서비스 열쇠 안 넘김, 등급은 그대로.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { createCliRun, readOnlyArgs, GEMINI_RO_POLICY } = require('../plugins/aegis/cli-run');
const { createAegis } = require('../plugins/aegis/aegis');

// 가짜 열쇠는 늘 진짜와 같은 길이로(30바이트면 100번에 4번쯤 36자가 안 돼 '열쇠 아님'으로 보여 시험이 혼자 걸렸다, 12-15 윈도 CI)
const realish = prefix => prefix + crypto.randomBytes(48).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 36);
const GH = realish(['gh', 'p_'].join(''));
const EXE = process.platform === 'win32' ? 'C:\\x\\claude.exe' : '/usr/bin/claude';

function fakeSpawn(reply) {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    const c = new EventEmitter(); let input = '';
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    c.stdin = { on() {}, end(s) { input = String(s); setImmediate(() => { const out = reply({ cmd, args, opts, input }); c.stdout.emit('data', out); c.emit('close', 0); }); } };
    c.kill = () => {}; c.pid = undefined;
    calls.push({ cmd, args, opts, get input() { return input; } });
    return c;
  };
  return { spawn, calls };
}

test('읽기 전용 실행 옵션: Claude는 허용 목록 없이 쓰기·셸·웹 금지, Codex는 read-only, Gemini는 쓰기 도구까지 정책 거절', () => {
  const c = readOnlyArgs('claude-code', {});
  assert.ok(!c.includes('--allowedTools') && !c.includes('acceptEdits') && !c.includes('--add-dir'));
  const deny = c[c.indexOf('--disallowedTools') + 1].split(',');
  for (const t of ['Bash', 'Write', 'Edit', 'WebFetch', 'WebSearch']) assert.ok(deny.includes(t), t);
  const x = readOnlyArgs('codex', { cwd: '/ro', lastFile: '/tmp/l' });
  assert.equal(x[x.indexOf('-s') + 1], 'read-only'); assert.ok(!x.includes('workspace-write') && !x.includes('--add-dir'));
  const g = readOnlyArgs('gemini-cli', { policyFile: '/tmp/p' });
  assert.equal(g[g.indexOf('--approval-mode') + 1], 'default');
  for (const t of ['run_shell_command', 'web_fetch', 'write_file', 'replace']) assert.match(GEMINI_RO_POLICY, new RegExp(`toolName = "${t}"\\ndecision = "deny"`));
  assert.throws(() => readOnlyArgs('agy', {}), { code: 'AEGIS_CLI_KIND' });
});

test('실행: 사본 폴더에서, 요청은 표준 입력, 다른 서비스 열쇠는 안 넘김, 답 꺼냄', async t => {
  const { spawn, calls } = fakeSpawn(() => JSON.stringify({ result: '{"findings":[]}', is_error: false }));
  const run = createCliRun({ kind: 'claude-code', exe: EXE, spawn, env: { PATH: '/bin', GITHUB_TOKEN: 'secret-value-here', ANTHROPIC_MODEL: 'own', ANTHROPIC_API_KEY: 'synthetic-value-x', anthropic_auth_token: 'synthetic-y' } });
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ro-')); t.after(() => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const r = await run({ cwd, prompt: 'look' });
  assert.equal(r.text, '{"findings":[]}');
  assert.equal(calls[0].opts.cwd, cwd); assert.equal(calls[0].opts.shell, false); assert.equal(calls[0].input, 'look');
  assert.equal(calls[0].opts.env.GITHUB_TOKEN, undefined); assert.equal(calls[0].opts.env.ANTHROPIC_MODEL, 'own');
  // 0.38.4: 구독 실행엔 그 회사 API 키·토큰 변수가 없어야 함(있으면 구독 대신 API 요금)
  assert.equal(calls[0].opts.env.ANTHROPIC_API_KEY, undefined); assert.equal(calls[0].opts.env.anthropic_auth_token, undefined);
  const bad = createCliRun({ kind: 'claude-code', exe: EXE, spawn: fakeSpawn(() => JSON.stringify({ result: 'x', is_error: true })).spawn });
  await assert.rejects(bad({ cwd, prompt: 'p' }), { code: 'AEGIS_CLI_FAILED' });
  assert.throws(() => createCliRun({ kind: 'agy', exe: EXE }), { code: 'AEGIS_CLI_CONFIG' });
  assert.throws(() => createCliRun({ kind: 'codex', exe: 'codex' }), { code: 'AEGIS_CLI_CONFIG' });
});

test('전체 흐름(구독 멤버 두 회사): 비밀 가린 사본만 읽고, 다른 회사 반증 실패 = 확인됨, 비용 0, 사본 지움', async t => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-src-')), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-data-'));
  t.after(() => { fs.rmSync(src, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  fs.writeFileSync(path.join(src, 'server.js'), [
    "const { exec } = require('node:child_process');",
    "require('http').createServer((req, res) => {",
    "  const name = new URL(req.url, 'http://x').searchParams.get('name');",
    "  exec('convert ' + name + ' out.png');",
    '}).listen(8080);'].join('\n'));
  fs.writeFileSync(path.join(src, 'config.js'), `module.exports = { token: '${GH}' };\n`);
  const seen = [];
  const finding = { title: '명령 주입', severity: 'high', cwe: 'CWE-78', attacker: 'remote', impact: 'x', fix: 'execFile',
    steps: [{ file: 'server.js', line: 3, quote: "searchParams.get('name')", why: 'input' }, { file: 'server.js', line: 4, quote: "exec('convert ' + name", why: 'sink' }] };
  const cliRun = role => async ({ cwd, prompt }) => {
    seen.push({ role, cwd, prompt, files: fs.readdirSync(cwd), config: fs.readFileSync(path.join(cwd, 'config.js'), 'utf8') });
    return { text: /DISPROVE/.test(prompt) ? '{"verdict":"stands","reason":"no guard","guard":null}' : JSON.stringify({ threat_model: { assets: ['a'] }, findings: [finding] }) };
  };
  const ag = createAegis({ dir, lang: () => 'ko', members: () => [
    { name: '디아', label: '디아 · Claude Code', provider: 'anthropic', plan: true, cliRun: cliRun('hunt') },
    { name: '세라', label: '세라 · Codex', provider: 'openai', plan: true, cliRun: cliRun('review') }] });
  const s = ag.start({ folder: src, name: 'demo', hunter: '디아', skeptic: '세라' });
  for (let i = 0; i < 100 && ag.busy(); i++) await new Promise(r => setTimeout(r, 20));
  const full = ag.get(s.id);
  assert.equal(full.status, 'done', JSON.stringify(full.error));
  assert.equal(full.findings.find(f => f.title === '명령 주입').grade, 'confirmed');
  assert.equal(full.cost, 0);
  assert.equal(seen.length, 2);
  for (const x of seen) {
    assert.ok(!x.config.includes(GH) && /<REDACTED_\d+>/.test(x.config), '사본의 열쇠는 가려짐');
    assert.ok(x.cwd.startsWith(dir) && x.cwd !== src, '원본이 아니라 사본');
    assert.match(x.prompt, /read-only copy/);
  }
  assert.ok(!fs.existsSync(path.join(dir, s.id, 'ro')) && !fs.existsSync(path.join(dir, s.id, 'snap')), '점검 뒤 사본 지움');
});

test('0.38.4 구독 실행 환경: 회사별 API 키 변수 빼기(Codex·Gemini도)', () => {
  const { planEnv } = require('../plugins/aegis/cli-run');
  const { KINDS } = require('../core/workers/cli-agent');
  const env = { PATH: '/bin', OPENAI_API_KEY: 'a', CODEX_API_KEY: 'b', GEMINI_API_KEY: 'c', GOOGLE_API_KEY: 'd', CODEX_HOME: 'keep' };
  const x = planEnv(env, KINDS.codex, 'codex');
  assert.equal(x.OPENAI_API_KEY, undefined); assert.equal(x.CODEX_API_KEY, undefined); assert.equal(x.CODEX_HOME, 'keep');
  const g = planEnv(env, KINDS['gemini-cli'], 'gemini-cli');
  assert.equal(g.GEMINI_API_KEY, undefined); assert.equal(g.GOOGLE_API_KEY, undefined);
});
