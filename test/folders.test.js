'use strict';
const { linkDir } = require('./_link');
// 식구별 허용 폴더: 검사·CLI 옵션·안내·금지 목록 감시
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { checkFolders, snapshot, changedBetween } = require('../core/folders');
const { createCliWorker, KINDS } = require('../core/workers/cli-agent');
const { createGitEvidence } = require('../core/workers/git-evidence');
const { validateConfig } = require('../settings');

function tmp(t) { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-fold-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return d; }

test('검사: 루트·홈·시스템·..·없는 폴더·금지 안쪽은 거절, 금지 품은 상위는 경고, 링크는 실제 경로로', t => {
  const d = tmp(t);
  const ai = path.join(d, 'AI'), labs = path.join(ai, 'Labs'), st = path.join(ai, 'SeraTalk'), stLocal = path.join(st, '.local');
  for (const p of [labs, stLocal]) fs.mkdirSync(p, { recursive: true });
  linkDir(stLocal, path.join(d, 'sneaky'));
  const opts = { platform: 'linux', home: d, windir: path.join(d, 'Windows'), forbidden: [stLocal] };
  fs.mkdirSync(opts.windir);
  const r = checkFolders([{ path: labs, write: true }, { path: ai, write: false }, path.parse(d).root, d, opts.windir, ai + path.sep + '..' + path.sep + 'AI',
    path.join(d, 'nope'), stLocal, path.join(d, 'sneaky'), 'relative/x'], opts);
  assert.deepEqual(r.ok.map(x => [path.basename(x.path), x.write, x.warn || '']), [['Labs', true, ''], ['AI', false, 'forbidden-inside']]);
  assert.deepEqual(r.errors.map(e => e.code), ['FOLDER_ROOT', 'FOLDER_HOME', 'FOLDER_SYSTEM', 'FOLDER_PATH', 'FOLDER_MISSING', 'FOLDER_FORBIDDEN', 'FOLDER_FORBIDDEN', 'FOLDER_PATH']);
  assert.deepEqual(checkFolders(undefined, opts), { ok: [], errors: [] });
});

test('설정: 허용 폴더는 CLI 식구만, 절대 경로·10개까지', () => {
  const base = { owner: '방장', workRoot: path.resolve('/w'), workers: {} };
  const ok = { ...base, workers: { 세라: { kind: 'codex', folders: [{ path: path.resolve('/AI'), write: true }] } } };
  assert.doesNotThrow(() => validateConfig(ok));
  assert.throws(() => validateConfig({ ...base, workers: { 일꾼: { kind: 'api', provider: 'x', model: 'y', folders: [] } } }), e => e.code === 'CONFIG_FOLDERS');
  for (const w of [{ kind: 'codex', folders: [{ path: 'AI' }] },
    { kind: 'codex', folders: [{ path: path.resolve('/AI'), write: 'yes' }] }, { kind: 'codex', folders: 'C:\\Work' }])
    assert.throws(() => validateConfig({ ...base, workers: { 세라: w } }), e => e.code === 'CONFIG_FOLDERS');
});

test('CLI 옵션: 없으면 안 붙음, 쓰기 허락한 폴더만 넘김(읽기만 폴더는 넘기면 고칠 수 있어서 안 넘김, Defense Factory 11-16), agy는 --add-dir 반복', () => {
  const dirs = [{ path: '/AI', write: true }, { path: '/Docs', write: false }];
  assert.ok(!KINDS['claude-code'].args({}).includes('--add-dir'));
  const c = KINDS['claude-code'].args({ dirs }); assert.deepEqual(c.slice(c.indexOf('--add-dir')), ['--add-dir', '/AI']);
  const x = KINDS.codex.args({ folder: '/w', lastFile: '/t', dirs }); assert.deepEqual(x.slice(-3), ['--add-dir', '/AI', '-']);
  const g = KINDS['gemini-cli'].args({ policyFile: '/p', dirs }); assert.equal(g[g.indexOf('--include-directories') + 1], '/AI');
  assert.deepEqual(KINDS.agy.args({ dirs }).slice(-2), ['--add-dir', '/AI']);
  assert.ok(!KINDS.agy.args({}).includes('--add-dir'));
  for (const k of Object.keys(KINDS)) assert.ok(!KINDS[k].args({ folder: '/w', lastFile: '/t', policyFile: '/p', dirs }).some(a => /dangerously|skip-permissions|bypass|yolo/i.test(a)));
});

test('일 하나: 안내에 허용 폴더·금지 목록, 금지 목록이 바뀌면 확인 필요', async t => {
  const d = tmp(t), allowed = path.join(d, 'AI'), secret = path.join(allowed, 'SeraTalk', '.local');
  fs.mkdirSync(secret, { recursive: true }); fs.writeFileSync(path.join(secret, 'members.json'), '{}');
  const run = createCliWorker({ kind: 'codex', name: '세라', exe: path.join(__dirname, 'fake-cli.js'), evidence: createGitEvidence(), tmpDir: d,
    readMessage: () => ({ from: '방장', text: 'hello.txt에 안녕 윤아 써 줘' }),
    folders: () => [{ path: allowed, write: true, warn: 'forbidden-inside' }], forbidden: () => [secret], watch: () => [secret] });
  const folder = path.join(d, 'job-1');
  const quiet = await run({ messageId: 1, folder, signal: new AbortController().signal });
  const guide = fs.readFileSync(path.join(folder, 'AGENTS.md'), 'utf8');
  assert.match(guide, new RegExp(`방장이 허락한 폴더도 쓸 수 있어: ${allowed.replace(/[\\/]/g, '.')}\\(읽기·쓰기\\)`));
  assert.match(guide, /절대 열거나 바꾸지 마/); assert.equal(quiet.evidence.review, false);
  assert.doesNotMatch(quiet.summary, /허용 폴더 안 변경/, '답이 허용 폴더 파일을 말하지 않으면 안내 없음');
  // 일하는 동안 금지 목록 파일이 바뀌면(실행 시작 때 바꾸는 가짜 spawn) → 확인 필요 + 경고 한 줄
  const { spawn } = require('node:child_process');
  const run2 = createCliWorker({ kind: 'codex', name: '세라', exe: path.join(__dirname, 'fake-cli.js'), evidence: createGitEvidence(), tmpDir: d,
    readMessage: () => ({ from: '방장', text: 'hello.txt에 안녕 윤아 써 줘' }),
    folders: () => [{ path: allowed, write: true }], forbidden: () => [secret], watch: () => [secret],
    spawn: (...a) => { fs.writeFileSync(path.join(secret, 'members.json'), '{"touched":true}'); return spawn(...a); } });
  const caught = await run2({ messageId: 2, folder: path.join(d, 'job-2'), signal: new AbortController().signal });
  assert.equal(caught.evidence.review, true); assert.match(caught.summary, /ℹ 일하는 동안 한집 보호 파일 1개가 바뀌었어요: members\.json/);
  // 직접 비교 도우미도 확인
  const a = snapshot([secret]); fs.writeFileSync(path.join(secret, 'new.txt'), 'x'); assert.deepEqual(changedBetween(a, snapshot([secret])).map(p => path.basename(p)), ['new.txt']);
});

test('가족방 길: 지니(agy)만 familyChat, 모델 이름 모양 검사', () => {
  const base = { owner: '방장', workRoot: path.resolve('/w') };
  assert.doesNotThrow(() => validateConfig({ ...base, workers: { 지니: { kind: 'agy', familyChat: true, familyModel: 'gemini-flash-x' } } }));
  for (const w of [{ kind: 'codex', familyChat: true }, { kind: 'agy', familyChat: 'yes' }, { kind: 'agy', familyModel: 'bad model!' }])
    assert.throws(() => validateConfig({ ...base, workers: { [w.kind === 'codex' ? '세라' : '지니']: w } }), e => e.code === 'CONFIG_FAMILYCHAT');
  // 비상 경로: agy만, 참/거짓만
  assert.doesNotThrow(() => validateConfig({ ...base, workers: { 리나: { kind: 'agy', apiFallback: true } } }));
  assert.throws(() => validateConfig({ ...base, workers: { 리나: { kind: 'agy', apiFallback: 'yes' } } }), e => e.code === 'CONFIG_FAMILYCHAT');
});

test('Gemini CLI 가족방 길: 모델 옵션, 윈도 키는 빼고 한집이 준 키만', () => {
  const { childEnv } = require('../core/workers/cli-agent');
  const g = KINDS['gemini-cli'].args({ policyFile: '/p', model: 'gemini-x-flash' }); assert.equal(g[g.indexOf('-m') + 1], 'gemini-x-flash');
  assert.ok(!KINDS['gemini-cli'].args({ policyFile: '/p' }).includes('-m'));
  const e = childEnv({ GEMINI_API_KEY: 'windows-key', GOOGLE_API_KEY: 'x', PATH: '/bin' }, KINDS['gemini-cli']);
  assert.equal(e.GEMINI_API_KEY, undefined); assert.equal(e.GOOGLE_API_KEY, undefined); assert.equal(e.PATH, '/bin');
});

test('리나는 agy에만', () => {
  const base = { owner: '방장', workRoot: path.resolve('/w') };
  assert.doesNotThrow(() => validateConfig({ ...base, workers: { 리나: { kind: 'agy' } } }));
});

test('금지 목록이 링크·짧은 이름으로 적혀 있어도 실제 경로로 막음(윈도우 RUNNER~1·junction)', t => {
  const d = tmp(t);
  const realLocal = path.join(d, 'data', '.local'); fs.mkdirSync(realLocal, { recursive: true });
  linkDir(path.join(d, 'data'), path.join(d, 'alias'));
  const opts = { platform: 'linux', home: path.join(d, 'home'), forbidden: [path.join(d, 'alias', '.local')] };
  const r = checkFolders([realLocal, path.join(d, 'data')], opts);
  assert.deepEqual(r.errors.map(e => e.code), ['FOLDER_FORBIDDEN']);
  assert.equal(r.ok[0].warn, 'forbidden-inside');
});
