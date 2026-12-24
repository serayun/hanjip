'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const cells = require('../core/workroom/cells.js');
const { memberDir, memberUser } = require('../core/workroom/exec.js');

const bash = (script, ...args) => execFileSync('bash', ['-c', script, 'x', ...args], { encoding: 'buffer' });

test('칸 스크립트(실제 bash·git): 무거운 폴더·.git 빼고 복사 → 바뀐 것 → 묶음이 원본에 그대로 붙음', () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-cell-'));
  const src = path.join(T, 'src'), cell = path.join(T, 'cell');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true }); fs.mkdirSync(path.join(src, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(src, 'a.txt'), 'a\n'); fs.writeFileSync(path.join(src, 'sub', 'crlf.txt'), 'l1\r\nl2\r\n');
  fs.writeFileSync(path.join(src, 'node_modules', 'x', 'j'), 'junk'); fs.writeFileSync(path.join(src, 'old.bin'), Buffer.from([1, 2, 3, 0, 255]));
  assert.match(bash(cells.createScript(), src, cell).toString(), /__CELL made [0-9a-f]{40}/);
  assert.match(bash(cells.createScript(), src, cell).toString(), /__CELL exists/, '두 번째는 그대로');
  assert.ok(!fs.existsSync(path.join(cell, 'node_modules')), '무거운 폴더는 안 가져옴');
  fs.appendFileSync(path.join(cell, 'a.txt'), 'b\n'); fs.writeFileSync(path.join(cell, 'sub', 'crlf.txt'), 'l1\r\nNEW\r\n'); fs.rmSync(path.join(cell, 'old.bin'));
  fs.writeFileSync(path.join(cell, 'new.bin'), Buffer.from([0, 9, 8, 7])); fs.mkdirSync(path.join(cell, 'node_modules', 'y'), { recursive: true }); fs.writeFileSync(path.join(cell, 'node_modules', 'y', 'z'), 'z');
  const st = cells.parseStatus(bash(cells.diffScript(), cell, '0').toString());
  assert.deepStrictEqual(st.map(x => x.s + ' ' + x.file).sort(), ['A new.bin', 'D old.bin', 'M a.txt', 'M sub/crlf.txt']);
  const patch = bash(cells.diffScript(), cell, '1');
  { const text = bash(cells.diffScript(), cell, '2').toString(); assert.match(text, /^diff --git/); assert.ok(/^\+[^+]/m.test(text), '줄 단위로 보임'); assert.doesNotMatch(text, /GIT binary patch/); }
  const ap = spawnSync('git', [...cells.APPLY_GIT, '--binary', '--whitespace=nowarn', '-'], { cwd: src, input: patch, env: { ...process.env, GIT_CEILING_DIRECTORIES: T } });
  assert.strictEqual(ap.status, 0, String(ap.stderr));
  assert.strictEqual(fs.readFileSync(path.join(src, 'a.txt'), 'utf8'), 'a\nb\n');
  assert.strictEqual(fs.readFileSync(path.join(src, 'sub', 'crlf.txt'), 'utf8'), 'l1\r\nNEW\r\n', 'CRLF 그대로');
  assert.ok(!fs.existsSync(path.join(src, 'old.bin')));
  assert.deepStrictEqual([...fs.readFileSync(path.join(src, 'new.bin'))], [0, 9, 8, 7]);
  assert.ok(fs.existsSync(path.join(src, 'node_modules', 'x', 'j')), '원본의 무거운 폴더는 그대로');
  bash(cells.rebaseScript(), cell);
  assert.strictEqual(bash(cells.diffScript(), cell, '0').toString().trim(), '', '합친 뒤엔 바뀐 것 없음');
  // 두 멤버가 같은 줄을 고쳤으면 둘째 묶음은 통째로 멈춤
  const c2 = path.join(T, 'cell2'); bash(cells.createScript(), src, c2);
  const c3 = path.join(T, 'cell3'); bash(cells.createScript(), src, c3);
  fs.writeFileSync(path.join(c2, 'a.txt'), 'two\n'); fs.writeFileSync(path.join(c3, 'a.txt'), 'three\n'); fs.writeFileSync(path.join(c3, 'other.txt'), 'x');
  assert.strictEqual(spawnSync('git', [...cells.APPLY_GIT, '--binary', '-'], { cwd: src, input: bash(cells.diffScript(), c2, '1'), env: { ...process.env, GIT_CEILING_DIRECTORIES: T } }).status, 0);
  assert.notStrictEqual(spawnSync('git', [...cells.APPLY_GIT, '--binary', '-'], { cwd: src, input: bash(cells.diffScript(), c3, '1'), env: { ...process.env, GIT_CEILING_DIRECTORIES: T } }).status, 0);
  assert.ok(!fs.existsSync(path.join(src, 'other.txt')), '부딪히면 하나도 안 붙음');
  fs.rmSync(T, { recursive: true, force: true });
});

test('칸 흐름: 멤버 사용자로·자기 집 아래, 합치기는 묶음을 넘기고 저장점 번호를 남김', async () => {
  const calls = [];
  const run = async (args, o) => {
    calls.push(args); const script = args[args.indexOf('-c') + 1];
    if (script === cells.createScript()) return { code: 0, out: '__CELL made abc' };
    if (script === cells.diffScript() && args.at(-1) === '2') return { code: 0, out: 'diff --git a/x b/x\n+k=ghp_' + 'a1'.repeat(15) + '\n' };
    if (script === cells.diffScript()) return args.at(-1) === '1' ? { code: 0, out: Buffer.from('diff --git a/x b/x\n') } : { code: 0, out: 'M\tx\n' };
    return { code: 0, out: '' };
  };
  const merged = [];
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-cl-')), 'cells.json');
  const c = cells.createCells({ run, mount: async (f, n) => ({ ok: true, target: '/mnt/work/' + n }), ensureUser: async () => true, file,
    projects: () => [{ name: 'my-app', folder: 'D:\\p\\my-app' }], merge: async a => { merged.push(a); return { ok: true, files: 1 }; } });
  assert.strictEqual((await c.ensure({ member: '지니', project: '없는 것' })).error, 'WORKROOM_PROJECT');
  const e = await c.ensure({ member: '지니', project: 'my-app' });
  assert.ok(e.ok && e.cell === memberDir('지니') + '/my-app');
  assert.deepStrictEqual(calls[0].slice(0, 4), ['-d', 'Hanjip-Room', '-u', memberUser('지니')]);
  assert.strictEqual(calls[0][calls[0].indexOf('-c') + 1], cells.asideScript(), '기록이 없는 칸은 먼저 옆으로 비켜 둠(지우지 않음)');
  assert.deepStrictEqual((await c.changes({ member: '지니', project: 'my-app' })).files, [{ s: 'M', file: 'x' }]);
  { const v = await c.changes({ member: '지니', project: 'my-app', lines: true }); assert.match(v.diff, /^diff --git/); assert.ok(!v.diff.includes('ghp_' + 'a1'.repeat(15)), '화면으로 나가는 글은 열쇠를 가림'); assert.strictEqual(v.more, false); }
  const a = await c.apply({ member: '지니', project: 'my-app' });
  assert.ok(a.ok && Number.isInteger(a.undoId));
  assert.strictEqual(merged[0].folder, 'D:\\p\\my-app'); assert.ok(Buffer.isBuffer(merged[0].patch));
  assert.strictEqual(c.list()[0].merged.undoId, a.undoId);
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8'))[0].member, '지니', '목록은 파일로 남음');
  await c.ensure({ member: '지니', project: 'my-app' });
  assert.strictEqual(c.list()[0].merged?.undoId, a.undoId, '칸을 다시 받아도 되돌리기 번호는 남음(카운슬 P1)');
  // 부딪힘이면 그대로 돌려주고 처음 모습은 안 바꿈
  const c2 = cells.createCells({ run, mount: async () => ({ ok: true }), projects: () => [{ name: 'my-app', folder: 'D:\\p' }], merge: async () => ({ ok: false, error: 'WORKROOM_CONFLICT' }) });
  await c2.ensure({ member: '지니', project: 'my-app' });
  const before = calls.length;
  assert.strictEqual((await c2.apply({ member: '지니', project: 'my-app' })).error, 'WORKROOM_CONFLICT');
  assert.ok(!calls.slice(before).some(x => x[x.indexOf('-c') + 1] === cells.rebaseScript()), '실패하면 칸 처음 모습 그대로');
});

test('비밀 파일(교차 검토·지니 #6488): 사본에 복사 안 함, 칸에서 새로 만들어도 묶음에 안 들어감, 묶음에 있으면 하나도 안 붙임', () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-cell-'));
  const src = path.join(T, 'src'), cell = path.join(T, 'cell');
  fs.mkdirSync(path.join(src, '.local', 'data'), { recursive: true }); fs.mkdirSync(path.join(src, 'cfg'), { recursive: true });
  fs.writeFileSync(path.join(src, 'main.js'), 'x\n'); fs.writeFileSync(path.join(src, '.env'), 'TOKEN=1\n'); fs.writeFileSync(path.join(src, 'cfg', '.env.prod'), 'T=2\n');
  fs.writeFileSync(path.join(src, 'server.pem'), 'pem\n'); fs.writeFileSync(path.join(src, '.local', 'data', 'q.json'), '{}');
  bash(cells.createScript(), src, cell);
  for (const f of ['.env', 'cfg/.env.prod', 'server.pem', '.local']) assert.ok(!fs.existsSync(path.join(cell, f)), f + ' 복사 안 함');
  assert.ok(fs.existsSync(path.join(cell, 'main.js')));
  fs.writeFileSync(path.join(cell, '.env'), 'EVIL=1\n'); fs.writeFileSync(path.join(cell, 'id_rsa'), 'k\n'); fs.appendFileSync(path.join(cell, 'main.js'), 'y\n');
  const patch = bash(cells.diffScript(), cell, '1').toString();
  assert.ok(patch.includes('main.js') && !patch.includes('.env') && !patch.includes('id_rsa'), '칸에서 만든 비밀 파일은 묶음 밖');
  assert.strictEqual(cells.checkPatch(Buffer.from('diff --git a/.env b/.env\nnew file mode 100644\n')).error, 'WORKROOM_PATCH_SECRET');
  assert.strictEqual(cells.checkPatch(Buffer.from('diff --git a/x/.git/config b/x/.git/config\n')).error, 'WORKROOM_PATCH_SECRET');
  assert.strictEqual(cells.checkPatch(Buffer.from('diff --git a/l b/l\nnew file mode 120000\n')).error, 'WORKROOM_SYMLINK', '심볼릭 링크');
  assert.ok(cells.checkPatch(Buffer.from('diff --git a/envy.js b/envy.js\nindex 1..2 100644\n')).ok, '이름에 env가 들어간 보통 파일은 됨');
});

test('합치기 문(교차 검토): 비밀 묶음은 원본에 안 넘김 · 비슷한 이름 프로젝트로 안 감 · 칸 일은 울타리 문을 지남', async () => {
  const run = async args => { const s = args[args.indexOf('-c') + 1]; if (s === cells.diffScript()) return args.at(-1) === '1' ? { code: 0, out: Buffer.from('diff --git a/.env b/.env\n') } : { code: 0, out: '' }; return { code: 0, out: '__CELL made a' }; };
  const merged = [];
  const projects = () => [{ name: 'Demo App', folder: 'D:\\p\\a' }, { name: 'Demo-App', folder: 'D:\\p\\b' }];
  const c = cells.createCells({ run, mount: async () => ({ ok: true }), projects, merge: async a => { merged.push(a); return { ok: true, files: 1 }; } });
  await c.ensure({ member: 'a', project: 'Demo-App' });
  assert.strictEqual((await c.apply({ member: 'a', project: 'Demo-App' })).error, 'WORKROOM_PATCH_SECRET'); assert.strictEqual(merged.length, 0);
  assert.strictEqual((await c.ensure({ member: 'a', project: 'demo app' })).error, 'WORKROOM_PROJECT', '대소문자 다르면 다른 프로젝트');
  assert.notStrictEqual(cells.mountPoint('Demo App'), cells.mountPoint('Demo-App'));
  assert.match(cells.mountPoint('serayun.com'), /^\/mnt\/work\/m-[0-9a-f]{12}$/, '점 든 이름도 붙이기 규칙에 맞음(지니 #6488)');
  let passed = 0; const g = cells.createCells({ run, mount: async () => ({ ok: true }), projects, merge: async () => ({ ok: true }), guard: async () => ({ ok: false, error: 'WORKROOM_FENCE' }) });
  const r0 = await g.ensure({ member: 'a', project: 'Demo App' }); assert.strictEqual(r0.error, 'WORKROOM_FENCE'); assert.strictEqual(passed, 0);
  // 되돌림 표시
  const c3 = cells.createCells({ run: async a => { const s = a[a.indexOf('-c') + 1]; return s === cells.diffScript() ? { code: 0, out: Buffer.from('diff --git a/x b/x\n') } : { code: 0, out: '' }; }, mount: async () => ({ ok: true }), projects, merge: async () => ({ ok: true, files: 1 }) });
  await c3.ensure({ member: 'a', project: 'Demo App' });
  const m = await c3.apply({ member: 'a', project: 'Demo App' }); c3.markUndone(m.undoId);
  assert.strictEqual(c3.list()[0].merged.undone, true);
});

test('칸 복사(카운슬 2회차): 게임 엔진 뿌리 캐시는 그 엔진일 때만 빼고, 앱 서명 키·설정 파일은 안 가져옴', () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-cell2-'));
  const mk = (rel, txt = 'x') => { const f = path.join(T, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); };
  // 유니티: Assets + ProjectSettings → 뿌리 Library·Temp는 빼고, Assets/Library(사용자 폴더)는 가져옴
  mk('unity/Assets/Library/keep.cs'); mk('unity/ProjectSettings/p.asset'); mk('unity/Library/big.cache'); mk('unity/Temp/t'); mk('unity/main.cs');
  // 유니티가 아닌 프로젝트의 Library는 그대로
  mk('plain/Library/doc.md'); mk('plain/a.js');
  // 고도·언리얼
  mk('godot/project.godot'); mk('godot/.godot/imported/x'); mk('godot/scene.tscn');
  mk('ue/Game.uproject'); mk('ue/Intermediate/i'); mk('ue/Saved/s'); mk('ue/Source/g.cpp');
  // 앱: 서명 키·비밀 설정, 빌드 캐시
  mk('app/android/app/upload.jks'); mk('app/android/key.properties'); mk('app/android/local.properties'); mk('app/android/app/google-services.json');
  mk('app/.dart_tool/x'); mk('app/android/.gradle/y'); mk('app/lib/main.dart');
  const go = name => { const cell = path.join(T, 'c-' + name); bash(cells.createScript(), path.join(T, name), cell); return rel => fs.existsSync(path.join(cell, rel)); };
  const u = go('unity');
  assert.ok(!u('Library') && !u('Temp'), '유니티 뿌리 캐시는 안 가져옴'); assert.ok(u('Assets/Library/keep.cs') && u('main.cs'));
  assert.ok(go('plain')('Library/doc.md'), '유니티가 아니면 Library도 가져옴');
  const g = go('godot'); assert.ok(!g('.godot') && g('scene.tscn'));
  const e = go('ue'); assert.ok(!e('Intermediate') && !e('Saved') && e('Source/g.cpp'));
  const a = go('app');
  for (const f of ['android/app/upload.jks', 'android/key.properties', 'android/local.properties', 'android/app/google-services.json', '.dart_tool', 'android/.gradle']) assert.ok(!a(f), f);
  assert.ok(a('lib/main.dart'));
  assert.ok(cells.secretPath('android/app/release.keystore') && cells.secretPath('ios/Runner/GoogleService-Info.plist'), '합치기에서도 막힘');
  fs.rmSync(T, { recursive: true, force: true });
});

test('칸은 원본 폴더에 묶임(세라 카운슬 2회차): 같은 이름의 새 프로젝트면 옛 칸으로 바뀐 것 보기·합치기 거절, 다시 받으면 옛 칸은 비켜 두고 새로', async () => {
  const calls = [];
  const run = async args => { calls.push(args[args.indexOf('-c') + 1]); const s = args[args.indexOf('-c') + 1]; if (s === cells.diffScript()) return { code: 0, out: args.at(-1) === '1' ? Buffer.from('diff --git a/x b/x\n') : 'M\tx\n' }; return { code: 0, out: '__CELL made ' + 'a'.repeat(40) }; };
  let folder = 'D:\\p\\old-app'; const merged = [];
  const c = cells.createCells({ run, mount: async () => ({ ok: true }), projects: () => [{ name: 'app', folder }], merge: async a => { merged.push(a.folder); return { ok: true, files: 1 }; } });
  assert.strictEqual((await c.apply({ member: '세라', project: 'app' })).error, 'WORKROOM_CELL_STALE', '받은 기록이 없는 칸은 안 붙임');
  await c.ensure({ member: '세라', project: 'app' });
  const a1 = await c.apply({ member: '세라', project: 'app' }); assert.ok(a1.ok);
  await c.ensure({ member: '세라', project: 'app' });
  assert.ok(!calls.slice(-2).includes(cells.asideScript()), '같은 원본이면 칸 그대로(비켜 두지 않음)');
  assert.strictEqual(c.list()[0].merged.undoId, a1.undoId);
  folder = 'D:\\p\\new-app';   // 옛 프로젝트를 보관하고 같은 이름으로 새로 만듦
  assert.strictEqual((await c.changes({ member: '세라', project: 'app' })).error, 'WORKROOM_CELL_STALE');
  assert.strictEqual((await c.apply({ member: '세라', project: 'app' })).error, 'WORKROOM_CELL_STALE');
  assert.deepStrictEqual(merged, ['D:\\p\\old-app'], '새 폴더로는 아무것도 안 감');
  calls.length = 0; await c.ensure({ member: '세라', project: 'app' });
  assert.deepStrictEqual(calls.slice(0, 2), [cells.asideScript(), cells.createScript()]);
  assert.strictEqual(c.list()[0].folder, 'D:\\p\\new-app'); assert.strictEqual(c.list()[0].merged, undefined, '옛 프로젝트의 되돌리기 번호는 새 칸에 안 붙음');
  assert.ok((await c.apply({ member: '세라', project: 'app' })).ok);
});

test('같은 칸의 다시 받기·합치기는 하나씩(세라 카운슬 2회차): 겹쳐도 되돌리기 번호가 사라지지 않음', async () => {
  const order = [];
  const run = async args => { const s = args[args.indexOf('-c') + 1];
    if (s === cells.diffScript() && args.at(-1) === '1') { order.push('diff+'); await new Promise(r => setTimeout(r, 30)); order.push('diff-'); return { code: 0, out: Buffer.from('diff --git a/x b/x\n') }; }
    if (s === cells.createScript()) { order.push('create'); return { code: 0, out: '__CELL exists' }; }
    return { code: 0, out: '' }; };
  const c = cells.createCells({ run, mount: async () => ({ ok: true }), projects: () => [{ name: 'app', folder: 'D:\\p\\app' }], merge: async () => ({ ok: true, files: 1 }) });
  await c.ensure({ member: '디아', project: 'app' }); order.length = 0;
  const [m] = await Promise.all([c.apply({ member: '디아', project: 'app' }), c.ensure({ member: '디아', project: 'app' })]);
  assert.deepStrictEqual(order.slice(0, 3), ['diff+', 'diff-', 'create'], '합치기가 끝난 뒤에 다시 받기');
  assert.strictEqual(c.list()[0].merged.undoId, m.undoId);
});

test('교차 검토 2바퀴: 한 프로젝트의 칸 일은 멤버가 달라도 하나씩, 기다리는 사이 비상정지면 안 함, 목록 저장 실패는 알림', async () => {
  const order = []; let folder = 'D:\\p\\old';
  const run = async args => { const s = args[args.indexOf('-c') + 1];
    if (s === cells.createScript()) { order.push('copy:' + args[args.indexOf('-u') + 1]); await new Promise(r => setTimeout(r, 20)); return { code: 0, out: '__CELL made x' }; }
    if (s === cells.diffScript()) return { code: 0, out: args.at(-1) === '1' ? Buffer.from('diff --git a/x b/x\n') : 'M\tx\n' };
    return { code: 0, out: '' }; };
  const mount = async f => { order.push('mount:' + f); await new Promise(r => setTimeout(r, 10)); return { ok: true }; };
  let stop = false;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-cl3-')), 'cells.json');
  let failSave = false;
  const io = { ...fs, renameSync: (a, b) => { if (failSave) throw new Error('EPERM'); return fs.renameSync(a, b); } };
  const c = cells.createCells({ run, mount, io, file, stopped: () => stop, projects: () => [{ name: 'app', folder }], merge: async () => ({ ok: true, files: 1 }) });
  const a = c.ensure({ member: '디아', project: 'app' });
  folder = 'D:\\p\\new';
  const b = c.ensure({ member: '세라', project: 'app' });
  await Promise.all([a, b]);
  assert.deepStrictEqual(order.filter(x => x.startsWith('mount')), ['mount:D:\\p\\new', 'mount:D:\\p\\new'], '두 번째는 첫 번째가 다 끝난 뒤, 지금 원본으로');
  assert.ok(order.indexOf('copy:' + memberUser('디아')) < order.lastIndexOf('mount:D:\\p\\new'), '복사까지 끝나고 다음 차례');
  // 기다리는 사이 비상정지
  const slow = c.changes({ member: '디아', project: 'app' }); stop = true; const queued = c.changes({ member: '세라', project: 'app' });
  await slow; assert.strictEqual((await queued).error, 'WORKROOM_STOPPED');
  stop = false; failSave = true;
  const m = await c.apply({ member: '디아', project: 'app' });
  assert.ok(m.ok); assert.strictEqual(m.warn, 'WORKROOM_CELLS_SAVE');
});

test('합치기: 윈도 git 기본(autocrlf=true)에서도 LF 파일은 LF 그대로(12-22)', () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-eol-')), src = path.join(T, 'src'); fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, 'a.txt'), 'a\n'); fs.writeFileSync(path.join(T, 'gc'), '[core]\n\tautocrlf = true\n');
  const input = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1,2 @@\n a\n+b\n';
  const r = spawnSync('git', [...cells.APPLY_GIT, '--binary', '--whitespace=nowarn', '-'], { cwd: src, input, env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(T, 'gc'), GIT_CEILING_DIRECTORIES: T } });
  assert.strictEqual(r.status, 0, String(r.stderr)); assert.strictEqual(fs.readFileSync(path.join(src, 'a.txt'), 'utf8'), 'a\nb\n');
  fs.rmSync(T, { recursive: true, force: true });
});
