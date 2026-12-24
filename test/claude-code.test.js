'use strict';
const rmRetry = require('./rm-retry');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createClaudeCodeWorker, ALLOWED, DENIED } = require('../core/workers/claude-code');
const { createGitEvidence } = require('../core/workers/git-evidence');

const FAKE = path.join(__dirname, 'fake-claude.js');
function setup(t, text) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-')));
  t.after(() => rmRetry(dir));
  const folder = path.join(dir, 'job-7');
  const run = createClaudeCodeWorker({ exe: FAKE, evidence: createGitEvidence(), readMessage: id => id === 7 ? { from: '방장', text } : null });
  return { folder, run };
}

test('진짜 디아 runs in the job folder, all tools, never skips permissions; evidence from host Git', async t => {
  const s = setup(t, 'hello.txt에 안녕 윤아 써 줘');
  const out = await s.run({ messageId: 7, folder: s.folder, signal: new AbortController().signal });
  assert.equal(out.summary, 'hello.txt 만들었어');
  assert.deepEqual(out.evidence.changedFiles.sort(), ['args.json', 'hello.txt']);
  assert.match(out.evidence.startSha, /^[0-9a-f]{40}$/); assert.match(out.evidence.endSha, /^[0-9a-f]{40}$/);
  assert.notEqual(out.evidence.startSha, out.evidence.endSha);
  assert.equal(out.evidence.review, false);
  assert.equal(out.evidence.costUsd, 0.01);
  const args = JSON.parse(fs.readFileSync(path.join(s.folder, 'args.json'), 'utf8'));
  assert.deepEqual(args.slice(0, 6), ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits']);
  assert.equal(args[args.indexOf('--allowedTools') + 1], ALLOWED.join(','));
  assert.equal(DENIED.length, 0); assert.ok(!args.includes('--disallowedTools'), '"다 풀어"');
  assert.ok(!args.some(a => /dangerously|skip-permissions|bypass/i.test(a)));
  assert.ok(!args.includes('hello.txt에 안녕 윤아 써 줘'), 'prompt goes through stdin, not argv');
  assert.match(fs.readFileSync(path.join(s.folder, 'CLAUDE.md'), 'utf8'), /너는 디아\(Claude\)/);
});

test('error result, non-JSON output → needs review; refused message → WORKER_MESSAGE', async t => {
  for (const [text, review] of [['실패해 봐', true], ['이상한 출력 내 봐', true]]) {
    const s = setup(t, text);
    const out = await s.run({ messageId: 7, folder: s.folder, signal: new AbortController().signal });
    assert.equal(out.evidence.review, review, text);
  }
  const s = setup(t, 'x');
  await assert.rejects(s.run({ messageId: 8, folder: s.folder }), { code: 'WORKER_MESSAGE' });
});

test('abort (stop/timeout) kills the CLI and reports cancelled', async t => {
  const s = setup(t, '잠깐 멈춰');
  const ac = new AbortController();
  const p = s.run({ messageId: 7, folder: s.folder, signal: ac.signal });
  setTimeout(() => ac.abort('stop'), 300);
  const started = Date.now();
  await assert.rejects(p, { code: 'PROVIDER_CANCELLED' });
  assert.ok(Date.now() - started < 5000);
});

test('config: absolute exe required; a relative or .cmd path is refused on Windows', () => {
  const evidence = createGitEvidence();
  assert.throws(() => createClaudeCodeWorker({ exe: 'claude', evidence, readMessage: () => null }), { code: 'WORKER_CONFIG' });
  assert.throws(() => createClaudeCodeWorker({ exe: 'C:\\npm\\claude.cmd', evidence, readMessage: () => null, platform: 'win32' }), { code: 'WORKER_CONFIG' });
});

test('지금 하는 일(1.4.6): stream-json 사건을 한 줄 표시로, 마지막 result 줄로 답', () => {
  const { KINDS } = require('../core/workers/cli-agent');
  const k = KINDS['claude-code'];
  const lines = [
    { type: 'system', subtype: 'init', session_id: 'abc' },
    { type: 'assistant', message: { content: [{ type: 'thinking', thinking: '비밀 생각' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/w/a/hello.txt' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'hi' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'C:\\w\\b.js' } }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'WebSearch', input: { query: '검색어는 안 나가요' } }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '다 했어' }] } },
    { type: 'result', subtype: 'success', result: '다 했어', is_error: false, num_turns: 3, total_cost_usd: 0.02, usage: { input_tokens: 5, output_tokens: 7 } },
    { type: 'system', subtype: 'task_summary' },
  ];
  const evs = lines.map(e => k.live(e)).filter(Boolean);
  assert.deepEqual(evs.map(e => e.k), ['start', 'think', 'tool', 'file', 'web', 'answer']);
  assert.equal(evs[2].d, 'hello.txt'); assert.equal(evs[3].d, 'b.js', '윈도 경로도 이름만');
  assert.ok(!JSON.stringify(evs).includes('비밀 생각') && !JSON.stringify(evs).includes('검색어'), '생각·검색어는 안 내보냄');
  const r = k.parse(lines.map(e => JSON.stringify(e)).join('\n'));
  assert.equal(r.text, '다 했어'); assert.equal(r.failed, false); assert.equal(r.turns, 3); assert.equal(r.tokens, 12);
  assert.equal(k.parse('{"type":"result","result":"옛 json 모양","is_error":false}').text, '옛 json 모양', '옛 출력도 읽음');
  assert.equal(k.parse('{"type":"system"}\n{"type":"result","is_error":true}').failed, true);
});

test('교차 검토 P1: 빈 답이면 원문(생각) 대신 안내, 출력이 1MiB를 넘어도 마지막 답을 읽음', async t => {
  const s1 = setup(t, '빈결과');
  const a = await s1.run({ messageId: 7, folder: s1.folder, signal: new AbortController().signal });
  assert.doesNotMatch(a.summary, /숨은생각|thinking/); assert.match(a.summary, /답 글이 비어 있어요/);
  const s2 = setup(t, '긴출력');
  const b = await s2.run({ messageId: 7, folder: s2.folder, signal: new AbortController().signal });
  assert.equal(b.summary, '긴 일 끝'); assert.equal(b.evidence.review, false);
});

// 1.9 실시간 작업 보기: 말 첫 줄·계획 한 줄을 보이되 긴 토큰은 가림
test('Claude 신호: 말은 앞부분, 계획은 "끝난/전체 · 지금 할 일"', () => {
  const { KINDS } = require('../core/workers/cli-agent');
  const k = KINDS['claude-code'];
  const say = k.live({ type: 'assistant', message: { content: [{ type: 'text', text: '먼저 시험을 돌려 볼게.\n```js\nsecret()\n```\n그다음 고칠게.' }] } });
  assert.equal(say.k, 'answer'); assert.ok(say.d.startsWith('먼저 시험을 돌려 볼게.')); assert.ok(!say.d.includes('secret()'), '코드 덩어리는 뺌');
  const plan = k.live({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'TodoWrite', input: { todos: [{ content: '읽기', status: 'completed' }, { content: '고치기', status: 'in_progress' }] } }] } });
  assert.deepEqual(plan, { k: 'plan', d: '1/2 · 고치기' });
  const tok = k.live({ type: 'assistant', message: { content: [{ type: 'text', text: 'token=' + 'Z'.repeat(40) }] } });
  assert.ok(!tok.d.includes('Z'.repeat(40)));
});

// 1.9 구독 한도: Claude Code가 보내는 rate_limit_event만 읽음(비공식 주소 조회 없음)
test('Claude 한도 신호: rate_limit_event → 종류·상태·퍼센트·초기화 시각, 이상한 값은 버림', () => {
  const { KINDS } = require('../core/workers/cli-agent');
  const q = KINDS['claude-code'].quota;
  assert.deepEqual(q({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.83, resetsAt: 1764400000 } }),
    { type: 'five_hour', status: 'allowed_warning', pct: 83, resetsAt: 1764400000 });
  assert.deepEqual(q({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', resetsAt: 1764400000000 } }),
    { type: 'seven_day', status: 'rejected', pct: null, resetsAt: 1764400000 }, '밀리초도 초로');
  assert.deepEqual(q({ type: 'rate_limit_event', rate_limit_info: { status: '<b>', rateLimitType: 'x y', utilization: 'z' } }), { type: '', status: '', pct: null, resetsAt: null });
  assert.equal(q({ type: 'assistant' }), null); assert.equal(q(null), null);
});

test('인터넷이 끊기면(12-24): 다시 거는 중을 세 번째부터 보이고, 끝나면 영어 원문 대신 할 일을 말함', async t => {
  const { KINDS } = require('../core/workers/cli-agent'), { createLive } = require('../core/live');
  const f = KINDS['claude-code'].live, r = (attempt, error_status = null) => f({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, error_status });
  assert.equal(r(1), null); assert.equal(r(2), null, '한두 번은 흔한 일');
  assert.deepEqual(r(3), { k: 'net', d: '3/10' }); assert.deepEqual(r(4, 529), { k: 'busy', d: '4/10' });
  const live = createLive(); live.set(1, { k: 'start' }); live.set(1, r(3)); live.set(1, r(4));
  assert.deepEqual(live.get(1).steps.map(s => s.k + s.d), ['start', 'net4/10'], '횟수는 한 줄에서 숫자만 바뀜');
  const s = setup(t, '인터넷 끊김');
  const out = await s.run({ messageId: 7, folder: s.folder, signal: new AbortController().signal });
  assert.match(out.summary, /인터넷이 안 돼서 AI 회사에 닿지 못했어요/); assert.doesNotMatch(out.summary, /API Error|ECONN|오류로 끝났어요/);
  assert.equal(out.evidence.review, true);
});
