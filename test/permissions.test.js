'use strict';
const { linkDir } = require('./_link');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createPermissions } = require('../core/permissions');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'permissions-synthetic-'));
const root = path.join(tmp, 'allowed'), outside = path.join(tmp, 'outside');
fs.mkdirSync(root); fs.mkdirSync(outside);
const policy = { folders: [{ path: root, write: true }], commands: ['ffmpeg'], network: ['example.test'] };
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

test('empty, malformed and read-only grants fail closed', () => {
  for (const value of [undefined, null, {}, { folders: [], commands: [], network: [] },
    { folders: [{ path: root, write: 'true' }], commands: '*', network: '*' }]) {
    const p = createPermissions(value);
    assert.equal(p.canWrite(root), false); assert.equal(p.canRun('ffmpeg'), false); assert.equal(p.canReach('example.test'), false);
  }
});
test('normalized descendants, missing descendants and exact folder boundaries', () => {
  const p = createPermissions(policy);
  assert.equal(p.canWrite(path.join(root, 'new', 'clip.mp4')), true);
  assert.equal(p.canWrite(root + '/./clip.mp4'), true);
  for (const value of [outside, root + '-other/file', root + '/../outside/file', '.', '', null, root + '/x\0y', 'D:\\other'])
    assert.equal(p.canWrite(value), false, String(value));
});
test('symlink escape, dangling link, root replacement and filesystem failures', () => {
  const p = createPermissions(policy);
  linkDir(outside, path.join(root, 'escape'));
  linkDir(path.join(tmp, 'missing'), path.join(root, 'dangling'));
  linkDir(root, path.join(tmp, 'alias'));
  for (const value of [root + '/escape/file', root + '/escape/../file', root + '/dangling/file', tmp + '/alias/file'])
    assert.equal(p.canWrite(value), false, value);
  const pinned = path.join(tmp, 'pinned'); fs.mkdirSync(pinned);
  const q = createPermissions({ folders: [{ path: pinned, write: true }] });
  fs.rmdirSync(pinned); linkDir(outside, pinned);
  assert.equal(q.canWrite(pinned + '/file'), false);
  const denied = { lstatSync() { throw Object.assign(Error(), { code: 'EACCES' }); } };
  assert.equal(createPermissions(policy, { fs: denied }).canWrite(root), false);
});
test('Windows case, namespace, traversal, drive, ADS and device aliases (synthetic filesystem)', () => {
  const io = {
    lstatSync(value) { if (value.toLowerCase() !== 'd:\\video') throw Object.assign(Error(), { code: 'ENOENT' }); return { isSymbolicLink: () => false }; },
    realpathSync: () => 'D:\\Video', statSync: () => ({ isDirectory: () => true }),
  };
  const p = createPermissions({ folders: [{ path: 'D:\\Video', write: true }] }, { platform: 'win32', fs: io });
  assert.equal(p.canWrite('d:\\VIDEO\\new\\clip.mp4'), true);
  assert.equal(p.canWrite('D:/Video/clip.mp4'), true);
  for (const value of ['D:\\Video2\\clip', 'E:\\Video\\clip', 'D:Video\\clip', '\\\\?\\D:\\Video\\clip',
    '\\\\.\\D:\\Video\\clip', '\\\\server\\share\\clip', 'D:\\Video\\..\\other', 'D:\\Video\\clip:stream',
    'D:\\Video\\NUL.txt', 'D:\\Video\\dir.\\clip', 'D:\\Video\\dir \\clip', 'D:\\Video\\x\n'])
    assert.equal(p.canWrite(value), false, value);
});
test('commands require exact names and argv arrays without shell syntax', () => {
  const p = createPermissions(policy);
  assert.equal(p.canRun('ffmpeg', ['-i', 'my clip.mp4', '-y', 'out.mp4']), true);
  for (const cmd of ['FFMPEG', '/usr/bin/ffmpeg', 'ffmpeg.exe', 'ffmpeg -i', 'sh', null]) assert.equal(p.canRun(cmd), false);
  for (const arg of ['x;whoami', 'x&&y', 'x|y', 'x>y', '$(x)', '`x`', '%PATH%', 'x\ny', 'x\0y', '^x', '!x', '"x"'])
    assert.equal(p.canRun('ffmpeg', [arg]), false, arg);
  for (const args of ['-i clip', null, [1], [{}]]) assert.equal(p.canRun('ffmpeg', args), false);
});
test('network is exact hostname-only and policies are snapshotted', () => {
  const config = structuredClone(policy), p = createPermissions(config);
  assert.equal(p.canReach('EXAMPLE.TEST'), true);
  for (const host of ['sub.example.test', 'example.test.evil', 'https://example.test', 'example.test:443', 'example.test.', '*', null])
    assert.equal(p.canReach(host), false);
  config.commands.push('sh'); config.network.push('evil.test'); config.folders[0].path = outside;
  assert.equal(p.canRun('sh'), false); assert.equal(p.canReach('evil.test'), false); assert.equal(p.canWrite(outside), false);
});
test('describe uses translated human-readable summaries', () => {
  assert.match(createPermissions(policy, { locale: 'ko' }).describe(), /ffmpeg 실행/);
  assert.match(createPermissions({}, { locale: 'ja-JP' }).describe(), /できません/);
  assert.equal(createPermissions({}, { locale: 'fr' }).describe(), 'No writing, No commands, No internet');
});
