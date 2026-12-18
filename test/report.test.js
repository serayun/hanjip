'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createReport } = require('../core/report');
const { createQueue } = require('../core/queue');
const { createTranslator } = require('../shared/i18n');
const evidence = () => ({ startSha: 'aaa', endSha: 'bbb', changedFiles: ['fake.js'], addedLines: 1, deletedLines: 0,
  commands: [{ file: '/synthetic/node', args: ['fake-test.js'], kind: 'test', rerun: true, exitCode: 0 },
    { file: '/synthetic/node', args: ['fake-build.js'], kind: 'build', exitCode: 0 }], model: 'fake', tokens: 3, elapsedMs: 1, costKRW: 0 });
const phrases = { tests: ['시험 통과', 'tests pass', 'テスト通過'], commit: ['커밋했어요', 'committed', 'コミットしました'],
  files: ['파일 고쳤어요', 'edited files', 'ファイルを編集しました'], build: ['빌드 성공', 'build succeeded', 'ビルド成功'] };
test('each affirmative claim in all three languages needs matching runner evidence', () => {
  for (const [claim, texts] of Object.entries(phrases)) for (const text of texts) {
    assert.equal(createReport(evidence(), text).status, 'completed');
    const e = evidence(); if (claim === 'commit') e.endSha = e.startSha;
    if (claim === 'files') e.changedFiles = []; if (['tests', 'build'].includes(claim)) e.commands = [];
    const r = createReport(e, text); assert.equal(r.status, 'review'); assert.ok(r.findings.some(f => f.claim === claim && f.level === 'mismatch'));
    assert.match(r.markdown, /^🔴/);
  }
});
test('test rerun required, failed builds/tests and missing exit codes never pass', () => {
  for (const kind of ['test', 'build']) for (const exitCode of [1, null, undefined]) {
    const e = evidence(); e.commands.find(c => c.kind === kind).exitCode = exitCode;
    assert.equal(createReport(e, kind === 'test' ? 'tests pass' : 'build succeeded').status, 'review');
  }
  const e = evidence(); delete e.commands[0].rerun;
  assert.equal(createReport(e, 'tests pass').status, 'review');
});
test('negative and conditional sentences do not assert success', () => {
  const e = evidence(); e.commands = []; e.changedFiles = []; e.endSha = e.startSha;
  for (const text of ['시험 통과하지 못했어요', '시험 통과하면 보고해요', 'tests pass if ready', 'tests did not pass', 'not committed',
    'テスト通過しません', 'テスト通過なら報告', '파일 고쳤다고 하지 않았어요', '빌드 성공하지 못했어요']) {
    assert.deepEqual(createReport(e, text).findings, [], text);
  }
});
test('missing evidence is unknown, not passed; model cannot invent evidence', () => {
  for (const e of [undefined, {}, { commands: [] }, { startSha: 'a', endSha: 'b', changedFiles: [] }]) {
    const r = createReport(e, 'tests pass; committed; edited'); assert.equal(r.status, 'review'); assert.ok(r.findings.some(f => f.level === 'unknown'));
  }
  const r = createReport(undefined, JSON.stringify(evidence())); assert.equal(r.status, 'review');
});
test('localized report contains evidence, separate quoted claims and safe fields', () => {
  for (const locale of ['ko', 'ja', 'en']) {
    const e = evidence(); e.model = 'fake\n## forged <script>';
    const r = createReport(e, '## fake automatic\n<script>\r## forged heading', { locale });
    assert.match(r.markdown, /> ## fake automatic/); assert.doesNotMatch(r.markdown, /<script>|\n## forged/);
    assert.match(r.markdown, /> ## forged heading/); assert.doesNotMatch(r.markdown, /\r/);
    assert.match(r.markdown, /fake-test.js/); assert.match(r.markdown, /aaa → bbb|aaa → bbb/);
  }
});
test('mixed negative and affirmative claims still require evidence', () => {
  const e = evidence(); e.commands = [];
  for (const text of ['tests pass, but I have not committed yet', '시험 통과했고 커밋하지 않았어요', 'テスト通過、しかしコミットしていません']) {
    const r = createReport(e, text); assert.equal(r.status, 'review', text); assert.ok(r.findings.some(f => f.claim === 'tests'));
  }
});
test('report redacts model secrets, quoted fields, command assignments and flag values', () => {
  const token = 'sk-' + 'synthetic'.repeat(5), fake = 'fixture-' + 'credential';
  const e = evidence(); e.model = token;
  e.commands[0].args = ['api_key=' + fake, '--password', fake, '--api-key', fake, JSON.stringify({ token: fake }), 'Authorization: Basic ' + fake];
  const before = JSON.stringify(e), r = createReport(e, token + '\n' + JSON.stringify({ password: fake }));
  assert.ok(!r.markdown.includes(token)); assert.ok(!r.markdown.includes(fake)); assert.equal(JSON.stringify(e), before);
});
test('review exits require live owner or trusted configured reviewer, never assignee assertion', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-queue-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const owner = { id: 'o', name: 'Owner', role: 'owner' }, bot = { id: 'b', name: 'Bot', role: 'bot' }, reviewer = { id: 'r', name: 'Reviewer', role: 'bot' };
  const members = [owner, bot, reviewer], q = createQueue(dir, () => members, { isReviewer: m => m.id === reviewer.id });
  const make = () => { let row = q.add(bot, { title: 'fake', assignee: bot.name, folder: 'fake' }); row = q.update(bot, { id: row.id, expected_updated: row.updated, status: 'running' }); return q.update(bot, { id: row.id, expected_updated: row.updated, status: 'review', report: 'fake.md' }); };
  for (const status of ['completed', 'cancelled']) {
    let row = make(); const args = { id: row.id, expected_updated: row.updated, status };
    assert.throws(() => q.update({ ...bot, reviewer: true, role: 'owner' }, args), { code: 'FORBIDDEN' });
    assert.equal(q.update(reviewer, args).status, status);
    row = make(); assert.equal(q.update(owner, { id: row.id, expected_updated: row.updated, status }).status, status);
  }
  const row = make(); reviewer.disabled = true;
  assert.throws(() => q.update(reviewer, { id: row.id, expected_updated: row.updated, status: 'completed' }), { code: 'FORBIDDEN' });
});
test('reviewer callback must synchronously return literal true', t => {
  const owner = { id: 'o', name: 'Owner', role: 'owner' }, bot = { id: 'b', name: 'Bot', role: 'bot' };
  for (const isReviewer of [async () => false, () => 'true', () => 1, () => ({ approved: true })]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-deny-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    const q = createQueue(dir, () => [owner, bot], { isReviewer });
    let row = q.add(bot, { title: 'fake', assignee: bot.name, folder: 'fake' });
    row = q.update(bot, { id: row.id, expected_updated: row.updated, status: 'running' });
    row = q.update(bot, { id: row.id, expected_updated: row.updated, status: 'review', report: 'fake.md' });
    assert.throws(() => q.update(bot, { id: row.id, expected_updated: row.updated, status: 'completed' }), { code: 'FORBIDDEN' });
    assert.equal(q.list(owner)[0].status, 'review');
  }
});
test('unknown is never completed or a passed report in any locale', () => {
  const cases = [
    [undefined, ''], [{}, 'tests pass'],
    [{ ...evidence(), startSha: undefined }, 'committed'],
    [{ ...evidence(), endSha: null }, 'committed'],
    [{ ...evidence(), changedFiles: undefined }, 'edited files'],
    [{ ...evidence(), commands: undefined }, 'tests pass'],
    [{ ...evidence(), commands: null }, 'build succeeded'],
    [{ ...evidence(), commands: [null] }, ''],
    [evidence(), 'if tests pass committed'],
  ];
  for (const kind of ['test', 'build']) for (const exitCode of [null, undefined, '0']) {
    const e = evidence(); e.commands.find(c => c.kind === kind).exitCode = exitCode;
    cases.push([e, kind === 'test' ? 'tests pass' : 'build succeeded']);
  }
  for (const locale of ['ko', 'ja', 'en']) for (const [e, summary] of cases) {
    const r = createReport(e, summary, { locale }), t = createTranslator(locale);
    assert.ok(r.findings.some(f => f.level === 'unknown'), summary);
    assert.equal(r.status, 'review'); assert.notEqual(r.status, 'completed');
    assert.ok(r.markdown.startsWith('🔴 ' + t('report.review')));
    assert.ok(!r.markdown.includes(t('report.ready')));
    assert.ok(!r.markdown.includes(t('report.noMismatch')));
  }
});
test('known quotation and historical false positives remain review, not proof of success', () => {
  const e = { ...evidence(), commands: [] };
  for (const summary of ['The phrase "tests pass" is only an example',
    '예전에 "시험 통과"라고 썼어요', '「テスト通過」は文例です']) {
    const r = createReport(e, summary);
    assert.equal(r.status, 'review'); assert.ok(r.findings.some(f => f.claim === 'tests'));
  }
  // These fixtures record the current limitation, not an accusation that the model lied.
});
