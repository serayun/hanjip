'use strict';
// 1.8 읽기 전용 회의: 프로그램마다 쓰기·셸을 막는 실행 인자
const test = require('node:test');
const assert = require('node:assert/strict');
const { KINDS } = require('../core/workers/cli-agent');

test('Claude: 읽기 도구만, 쓰기·셸·웹 금지, 허용 폴더 안 넘김', () => {
  const a = KINDS['claude-code'].args({ ro: true, dirs: [{ path: 'D:\\x', write: true }] });
  const allowed = a[a.indexOf('--allowedTools') + 1], denied = a[a.indexOf('--disallowedTools') + 1];
  assert.equal(allowed, 'Read,Glob,Grep,LS');
  for (const t of ['Bash', 'Write', 'Edit', 'MultiEdit', 'WebFetch']) assert.ok(denied.split(',').includes(t), t);
  assert.ok(!a.includes('--add-dir')); assert.ok(!a.includes('acceptEdits'));
  assert.ok(KINDS['claude-code'].args({}).includes('acceptEdits'));
});

test('Codex: read-only 샌드박스, 폴더·네트워크 설정 없음', () => {
  const a = KINDS.codex.args({ folder: 'w', lastFile: 'l', ro: true, dirs: [{ path: 'D:\\x', write: true }], net: true });
  assert.equal(a[a.indexOf('-s') + 1], 'read-only');
  assert.ok(!a.includes('--add-dir')); assert.ok(!a.some(x => /network_access/.test(x)));
  assert.equal(KINDS.codex.args({ folder: 'w', lastFile: 'l' })[KINDS.codex.args({ folder: 'w', lastFile: 'l' }).indexOf('-s') + 1], 'workspace-write');
});

test('Gemini: 자동 고치기 끔, 폴더 안 넘김', () => {
  const a = KINDS['gemini-cli'].args({ policyFile: 'p', ro: true, dirs: [{ path: 'D:\\x', write: true }] });
  assert.equal(a[a.indexOf('--approval-mode') + 1], 'default');
  assert.ok(!a.includes('--include-directories'));
  const b = KINDS['gemini-cli'].args({ policyFile: 'p' });
  assert.equal(b[b.indexOf('--approval-mode') + 1], 'auto_edit');
});

test('교차 검토: 읽기 전용을 못 지키는 프로그램(agy)은 아예 안 띄우고 요청 파일도 안 씀', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createCliWorker } = require('../core/workers/cli-agent');
  const { createGitEvidence } = require('../core/workers/git-evidence');
  const FAKE = path.join(__dirname, 'fake-cli.js');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ro-'))); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const tmp = path.join(dir, 'tmp'); fs.mkdirSync(tmp); const folder = path.join(dir, 'job'); fs.mkdirSync(folder);
  const run = createCliWorker({ kind: 'agy', name: '리나', exe: FAKE, evidence: createGitEvidence(), tmpDir: tmp, policyDir: path.join(dir, 'local'),
    readMessage: () => ({ from: '방장', text: '회의', readOnly: true }) });
  await assert.rejects(run({ messageId: 3, folder, signal: new AbortController().signal }), { code: 'WORKER_READONLY' });
  assert.ok(!fs.existsSync(path.join(folder, 'HANJIP_REQUEST.md')));
});
