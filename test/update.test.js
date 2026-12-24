'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const { createUpdater } = require('../core/update');

// 검증된 업데이트 흉내: serayun.com 목록 + GitHub Release(지문) + 파일 내려받기. opts로 하나씩 어긋나게 할 수 있음
function releaseFetch(getZip, { version = '0.3.0', manifestSha, ghSha, size, served } = {}) {
  return async url => {
    const buf = getZip(); const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const v = typeof version === 'function' ? version() : version;
    if (url === 'https://serayun.com/hanjip/releases.json') return { ok: true, json: async () => ({ latest: v, versions: { [v]: { sha256: manifestSha || sha, size: size || buf.length } } }) };
    if (url === `https://api.github.com/repos/serayun/hanjip/releases/tags/v${v}`) return { ok: true, json: async () => ({ draft: false, assets: [{ name: `hanjip-${v}.zip`, size: buf.length, digest: 'sha256:' + (ghSha || sha) }] }) };
    if (url === `https://github.com/serayun/hanjip/releases/download/v${v}/hanjip-${v}.zip`) return { ok: true, arrayBuffer: async () => (served ? served() : buf) };
    return { ok: false };
  };
}

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();

test('업데이트: 복사본은 버전만, 연결(tools/Hanjip-Update-Setup.bat과 같은 순서) 뒤엔 확인·받기(fast-forward), .local은 그대로', async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'upd-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const src = path.join(d, 'src'); fs.mkdirSync(src);
  git(src, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.2.0"}'); fs.writeFileSync(path.join(src, '.gitignore'), '.local/\n');
  git(src, 'add', '.'); git(src, 'commit', '-qm', 'v1');
  const bare = path.join(d, 'origin.git'); git(d, 'clone', '-q', '--bare', src, bare);
  // 방장 PC처럼: 파일만 복사된 폴더 + .local
  const pc = path.join(d, 'pc'); fs.mkdirSync(path.join(pc, '.local'), { recursive: true });
  fs.copyFileSync(path.join(src, 'package.json'), path.join(pc, 'package.json'));
  fs.writeFileSync(path.join(pc, '.local', 'hanjip.json'), '{"keep":true}');
  assert.deepEqual(createUpdater({ root: pc }).status(), { version: '0.2.0', mode: 'copy' });
  // 연결
  git(pc, 'clone', '-q', '--no-checkout', '--branch', 'main', bare, '.hanjip-link-tmp');
  fs.renameSync(path.join(pc, '.hanjip-link-tmp', '.git'), path.join(pc, '.git')); fs.rmdirSync(path.join(pc, '.hanjip-link-tmp'));
  git(pc, 'reset', '-q', '--mixed', 'HEAD'); git(pc, 'checkout', '-q', '--', '.');
  const u = createUpdater({ root: pc });
  assert.equal(u.status().mode, 'git'); assert.match(u.status().commit, /^[0-9a-f]{7,}$/);
  assert.equal((await u.check()).available, false);
  // 새 버전이 올라옴
  const dev = path.join(d, 'dev'); git(d, 'clone', '-q', bare, dev);
  fs.writeFileSync(path.join(dev, 'new.js'), '// new'); git(dev, 'add', 'new.js'); git(dev, 'commit', '-qm', 'v2'); git(dev, 'push', '-q');
  const c = await u.check(); assert.equal(c.available, true); assert.equal(c.behind, 1);
  assert.equal((await u.apply()).ok, true);
  assert.ok(fs.existsSync(path.join(pc, 'new.js')));
  assert.equal(fs.readFileSync(path.join(pc, '.local', 'hanjip.json'), 'utf8'), '{"keep":true}', '.local 그대로');
  assert.equal((await u.check()).available, false);
});

// 우리 집 전용 저장소 이사(hall/house-update.js — 공개판엔 없음, 그땐 건너뜀)
let HOUSE = null; try { HOUSE = require('../hall/house-update'); } catch { HOUSE = null; }
test('저장소 이사(우리 집만): origin이 옛 주소이고 새 주소에 main이 보일 때만 바꿈', { skip: !HOUSE && '공개판' }, () => {
  const mk = (url, lsOk) => { const calls = []; let origin = url;
    const run = (_g, args) => { const a = args.slice(2); calls.push(a.join(' '));
      if (a[0] === 'remote' && a[1] === 'get-url') return origin;
      if (a[0] === 'ls-remote') { if (lsOk === 'throw') throw new Error('not found'); return lsOk ? 'abc\trefs/heads/main' : ''; }
      if (a[0] === 'remote' && a[1] === 'set-url') { origin = a[3]; return ''; }
      if (a[0] === 'rev-parse') return 'a'.repeat(40);
      if (a[0] === 'rev-list') return '0';
      return ''; };
    const io = { statSync: () => ({ isDirectory: () => true }), readFileSync: () => '{"version":"1"}' };
    createUpdater({ root: '/x', run, io }).check();
    return { origin, calls }; };
  assert.equal(mk('https://github.com/serayun/hanjip', true).origin, HOUSE.NEW);
  assert.equal(mk('https://github.com/serayun/hanjip.git', 'throw').origin, 'https://github.com/serayun/hanjip.git', '이름 바꾸기 전엔 그대로');
  assert.equal(mk('https://github.com/serayun/hanjip.git', false).origin, 'https://github.com/serayun/hanjip.git');
  const other = mk('https://github.com/someone/fork.git', true);
  assert.equal(other.origin, 'https://github.com/someone/fork.git'); assert.ok(!other.calls.some(c => c.startsWith('ls-remote')));
});

test('ZIP으로 받은 공개판: 새 버전이면 ZIP을 받아 덮어쓰고 .local·.git은 그대로, 같거나 낮으면 안 받음', { skip: process.platform === 'win32' }, async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updz-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pc = path.join(d, 'pc'); fs.mkdirSync(path.join(pc, '.local'), { recursive: true });
  fs.writeFileSync(path.join(pc, 'package.json'), '{"version":"0.2.0"}'); fs.writeFileSync(path.join(pc, 'app.js'), '// old');
  fs.writeFileSync(path.join(pc, '.local', 'hanjip.json'), '{"keep":true}');
  // GitHub ZIP처럼 hanjip-main/ 안에 새 파일들
  const src = path.join(d, 'z', 'hanjip-main'); fs.mkdirSync(path.join(src, 'core'), { recursive: true }); fs.mkdirSync(path.join(src, '.local'));
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.3.0"}'); fs.writeFileSync(path.join(src, 'app.js'), '// new');
  fs.writeFileSync(path.join(src, 'core', 'x.js'), '// x'); fs.writeFileSync(path.join(src, '.local', 'hanjip.json'), '{"evil":true}');
  const zip = path.join(d, 'up.zip'); execFileSync('zip', ['-qr', zip, 'hanjip-main'], { cwd: path.join(d, 'z') });
  let remote = '0.3.0';
  const fetchFn = releaseFetch(() => fs.readFileSync(zip), { version: () => remote });
  const u = createUpdater({ root: pc, fetchFn, tmp: d, platform: 'linux' });
  const c = await u.check(); assert.equal(c.mode, 'copy'); assert.equal(c.available, true); assert.equal(c.latest, '0.3.0');
  const r = await u.apply(); assert.equal(r.ok, true); assert.equal(r.version, '0.3.0');
  assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// new'); assert.ok(fs.existsSync(path.join(pc, 'core', 'x.js')));
  assert.equal(fs.readFileSync(path.join(pc, '.local', 'hanjip.json'), 'utf8'), '{"keep":true}', '.local은 ZIP 것으로 안 바뀜');
  assert.equal((await u.check()).available, false);
  await assert.rejects(() => u.apply(), { code: 'UPDATE_NONE' });
  remote = 'x'; assert.equal((await u.check()).error, 'UPDATE_CHECK');
  assert.deepEqual(fs.readdirSync(d).filter(n => n.startsWith('hanjip-up-')), [], '임시 폴더 정리');
});

test('ZIP 업데이트: 받은 파일이 ZIP이 아니면 아무것도 안 바꿈', async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updz2-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.writeFileSync(path.join(d, 'package.json'), '{"version":"0.2.0"}');
  const fetchFn = releaseFetch(() => Buffer.from('<html>not a zip</html>'.repeat(100)), { version: '9.0.0' });
  const u = createUpdater({ root: d, fetchFn, tmp: d, platform: 'linux', run: () => { throw new Error('풀면 안 됨'); } });
  await assert.rejects(() => u.apply(), { code: 'UPDATE_APPLY' });
  assert.equal(fs.readFileSync(path.join(d, 'package.json'), 'utf8'), '{"version":"0.2.0"}');
});

test('ZIP 업데이트 안전장치(교차 검토): 링크 대상은 안 따라감, 데이터 폴더는 그대로, 중간 실패면 옛 버전이라 다시 받기 가능, 받은 버전 알려 줌', { skip: process.platform === 'win32' }, async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updz2-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pc = path.join(d, 'pc'), outside = path.join(d, 'outside'), data = path.join(pc, 'mydata');
  fs.mkdirSync(pc); fs.mkdirSync(outside); fs.mkdirSync(data);
  fs.writeFileSync(path.join(pc, 'package.json'), '{"version":"0.2.0"}');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'PRIVATE'); fs.mkdirSync(path.join(outside, 'core'));
  fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(pc, 'app.js'));      // 앱 파일 자리가 바깥 파일 링크
  fs.symlinkSync(path.join(outside, 'core'), path.join(pc, 'core'), 'dir');        // 폴더 자리가 바깥 폴더 링크
  fs.writeFileSync(path.join(data, 'chat.json'), 'MINE');
  const src = path.join(d, 'z', 'hanjip-main'); fs.mkdirSync(path.join(src, 'core'), { recursive: true }); fs.mkdirSync(path.join(src, 'mydata'));
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.3.0"}'); fs.writeFileSync(path.join(src, 'app.js'), '// new');
  fs.writeFileSync(path.join(src, 'core', 'x.js'), '// x'); fs.writeFileSync(path.join(src, 'mydata', 'chat.json'), 'EVIL'); fs.writeFileSync(path.join(src, 'b.js'), '// b');
  const zip = path.join(d, 'up.zip'); execFileSync('zip', ['-qr', zip, 'hanjip-main'], { cwd: path.join(d, 'z') });
  const fetchFn = releaseFetch(() => fs.readFileSync(zip));
  const r = await createUpdater({ root: pc, keep: data, fetchFn, tmp: d, platform: 'linux' }).apply();
  assert.equal(r.installed, '0.3.0'); assert.equal(r.expected, '0.3.0'); assert.equal(r.version, '0.3.0');
  assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'PRIVATE', '링크 따라가 밖을 덮지 않음');
  assert.deepEqual(fs.readdirSync(path.join(outside, 'core')), [], '링크 폴더 안에 쓰지 않음');
  assert.equal(fs.readFileSync(path.join(data, 'chat.json'), 'utf8'), 'MINE', '데이터 폴더 그대로');
  // 중간 실패: b.js 복사에서 오류 → package.json은 옛 버전 그대로라 다시 받을 수 있음
  fs.writeFileSync(path.join(pc, 'package.json'), '{"version":"0.2.0"}');
  const io = { ...fs, renameSync: (a, b) => { if (b.endsWith('b.js')) throw Object.assign(new Error('disk'), { code: 'EIO' }); return fs.renameSync(a, b); } };
  await assert.rejects(() => createUpdater({ root: pc, keep: data, io, fetchFn, tmp: d, platform: 'linux' }).apply(), e => e.code === 'UPDATE_PARTIAL' && (!e.name || /^update-/.test(e.name)));   // 중간에 멈추면 따로 알림(백업 폴더 이름, 1.16)
  assert.equal(JSON.parse(fs.readFileSync(path.join(pc, 'package.json'), 'utf8')).version, '0.2.0');
  const again = await createUpdater({ root: pc, keep: data, fetchFn, tmp: d, platform: 'linux' }).apply();
  assert.equal(again.ok, true);
});

test('ZIP 업데이트: 앱 파일·package.json이 바깥 파일과 하드링크여도 바깥 파일은 안 바뀜(교차 검토)', { skip: process.platform === 'win32' && '하드링크 권한' }, async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updz3-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pc = path.join(d, 'pc'), outside = path.join(d, 'outside'); fs.mkdirSync(pc); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'a.txt'), 'OUTSIDE-A'); fs.writeFileSync(path.join(outside, 'p.json'), '{"version":"0.2.0"}');
  fs.linkSync(path.join(outside, 'a.txt'), path.join(pc, 'app.js'));
  fs.linkSync(path.join(outside, 'p.json'), path.join(pc, 'package.json'));
  const src = path.join(d, 'z', 'hanjip-main'); fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.3.0"}'); fs.writeFileSync(path.join(src, 'app.js'), 'REPLACED');
  fs.writeFileSync(path.join(src, 'pad.bin'), crypto.randomBytes(4000));   // ZIP 최소 크기
  const zip = path.join(d, 'up.zip'); execFileSync('zip', ['-qr', zip, 'hanjip-main'], { cwd: path.join(d, 'z') });
  const fetchFn = releaseFetch(() => fs.readFileSync(zip));
  const r = await createUpdater({ root: pc, fetchFn, tmp: d, platform: 'linux' }).apply();
  assert.equal(r.ok, true);
  assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), 'REPLACED');
  assert.equal(fs.readFileSync(path.join(outside, 'a.txt'), 'utf8'), 'OUTSIDE-A', '바깥 파일 그대로');
  assert.equal(fs.readFileSync(path.join(outside, 'p.json'), 'utf8'), '{"version":"0.2.0"}', '바깥 package 그대로');
  assert.ok(!fs.readdirSync(pc).some(n => n.startsWith('.hanjip-up-')), '임시 파일 안 남음');
});

test('공개판(house-update 없음)에선 저장소 주소를 절대 안 바꿈', () => {
  const calls = [];
  const run = (_g, args) => { const a = args.slice(2); calls.push(a.join(' ')); if (a[0] === 'remote' && a[1] === 'get-url') return 'https://github.com/serayun/hanjip.git'; if (a[0] === 'rev-parse') return 'a'.repeat(40); return '0'; };
  const Module = require('node:module'), orig = Module._load;
  Module._load = function (req, ...rest) { if (/house-update$/.test(req)) throw new Error('없음'); return orig.call(this, req, ...rest); };
  try {
    delete require.cache[require.resolve('../core/update')];
    const { createUpdater: fresh } = require('../core/update');
    fresh({ root: '/x', run, io: { statSync: () => ({ isDirectory: () => true }), readFileSync: () => '{"version":"1"}' } }).check();
  } finally { Module._load = orig; delete require.cache[require.resolve('../core/update')]; }
  assert.ok(!calls.some(c => c.startsWith('ls-remote') || c.startsWith('remote set-url')));
});

test('검증된 업데이트(세라 11-16): 목록·GitHub·실제 파일의 SHA-256 중 하나라도 다르면 설치 안 함', { skip: process.platform === 'win32' }, async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updv-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pc = path.join(d, 'pc'); fs.mkdirSync(pc);
  fs.writeFileSync(path.join(pc, 'package.json'), '{"version":"0.2.0"}'); fs.writeFileSync(path.join(pc, 'app.js'), '// old');
  const src = path.join(d, 'z', 'hanjip-0.3.0'); fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.3.0"}'); fs.writeFileSync(path.join(src, 'app.js'), '// new'); fs.writeFileSync(path.join(src, 'pad.bin'), crypto.randomBytes(2000));
  const zip = path.join(d, 'up.zip'); execFileSync('zip', ['-qr', zip, 'hanjip-0.3.0'], { cwd: path.join(d, 'z') });
  const good = () => fs.readFileSync(zip);
  const evil = () => { const b = Buffer.from(good()); b[b.length - 30] ^= 0xff; return b; };
  const bad = '0'.repeat(64);
  for (const [why, opts] of [['serayun.com 목록 지문이 다름', { manifestSha: bad }], ['GitHub 지문이 다름', { ghSha: bad }], ['받은 파일이 바뀜', { served: evil }], ['크기가 다름', { size: 999999 }]]) {
    const u = createUpdater({ root: pc, fetchFn: releaseFetch(good, opts), tmp: d, platform: 'linux' });
    await assert.rejects(() => u.apply(), e => ['UPDATE_VERIFY', 'UPDATE_CHECK'].includes(e.code), why);
    assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// old', why + ' → 그대로');
  }
  // GitHub에 그 버전 Release가 없으면(main만 바뀜) 설치 안 함
  const noRel = async url => url.startsWith('https://api.github.com/') ? { ok: false } : releaseFetch(good)(url);
  await assert.rejects(() => createUpdater({ root: pc, fetchFn: noRel, tmp: d, platform: 'linux' }).apply(), { code: 'UPDATE_VERIFY' });
  // 셋이 같으면 설치
  const r = await createUpdater({ root: pc, fetchFn: releaseFetch(good), tmp: d, platform: 'linux' }).apply();
  assert.equal(r.installed, '0.3.0'); assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// new');
});

test('검증된 업데이트: ZIP 안 버전이 목록 버전과 다르면 설치 안 함', { skip: process.platform === 'win32' }, async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updv2-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pc = path.join(d, 'pc'); fs.mkdirSync(pc); fs.writeFileSync(path.join(pc, 'package.json'), '{"version":"0.2.0"}'); fs.writeFileSync(path.join(pc, 'app.js'), '// old');
  const src = path.join(d, 'z', 'h'); fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.4.0"}'); fs.writeFileSync(path.join(src, 'app.js'), '// other'); fs.writeFileSync(path.join(src, 'pad.bin'), crypto.randomBytes(2000));
  const zip = path.join(d, 'up.zip'); execFileSync('zip', ['-qr', zip, 'h'], { cwd: path.join(d, 'z') });
  await assert.rejects(() => createUpdater({ root: pc, fetchFn: releaseFetch(() => fs.readFileSync(zip)), tmp: d, platform: 'linux' }).apply(), { code: 'UPDATE_VERIFY' });
  assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// old');
});

test('Git으로 연결한 공개판: main 끝이 아니라 serayun.com 목록의 커밋(태그 v<버전>과 같아야)까지만', async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updg-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const src = path.join(d, 'src'); fs.mkdirSync(src); git(src, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.2.0"}'); git(src, 'add', '.'); git(src, 'commit', '-qm', 'v1');
  const bare = path.join(d, 'origin.git'); git(d, 'clone', '-q', '--bare', src, bare);
  const pc = path.join(d, 'pc'); git(d, 'clone', '-q', bare, pc);
  const dev = path.join(d, 'dev'); git(d, 'clone', '-q', bare, dev);
  fs.writeFileSync(path.join(dev, 'package.json'), '{"version":"0.3.0"}'); git(dev, 'commit', '-qam', 'v0.3.0'); git(dev, 'tag', 'v0.3.0');
  const rel = git(dev, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(dev, 'evil.js'), '// not released'); git(dev, 'add', 'evil.js'); git(dev, 'commit', '-qm', 'unreleased');
  git(dev, 'push', '-q', 'origin', 'main', '--tags');
  // origin 주소만 공개 저장소처럼 보이게(실제 통신은 로컬 bare)
  // (우리 집 전용 이사(house-update)가 이 주소를 옛 주소로 보고 바꾸지 않게 ls-remote·set-url은 막음)
  const run = (cmd, args, o) => { if (args.includes('get-url')) return 'https://github.com/serayun/hanjip.git\n'; if (args.includes('ls-remote') || args.includes('set-url')) throw new Error('막음'); return execFileSync(cmd, args, o); };
  let commit = rel;
  const fetchFn = async url => url === 'https://serayun.com/hanjip/releases.json' ? { ok: true, json: async () => ({ latest: '0.3.0', versions: { '0.3.0': { sha256: 'a'.repeat(64), size: 5000, commit } } }) } : { ok: false };
  const u = createUpdater({ root: pc, run, fetchFn });
  const c = await u.check(); assert.equal(c.available, true); assert.equal(c.latest, '0.3.0');
  const r = await u.apply(); assert.equal(r.ok, true); assert.equal(r.installed, '0.3.0');
  assert.equal(git(pc, 'rev-parse', 'HEAD'), rel, '목록의 커밋까지만');
  assert.ok(!fs.existsSync(path.join(pc, 'evil.js')), 'main 끝의 미공개 커밋은 안 받음');
  // 목록 커밋이 태그와 다르면 거절
  commit = git(dev, 'rev-parse', 'HEAD');
  assert.equal((await u.check()).error, 'UPDATE_VERIFY');
  await assert.rejects(() => u.apply(), { code: 'UPDATE_VERIFY' });
});

test('업데이트 길(1.6): 시험판은 beta를 고른 집에만, 정식판보다 새 것일 때만', async () => {
  const { createUpdater } = require('../core/update');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-ch-')); fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ version: '1.6.0' }));
  const sha = 'a'.repeat(64);
  const man = { latest: '1.6.1', beta: '1.7.0', versions: { '1.6.1': { sha256: sha, size: 5000 }, '1.7.0': { sha256: sha, size: 5000 } } };
  const fetchFn = async () => ({ ok: true, json: async () => man });
  assert.equal((await createUpdater({ root: d, fetchFn }).check()).latest, '1.6.1');
  assert.equal((await createUpdater({ root: d, fetchFn, channel: () => 'stable' }).check()).latest, '1.6.1');
  assert.equal((await createUpdater({ root: d, fetchFn, channel: () => 'beta' }).check()).latest, '1.7.0');
  man.beta = '1.6.0';   // 정식판보다 옛 시험판 → 정식판
  assert.equal((await createUpdater({ root: d, fetchFn, channel: () => 'beta' }).check()).latest, '1.6.1');
  man.beta = '1.9.9';   // 목록에 지문이 없는 시험판 → 정식판
  assert.equal((await createUpdater({ root: d, fetchFn, channel: () => 'beta' }).check()).latest, '1.6.1');
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// 세라 1.14.0 검증 P1: 사용자가 직접 고친 앱 파일은 덮기 전에 데이터 폴더 backup/에 남긴다(README가 "직접 고쳐 쓰라"고 권하니까)
test('ZIP 업데이트: 바뀔 파일은 덮기 전에 backup/에 먼저 남김 · 같은 파일은 안 남김 · 백업 실패면 아무것도 안 바꿈 · 같은 판 백업은 지킴', { skip: process.platform === 'win32' }, async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updbk-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pc = path.join(d, 'pc'), data = path.join(d, 'HanjipData');
  fs.mkdirSync(path.join(pc, 'core'), { recursive: true }); fs.mkdirSync(data);
  const reset = () => { fs.writeFileSync(path.join(pc, 'package.json'), '{"version":"0.2.0"}'); fs.writeFileSync(path.join(pc, 'app.js'), '// 내가 고친 app.js'); fs.writeFileSync(path.join(pc, 'core', 'same.js'), '// same'); };
  reset();
  const src = path.join(d, 'z', 'hanjip-main'); fs.mkdirSync(path.join(src, 'core'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.3.0"}'); fs.writeFileSync(path.join(src, 'app.js'), '// new'); fs.writeFileSync(path.join(src, 'core', 'same.js'), '// same');
  fs.writeFileSync(path.join(src, 'pad.bin'), crypto.randomBytes(2000));   // ZIP 최소 크기
  const zip = path.join(d, 'up.zip'); execFileSync('zip', ['-qr', zip, 'hanjip-main'], { cwd: path.join(d, 'z') });
  const fetchFn = releaseFetch(() => fs.readFileSync(zip));
  const r = await createUpdater({ root: pc, keep: data, fetchFn, tmp: d, platform: 'linux' }).apply();
  assert.equal(r.ok, true); assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// new');
  assert.equal(r.backedUp, 2, 'app.js와 package.json만(같은 파일은 안 남김)');
  assert.ok(r.backup.startsWith(path.join(data, 'backup') + path.sep));
  assert.equal(fs.readFileSync(path.join(r.backup, 'app.js'), 'utf8'), '// 내가 고친 app.js');
  assert.equal(fs.existsSync(path.join(r.backup, 'core', 'same.js')), false);
  // 백업이 실패하면(디스크 가득 등) 앱 파일은 하나도 안 바뀜
  reset();
  const io = { ...fs, copyFileSync: (a, b, f) => { if (b.includes(path.sep + 'backup' + path.sep)) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return fs.copyFileSync(a, b, f); } };
  await assert.rejects(() => createUpdater({ root: pc, keep: data, io, fetchFn, tmp: d, platform: 'linux' }).apply(), { code: 'UPDATE_BACKUP' });
  assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// 내가 고친 app.js');
  assert.equal(JSON.parse(fs.readFileSync(path.join(pc, 'package.json'), 'utf8')).version, '0.2.0');
  for (let i = 0; i < 4; i++) { reset(); assert.equal((await createUpdater({ root: pc, keep: data, fetchFn, tmp: d, platform: 'linux' }).apply()).ok, true); }
  // 같은 판(0.2.0)에서 만든 백업은 다시 받는 중일 수 있어 모두 지킨다(교차 검토) — 다른 판의 옛 백업만 2개까지로 정리
  assert.equal(fs.readdirSync(path.join(data, 'backup')).filter(n => n.startsWith('update-')).length, 5);
});

// 세라 1.14.0 검증 P1: ZIP 폴더를 GitHub에 잇는 bat(한집_업데이트_연결)이 직접 고친 파일을 지우지 않게 — 같은 순서로 흉내
test('업데이트 연결 bat: 손으로 고친 파일은 git stash로 먼저 남기고(이름 설정 없는 PC에서도) 그다음 맞춤', async t => {
  const bat = fs.readFileSync(path.join(__dirname, '..', 'tools/Hanjip-Update-Setup.bat'), 'utf8');
  const iStash = bat.indexOf('stash push'), iCheckout = bat.indexOf('git checkout --quiet -- .');
  assert.ok(iStash > 0 && iStash < iCheckout, 'checkout 전에 stash');
  assert.match(bat, /git -c user\.name=Hanjip -c user\.email=hanjip@localhost stash push/);
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updlink-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const src = path.join(d, 'src'); fs.mkdirSync(src); git(src, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(src, 'app.js'), '// main'); git(src, 'add', '.'); git(src, 'commit', '-qm', 'v1');
  const pc = path.join(d, 'pc'); fs.mkdirSync(pc); fs.writeFileSync(path.join(pc, 'app.js'), '// 내가 고침');
  execFileSync('git', ['clone', '-q', '--no-checkout', '--branch', 'main', src, '.hanjip-link-tmp'], { cwd: pc, stdio: 'pipe' });
  fs.renameSync(path.join(pc, '.hanjip-link-tmp', '.git'), path.join(pc, '.git')); fs.rmdirSync(path.join(pc, '.hanjip-link-tmp'));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(d, 'none'), GIT_CONFIG_NOSYSTEM: '1', HOME: d };   // 이름·메일 설정 없는 PC
  const g = (...a) => execFileSync('git', a, { cwd: pc, stdio: 'pipe', encoding: 'utf8', env }).trim();
  g('reset', '--quiet', '--mixed', 'HEAD');
  g('-c', 'user.name=Hanjip', '-c', 'user.email=hanjip@localhost', 'stash', 'push', '--quiet', '-m', 'Hanjip: this folder before linking');
  g('checkout', '--quiet', '--', '.');
  assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// main');
  assert.match(g('stash', 'list'), /this folder before linking/);
  assert.match(g('stash', 'show', '-p'), /내가 고침/);
});

test('ZIP 업데이트 백업(교차 검토): 파일 조회 오류면 멈추고 안 덮음 · 사용자가 만든 update- 이름은 안 지움 · 시계가 뒤로 가도 이번 백업은 남김', { skip: process.platform === 'win32' }, async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updbk2-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pc = path.join(d, 'pc'), data = path.join(d, 'HanjipData'), bk = path.join(data, 'backup');
  fs.mkdirSync(pc); fs.mkdirSync(bk, { recursive: true });
  const reset = () => { fs.writeFileSync(path.join(pc, 'package.json'), '{"version":"0.2.0"}'); fs.writeFileSync(path.join(pc, 'app.js'), '// 내가 고침'); };
  reset();
  const src = path.join(d, 'z', 'hanjip-main'); fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.3.0"}'); fs.writeFileSync(path.join(src, 'app.js'), '// new'); fs.writeFileSync(path.join(src, 'pad.bin'), crypto.randomBytes(2000));
  const zip = path.join(d, 'up.zip'); execFileSync('zip', ['-qr', zip, 'hanjip-main'], { cwd: path.join(d, 'z') });
  const fetchFn = releaseFetch(() => fs.readFileSync(zip));
  const io = { ...fs, lstatSync: (p, ...r) => { if (p === path.join(pc, 'app.js')) throw Object.assign(new Error('locked'), { code: 'EPERM' }); return fs.lstatSync(p, ...r); } };
  await assert.rejects(() => createUpdater({ root: pc, keep: data, io, fetchFn, tmp: d, platform: 'linux' }).apply(), { code: 'UPDATE_BACKUP' });
  assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// 내가 고침');
  // 사용자가 만든 이름 · 미래 날짜로 보이는 옛 백업 여러 개(시계가 뒤로 간 경우)
  fs.mkdirSync(path.join(bk, 'update-notes')); fs.writeFileSync(path.join(bk, 'update-list.txt'), 'mine');
  for (const n of ['update-29990101-000000-from-0.1.0-aaaaaa', 'update-29990102-000000-from-0.1.0-bbbbbb', 'update-29990103-000000-from-0.1.0-cccccc']) fs.mkdirSync(path.join(bk, n));
  const r = await createUpdater({ root: pc, keep: data, fetchFn, tmp: d, platform: 'linux' }).apply();
  assert.equal(r.ok, true); assert.ok(fs.existsSync(r.backup), '방금 백업은 남음');
  assert.ok(fs.existsSync(path.join(bk, 'update-notes')) && fs.existsSync(path.join(bk, 'update-list.txt')), '사용자가 만든 것은 그대로');
  assert.equal(fs.readdirSync(bk).filter(n => /^update-\d{8}/.test(n)).length, 3, '이번 것 + 다른 것 2개');
});

test('ZIP 업데이트 백업(교차 검토): 중간 실패로 여러 번 다시 받아도 첫 백업(사용자 수정본)은 안 지워짐', { skip: process.platform === 'win32' }, async t => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updbk3-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const pc = path.join(d, 'pc'), data = path.join(d, 'HanjipData');
  fs.mkdirSync(pc); fs.mkdirSync(data);
  fs.writeFileSync(path.join(pc, 'package.json'), '{"version":"0.2.0"}'); fs.writeFileSync(path.join(pc, 'app.js'), '// 내가 고침'); fs.writeFileSync(path.join(pc, 'b.js'), '// b old');
  const src = path.join(d, 'z', 'hanjip-main'); fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), '{"version":"0.3.0"}'); fs.writeFileSync(path.join(src, 'app.js'), '// new'); fs.writeFileSync(path.join(src, 'b.js'), '// b new'); fs.writeFileSync(path.join(src, 'pad.bin'), crypto.randomBytes(2000));
  const zip = path.join(d, 'up.zip'); execFileSync('zip', ['-qr', zip, 'hanjip-main'], { cwd: path.join(d, 'z') });
  const fetchFn = releaseFetch(() => fs.readFileSync(zip));
  const io = { ...fs, renameSync: (a, b) => { if (b.endsWith('b.js')) throw Object.assign(new Error('locked'), { code: 'EBUSY' }); return fs.renameSync(a, b); } };
  for (let i = 0; i < 3; i++) await assert.rejects(() => createUpdater({ root: pc, keep: data, io, fetchFn, tmp: d, platform: 'linux' }).apply(), { code: 'UPDATE_PARTIAL' });
  assert.equal(fs.readFileSync(path.join(pc, 'app.js'), 'utf8'), '// new', '앞 파일은 이미 덮임');
  const r = await createUpdater({ root: pc, keep: data, fetchFn, tmp: d, platform: 'linux' }).apply();
  assert.equal(r.ok, true);
  const bk = path.join(data, 'backup');
  const mine = fs.readdirSync(bk).map(n => path.join(bk, n, 'app.js')).filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f, 'utf8'));
  assert.ok(mine.includes('// 내가 고침'), '첫 백업이 남아 있음');
});
