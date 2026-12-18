'use strict';
const { fileLinkSkip } = require('./_link');
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createPermissions } = require('../core/permissions');
const { createMediatedTools } = require('../core/mediated-tools');
function fixture(t, extra = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'b3a-synthetic-')), root = path.join(temp, 'work');
  fs.mkdirSync(root); fs.mkdirSync(path.join(root, 'sub')); fs.writeFileSync(path.join(root, 'hello.txt'), '안녕 🌲');
  const permissions = createPermissions({ folders: [{ path: root, write: true }] });
  const tools = createMediatedTools({ workRoot: root, permissions, ...extra });
  t.after(() => { tools.close(); fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  return { temp, root, permissions, tools, call: tools.executeTool };
}
test('three tools use A3, write atomically, record host evidence, release cooperative lock', t => {
  const { root, tools, call, permissions } = fixture(t);
  assert.equal(call('read_file', { path: 'hello.txt' }).content, '안녕 🌲');
  assert.equal(call('write_file', { path: 'sub/new.txt', content: '日本語 🌲' }).writtenBytes, 14);
  assert.equal(fs.readFileSync(path.join(root, 'sub/new.txt'), 'utf8'), '日本語 🌲');
  assert.deepEqual(call('list_dir', { path: '.' }).entries.map(e => e.name), ['hello.txt', 'sub']);
  assert.deepEqual(tools.evidence().changedFiles, ['sub/new.txt']);
  assert.equal(tools.evidence().outsideObserved, false); assert.deepEqual(tools.evidence().commands, []);
  assert.throws(() => createMediatedTools({ workRoot: root, permissions }), { code: 'MEDIATED_LOCKED' });
  tools.close(); const reopened = createMediatedTools({ workRoot: root, permissions }); reopened.close();
  assert.throws(() => call('read_file', { path: 'hello.txt' }), { code: 'MEDIATED_REVIEW' });
});
test('traversal, absolute/device paths, unknown tools, internal files and extra args denied', t => {
  const { call } = fixture(t);
  for (const name of ['run_command', 'spawn', '__proto__']) assert.throws(() => call(name, {}));
  for (const value of ['../escape', '/tmp/x', 'a/../x', 'a//x', 'C:\\x', 'a:stream', 'NUL', '.git/config', '.mediated-lock', '', 'x\0'])
    assert.throws(() => call('write_file', { path: value, content: 'x' }), { code: 'MEDIATED_DENIED' });
  assert.throws(() => call('read_file', { path: 'hello.txt', command: 'x' }));
});
test('symlinks, hardlinks and A3-denied targets never read or modify outside fixtures', { skip: fileLinkSkip }, t => {
  const { root, temp, call } = fixture(t); const outside = path.join(temp, 'outside'); fs.writeFileSync(outside, 'unchanged');
  fs.symlinkSync(outside, path.join(root, 'link')); fs.linkSync(outside, path.join(root, 'hard'));
  for (const file of ['link', 'hard']) for (const name of ['read_file', 'write_file'])
    assert.throws(() => call(name, { path: file, ...(name === 'write_file' ? { content: 'bad' } : {}) }));
  assert.equal(fs.readFileSync(outside, 'utf8'), 'unchanged');
  assert.throws(() => createMediatedTools({ workRoot: root, permissions: { canWrite: () => false } }), { code: 'MEDIATED_LOCKED' });
});
test('bounded UTF8 reads, writes and directory lists', t => {
  const { call } = fixture(t, { maxBytes: 4, maxEntries: 1 });
  assert.throws(() => call('read_file', { path: 'hello.txt' }), { code: 'MEDIATED_LIMIT' });
  assert.throws(() => call('write_file', { path: 'x', content: '🌲🌲' }), { code: 'MEDIATED_LIMIT' });
  assert.throws(() => call('list_dir', { path: '.' }), { code: 'MEDIATED_LIMIT' });
});
test('all three operations enforce changing A3 denial', t => {
  let allow = true; const { root, call } = fixture(t, { permissions: { canWrite: () => allow } });
  allow = false;
  for (const name of ['read_file', 'write_file', 'list_dir']) assert.throws(() => call(name, { path: '.', content: 'x' }));
  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '안녕 🌲');
});
test('parent moved after rename aborts, shows red warning, review and root-only evidence', t => {
  const io = Object.create(fs); let moved;
  io.renameSync = (from, to) => { fs.renameSync(from, to); moved = path.join(path.dirname(path.dirname(path.dirname(to))), 'moved'); fs.renameSync(path.dirname(to), moved); };
  const { tools, call } = fixture(t, { fs: io });
  assert.throws(() => call('write_file', { path: 'sub/new.txt', content: 'synthetic' }), { code: 'MEDIATED_REVIEW' });
  assert.equal(fs.readFileSync(path.join(moved, 'new.txt'), 'utf8'), 'synthetic');
  const report = tools.evidence(); assert.equal(report.status, 'review'); assert.match(report.warning, /🔴/);
  assert.deepEqual(report.changedFiles, []); assert.equal(report.outsideObserved, false);
  assert.throws(() => call('read_file', { path: 'hello.txt' }), { code: 'MEDIATED_REVIEW' });
});
test('root replacement is detected; dictionaries have matching keys/placeholders', t => {
  const { root, temp, tools, call } = fixture(t);
  fs.renameSync(root, path.join(temp, 'old')); fs.mkdirSync(root);
  assert.throws(() => call('list_dir', { path: '.' }), { code: 'MEDIATED_REVIEW' });
  assert.equal(tools.evidence().status, 'review');
  const dicts = ['en', 'ko', 'ja'].map(l => require('../i18n/' + l + '.json'));
  for (const d of dicts) assert.deepEqual(Object.keys(d).sort(), Object.keys(dicts[0]).sort());
  for (const d of dicts) for (const k of Object.keys(d).filter(k => k.startsWith('mediated.'))) assert.ok(d[k].trim());
});
test('pre-rename recheck denies policy revocation without changing the original', t => {
  let allow = true; const io = Object.create(fs);
  io.fsyncSync = fd => { fs.fsyncSync(fd); allow = false; };
  const { root, call, tools } = fixture(t, { fs: io, permissions: { canWrite: () => allow } });
  assert.throws(() => call('write_file', { path: 'hello.txt', content: 'bad' }), { code: 'MEDIATED_REVIEW' });
  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '안녕 🌲');
  assert.equal(tools.report().status, 'review'); assert.match(tools.report().markdown, /Anything outside wasn't checked/);
});
test('failed rename preserves original and removes safe temporary file', t => {
  const io = Object.create(fs); io.renameSync = () => { throw Object.assign(Error(), { code: 'EIO' }); };
  const { root, call } = fixture(t, { fs: io });
  assert.throws(() => call('write_file', { path: 'hello.txt', content: 'bad' }), { code: 'MEDIATED_DENIED' });
  assert.equal(fs.readFileSync(path.join(root, 'hello.txt'), 'utf8'), '안녕 🌲');
  assert.deepEqual(fs.readdirSync(root).filter(x => x.startsWith('.mediated-')), ['.mediated-lock']);
});
test('removed cooperative lock aborts instead of continuing unlocked', t => {
  const { root, call, tools } = fixture(t); fs.unlinkSync(path.join(root, '.mediated-lock'));
  assert.throws(() => call('read_file', { path: 'hello.txt' }), { code: 'MEDIATED_REVIEW' });
  assert.equal(tools.report().status, 'review');
});
test('truthy and asynchronous permission responses fail closed', t => {
  const { root } = fixture(t);
  for (const value of [1, 'yes', {}, Promise.resolve(false), undefined, null])
    assert.throws(() => createMediatedTools({ workRoot: root, permissions: { canWrite: () => value } }), { code: 'MEDIATED_LOCKED' });
});
test('overwrite preserves ordinary permission bits; new files remain private', { skip: process.platform === 'win32' && 'Windows has no POSIX mode bits' }, t => {
  const { root, call } = fixture(t); const file = path.join(root, 'hello.txt');
  for (const mode of [0o755, 0o640]) {
    fs.chmodSync(file, mode); call('write_file', { path: 'hello.txt', content: 'synthetic' });
    assert.equal(fs.statSync(file).mode & 0o777, mode);
  }
  call('write_file', { path: 'new.txt', content: 'new' });
  assert.equal(fs.statSync(path.join(root, 'new.txt')).mode & 0o777, 0o600);
});
test('listing omits individually denied entries, retains safe ones and bounds inspected entries', { skip: fileLinkSkip }, t => {
  const { root, temp, call } = fixture(t); const outside = path.join(temp, 'outside'); fs.writeFileSync(outside, 'outside');
  fs.symlinkSync(outside, path.join(root, 'link')); fs.linkSync(outside, path.join(root, 'hard'));
  fs.writeFileSync(path.join(root, 'aux.c'), 'synthetic'); fs.writeFileSync(path.join(root, 'GIT~1'), 'synthetic');
  const result = call('list_dir', { path: '.' });
  assert.deepEqual(result.entries.map(e => e.name), ['hello.txt', 'sub']); assert.equal(result.omitted, 4);
  for (const p of ['link', 'hard', 'aux.c', 'GIT~1']) assert.throws(() => call('read_file', { path: p }));
  const { call: small, root: smallRoot } = fixture(t, { maxEntries: 1 });
  fs.writeFileSync(path.join(smallRoot, 'aux.c'), 'synthetic');
  assert.throws(() => small('list_dir', { path: '.' }), { code: 'MEDIATED_LIMIT' });
});
test('detached report callback retains evidence without relying on this', t => {
  const { tools } = fixture(t); const { report } = tools;
  assert.equal(report().status, 'completed'); assert.deepEqual(report().evidence.changedFiles, []);
});
