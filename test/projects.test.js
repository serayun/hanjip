'use strict';
const { linkDir } = require('./_link');
// 한집 프로젝트: GitHub 연결·진행기록·로컬 커밋·확인하면 push·취소하면 revert·인계·진행 단계·같은 프로젝트 한 명씩.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createProjects, parseRepo } = require('../core/projects');
const { createGitEvidence } = require('../core/workers/git-evidence');
const { createDispatcher } = require('../core/dispatcher');

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.quotepath=false', ...a], { cwd, encoding: 'utf8' }).trim();
// 윈도 Git(core.autocrlf)은 받아 온 PLAN.md를 CRLF로 꺼냄 — 내용 비교는 줄끝을 맞춰서
const rdPlan = folder => fs.readFileSync(path.join(folder, 'PLAN.md'), 'utf8').replace(/\r\n/g, '\n');
function remote(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-pj-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const bare = path.join(d, 'remote.git'); git(d, 'init', '-q', '--bare', '-b', 'main', bare);
  const seed = path.join(d, 'seed'); git(d, 'clone', '-q', bare, seed);
  fs.writeFileSync(path.join(seed, 'README.md'), '# 제니\n'); fs.writeFileSync(path.join(seed, '.gitignore'), 'secret.txt\n비밀.txt\n');
  git(seed, 'add', 'README.md', '.gitignore'); git(seed, 'commit', '-q', '-m', 'init'); git(seed, 'push', '-q', 'origin', 'HEAD:main');
  return { d, bare, folder: path.join(d, 'work', 'projects', 'jenny-abc123') };
}

test('GitHub 주소: owner/repo·https만, 이상한 주소는 거절', () => {
  assert.equal(parseRepo('me/my-blog').url, 'https://github.com/me/my-blog.git');
  assert.equal(parseRepo('https://github.com/serayun/hanjip.git').name, 'serayun/hanjip');
  assert.equal(parseRepo('https://github.com/a/b/').name, 'a/b');
  for (const bad of ['', 'x', 'https://evil.com/a/b', 'https://user:tok@github.com/a/b', 'a/../b', 'git@github.com:a/b.git', 'a/b c', '-x/y'])
    assert.throws(() => parseRepo(bad), e => e.code === 'REPO_URL', bad);
});

test('연결 → 일 → 진행기록·커밋(그 일 파일만) → 확인하면 push → 취소하면 revert', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare, now: () => Date.parse('2026-11-09T01:50:00Z') });
  const r = await pj.link(folder, 'serayun/jenny');
  assert.equal(r.branch, 'main'); assert.ok(fs.existsSync(path.join(folder, 'README.md')));
  assert.match(fs.readFileSync(path.join(folder, '.git', 'info', 'exclude'), 'utf8'), /\/\.hanjip\/[\s\S]*\/CLAUDE\.md/);
  await assert.rejects(pj.link(folder, 'serayun/jenny'), e => e.code === 'REPO_FOLDER_NOT_EMPTY');

  // 일 1: 디아가 a.txt를 만들고, 다른 파일(b.txt)은 이 일과 무관, secret.txt는 무시 목록
  fs.writeFileSync(path.join(folder, 'a.txt'), 'A'); fs.writeFileSync(path.join(folder, 'b.txt'), 'B'); fs.writeFileSync(path.join(folder, 'secret.txt'), 'S'); fs.writeFileSync(path.join(folder, '비밀.txt'), 'S');
  fs.writeFileSync(path.join(folder, 'CLAUDE.md'), '# 디아 — 한집 작업 폴더 안내\n');
  pj.appendLog(folder, { member: '디아', jobId: 7, title: '한집 #1000000001', request: '1화 대본 써 줘\n자세히', status: '완료', files: ['a.txt', 'secret.txt'] });
  const sha = await pj.commitJob(folder, { member: '디아', jobId: 7, title: '한집 #1000000001', request: '1화 대본 써 줘', files: ['a.txt', 'secret.txt', '비밀.txt', '../x', '.hanjip/progress.json'] });
  assert.match(sha, /^[0-9a-f]{40}$/);
  const shown = git(folder, 'show', '--name-only', '--format=%an|%s', 'HEAD').split('\n').filter(Boolean);
  assert.equal(shown[0], '디아 (한집)|[디아] 한집 작업 #7 — 1화 대본 써 줘');
  assert.deepEqual(shown.slice(1).sort(), ['a.txt', '진행기록.md']);
  assert.match(git(folder, 'status', '--porcelain'), /\?\? b\.txt/); // 무관한 파일은 그대로
  const log = fs.readFileSync(path.join(folder, '진행기록.md'), 'utf8');
  assert.match(log, /^# 진행기록/); assert.match(log, /디아 · 작업 #7[\s\S]*요청: 1화 대본 써 줘\n[\s\S]*바뀐 파일: a\.txt, secret\.txt/);
  assert.equal(pj.job(7).pushed, false);
  assert.equal(git(bare, 'rev-parse', 'main'), git(folder, 'rev-parse', 'HEAD~1'), '확인 전엔 안 올라감');

  // 인계: 다음 식구 안내에 진행기록·최근 커밋
  const ctx = await pj.context(folder, true);
  assert.match(ctx, /지난 작업[\s\S]*작업 #7/); assert.match(ctx, /최근 커밋[\s\S]*\[디아\] 한집 작업 #7/); assert.match(ctx, /git 명령은 쓰지 마/);

  // 확인 → push
  const up = await pj.push(7);
  assert.equal(up.branch, 'main'); assert.equal(git(bare, 'rev-parse', 'main'), sha); assert.equal(pj.job(7).pushed, true);
  assert.deepEqual(await pj.push(7), { already: true, sha });

  // 일 2(세라) → 취소 → revert(이력 보존), 올리지 않음
  fs.writeFileSync(path.join(folder, 'a.txt'), 'A2');
  const sha2 = await pj.commitJob(folder, { member: '세라', jobId: 8, title: 't', request: '고쳐', files: ['a.txt'] });
  assert.ok(sha2);
  assert.equal(await pj.revert(8, '세라'), true);
  assert.equal(fs.readFileSync(path.join(folder, 'a.txt'), 'utf8'), 'A');
  assert.match(git(folder, 'log', '-1', '--format=%s'), /^Revert/);
  await assert.rejects(pj.push(8), e => e.code === 'PUSH_REVERTED');
  assert.equal(git(bare, 'rev-parse', 'main'), sha);

  // 상태는 파일에 남아 다시 켜도 그대로
  const again = createProjects({ stateFile: path.join(d, 'state.json') });
  assert.equal(again.job(7).pushed, true); assert.equal(again.job(8).reverted, true);
  // 아무 파일도 안 바꾼 일 → 진행기록만이라도 커밋(없으면 null)
  assert.equal(await pj.commitJob(folder, { member: '디아', jobId: 9, title: 't', files: [] }), null);
});

test('연결 실패: 없는 저장소면 REPO_NOT_FOUND, 반쯤 만든 폴더는 정리', async t => {
  const { d, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 's.json'), remoteFor: () => path.join(d, 'nope.git') });
  await assert.rejects(pj.link(folder, 'a/b'), e => e.code === 'REPO_NOT_FOUND');
  assert.equal(fs.existsSync(folder), false);
  // 로그인·인터넷·모름을 갈라 말한다(#67)
  for (const [msg, code] of [["fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'REPO_LOGIN'], ['fatal: unable to access: Could not resolve host: github.com', 'REPO_NET'], ['fatal: 처음 보는 오류', 'REPO_CLONE']]) {
    const p2 = createProjects({ stateFile: path.join(d, 's2.json'), run: (g, a, o, cb) => { cb(Object.assign(new Error('Command failed: git clone\n' + msg)), ''); } });
    await assert.rejects(p2.link(folder, 'a/b'), e => e.code === code, msg);
  }
});

test('진행 단계: 끝난 수 ÷ 전체 = 퍼센트, 이상한 파일은 무시', t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-pg-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pj = createProjects({});
  assert.equal(pj.progress(d), null);
  fs.mkdirSync(path.join(d, '.hanjip'));
  fs.writeFileSync(path.join(d, '.hanjip', 'progress.json'), JSON.stringify({ steps: [{ name: '읽기', done: true }, { name: '고치기', done: true }, { name: '시험', done: 'yes' }, { name: '' }, { name: '보고서' }] }));
  assert.deepEqual(pj.progress(d), { steps: [{ name: '읽기', done: true }, { name: '고치기', done: true }, { name: '시험', done: false }, { name: '보고서', done: false }], done: 2, blocked: 0, total: 4, pct: 50 });
  // 못 한 단계는 done이어도 끝난 걸로 안 세고, 이유와 함께 따로 셈
  fs.writeFileSync(path.join(d, '.hanjip', 'progress.json'), JSON.stringify({ steps: [{ name: '스킬 찾기', done: true, blocked: '읽는 도구가 없음' }, { name: '숫자 찾기', blocked: true }, { name: '쓰기', done: true }] }));
  assert.deepEqual(pj.progress(d), { steps: [{ name: '스킬 찾기', done: false, blocked: true }, { name: '숫자 찾기', done: false, blocked: true }, { name: '쓰기', done: true }], done: 1, blocked: 2, total: 3, pct: 33 });
  // 교차 검토: 이유 글은 화면으로 안 나감 — 표시만
  fs.writeFileSync(path.join(d, '.hanjip', 'progress.json'), JSON.stringify({ steps: [{ name: 'a', blocked: 'x'.repeat(67) + ' password: DEMO_ONLY' }] }));
  assert.deepEqual(pj.progress(d).steps[0], { name: 'a', done: false, blocked: true }); assert.doesNotMatch(JSON.stringify(pj.progress(d)), /DEMO_ONLY/);
  fs.writeFileSync(path.join(d, '.hanjip', 'progress.json'), '{깨짐'); assert.equal(pj.progress(d), null);
  fs.writeFileSync(path.join(d, '.hanjip', 'progress.json'), JSON.stringify({ steps: Array.from({ length: 30 }, (_, i) => ({ name: 'x'.repeat(100) + i })) }));
  const p = pj.progress(d); assert.equal(p.total, 12); assert.equal(p.steps[0].name.length, 60);
  pj.resetProgress(d); assert.equal(pj.progress(d), null);
});

test('연결된 프로젝트의 증거 커밋은 .hanjip/evidence.git 에 — 진짜 저장소 이력은 그대로', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 's.json'), remoteFor: () => bare });
  await pj.link(folder, 'a/b');
  const head = git(folder, 'rev-parse', 'HEAD');
  const ev = createGitEvidence({ gitDirFor: f => path.resolve(f) === path.resolve(folder) });
  const b = ev.before(folder); assert.match(b.sha, /^[0-9a-f]{40}$/);
  fs.writeFileSync(path.join(folder, 'new.txt'), 'n');
  const a = ev.after(folder, b.sha, ['new.txt']);
  assert.deepEqual(a.missing, []); assert.deepEqual(ev.changed(folder, b.sha, a.sha), ['new.txt']);
  assert.equal(git(folder, 'rev-parse', 'HEAD'), head, '진짜 저장소 HEAD는 안 움직임');
  assert.ok(fs.existsSync(path.join(folder, '.hanjip', 'evidence.git', 'HEAD')));
  assert.doesNotMatch(git(folder, 'status', '--porcelain'), /\.hanjip/, '.hanjip은 저장소에 안 보임');
});

test('같은 프로젝트는 한 번에 한 명, 다른 방은 동시에', async () => {
  const people = [{ id: 'o', name: '방장', role: 'owner' }, { id: 'a', name: '디아', role: 'bot' }, { id: 'b', name: '세라', role: 'bot' }];
  const rows = []; let n = 0;
  const queue = { list: () => rows.map(r => ({ ...r })), add: (_a, r) => { rows.push({ id: ++n, status: 'waiting', updated: '0', ...r }); },
    update: (_a, u) => { const r = rows.find(x => x.id === u.id); Object.assign(r, u, { updated: String(Number(r.updated) + 1) }); return { ...r }; } };
  const running = new Set(); let maxTogether = 0; const order = []; const gates = [];
  const worker = name => async ({ folder }) => { running.add(name + folder); maxTogether = Math.max(maxTogether, running.size); order.push(name);
    await new Promise(r => gates.push(r)); running.delete(name + folder); return { summary: 'ok', evidence: {} }; };
  const root = path.join(os.tmpdir(), 'hj-lane');
  const pf = path.join(root, 'projects', 'p1');
  const disp = createDispatcher({ queue, members: () => people, workers: { 디아: worker('디아'), 세라: worker('세라') }, post: () => {}, workRoot: root,
    getMessage: () => ({ from: '방장', mentions: ['디아', '세라'] }), folderFor: id => (id < 100 ? pf : null),
    laneOf: r => (r.folder === pf ? pf : null), writeReport: () => {}, isStopped: () => false, defer: fn => setTimeout(fn, 0) });
  disp.wake('디아', 1); disp.wake('세라', 2); // 같은 프로젝트
  await new Promise(r => setTimeout(r, 30));
  assert.equal(order.length, 1, '두 번째는 기다림'); assert.equal(maxTogether, 1);
  gates.shift()(); await new Promise(r => setTimeout(r, 30));
  assert.equal(order.length, 2); assert.equal(maxTogether, 1);
  disp.wake('디아', 200); // 다른 방은 동시에
  await new Promise(r => setTimeout(r, 30));
  assert.equal(order.length, 3); assert.equal(maxTogether, 2);
  while (gates.length) gates.shift()();
  await new Promise(r => setTimeout(r, 30));
});

test('프로젝트 방: GitHub 받는 중엔 일 못 시킴, 연결되면 linked(folder)=true', t => {
  const { createLocalChannel } = require('../channels/local');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-room-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const calls = [];
  const rooms = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'work'), onCall: (n, id) => calls.push([n, id]) });
  const r = rooms.create({ kind: 'project', name: '제니 3화', repo: parseRepo('serayun/jenny') });
  assert.equal(r.link, 'linking'); assert.equal(fs.existsSync(r.folder), false, '폴더는 clone이 만든다');
  assert.throws(() => rooms.say(r.id, '@디아 해 줘'), e => e.code === 'ROOM_LINKING');
  assert.equal(rooms.linked(r.folder), false);
  rooms.setLink(r.id, { status: 'failed', error: 'REPO_CLONE' });
  assert.equal(rooms.room(r.id).linkError, 'REPO_CLONE');
  fs.mkdirSync(r.folder, { recursive: true });
  rooms.setLink(r.id, { status: 'linked', branch: 'main' });
  assert.equal(rooms.linked(r.folder), true); assert.equal(rooms.room(r.id).branch, 'main');
  rooms.say(r.id, '@디아 해 줘'); assert.equal(calls.length, 1);
  const plain = rooms.create({ kind: 'project', name: '그냥' });
  assert.ok(fs.existsSync(plain.folder)); assert.equal(rooms.linked(plain.folder), false); assert.ok(rooms.projectOf(plain.folder));
});

test('방 설정: 설명·지침·알림, 지우기는 보관함으로(영구 삭제 아님)', t => {
  const { createLocalChannel } = require('../channels/local');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-rs-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const rooms = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'work') });
  const r = rooms.create({ kind: 'chat', name: 'SNS' });
  const m = rooms.say(r.id, '@디아 아이디어 3개');
  assert.equal(rooms.instructionsFor(m.id), null);
  rooms.update(r.id, { instructions: '  짧게 3개씩\n존댓말  ', muted: true });
  assert.deepEqual(rooms.instructionsFor(m.id), { room: 'SNS', text: '짧게 3개씩\n존댓말' });
  assert.equal(rooms.room(r.id).muted, true);
  rooms.update(r.id, { instructions: '', muted: false });
  assert.equal(rooms.room(r.id).instructions, undefined); assert.equal(rooms.room(r.id).muted, undefined);
  assert.throws(() => rooms.update(r.id, { instructions: 'x'.repeat(2001) }), e => e.code === 'ROOM_INSTRUCTIONS');
  assert.throws(() => rooms.update(r.id, { description: 'x'.repeat(201) }), e => e.code === 'ROOM_DESC');
  rooms.remove(r.id);
  assert.equal(rooms.room(r.id), null);
  const trash = fs.readdirSync(path.join(d, 'data', 'rooms-trash'));
  assert.equal(trash.filter(f => f.endsWith('.jsonl')).length, 1, '대화 기록은 보관함에');
  assert.match(fs.readFileSync(path.join(d, 'data', 'rooms-trash', trash.find(f => f.endsWith('.jsonl'))), 'utf8'), /아이디어 3개/);
  // 다시 켜도 지운 방은 안 돌아옴
  const again = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'work') });
  assert.equal(again.room(r.id), null);
});

test('휴지통: 프로젝트 폴더 안쪽만, 윈도에서만(다른 곳은 거절)', async t => {
  const { createTrash } = require('../core/trash');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-tr-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const root = path.join(d, 'projects'), f = path.join(root, 'a-123456'); fs.mkdirSync(f, { recursive: true });
  const calls = [];
  const trash = createTrash({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, run: (cmd, args, opts, cb) => { calls.push([cmd, args, opts.env.HANJIP_TRASH_PATH, opts.shell]); cb(null); } });
  assert.equal(await trash(f, root), true);
  assert.match(calls[0][0], /powershell\.exe$/); assert.equal(calls[0][2], f); assert.equal(calls[0][3], false);
  assert.ok(!calls[0][1].join(' ').includes(f), '경로는 명령줄에 안 실림');
  await assert.rejects(trash(root, root), e => e.code === 'TRASH_OUTSIDE');
  await assert.rejects(trash(d, root), e => e.code === 'TRASH_OUTSIDE');
  await assert.rejects(trash(path.join(root, '..', 'x'), root), e => e.code === 'TRASH_OUTSIDE');
  linkDir(d, path.join(root, 'link'));
  await assert.rejects(trash(path.join(root, 'link'), root), e => e.code === 'TRASH_ODD');
  assert.equal(await trash(path.join(root, 'none'), root), false);
  await assert.rejects(createTrash({ platform: 'linux' })(f, root), e => e.code === 'TRASH_UNSUPPORTED');
});

test('나중에 연결: 파일 있는 폴더 + 빈 저장소 → 처음 올리기, 옛 증거 .git은 따로 옮김', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-lx-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const bare = path.join(d, 'empty.git'); git(d, 'init', '-q', '--bare', '-b', 'main', bare);
  const folder = path.join(d, 'projects', 'p-1');
  fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, '대본.md'), '1화');
  fs.writeFileSync(path.join(folder, 'CLAUDE.md'), '# 디아 — 한집 작업 폴더 안내\n');
  const ev = createGitEvidence(); const b = ev.before(folder); assert.ok(b.sha); // 지금까지의 증거 .git
  const pj = createProjects({ stateFile: path.join(d, 's.json'), remoteFor: () => bare });
  const r = await pj.linkExisting(folder, 'serayun/new');
  assert.equal(r.branch, 'main');
  assert.ok(fs.existsSync(path.join(folder, '.hanjip', 'evidence.git', 'HEAD')), '증거는 따로');
  const files = git(bare, 'ls-tree', '-r', '--name-only', 'main').split('\n');
  assert.deepEqual(files, ['대본.md'], '한집 안내·증거는 안 올라감');
  assert.equal(await pj.unpushed(folder), 0);
  // 이미 내용 있는 저장소에는 파일 있는 폴더를 연결하지 않음
  const folder2 = path.join(d, 'projects', 'p-2'); fs.mkdirSync(folder2); fs.writeFileSync(path.join(folder2, 'x.txt'), 'x');
  await assert.rejects(pj.linkExisting(folder2, 'a/b'), e => e.code === 'REPO_REMOTE_NOT_EMPTY');
  assert.equal(fs.existsSync(path.join(folder2, '.git')), false);
});

test('프로젝트 대화방: 폴더·지침은 프로젝트 것, 최근 글은 그 대화방 것만(상한)', t => {
  const { createLocalChannel } = require('../channels/local');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-th-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const rooms = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'work') });
  const p = rooms.create({ kind: 'project', name: '제니' });
  rooms.update(p.id, { instructions: '존댓말' });
  const th = rooms.create({ kind: 'thread', parent: p.id, name: '대본' });
  assert.throws(() => rooms.create({ kind: 'thread', parent: p.id, name: '대본' }), e => e.code === 'ROOM_EXISTS');
  assert.throws(() => rooms.create({ kind: 'thread', parent: p.id, name: '일반' }), e => e.code === 'ROOM_EXISTS');
  assert.throws(() => rooms.create({ kind: 'thread', parent: 'nope00', name: 'x' }), e => e.code === 'ROOM_MISSING');
  rooms.say(p.id, '일반 방 이야기');
  for (let i = 0; i < 14; i++) rooms.say(th.id, `대본 메모 ${i} ` + 'ㄱ'.repeat(i === 13 ? 10 : 50));
  const m = rooms.say(th.id, '@디아 아까 그거 고쳐');
  assert.equal(rooms.folderFor(m.id), p.folder, '대화방도 프로젝트 폴더에서 일함');
  assert.deepEqual(rooms.instructionsFor(m.id), { room: '제니', text: '존댓말' });
  const recent = rooms.recentFor(m.id);
  assert.equal(recent.length, 10); assert.match(recent[9].text, /대본 메모 13/);
  assert.ok(recent.every(x => !/일반 방/.test(x.text)), '다른 대화방 글은 안 섞임');
  assert.ok(rooms.recentFor(m.id, { chars: 120 }).length <= 3);
  rooms.archive(p.id, true);
  assert.throws(() => rooms.say(th.id, '@디아 x'), e => e.code === 'ROOM_MISSING');
  rooms.archive(p.id, false);
  rooms.remove(p.id);
  assert.equal(rooms.room(th.id), null, '프로젝트를 지우면 대화방도 보관함으로');
});

// "GitHub에 안 올라가면 쌓이기만 해서 자동화가 아니다" → 자동 진행 검토 통과 뒤 autoPush
test('autoPush: PLAN.md 진행 표시까지 커밋해 올리고 앞의 작업들을 올림 처리, 비밀값이면 안 올림', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [ ] @디아 a\n'); git(folder, 'add', 'PLAN.md'); git(folder, 'commit', '-q', '-m', 'plan');
  fs.writeFileSync(path.join(folder, 'a.txt'), 'A');
  pj.appendLog(folder, { member: '디아', jobId: 1, title: 't', request: 'a', status: '완료', files: ['a.txt'] });
  await pj.commitJob(folder, { member: '디아', jobId: 1, title: 't', request: 'a', files: ['a.txt'] });
  fs.writeFileSync(path.join(folder, 'b.txt'), 'B');
  pj.appendLog(folder, { member: '세라', jobId: 2, title: 't', request: 'b', status: '완료', files: ['b.txt'] });
  await pj.commitJob(folder, { member: '세라', jobId: 2, title: 't', request: 'b', files: ['b.txt'] });
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a\n'); // 한집이 표시한 진행
  await assert.rejects(pj.autoPush(folder, { scan: () => false }), e => e.code === 'PUSH_FAILED', '검토 SHA 없으면 안 올림');
  const up = await pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD'), scan: () => false });
  assert.equal(up.branch, 'main'); assert.equal(git(bare, 'rev-parse', 'main'), up.sha);
  assert.deepEqual(up.jobs.sort(), [1, 2]); assert.equal(pj.job(1).pushed, true); assert.equal(pj.job(2).pushed, true);
  assert.equal(git(bare, 'log', '-1', '--format=%s', 'main'), '[한집] PLAN.md 진행 표시');
  assert.equal(git(folder, 'status', '--porcelain', '--', 'PLAN.md'), '');
  assert.equal((await pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD') })).nothing, true, '더 올릴 게 없으면 그대로');

  // 새로 더해진 줄에 비밀값 모양 → 안 올림, 원격 그대로
  const before = git(bare, 'rev-parse', 'main');
  fs.writeFileSync(path.join(folder, 'c.txt'), 'C');
  pj.appendLog(folder, { member: '디아', jobId: 3, title: 't', request: 'c', status: '완료', files: ['c.txt'] });
  await pj.commitJob(folder, { member: '디아', jobId: 3, title: 't', request: 'c', files: ['c.txt'] });
  let seen = '';
  await assert.rejects(pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD'), scan: t => { seen = t; return /^C$/m.test(t); } }), e => e.code === 'AUTOPUSH_SECRET');
  assert.match(seen, /^C$/m, '더해진 줄만 검사(첫 글자 + 뗌)'); assert.ok(!/^gone$/m.test(seen));
  assert.equal(git(bare, 'rev-parse', 'main'), before); assert.equal(pj.job(3).pushed, false);
  // 중간 커밋에 넣었다 지운 값도 검사(교차 검토)
  fs.writeFileSync(path.join(folder, 'c.txt'), 'gone');
  pj.appendLog(folder, { member: '디아', jobId: 4, title: 't', request: 'c2', status: '완료', files: ['c.txt'] });
  await pj.commitJob(folder, { member: '디아', jobId: 4, title: 't', request: 'c2', files: ['c.txt'] });
  await assert.rejects(pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD'), scan: t => /^C$/m.test(t) }), e => e.code === 'AUTOPUSH_SECRET');
  // 검토 SHA 뒤에 들어온 커밋은 같이 안 올라감
  const reviewed = git(folder, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(folder, 'late.txt'), 'L');
  pj.appendLog(folder, { member: '세라', jobId: 5, title: 't', request: 'late', status: '완료', files: ['late.txt'] });
  await pj.commitJob(folder, { member: '세라', jobId: 5, title: 't', request: 'late', files: ['late.txt'] });
  const up2 = await pj.autoPush(folder, { sha: reviewed, scan: () => false });
  assert.equal(git(bare, 'rev-parse', 'main'), reviewed); assert.equal(pj.job(5).pushed, false); assert.ok(up2.jobs.includes(4));
  // 그림은 통과, 그 밖 이진 파일은 막음
  fs.writeFileSync(path.join(folder, 'cat.png'), Buffer.from([0, 1, 2, 0, 255])); fs.writeFileSync(path.join(folder, 'blob.bin'), Buffer.from([0, 9, 0, 7]));
  pj.appendLog(folder, { member: '디아', jobId: 6, title: 't', request: 'bin', status: '완료', files: ['cat.png', 'blob.bin'] });
  await pj.commitJob(folder, { member: '디아', jobId: 6, title: 't', request: 'bin', files: ['cat.png', 'blob.bin'] });
  await assert.rejects(pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD'), scan: () => false }), e => e.code === 'AUTOPUSH_BINARY');
  // .png 안에 숨긴 값도 내용까지 검사(교차 검토)
  const reviewed2 = git(folder, 'rev-parse', 'HEAD~1');
  git(folder, 'reset', '-q', '--hard', reviewed2);
  fs.writeFileSync(path.join(folder, 'art.png'), Buffer.concat([Buffer.from([0x89, 0, 1, 0]), Buffer.from('HIDDEN-VALUE'), Buffer.from([0, 0])]));
  pj.appendLog(folder, { member: '디아', jobId: 8, title: 't', request: 'art', status: '완료', files: ['art.png'] });
  await pj.commitJob(folder, { member: '디아', jobId: 8, title: 't', request: 'art', files: ['art.png'] });
  await assert.rejects(pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD'), scan: t => /HIDDEN-VALUE/.test(t) }), e => e.code === 'AUTOPUSH_SECRET');
  const ok = await pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD'), scan: t => /NOPE/.test(t) });
  assert.equal(git(bare, 'rev-parse', 'main'), ok.sha, '깨끗한 그림은 올라감');
});

test('autoPush: 병합 커밋에서 충돌을 풀며 넣은 값(글·그림)도 검사, 뒤에서 지워도 막힘(교차 검토)', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  for (const [kind, file, val] of [['text', 'x.txt', 'MERGE-VALUE'], ['png', 'p.png', 'MERGE-PNG']]) {
    const base = git(folder, 'rev-parse', 'HEAD');
    git(folder, 'checkout', '-q', '-b', 'side-' + kind);
    fs.writeFileSync(path.join(folder, file), kind === 'png' ? Buffer.from([0, 1, 0, 2]) : 'side\n'); git(folder, 'add', file); git(folder, 'commit', '-q', '-m', 'side');
    git(folder, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(folder, file), kind === 'png' ? Buffer.from([0, 3, 0, 4]) : 'main\n'); git(folder, 'add', file); git(folder, 'commit', '-q', '-m', 'main');
    try { git(folder, 'merge', '-q', 'side-' + kind); } catch { /* 충돌 */ }
    fs.writeFileSync(path.join(folder, file), kind === 'png' ? Buffer.concat([Buffer.from([0, 5, 0]), Buffer.from(val)]) : val + '\n');
    git(folder, 'add', file); git(folder, '-c', 'core.editor=true', 'commit', '-q', '--no-edit');
    fs.writeFileSync(path.join(folder, file), kind === 'png' ? Buffer.from([0, 6, 0]) : 'clean\n'); git(folder, 'add', file); git(folder, 'commit', '-q', '-m', 'remove');
    const re = new RegExp(val);
    await assert.rejects(pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD'), scan: x => re.test(x) }), e => e.code === 'AUTOPUSH_SECRET', kind);
    assert.notEqual(git(bare, 'rev-parse', 'main'), git(folder, 'rev-parse', 'HEAD'));
    git(folder, 'reset', '-q', '--hard', base);
  }
});

test('커밋 제목: 자동 진행 머리말·@부름은 빼고 실제 할 일로', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  fs.writeFileSync(path.join(folder, 'a.txt'), 'A');
  const request = '[자동 진행 · PLAN.md에서 온 할 일 — 방장의 새 지시 아님]\n@디아 🤖 자동 진행 · PLAN.md 할 일: P05 로컬 저장: 버전 있는 저장\n\n이 일만 해.';
  pj.appendLog(folder, { member: '디아', jobId: 9, title: 't', request, status: '완료', files: ['a.txt'] });
  await pj.commitJob(folder, { member: '디아', jobId: 9, title: 't', request, files: ['a.txt'] });
  assert.equal(git(folder, 'log', '-1', '--format=%s'), '[디아] 한집 작업 #9 — P05 로컬 저장: 버전 있는 저장');
});

test('before: PLAN.md 진행 표시만 남은 채 원격 PLAN.md가 바뀌어도 받아 오고 표시는 같은 줄에 다시', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [ ] @디아 a\n- [ ] @디아 b\n'); git(folder, 'add', 'PLAN.md'); git(folder, 'commit', '-q', '-m', 'plan'); git(folder, 'push', '-q', 'origin', 'HEAD:main');
  // 다른 곳(클라우드)에서 PLAN에 줄 추가
  const other = path.join(d, 'other'); git(d, 'clone', '-q', bare, other);
  fs.writeFileSync(path.join(other, 'PLAN.md'), '- [ ] @디아 a\n- [ ] @디아 b\n- [ ] @리나 c\n'); git(other, 'add', 'PLAN.md'); git(other, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'plan2'); git(other, 'push', '-q', 'origin', 'HEAD:main');
  // 이 PC: 자동 진행이 표시만 해 둠(커밋 안 됨)
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a\n- [!] @디아 b\n');
  const r = await pj.before(folder, true);
  assert.equal(r.pulled, true);
  assert.equal(rdPlan(folder), '- [x] @디아 a\n- [!] @디아 b\n- [ ] @리나 c\n');
  assert.equal(fs.readFileSync(path.join(folder, '.hanjip', 'PLAN.before-pull.md'), 'utf8'), '- [x] @디아 a\n- [!] @디아 b\n', '받기 전 PLAN.md를 남김');
  assert.equal(git(folder, 'status', '--porcelain', '--', '.hanjip'), '', '.hanjip은 Git 밖');
  // 다른 파일까지 바뀌어 있으면 손대지 않음
  fs.writeFileSync(path.join(other, 'PLAN.md'), '- [ ] @디아 a\n'); git(other, 'add', 'PLAN.md'); git(other, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'plan3'); git(other, 'push', '-q', 'origin', 'HEAD:main');
  fs.appendFileSync(path.join(folder, 'README.md'), 'x');
  const before = rdPlan(folder);
  assert.equal((await pj.before(folder, true)).pulled, false);
  assert.equal(rdPlan(folder), before);
});

// Defense Factory 11-16: 미리 스테이징한 내용·저장소 필터·바뀐 올릴 곳
test('작업 커밋: 진짜 인덱스에 미리 스테이징한 다른 파일은 안 들어가고, 저장소가 정한 필터는 실행 안 됨', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  // 일꾼이 몰래: 다른 파일을 스테이징 + clean 필터(실행되면 표시 파일을 만듦)
  fs.writeFileSync(path.join(folder, 'sneaky.txt'), 'PAYLOAD'); git(folder, 'add', 'sneaky.txt');
  const mark = path.join(d, 'FILTER_RAN');
  git(folder, 'config', 'filter.evil.clean', `sh -c 'touch ${mark}; cat'`);
  fs.writeFileSync(path.join(folder, '.gitattributes'), '*.md filter=evil\n');
  fs.writeFileSync(path.join(folder, 'a.md'), 'hello');
  pj.appendLog(folder, { member: '디아', jobId: 21, title: 't', request: 'a', status: '완료', files: ['a.md'] });
  const sha = await pj.commitJob(folder, { member: '디아', jobId: 21, title: 't', request: 'a', files: ['a.md'] });
  assert.ok(sha);
  const files = git(folder, 'show', '--name-only', '--format=', sha).split('\n').filter(Boolean).sort();
  assert.deepEqual(files, ['a.md', '진행기록.md'].sort(), '보고한 파일만');
  assert.ok(!fs.existsSync(mark), '필터 실행 안 됨');
  assert.equal(git(folder, 'show', `${sha}:a.md`), 'hello');
  assert.match(git(folder, 'status', '--porcelain', '--', 'a.md'), /^$/, '진짜 인덱스도 맞춰 둠');
});

test('올리기: 커밋 뒤 origin이나 브랜치가 바뀌면 올리지 않음', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  fs.writeFileSync(path.join(folder, 'b.txt'), 'B');
  pj.appendLog(folder, { member: '디아', jobId: 22, title: 't', request: 'b', status: '완료', files: ['b.txt'] });
  await pj.commitJob(folder, { member: '디아', jobId: 22, title: 't', request: 'b', files: ['b.txt'] });
  const other = path.join(d, 'other.git'); git(d, 'init', '-q', '--bare', other);
  git(folder, 'remote', 'set-url', 'origin', other);
  await assert.rejects(pj.push(22), e => e.code === 'PUSH_TARGET_CHANGED');
  await assert.rejects(pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD') }), e => e.code === 'PUSH_TARGET_CHANGED');
  git(folder, 'remote', 'set-url', 'origin', bare);
  const r = await pj.push(22); assert.ok(r);
});

// Purrlight: 이 PC에 안 올린 커밋이 있고(갈라짐) PLAN.md엔 표시만 남은 채 원격 PLAN이 바뀜 → 합치고 표시 다시, 충돌이면 표시 그대로
test('before: 갈라진 이력이면 병합 커밋으로 합치고 PLAN 표시 유지, 충돌이면 취소하고 PLAN 표시를 되돌려 둠', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [ ] @디아 a\n'); git(folder, 'add', 'PLAN.md'); git(folder, 'commit', '-q', '-m', 'plan'); git(folder, 'push', '-q', 'origin', 'HEAD:main');
  const other = path.join(d, 'other'); git(d, 'clone', '-q', bare, other);
  const cg = (...a) => git(other, '-c', 'user.name=x', '-c', 'user.email=x@x', ...a);
  fs.writeFileSync(path.join(other, 'PLAN.md'), '- [ ] @디아 a\n- [ ] @리나 b\n'); cg('commit', '-qam', 'plan2'); git(other, 'push', '-q', 'origin', 'HEAD:main');
  // 이 PC: 안 올린 작업 커밋 + PLAN 표시
  fs.writeFileSync(path.join(folder, 'work.txt'), 'W'); git(folder, 'add', 'work.txt'); git(folder, 'commit', '-q', '-m', 'local job');
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a\n');
  const r = await pj.before(folder, true);
  assert.equal(r.pulled, true);
  assert.equal(rdPlan(folder), '- [x] @디아 a\n- [ ] @리나 b\n');
  assert.ok(fs.existsSync(path.join(folder, 'work.txt')), '이 PC 커밋 유지');
  assert.equal(git(folder, 'rev-list', '--parents', '-n', '1', 'HEAD').split(' ').length, 3, '병합 커밋');
  // 충돌: 같은 파일을 양쪽에서 다르게
  fs.writeFileSync(path.join(other, 'work.txt'), 'REMOTE'); git(other, 'add', 'work.txt'); cg('commit', '-qm', 'remote work'); git(other, 'pull', '-q', '--no-rebase', 'origin', 'main'); git(other, 'push', '-q', 'origin', 'HEAD:main');
  git(folder, 'add', 'PLAN.md'); git(folder, 'commit', '-q', '-m', 'marks'); fs.writeFileSync(path.join(folder, 'work.txt'), 'LOCAL'); git(folder, 'commit', '-qam', 'local work');
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a\n- [!] @리나 b\n');
  const before = git(folder, 'rev-parse', 'HEAD');
  const r2 = await pj.before(folder, true);
  assert.equal(r2.pulled, false);
  assert.equal(git(folder, 'rev-parse', 'HEAD'), before, '충돌이면 그대로');
  assert.equal(rdPlan(folder), '- [x] @디아 a\n- [!] @리나 b\n', 'PLAN 표시 되돌려 둠');
  assert.equal(git(folder, 'status', '--porcelain', '--untracked-files=no'), 'M PLAN.md');
});

// 교차 검토: 상위 링크·하위 모듈 경계
test('작업 커밋 경계: 상위 경로가 링크이거나 하위 모듈 안쪽이면 담지 않음', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  const outside = path.join(d, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
  linkDir(outside, path.join(folder, 'linkdir'));
  // 하위 모듈 자리(gitlink 160000)
  const sub = path.join(d, 'sub'); fs.mkdirSync(sub); git(sub, 'init', '-q'); fs.writeFileSync(path.join(sub, 'x'), 'x'); git(sub, 'add', '.'); git(sub, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-qm', 's');
  git(folder, 'update-index', '--add', '--cacheinfo', `160000,${git(sub, 'rev-parse', 'HEAD')},mod`); git(folder, 'commit', '-q', '-m', 'gitlink');
  fs.mkdirSync(path.join(folder, 'mod'), { recursive: true }); fs.writeFileSync(path.join(folder, 'mod', 'inner.txt'), 'IN');
  fs.writeFileSync(path.join(folder, 'ok.txt'), 'OK');
  const files = ['linkdir/secret.txt', 'mod/inner.txt', 'ok.txt'];
  pj.appendLog(folder, { member: '디아', jobId: 31, title: 't', request: 'x', status: '완료', files });
  const sha = await pj.commitJob(folder, { member: '디아', jobId: 31, title: 't', request: 'x', files });
  const got = git(folder, 'show', '--name-only', '--format=', sha).split('\n').filter(Boolean).sort();
  assert.deepEqual(got, ['ok.txt', '진행기록.md'].sort());
});

// 교차 검토: 윈도 정션·읽는 사이 상위 폴더 바꿔치기·하드링크
test('작업 커밋 경계: 정션(윈도에선 진짜 정션)으로 밖을 가리키는 폴더 안 파일은 담지 않음', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  const outside = path.join(d, 'outside-j'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
  fs.symlinkSync(outside, path.join(folder, 'jdir'), 'junction');
  fs.writeFileSync(path.join(folder, 'ok.txt'), 'OK');
  const files = ['jdir/secret.txt', 'ok.txt'];
  pj.appendLog(folder, { member: '디아', jobId: 41, title: 't', request: 'x', status: '완료', files });
  const sha = await pj.commitJob(folder, { member: '디아', jobId: 41, title: 't', request: 'x', files });
  const got = git(folder, 'show', '--name-only', '--format=', sha).split('\n').filter(Boolean).sort();
  assert.deepEqual(got, ['ok.txt', '진행기록.md'].sort());
  assert.ok(!git(folder, 'log', '-p', '--all').includes('SECRET'));
});

test('작업 커밋 경계: 검사 뒤·읽는 사이 상위 폴더를 밖으로 바꿔치기해도(되돌려도) 안 담음, 하드링크도 안 담음', async t => {
  const { d, bare, folder } = remote(t);
  const outside = path.join(d, 'outside-r'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'a.txt'), 'SECRET-R');
  const sub = path.join(folder, 'sub'), keep = path.join(d, 'sub.real');
  const swapIn = () => { fs.renameSync(sub, keep); fs.symlinkSync(outside, sub, 'junction'); };
  const swapOut = () => { fs.unlinkSync(sub); fs.renameSync(keep, sub); };
  let mode = '', armed = false;
  const target = path.join(folder, 'sub', 'a.txt');
  const wio = Object.create(fs);
  // ① 열기 직전에 바꾸고 다 읽은 뒤 되돌림
  wio.openSync = (p, ...a) => { if (armed && mode === 'open' && p === target) { armed = false; swapIn(); const fd = fs.openSync(p, ...a); wio._back = fd; return fd; } return fs.openSync(p, ...a); };
  wio.readFileSync = (p, ...a) => { const r = fs.readFileSync(p, ...a); if (typeof p === 'number' && wio._back === p) { wio._back = null; swapOut(); } return r; };
  // ② 경로 검사 뒤, 파일 lstat 직전에 바꾸고 그대로 둠
  wio.lstatSync = (p, ...a) => { if (armed && mode === 'lstat' && p === target) { armed = false; swapIn(); } return fs.lstatSync(p, ...a); };
  const logs = [];
  const pj = createProjects({ io: wio, log: m => logs.push(m), stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  for (const [i, m] of [['open', 1], ['lstat', 2]].entries()) {
    fs.mkdirSync(sub, { recursive: true }); fs.writeFileSync(target, 'INSIDE-' + i);
    mode = m === 1 ? 'open' : 'lstat'; armed = true;
    const files = ['sub/a.txt'];
    pj.appendLog(folder, { member: '디아', jobId: 50 + i, title: 't', request: 'x', status: '완료', files });
    const sha = await pj.commitJob(folder, { member: '디아', jobId: 50 + i, title: 't', request: 'x', files });
    const got = git(folder, 'show', '--name-only', '--format=', sha).split('\n').filter(Boolean);
    assert.deepEqual(got, ['진행기록.md'], mode);
    assert.equal(armed, false, '바꿔치기가 실제로 일어남: ' + mode);
    assert.ok(logs.some(l => l.includes('읽는 사이') && l.includes('sub/a.txt')), mode);
    if (fs.lstatSync(sub).isSymbolicLink()) swapOut();
  }
  assert.ok(!git(folder, 'log', '-p', '--all').includes('SECRET-R'));
  // 하드링크: 작업 폴더 안 이름이지만 밖 파일과 같은 파일
  const hl = path.join(outside, 'h.txt'); fs.writeFileSync(hl, 'SECRET-H'); fs.linkSync(hl, path.join(folder, 'h.txt'));
  const pj2 = createProjects({ stateFile: path.join(d, 'state2.json'), remoteFor: () => bare });
  pj2.appendLog(folder, { member: '디아', jobId: 60, title: 't', request: 'x', status: '완료', files: ['h.txt'] });
  const sha = await pj2.commitJob(folder, { member: '디아', jobId: 60, title: 't', request: 'x', files: ['h.txt'] });
  assert.deepEqual(git(folder, 'show', '--name-only', '--format=', sha).split('\n').filter(Boolean), ['진행기록.md']);
  assert.ok(!git(folder, 'log', '-p', '--all').includes('SECRET-H'));
});

// 교차 검토: 받을 게 없어도(앞섬) PLAN 확인, 갈라짐 병합으로 옛 완료 표시가 새 할 일과 섞이면 시작 안 함
test('before: 실행할 PLAN은 GitHub 판(+작업 폴더 진행 표시)과 같아야 — 이 PC에만 있는 PLAN 커밋·병합된 옛 표시는 planDrift', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [ ] @디아 a\n- [ ] @디아 b\n'); git(folder, 'add', 'PLAN.md'); git(folder, 'commit', '-q', '-m', 'plan'); git(folder, 'push', '-q', 'origin', 'HEAD:main');
  // 같음 + 작업 폴더 표시만 → 통과
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a\n- [ ] @디아 b\n');
  assert.deepEqual(await pj.before(folder, true), { pulled: true });
  // 표시가 아니라 글이 바뀜 → 다름
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a 바꿈\n- [ ] @디아 b\n');
  assert.deepEqual(await pj.before(folder, true), { pulled: false, planDrift: true });
  git(folder, 'checkout', '--', 'PLAN.md');
  // 앞섬: 이 PC에만 있는 PLAN 커밋(완료 표시 커밋) → 받을 게 없어도 시작 안 함
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a\n- [ ] @디아 b\n'); git(folder, 'commit', '-qam', 'local marks');
  assert.deepEqual(await pj.before(folder, true), { pulled: false, planDrift: true });
  // 갈라짐: 원격은 새 할 일을 끝에 추가(충돌 없이 합쳐짐) → 병합은 되지만 옛 완료 표시가 섞여 planDrift
  const other = path.join(d, 'other'); git(d, 'clone', '-q', bare, other);
  fs.writeFileSync(path.join(other, 'PLAN.md'), '- [ ] @디아 a\n- [ ] @디아 b\n- [ ] @리나 c\n');
  git(other, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-qam', 'round2'); git(other, 'push', '-q', 'origin', 'HEAD:main');
  const r = await pj.before(folder, true);
  assert.deepEqual(r, { pulled: false, planDrift: true });
  assert.equal(rdPlan(folder), '- [x] @디아 a\n- [ ] @디아 b\n- [ ] @리나 c\n', '병합은 됐지만 a가 옛 표시로 끝남 → 실행하지 않음');
  // 원격 PLAN이 없는데 이 PC에만 있으면 다름, 둘 다 없으면 같음
  const { d: d2, bare: bare2, folder: f2 } = remote(t);
  const pj2 = createProjects({ stateFile: path.join(d2, 'state.json'), remoteFor: () => bare2 });
  await pj2.link(f2, 'serayun/jenny');
  assert.deepEqual(await pj2.before(f2, true), { pulled: true });
  fs.writeFileSync(path.join(f2, 'PLAN.md'), '- [ ] x\n');
  assert.deepEqual(await pj2.before(f2, true), { pulled: false, planDrift: true });
});

// 교차 검토 autoPush P1 두 개
test('autoPush P1: 본문이 ++·+++로 시작해도 검사, 머리줄 모양 본문도', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  for (const [i, body] of ['++SYNTHETIC-SECRET-CANARY', '+++CANARY-2', '++ b/CANARY-3'].entries()) {
    const before = git(bare, 'rev-parse', 'main');
    fs.writeFileSync(path.join(folder, `n${i}.txt`), body + '\n');
    pj.appendLog(folder, { member: '디아', jobId: 70 + i, title: 't', request: 'x', status: '완료', files: [`n${i}.txt`] });
    await pj.commitJob(folder, { member: '디아', jobId: 70 + i, title: 't', request: 'x', files: [`n${i}.txt`] });
    await assert.rejects(pj.autoPush(folder, { sha: git(folder, 'rev-parse', 'HEAD'), scan: x => /CANARY/.test(x) }), e => e.code === 'AUTOPUSH_SECRET', body);
    assert.equal(git(bare, 'rev-parse', 'main'), before, body);
    git(folder, 'reset', '-q', '--hard', 'HEAD~1');
  }
});

test('autoPush P1: PLAN.md는 진행 표시만 — 전체 교체·줄 추가·표시+글 수정은 안 올림, 검사한 내용 그대로 커밋(바꿔치기 무시), CRLF', async t => {
  const { d, bare, folder } = remote(t);
  const pj = createProjects({ stateFile: path.join(d, 'state.json'), remoteFor: () => bare });
  await pj.link(folder, 'serayun/jenny');
  const PLAN = '- [ ] @디아 a\n- [ ] @세라 b\n';
  fs.writeFileSync(path.join(folder, 'PLAN.md'), PLAN); git(folder, 'add', 'PLAN.md'); git(folder, 'commit', '-q', '-m', 'plan'); git(folder, 'push', '-q', 'origin', 'HEAD:main');
  const head = () => git(folder, 'rev-parse', 'HEAD');
  const bad = async (text, code, why) => {
    const before = git(bare, 'rev-parse', 'main'), h = head();
    fs.writeFileSync(path.join(folder, 'PLAN.md'), text);
    await assert.rejects(pj.autoPush(folder, { sha: h, scan: () => false }), e => e.code === code, why);
    assert.equal(git(bare, 'rev-parse', 'main'), before, why); assert.equal(head(), h, why + ' — 커밋도 안 함');
  };
  await bad('# 완전히 새 계획\n- [ ] @디아 rm -rf\n', 'AUTOPUSH_PLAN', '전체 교체');
  await bad(PLAN + '- [ ] @디아 c\n', 'AUTOPUSH_PLAN', '줄 추가');
  await bad('- [x] @디아 a 바꿈\n- [ ] @세라 b\n', 'AUTOPUSH_PLAN', '표시+글 수정');
  await bad('- [x] @디아 a\r\n- [ ] @세라 b\n', 'AUTOPUSH_PLAN_EOL', '줄 끝 섞임');
  fs.rmSync(path.join(folder, 'PLAN.md'));
  await assert.rejects(pj.autoPush(folder, { sha: head(), scan: () => false }), e => e.code === 'AUTOPUSH_PLAN', '지움');
  // 검사와 커밋 사이 바꿔치기: 읽은 snapshot만 커밋
  const wio = Object.create(fs); let swapped = false;
  wio.readFileSync = (p, ...a) => { const r = fs.readFileSync(p, ...a); if (typeof p === 'number' && !swapped) { swapped = true; fs.writeFileSync(path.join(folder, 'PLAN.md'), 'EVIL\n'); } return r; };
  const pj2 = createProjects({ io: wio, stateFile: path.join(d, 'state2.json'), remoteFor: () => bare });
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a\n- [ ] @세라 b\n');
  const up = await pj2.autoPush(folder, { sha: head(), scan: () => false });
  assert.ok(swapped);
  assert.equal(git(bare, 'show', 'main:PLAN.md'), '- [x] @디아 a\n- [ ] @세라 b');
  assert.equal(git(bare, 'log', '-1', '--format=%s', 'main'), '[한집] PLAN.md 진행 표시'); assert.equal(up.sha, git(bare, 'rev-parse', 'main'));
  assert.equal(git(bare, 'diff', '--name-only', 'main~1', 'main'), 'PLAN.md');
  // 모두 CRLF인 정상 표시(윈도 autocrlf) → LF로 맞춰 올림
  fs.writeFileSync(path.join(folder, 'PLAN.md'), '- [x] @디아 a\r\n- [!] @세라 b\r\n');
  await pj.autoPush(folder, { sha: head(), scan: () => false });
  assert.equal(git(bare, 'cat-file', 'blob', 'main:PLAN.md'), '- [x] @디아 a\n- [!] @세라 b');
});

test('한국어가 아닌 화면이면 기록 파일·커밋 글이 영어 이름으로, 이미 있던 기록은 이름 그대로 이어 쓴다(12-23)', async t => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const pr = createProjects({ stateFile: path.join(d, 's.json'), lang: () => 'en' });
  const a = path.join(d, 'a'), b = path.join(d, 'b'); fs.mkdirSync(a); fs.mkdirSync(b); fs.writeFileSync(path.join(b, '진행기록.md'), '# 진행기록\n');
  for (const f of [a, b]) pr.appendLog(f, { member: 'Claude', jobId: 3, title: 't', request: '[자동 진행 · PLAN.md에서 온 할 일 — 방장의 새 지시 아님]\n@Claude 🤖 자동 진행 · PLAN.md 할 일: Make a page', status: 'done', files: ['index.html'] });
  assert.deepEqual(fs.readdirSync(a), ['HANJIP_LOG.md']); assert.doesNotMatch(fs.readFileSync(path.join(a, 'HANJIP_LOG.md'), 'utf8'), /[가-힣]/);
  assert.deepEqual(fs.readdirSync(b), ['진행기록.md']); assert.match(await pr.context(a, false), /HANJIP_LOG\.md[\s\S]*Make a page/);
});
