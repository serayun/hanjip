'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { decodeWsl, parseWslList, wslState, parseGpu, diagnose } = require('../core/workroom/diagnose.js');
const { recommend, slotsFor, canStart } = require('../core/workroom/recommend.js');
const room = require('../core/workroom/room.js');

test('wsl 출력: UTF-16 풀기와 목록 읽기(한·영)', () => {
  const en = '  NAME            STATE           VERSION\r\n* Ubuntu          Running         2\r\n  Hanjip-Room     Stopped         2\r\n';
  const list = parseWslList(decodeWsl(Buffer.from(en, 'utf16le')));
  assert.deepStrictEqual(list.map(d => [d.name, d.state, d.version, d.default]), [['Ubuntu', 'Running', 2, true], ['Hanjip-Room', 'Stopped', 2, false]]);
  const ko = '  이름            상태           버전\r\n* Ubuntu-24.04    중지됨          2\r\n';
  assert.deepStrictEqual(parseWslList(decodeWsl(Buffer.from(ko, 'utf8'))).map(d => d.name), ['Ubuntu-24.04']);
  assert.deepStrictEqual(parseWslList(''), []);
});

test('wsl 상태: 없음·업데이트 필요·준비됨', () => {
  assert.strictEqual(wslState({ code: 'ENOENT', text: '' }), 'needs-install');
  assert.strictEqual(wslState({ code: 1, text: 'Windows Subsystem for Linux is not installed. Run wsl.exe --install' }), 'needs-install');
  assert.strictEqual(wslState({ code: 1, text: 'WSL을 업데이트해야 합니다. wsl.exe --update' }), 'needs-update');
  assert.strictEqual(wslState({ code: 0, text: 'Default Version: 2' }), 'ready');
});

test('wsl 판정: 배포판이 없다는 안내는 "없음"이 아님, 긴 한국어 UTF-16도 제대로 풂, --version이 되면 깔린 것', () => {
  const ko = 'Linux용 Windows 하위 시스템에 설치된 배포가 없습니다.\r\n아래 지침에 따라 배포를 설치하여 이 문제를 해결할 수 있습니다.\r\n\r\n\'wsl.exe --list --online\'을 사용하여 사용 가능한 배포를 나열하고\r\n\'wsl.exe --install <Distro>\'를 사용하여 설치합니다.';
  assert.strictEqual(decodeWsl(Buffer.from(ko, 'utf16le')), ko);
  assert.strictEqual(wslState({ code: 1, text: decodeWsl(Buffer.from(ko, 'utf16le')) }), 'ready');
  assert.strictEqual(wslState({ code: 1, text: 'Windows Subsystem for Linux has no installed distributions.\nUse \'wsl.exe --install <Distro>\' to install.' }), 'ready');
  assert.strictEqual(wslState({ code: 1, text: 'x --install', versionCode: 0, versionText: 'WSL 버전: 3.0.5.0' }), 'ready');
  assert.strictEqual(wslState({ code: 1, text: "Linux용 Windows 하위 시스템 설치되어 있지 않습니다. 'wsl.exe --install'을 실행하여 설치할 수 있습니다.", versionCode: 'SKIP' }), 'needs-install');
});

test('진단: WSL이 정말 없으면 --version(60초 "아무 키나" 기다림)을 부르지 않음', async () => {
  const calls = [];
  const exec = (file, args, o, cb) => { calls.push(args.join(' ')); if (args[0] === '--status') return cb(Object.assign(new Error('x'), { code: 1 }), Buffer.from("Linux용 Windows 하위 시스템 설치되어 있지 않습니다. 'wsl.exe --install'을 실행하여 설치할 수 있습니다.", 'utf16le'), Buffer.alloc(0)); cb(Object.assign(new Error('x'), { code: 'ENOENT' })); };
  const pc = await diagnose({ platform: 'win32', exec, statfs: () => { throw new Error('no'); } });
  assert.strictEqual(pc.wsl.state, 'needs-install');
  assert.ok(!calls.includes('--version'));
});

test('GPU 읽기', () => {
  assert.deepStrictEqual(parseGpu('NVIDIA GeForce RTX 4090, 24564\n'), [{ name: 'NVIDIA GeForce RTX 4090', vramMB: 24564 }]);
  assert.deepStrictEqual(parseGpu(''), []);
});

test('진단: 명령이 없어도 멈추지 않고 읽기만', async () => {
  const calls = [];
  const exec = (file, args, o, cb) => { calls.push([file, ...args].join(' ')); const e = new Error('x'); e.code = 'ENOENT'; cb(e); };
  const pc = await diagnose({ platform: 'win32', exec, statfs: r => { if (r !== 'D:\\') throw new Error('no'); return { bavail: 100 * 2 ** 18, bsize: 4096, blocks: 200 * 2 ** 18 }; } });
  assert.strictEqual(pc.wsl.state, 'needs-install');
  assert.deepStrictEqual(pc.disks, [{ root: 'D:\\', freeGB: 100, totalGB: 200 }]);
  assert.ok(calls.every(c => !/--install|--import|--unregister|--update/.test(c)), '진단은 바꾸는 명령을 부르지 않음');
});

test('추천: RAM·배터리·디스크·GPU에 따라 하나', () => {
  const base = { platform: 'win32', wsl: { state: 'ready', distros: [] }, disks: [{ root: 'C:\\', freeGB: 40 }, { root: 'D:\\', freeGB: 300 }], gpus: [] };
  const r16 = recommend({ ...base, ramGB: 16 });
  assert.strictEqual(r16.mode, 'comfy'); assert.strictEqual(r16.slots, 1); assert.strictEqual(r16.disk.root, 'D:\\'); assert.ok(r16.ok);
  const r64 = recommend({ ...base, ramGB: 64, gpus: [{ name: 'RTX', vramMB: 24564 }] });
  assert.strictEqual(r64.mode, 'balanced'); assert.strictEqual(r64.slots, 6); assert.strictEqual(r64.gpu.vramGB, 24);
  const lap = recommend({ ...base, ramGB: 32, battery: true });
  assert.strictEqual(lap.mode, 'comfy'); assert.ok(lap.warn.includes('battery'));
  const full = recommend({ ...base, ramGB: 32, disks: [{ root: 'C:\\', freeGB: 10 }] });
  assert.ok(!full.ok && full.block.includes('disk'));
  const nowsl = recommend({ ...base, ramGB: 16, wsl: { state: 'needs-install', distros: [] } });
  assert.ok(nowsl.ok && nowsl.block.includes('wsl-install'), 'WSL 없음은 켜기 단계로 이어짐');
  assert.ok(!recommend({ ...base, platform: 'darwin', ramGB: 16 }).ok);
  assert.ok(recommend({ ...base, ramGB: 16, wsl: { state: 'ready', distros: [{ name: 'Hanjip-Room' }] } }).warn.includes('exists'));
  for (const ram of [8, 16, 32, 64]) for (const m of ['comfy', 'balanced', 'focus']) assert.ok(slotsFor(ram, m) >= 1 && slotsFor(ram, m) <= 6);
});

test('새 작업 대기: 칸·RAM·디스크', () => {
  assert.deepStrictEqual(canStart({ freeRamGB: 8, freeDiskGB: 50, running: 2, slots: 2 }), { ok: false, why: 'slots' });
  assert.deepStrictEqual(canStart({ freeRamGB: 1, freeDiskGB: 50, running: 0, slots: 2 }), { ok: false, why: 'ram' });
  assert.deepStrictEqual(canStart({ freeRamGB: 8, freeDiskGB: 2, running: 0, slots: 2 }), { ok: false, why: 'disk' });
  assert.ok(canStart({ freeRamGB: 8, freeDiskGB: 50, running: 0, slots: 2 }).ok);
});

test('명령은 인자 배열(공백·한글 경로 그대로)', () => {
  assert.deepStrictEqual(room.importArgs('D:\\내 데이터\\room', 'C:\\a b\\rootfs.tar.gz'), ['--import', 'Hanjip-Room', 'D:\\내 데이터\\room', 'C:\\a b\\rootfs.tar.gz', '--version', '2']);
  assert.deepStrictEqual(room.unregisterArgs(), ['--unregister', 'Hanjip-Room']);
});

test('첫 실행 울타리: wsl.conf·사람 사용자·표식', () => {
  const raw = room.initScript({ id: 'room-1234abcd' });
  const s = raw.replace(/echo (\S+) \| base64 -d/g, (m, b) => Buffer.from(b, 'base64').toString());
  for (const k of ['enabled=false', 'mountFsTab=false', 'appendWindowsPath=false', 'default=hanjip', 'gpasswd -d hanjip sudo', '/etc/hanjip-room']) assert.ok(s.includes(k), k);
  assert.throws(() => room.initScript({ id: "x'; rm -rf /" }));
});

test('확인 시험: 엄격 판정(빠짐·중복·이상한 값은 실패), fw는 root 쪽', () => {
  const b64 = s => Buffer.from(s).toString('base64');
  const user = room.CHECKS.filter(k => k !== 'fw' && k !== 'mounts').map(k => `${k}=1`).join('\n') + '\nmountlist=' + b64('');
  assert.deepStrictEqual(room.parseVerify(user, 'fw=1'), { ok: true, failed: [] });
  assert.deepStrictEqual(room.parseVerify(user, 'fw=0').failed, ['fw']);
  assert.deepStrictEqual(room.parseVerify(user, '').failed, ['fw'], 'root 확인이 없으면 실패');
  assert.deepStrictEqual(room.parseVerify(user.replace('nosudo=1', 'nosudo=0'), 'fw=1').failed, ['nosudo']);
  assert.deepStrictEqual(room.parseVerify(user.replace('nohost=1', 'nohost=0\nnohost=1'), 'fw=1').failed, ['nohost'], '0 뒤에 1이 와도 중복이면 실패');
  assert.deepStrictEqual(room.parseVerify(user.replace('dns=1', 'dns=yes'), 'fw=1').failed, ['dns']);
  assert.deepStrictEqual(room.parseVerify(user.replace(/mountlist=.*/, ''), 'fw=1').failed, ['mounts'], '연결 목록이 없으면 실패');
  assert.strictEqual(room.parseVerify('user=1\n', 'fw=1').ok, false, '빠진 줄도 실패');
  const v = room.userVerifyScript();
  for (const k of room.CHECKS.filter(k => k !== 'fw' && k !== 'mounts')) assert.ok(v.includes(`${k}=`), k);
  for (const k of ['mountlist=', '8740', '445', 'getent hosts', 'wslinfo --networking-mode']) assert.ok(v.includes(k), k);
  assert.ok(!/nft list/.test(v) && /nft list table inet hanjip/.test(room.rootVerifyScript()), 'nft 조회는 root 쪽만');
  assert.ok(/m=\$\(wslinfo --networking-mode 2>\/dev\/null\) && \[ "\$m" = "nat" \]/.test(v), 'NAT 조회 실패는 통과 아님');
});

test('연결 대조: 허용 위치·원본·읽기 전용까지', () => {
  const allow = [{ target: '/mnt/work/proj', source: 'D:\\Work\\Proj', writable: false }];
  const sys = 'drivers\t/usr/lib/wsl/drivers\tro,nosuid';
  assert.ok(room.checkMounts([sys, 'D:\\134Work\\134Proj\t/mnt/work/proj\tro,noexec,aname=drvfs;path=D:\\Work\\Proj;uid=1000'], allow));
  assert.ok(!room.checkMounts(['D:\\134Work\\134Proj\t/mnt/work/proj\trw,noexec'], allow), '읽기 전용이어야 하는데 rw');
  assert.ok(!room.checkMounts(['C:\\134Users\t/mnt/work/proj\tro,noexec'], allow), '다른 원본');
  assert.ok(!room.checkMounts(['C:\\134\t/mnt/c\trw'], allow), '허용 밖 위치');
  assert.ok(room.checkMounts(['drvfs\t/mnt/work/proj\tro,aname=drvfs;path=D:\\Work\\Proj\\;uid=1000'], allow), '9p 줄은 path= 로 원본 확인');
  assert.ok(room.checkMounts(['D:\\134Work\\134Proj\t/mnt/work/proj\trw'], [{ ...allow[0], writable: true }]));
  assert.ok(room.checkMounts([''], []));
});

test('스크립트 문법(bash -n)과 방화벽 규칙: 이름 서버면 53번만 남김', () => {
  const { execFileSync } = require('node:child_process');
  for (const s of [room.initScript({ id: 'room-1234abcd' }), room.userVerifyScript(), room.rootVerifyScript(), room.fwScript(), room.refenceScript()]) execFileSync('bash', ['-n'], { input: s });
  const fw = room.fwScript();
  assert.ok(/udp dport 53 accept/.test(fw) && /tcp dport 53 accept/.test(fw) && /ip daddr \$h drop/.test(fw));
  const init = room.initScript({ id: 'room-1234abcd' });
  const conf = Buffer.from(/echo (\S+) \| base64 -d > \/etc\/wsl\.conf/.exec(init)[1], 'base64').toString();
  assert.ok(conf.includes('[boot]') && conf.includes(`command=${room.FW}`), '켤 때마다 방화벽');
});

test('만들기 전: 목록 못 읽음·같은 이름이면 멈춤', () => {
  assert.strictEqual(room.canCreate({ listOk: false, distros: [] }).why, 'list');
  assert.strictEqual(room.canCreate({ listOk: true, distros: [{ name: 'hanjip-room' }] }).why, 'exists');
  assert.ok(room.canCreate({ listOk: true, distros: [{ name: 'Ubuntu' }] }).ok);
});

test('폴더 연결: 연결점·링크로 밖에 닿으면 거부, 기본 읽기 전용, 경로는 따로 인자', () => {
  const real = m => p => { if (!(p in m)) throw new Error('no'); return m[p]; };
  const ok = room.mountPlan({ winPath: "D:\\Work\\O'Brien Proj", name: 'proj', realpath: real({ "D:\\Work\\O'Brien Proj": "D:\\Work\\O'Brien Proj" }) });
  assert.ok(ok.ok && ok.target === '/mnt/work/proj');
  assert.deepStrictEqual(ok.args.slice(-2), ["D:\\Work\\O'Brien Proj", '/mnt/work/proj'], '따옴표 그대로, 스크립트 밖 인자');
  assert.ok(ok.args[7].includes('-o ro,noexec') && !ok.args[7].includes('Brien'));
  assert.strictEqual(room.mountPlan({ winPath: 'D:\\Work\\Link', name: 'l', realpath: real({ 'D:\\Work\\Link': 'C:\\Users\\me' }) }).why, 'link');
  assert.strictEqual(room.mountPlan({ winPath: 'D:\\', name: 'd', realpath: real({ 'D:\\': 'D:\\' }) }).why, 'drive-root');
  assert.strictEqual(room.mountPlan({ winPath: 'D:\\x', name: 'Bad Name', realpath: real({}) }).why, 'name');
  assert.strictEqual(room.mountPlan({ winPath: 'D:\\x', name: 'x', realpath: real({}) }).why, 'missing');
});

test('백업 검사: 진짜 tar만 통과(ustar 글자만 든 빈 머리·잘린 파일·빈 tar는 실패)', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-tar-'));
  fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'src', 'a.txt'), 'x'.repeat(3000)); fs.writeFileSync(path.join(d, 'src', 'b.txt'), 'y');
  mkTar(path.join(d, 'ok.tar'), path.join(d, 'src'));
  const scan = async buf => room.scanTar({ size: buf.length, read: async (p, n) => buf.subarray(p, p + n), readAll: async () => buf.length });
  const good = fs.readFileSync(path.join(d, 'ok.tar'));
  const r = await scan(good); assert.ok(r.ok && r.entries >= 3, JSON.stringify(r));
  const fake = Buffer.alloc(1536); fake.write('ustar', 257, 'latin1');
  assert.strictEqual(room.tarHeaderOk(fake), false); assert.strictEqual((await scan(fake)).ok, false);
  assert.strictEqual((await scan(good.subarray(0, 2048))).ok, false, '잘린 파일');
  assert.strictEqual((await scan(Buffer.alloc(1024))).why, 'empty');
  const bent = Buffer.from(good); bent[600] ^= 0xff; bent[0] ^= 0x01; assert.strictEqual((await scan(bent)).ok, false, '머리 합 틀림');
  assert.strictEqual((await room.scanTar({ size: good.length, read: async (p, n) => good.subarray(p, p + n), readAll: async () => good.length - 1 })).why, 'read');
  // 교차 검토: 파일 셋 중 가운데를 0으로 덮으면 앞 하나만 읽힘 → 끝 표시 뒤에 0이 아닌 데이터가 남아 실패해야
  const holed = Buffer.from(good); const firstLen = room.tarSize(good.subarray(0, 512));
  holed.fill(0, 512 + Math.ceil(firstLen / 512) * 512, 512 + Math.ceil(firstLen / 512) * 512 + 1024);
  const r2 = await scan(holed); assert.strictEqual(r2.ok, false, JSON.stringify(r2));
  assert.strictEqual((await room.scanTar({ size: good.length, read: async (p, n) => good.subarray(p, p + n) })).why, 'read', 'readAll 필수');
  fs.rmSync(d, { recursive: true, force: true });
});

test('지우기 보호: 표식·설치 폴더·밖에 둔 정상 백업이 다 맞을 때만', () => {
  const good = { distros: [{ name: 'Hanjip-Room' }], markId: 'room-1', savedId: 'room-1', installDir: '/data/HanjipData/workroom/disk', dataDir: '/data/HanjipData', backup: { code: 0, bytes: 1e6, tar: { ok: true }, file: '/data/HanjipData/workroom/backups/b.tar' } };
  assert.ok(room.canDelete(good).ok);
  assert.strictEqual(room.canDelete({ ...good, distros: [] }).why, 'none');
  assert.strictEqual(room.canDelete({ ...good, markId: 'other' }).why, 'mark');
  assert.strictEqual(room.canDelete({ ...good, savedId: '' }).why, 'mark');
  assert.strictEqual(room.canDelete({ ...good, installDir: '/somewhere/else' }).why, 'dir');
  assert.strictEqual(room.canDelete({ ...good, backup: { ...good.backup, code: 1 } }).why, 'backup');
  assert.strictEqual(room.canDelete({ ...good, backup: { ...good.backup, bytes: 0 } }).why, 'backup');
  assert.strictEqual(room.canDelete({ ...good, backup: { ...good.backup, tar: { ok: false } } }).why, 'backup');
  assert.strictEqual(room.canDelete({ ...good, backup: { ...good.backup, tarOk: true, tar: undefined } }).why, 'backup', '옛 tarOk 표지만으로는 안 됨');
  assert.strictEqual(room.canDelete({ ...good, backup: { ...good.backup, file: '/data/HanjipData/workroom/disk/b.tar' } }).why, 'backup-inside');
});

test('방화벽 스크립트: 켤 때는 뒤에서 네트워크를 기다리고, interop 스위치를 끄고, PATH에 sbin', () => {
  const fw = room.fwScript();
  assert.ok(fw.includes('nohup "$0" now') && /seq 1 60/.test(fw) && fw.includes('WSLInterop*') && fw.includes('echo 0 >'));
  for (const s of [room.userVerifyScript(), room.rootVerifyScript(), room.refenceScript(), fw]) assert.ok(s.includes('/usr/sbin'), 'PATH');
  assert.ok(room.refenceScript().includes('/etc/hanjip-fw.sh now'));
  assert.ok(/head -1 "\$f" \| grep -qx enabled/.test(room.userVerifyScript()), 'disabled를 enabled로 잘못 보지 않게');
});

test('wsl 명령은 -e(기본 셸을 거치지 않음)로 스크립트를 그대로 넘긴다', () => {
  for (const a of [room.rootArgs('x'), room.userArgs('x')]) { assert.ok(a.includes('-e') && !a.includes('--')); assert.deepStrictEqual(a.slice(-3), ['bash', '-c', 'x']); }
  const m = room.mountPlan({ winPath: 'D:\\W\\P', name: 'p', realpath: p => p });
  assert.ok(m.args.includes('-e') && m.args[m.args.indexOf('-e') + 1] === 'bash');
});

test('방화벽: 게이트웨이도 53번(DNS)만 열고 나머지는 막음(lo 10.255.255.254 DNS 중계가 게이트웨이로 넘김)', () => {
  const fw = room.fwScript();
  const loop = fw.slice(fw.indexOf('for h in'));
  assert.ok(!/if \[ "\$h" = "\$ns" \]/.test(loop), '53번 허용은 모든 대상에');
  assert.ok(loop.indexOf('udp dport 53 accept') < loop.indexOf('drop'));
});

test('방화벽: lo(작업실 안 자기 자신)는 맨 먼저 허용 — DNS 중계의 답이 막히지 않게', () => {
  const fw = room.fwScript();
  assert.ok(fw.includes('oifname \\"lo\\" accept') && fw.indexOf('oifname \\"lo\\" accept') < fw.indexOf('for h in'));
});

test('방화벽은 nft -f 한 번으로 통째로 교체(지우고 다시 거는 빈틈 없음, 교차 검토)', () => {
  const fw = room.fwScript();
  assert.ok(fw.includes('nft -f "$r"'));
  assert.ok(!/nft delete table inet hanjip 2>/.test(fw), '따로 지우는 줄 없음');
  assert.ok(!/nft add rule/.test(fw), '규칙을 한 줄씩 거는 줄 없음');
  assert.ok(fw.indexOf('oifname \\"lo\\" accept') > 0);
});

test('방화벽: 게이트웨이를 못 찾으면 지금 규칙을 빈 규칙으로 바꾸지 않고 멈춤(교차 검토)', () => {
  const f = require('../core/workroom/room.js').fwScript();
  assert.ok(f.indexOf('[ -n "$gw" ] || exit 1') > 0 && f.indexOf('[ -n "$gw" ] || exit 1') < f.indexOf('nft -f'));
});

test('울타리: 집·회사 안쪽 주소(윈도 랜 주소·공유기·NAS)도 막고, 확인·실행 직전 확인이 그 줄과 NAT 모드를 봄(디아 카운슬 12-19)', () => {
  const room = require('../core/workroom/room.js');
  const f = room.fwScript();
  assert.match(f, /ip daddr \{ 10\.0\.0\.0\/8, 172\.16\.0\.0\/12, 192\.168\.0\.0\/16, 169\.254\.0\.0\/16, 100\.64\.0\.0\/10 \} drop/);
  assert.match(f, /meta nfproto ipv6 drop/, 'IPv6는 통째로(윈도 자신의 IPv6로 돌아 들어가는 길, 세라 카운슬)');
  assert.ok(f.indexOf('dport 53 accept') < f.indexOf('192.168.0.0/16'), '이름 서버 53번이 먼저 열림');
  assert.match(room.rootVerifyScript(), /192\.168\.0\.0\/16/);
  const lc = room.liveCheckScript('room-abc123def456');
  assert.match(lc, /192\.168\.0\.0\/16/); assert.match(lc, /meta nfproto ipv6 drop/); assert.match(lc, /wslinfo --networking-mode/);
  assert.ok(room.fwKnown(f), '지금 판 방화벽은 아는 판');
});

test('실행 전 확인: 울타리가 비어 있으면(작업실이 막 다시 켜짐) 지금 직접 걸고 한 번 더 봄 — 12-19 방장 PC why=fw', () => {
  const room = require('../core/workroom/room.js');
  const s = room.liveCheckScript('room-abc123def456');
  assert.match(s, /fwok \|\| \{ \/etc\/hanjip-fw\.sh now >\/dev\/null 2>&1; fwok; \} \|\| no fw/);
  assert.match(s, /echo "live=no why=\$why"/);
});

// tar 만들기: 윈도의 Git tar는 'C:'를 원격 컴퓨터로 읽어서, 드라이브 글자가 안 들어가게 상대 경로로
function mkTar(file, src) { const p = require('node:path'), d = p.dirname(file); require('node:child_process').execFileSync('tar', ['-cf', p.basename(file), '-C', p.relative(d, src).replace(/\\/g, '/'), '.'], { cwd: d }); }
