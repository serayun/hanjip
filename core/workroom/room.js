'use strict';
// 공동 작업실 만들기·지우기 — 명령은 인자 배열로만 만든다(셸 문자열 없음). 실행은 부르는 쪽이 한다.
// 울타리(교차 검토): 첫 실행 잠금 → 확인 시험, 원본 폴더 읽기 전용, 지우기 전 표식·백업 확인.
const path = require('node:path');

const NAME = 'Hanjip-Room';
const USER = 'hanjip';
const MARK = '/etc/hanjip-room'; // 한집이 만든 작업실이라는 표식(안쪽)

const importArgs = (dir, rootfs) => ['--import', NAME, dir, rootfs, '--version', '2'];
const exportArgs = file => ['--export', NAME, file];
const terminateArgs = () => ['--terminate', NAME];
const unregisterArgs = () => ['--unregister', NAME];
// '-e'(--exec): 기본 셸을 거치지 않고 bash에 스크립트를 그대로 넘긴다. '--'는 남은 줄을 기본 셸이 다시 읽어서 $·따옴표가 바깥에서 풀려 버림(12-18 방장 PC: 확인 결과가 통째로 안 옴).
const rootArgs = script => ['-d', NAME, '-u', 'root', '-e', 'bash', '-c', script];
const userArgs = script => ['-d', NAME, '-e', 'bash', '-c', script];

// 방화벽(교차 검토): NAT 모드에서 윈도 호스트(기본 게이트웨이·이름 서버 주소)로 가는 길을 막되, 이름 서버면 53번(UDP·TCP)만 남김.
// 게이트웨이 주소는 켤 때마다 바뀔 수 있어 wsl.conf [boot] command로 켤 때마다 다시 건다.
const FW = '/etc/hanjip-fw.sh';
const PATHS = 'export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
// 켤 때(wsl.conf [boot])는 네트워크가 아직 없을 수 있어 뒤에서 기다렸다 건다(방장 PC 12-18: 규칙 0줄). 'now'로 부르면 그 자리에서.
// 새 WSL(3.x)은 interop=false여도 binfmt의 WSLInterop이 켜진 채라 직접 끈다.
const LAN4 = '10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 100.64.0.0/10';
const fwScript = () => [
  '#!/bin/bash',
  PATHS,
  '[ "$1" = now ] || { nohup "$0" now >/dev/null 2>&1 & exit 0; }',
  'for f in /proc/sys/fs/binfmt_misc/WSLInterop*; do [ -e "$f" ] && echo 0 > "$f"; done',
  'for i in $(seq 1 60); do gw=$(ip route 2>/dev/null | awk \'/^default/{print $3; exit}\'); ns=$(awk \'/^nameserver/{print $2; exit}\' /etc/resolv.conf 2>/dev/null); [ -n "$gw" ] && [ -n "$ns" ] && break; sleep 0.5; done',
  // 규칙은 파일 하나로 만들어 nft -f로 한 번에 바꾼다(교차 검토: 지우고 다시 거는 사이 빈틈이 없게 — nft -f는 통째로 되거나 통째로 안 됨)
  // 게이트웨이를 못 찾았으면 지금 걸린 규칙을 빈 규칙으로 바꾸지 않고 멈춘다(교차 검토: 주소 확인 전 교체)
  '[ -n "$gw" ] || exit 1',
  'r=/run/hanjip-fw.nft; { echo "table inet hanjip"; echo "delete table inet hanjip"; echo "table inet hanjip {"; echo " chain out {"; echo "  type filter hook output priority 0; policy accept;"',
  // 작업실 안 자기 자신(lo)끼리는 막지 않는다 — DNS 중계(lo의 10.255.255.254)가 돌려주는 답도 'ip daddr 10.255.255.254'라 막혀 버렸음(12-18 방장 PC)
  '  echo "  oifname \\"lo\\" accept"',
  // 이름 서버가 lo의 10.255.255.254면 WSL 안쪽 DNS 중계가 게이트웨이 53번으로 넘긴다(12-18 방장 PC) → 게이트웨이·이름 서버 둘 다 53번만 열어 둔다
  '  for h in $(printf "%s\\n" "$gw" "$ns" | grep -E "^[0-9.]+$" | sort -u); do echo "  ip daddr $h udp dport 53 accept"; echo "  ip daddr $h tcp dport 53 accept"; echo "  ip daddr $h drop"; done',
  // 집·회사 안쪽 주소(윈도 PC 자신의 랜 주소·공유기·NAS·다른 PC)도 막는다 — 윈도의 0.0.0.0 서비스로 돌아 들어가는 길(디아 카운슬 12-19). 위의 이름 서버 53번은 먼저 열려 있음.
  `  echo "  ip daddr { ${LAN4} } drop"`,
  // IPv6는 통째로 막는다(세라 카운슬 12-19: 윈도 자신의 공인·임시 IPv6 주소로 돌아 들어가는 길). NAT 모드 작업실은 원래 IPv6 인터넷이 없고, 이름 서버도 IPv4만 연다.
  '  echo "  meta nfproto ipv6 drop"',
  '  echo " }"; echo "}"; } > "$r"',
  'nft -f "$r" || exit 1',
  '[ -n "$gw" ]',
].join('\n');

// 되살린 직후, root로: 새 표식 번호 · wsl.conf와 방화벽 스크립트를 지금 판으로 새로 씀 · 멤버 사용자들 sudo 빼기 · 울타리 지금 걸기
function restoreScript({ id }) {
  if (!/^room-[0-9a-f]{6,32}$/.test(String(id))) throw new Error('ROOM_ID');
  const b64 = s => Buffer.from(s, 'utf8').toString('base64');
  return ['set -e', PATHS,
    `echo ${b64(wslConf())} | base64 -d > /etc/wsl.conf`,
    `printf '%s\\n' '${id}' > ${MARK}`, `chmod 644 ${MARK} /etc/wsl.conf`,
    `for u in $(getent passwd | cut -d: -f1 | grep -E '^(hj-|${USER}$)'); do gpasswd -d "$u" sudo >/dev/null 2>&1 || true; done`,
    `echo ${b64(fwScript())} | base64 -d > ${FW}`, `chmod 755 ${FW}`, `${FW} now`].join('\n');
}

// 울타리만 다시(작업실은 그대로): 새 방화벽 스크립트를 쓰고 그 자리에서 건다. root로.
function refenceScript() {
  const b64 = s => Buffer.from(s, 'utf8').toString('base64');
  return ['set -e', PATHS, `echo ${b64(fwScript())} | base64 -d > ${FW}`, `chmod 755 ${FW}`, `${FW} now`].join('\n');
}

// 처음 한 번, root로: 도구(nftables) · 사람 사용자(sudo 없음) · 방화벽 · wsl.conf 울타리 · 표식
const wslConf = () => ['[automount]', 'enabled=false', 'mountFsTab=false', '', '[interop]', 'enabled=false', 'appendWindowsPath=false', '', '[user]', `default=${USER}`, '', '[boot]', `command=${FW}`, ''].join('\n');
// 되살릴 백업 안의 방화벽 스크립트가 한집이 쓴 판인지(지문). 지난 판(#191)과 지금 판.
const KNOWN_FW = new Set(['4e4f4d01749e00d1e441deee93ab41b373f1205a0bbfb0b1819355af52f6752e', '38675cd4c3f4b3ca5fabb3209d91ce920299cbb1f295688f7610d73a40b0d8ba']);
const fwKnown = text => { const h = require('node:crypto').createHash('sha256').update(String(text)).digest('hex'); return KNOWN_FW.has(h) || h === require('node:crypto').createHash('sha256').update(fwScript()).digest('hex'); };
function initScript({ id }) {
  if (!/^[a-z0-9-]{8,64}$/.test(String(id))) throw new Error('ROOM_ID');
  const conf = wslConf();
  const b64 = s => Buffer.from(s, 'utf8').toString('base64');
  return [
    'set -e',
    'command -v nft >/dev/null 2>&1 || { export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq nftables; }',
    `id -u ${USER} >/dev/null 2>&1 || useradd -m -s /bin/bash ${USER}`,
    `gpasswd -d ${USER} sudo >/dev/null 2>&1 || true`,
    `echo ${b64(fwScript())} | base64 -d > ${FW}`,
    `chmod 755 ${FW}`,
    `echo ${b64(conf)} | base64 -d > /etc/wsl.conf`,
    `printf '%s\\n' '${id}' > ${MARK}`,
    `chmod 644 ${MARK} /etc/wsl.conf`,
  ].join('\n');
}

// 다시 켠 뒤 확인. 두 번 돈다: 사람 사용자로(userVerifyScript) + root로(rootVerifyScript, nft 규칙 조회는 root만 됨 — 교차 검토).
// 줄마다 "이름=값". 연결 목록은 날것(base64)으로 내보내고 판정은 JS(parseVerify)가 한다 — 원본·읽기 전용까지 대조.
// 포트 하나 닫힌 것만으로 막혔다고 보지 않는다(교차 검토).
function userVerifyScript() {
  return [
    PATHS,
    'for i in $(seq 1 60); do ip route 2>/dev/null | grep -q "^default" && grep -q "^nameserver" /etc/resolv.conf 2>/dev/null && break; sleep 0.5; done', // 네트워크가 올라올 때까지(최대 30초)
    'ok=1; for t in ip awk timeout getent base64; do command -v $t >/dev/null 2>&1 || ok=0; done; echo tools=$ok',
    `echo user=$( [ "$(id -un)" = "${USER}" ] && echo 1 || echo 0 )`,
    'echo nosudo=$( sudo -n true >/dev/null 2>&1 && echo 0 || echo 1 )',
    "echo mountlist=$( awk '$3==\"drvfs\"||$3==\"9p\"{print $1\"\\t\"$2\"\\t\"$4}' /proc/mounts | base64 -w0 )",
    'echo nointerop=$( command -v cmd.exe >/dev/null 2>&1 && echo 0 || ( on=0; for f in /proc/sys/fs/binfmt_misc/WSLInterop*; do [ -e "$f" ] && head -1 "$f" | grep -qx enabled && on=1; done; [ $on = 1 ] && echo 0 || echo 1 ) )',
    'echo nat=$( m=$(wslinfo --networking-mode 2>/dev/null) && [ "$m" = "nat" ] && echo 1 || echo 0 )',
    'gw=$(ip route 2>/dev/null | awk \'/^default/{print $3; exit}\')',
    'echo dns=$( timeout 10 getent hosts github.com >/dev/null 2>&1 && echo 1 || echo 0 )',
    'blk=1; [ -n "$gw" ] || blk=0; for p in 8740 445 135 3389; do [ -n "$gw" ] && timeout 2 bash -c "exec 3<>/dev/tcp/$gw/$p" 2>/dev/null && blk=0; done; echo nohost=$blk',
    `echo mark=$( [ -s ${MARK} ] && echo 1 || echo 0 )`,
  ].join('\n');
}
function rootVerifyScript() {
  return [
    PATHS,
    'gw=$(ip route 2>/dev/null | awk \'/^default/{print $3; exit}\')',
    'echo fw=$( [ -n "$gw" ] && command -v nft >/dev/null 2>&1 && t=$(nft list table inet hanjip 2>/dev/null) && echo "$t" | grep -q "ip daddr $gw drop" && echo "$t" | grep -q "192.168.0.0/16" && echo "$t" | grep -q "meta nfproto ipv6 drop" && echo 1 || echo 0 )',
  ].join('\n');
}
const verifyScript = () => userVerifyScript(); // 옛 이름
// 실행 직전 짧은 확인(root, 몇 초): 표식이 그 작업실 id인지 · 윈도 쪽 게이트웨이 막는 규칙이 걸려 있는지 · 윈도 프로그램 연결(WSLInterop) 꺼짐 · hj- 사용자가 sudo에 없음
// 기본 개발 도구(세라 카운슬 2회차: 우분투 이미지엔 Node.js·npm이 없고 멤버는 sudo가 없음): 방장이 누를 때만 root로 깐다.
// 우분투 공식 꾸러미(Python venv·pip·빌드 도구) + Node.js 22 LTS(nodejs.org 공식 묶음, 같은 곳의 SHA256 목록으로 확인 뒤 /usr/local).
const devtoolsScript = () => [
  'set -e', PATHS, 'export DEBIAN_FRONTEND=noninteractive',
  'apt-get update -q >/dev/null',
  'apt-get install -y -q --no-install-recommends ca-certificates curl xz-utils git python3-venv python3-pip build-essential >/dev/null',
  'base=https://nodejs.org/dist/latest-v22.x; d=$(mktemp -d); cd "$d"',
  'curl -fsSL --proto =https "$base/SHASUMS256.txt" -o SUMS',
  'f=$(awk \'$2 ~ /^node-v22\\.[0-9]+\\.[0-9]+-linux-x64\\.tar\\.xz$/ {print $2; exit}\' SUMS)', '[ -n "$f" ]',
  'curl -fsSL --proto =https "$base/$f" -o "$f"',
  'grep "  $f\$" SUMS | sha256sum -c - >/dev/null',
  'tar -xJf "$f" -C /usr/local --strip-components=1 --no-same-owner --exclude="*/CHANGELOG.md" --exclude="*/README.md" --exclude="*/LICENSE"',
  'cd / && rm -rf "$d"',
  'echo "__DEV node=$(node -v) npm=$(npm -v) py=$(python3 --version 2>&1 | cut -d" " -f2)"',
].join('\n');

// 윈도 PC 자신의 공인 IPv4(랜 밖 주소: 공유기 없이 바로 붙은 PC·휴대폰 테더링 등)는 켤 때 알 수 없어서, 실행 직전 확인 때 한집이 알려 준 주소를 막는 줄로 끼운다(세라 카운슬 12-19).
const okIp4 = ip => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(ip) && ip.split('.').every(n => Number(n) <= 255);
function liveCheckScript(id, hostIps = []) {
  if (!/^room-[0-9a-f]{6,32}$/.test(String(id || ''))) return 'echo live=bad-id';
  // 실패하면 어느 확인이 걸렸는지 이름을 남긴다(12-19 실제 PC 시험: "live=no"만으로는 원인을 못 찾았음). 값(주소 등)은 안 남긴다.
  const pins = [...new Set((Array.isArray(hostIps) ? hostIps : []).map(String).filter(okIp4))].slice(0, 16)
    .map(ip => `nft list chain inet hanjip out 2>/dev/null | grep -qF "ip daddr ${ip} drop" || nft insert rule inet hanjip out ip daddr ${ip} drop 2>/dev/null || no pin`);
  return [
    PATHS,
    'ok=1; why=""; no() { ok=0; case ",$why," in *",$1,"*) ;; *) why="${why:+$why,}$1";; esac; }',
    `[ "$(cat ${MARK} 2>/dev/null)" = "${id}" ] || no mark`,
    'fwok() { gw=$(ip route 2>/dev/null | awk \'/^default/{print $3; exit}\'); [ -n "$gw" ] && t=$(nft list table inet hanjip 2>/dev/null) && echo "$t" | grep -q "ip daddr $gw drop" && echo "$t" | grep -q "192.168.0.0/16" && echo "$t" | grep -q "meta nfproto ipv6 drop"; }',
    // WSL은 쉬면 작업실을 끄고, 다음 명령에 다시 켠다. 켤 때 울타리는 뒤에서(네트워크 기다렸다) 걸려서 바로 본 확인이 빈 규칙을 봤다(12-19 방장 PC 실기 why=fw).
    // 비어 있으면 울타리를 지금 직접 걸고 한 번 더 본다 — 막는 쪽으로만 바뀌는 일이라 안전하다.
    `fwok || { ${FW} now >/dev/null 2>&1; fwok; } || no fw`,
    ...pins,
    '[ "$(wslinfo --networking-mode 2>/dev/null)" = nat ] || no nat', // 미러 모드로 바뀌면 작업실 안 127.0.0.1이 곧 윈도 — 실행 직전에도 본다
    'for f in /proc/sys/fs/binfmt_misc/WSLInterop*; do [ -e "$f" ] && head -1 "$f" | grep -qx enabled && no interop; done',
    'getent group sudo | cut -d: -f4 | tr , "\\n" | grep -q "^hj-" && no sudo',
    '[ $ok = 1 ] && echo live=ok || echo "live=no why=$why"',
  ].join('\n');
}

const CHECKS = ['tools', 'user', 'nosudo', 'mounts', 'nointerop', 'nat', 'fw', 'dns', 'nohost', 'mark'];
const SYS_MOUNT = /^(\/usr\/lib\/wsl\/|\/mnt\/wslg(\/|$)|\/tmp\/\.X11-unix$)/;
const unoct = s => String(s).replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8)));
const winKey = p => String(p).replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();

// /proc/mounts의 drvfs·9p 줄(원본\t위치\t옵션)을 허용 목록과 대조: 허용 위치 밖이면 실패, 허용 위치면 원본·읽기 전용까지 맞아야
function checkMounts(lines, allow) {
  const want = new Map((allow || []).map(a => [a.target, a]));
  for (const l of lines) {
    if (!l.trim()) continue;
    const [src, at, opts = ''] = l.split('\t').map(unoct);
    if (SYS_MOUNT.test(at)) continue;
    const a = want.get(at); if (!a) return false;
    const o = opts.split(','); const pathOpt = (o.find(x => x.startsWith('aname=drvfs;path=')) || '').split(';').find(x => x.startsWith('path=')) || '';
    const source = /^[a-z]:\\/i.test(src) || /^[a-z]:$/i.test(src) ? src : pathOpt.slice(5);
    if (!source || winKey(source) !== winKey(a.source)) return false;
    if (!a.writable && o[0] !== 'ro') return false;
  }
  return true;
}

// 엄격하게: 같은 이름이 두 번 나오거나, 값이 이상하거나, 빠지면 실패. userOut + rootOut 둘 다 받는다.
function parseVerify(userOut, rootOut = '', { allowMounts = [] } = {}) {
  const got = {}, dup = new Set();
  for (const l of (String(userOut || '') + '\n' + String(rootOut || '')).split(/\r?\n/)) {
    const m = /^([a-z]+)=(.*)$/.exec(l.trim()); if (!m) continue;
    if (m[1] in got) dup.add(m[1]);
    got[m[1]] = m[2];
  }
  const res = {};
  for (const k of CHECKS) if (k !== 'mounts') res[k] = got[k] === '1';
  let list = null;
  if (typeof got.mountlist === 'string' && /^[A-Za-z0-9+/=]*$/.test(got.mountlist)) list = Buffer.from(got.mountlist, 'base64').toString('utf8').split('\n');
  res.mounts = !!list && !dup.has('mountlist') && checkMounts(list, allowMounts);
  const failed = CHECKS.filter(k => !res[k] || dup.has(k));
  return { ok: failed.length === 0, failed };
}

// 만들기 전: 목록을 못 읽었거나 같은 이름이 이미 있으면 멈춤(덮어쓰지 않음)
function canCreate({ listOk, distros }) {
  if (!listOk) return { ok: false, why: 'list' };
  if ((distros || []).some(d => String(d.name).toLowerCase() === NAME.toLowerCase())) return { ok: false, why: 'exists' };
  return { ok: true };
}

// 고른 폴더 연결: 실제 경로로 풀고 허용 폴더 안인지(연결점·링크로 밖에 닿으면 거부), 기본 읽기 전용.
// 경로는 스크립트에 넣지 않고 따로 인자로 넘긴다($1·$2) — 따옴표가 든 이름도 그대로(교차 검토).
// /proc/mounts의 원본 칸(공백·역슬래시 등은 \\ooo 8진수)을 풀어 윈도 경로로 비교
const mountSource = line => String(line || '').trim().split(/\r?\n/)[0].replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
const sameWinPath = (a, b) => { const n = p => path.win32.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase(); try { return !!a && !!b && n(a) === n(b); } catch { return false; } };
function mountPlan({ winPath, name, realpath, writable = false }) {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(String(name))) return { ok: false, why: 'name' };
  let real; try { real = realpath(winPath); } catch { return { ok: false, why: 'missing' }; }
  const norm = p => path.win32.resolve(p).replace(/[\\/]+$/, '').toLowerCase();
  if (norm(real) !== norm(winPath)) return { ok: false, why: 'link' };
  if (/^[a-z]:$/i.test(norm(real))) return { ok: false, why: 'drive-root' };
  if (/[\r\n\0]/.test(real)) return { ok: false, why: 'name' };
  const target = `/mnt/work/${name}`;
  const opts = writable ? 'rw,noexec' : 'ro,noexec';
  return { ok: true, target, real, args: ['-d', NAME, '-u', 'root', '-e', 'bash', '-c', `mkdir -p -- "$2" && mount -t drvfs -o ${opts} -- "$1" "$2"`, 'hanjip-mount', real, target],
    // 지금 그 자리에 붙어 있는 원본(세라 카운슬 2회차: 예전 연결이 남아 있으면 옛 폴더를 그대로 썼음) · 다른 원본이면 떼기
    whoArgs: ['-d', NAME, '-u', 'root', '-e', 'awk', '-v', `t=${target}`, '$2==t{print $1}', '/proc/mounts'],
    umountArgs: ['-d', NAME, '-u', 'root', '-e', 'umount', '--', target] };
}

// 지우기 보호: 한집이 만든 것(표식 일치 + 설치 폴더가 데이터 폴더 아래) + 설치 폴더 밖의 정상 백업이 있을 때만
function canDelete({ distros, markId, savedId, installDir, dataDir, backup }) {
  if (!distros.some(d => d.name === NAME)) return { ok: false, why: 'none' };
  if (!savedId || markId !== savedId) return { ok: false, why: 'mark' };
  const inside = (child, parent) => { const r = path.relative(path.resolve(parent), path.resolve(child)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
  if (!installDir || !inside(installDir, dataDir)) return { ok: false, why: 'dir' };
  if (!backup || backup.code !== 0 || !(backup.bytes > 0) || !backup.tar || !backup.tar.ok) return { ok: false, why: 'backup' };
  if (inside(backup.file, installDir)) return { ok: false, why: 'backup-inside' };
  return { ok: true };
}

// tar 머리(512바이트) 검사: 머리 합이 맞고 이름이 있어야(ustar 글자만으로는 안 됨, 교차 검토)
function tarHeaderOk(buf) {
  if (!buf || buf.length < 512) return false;
  if (buf[0] === 0) return false;
  const raw = buf.slice(148, 156).toString('latin1').replace(/\0.*$/, '').trim();
  if (!/^[0-7]+$/.test(raw)) return false;
  let sum = 0; for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : buf[i];
  return parseInt(raw, 8) === sum;
}

function tarSize(h) {
  if (h[124] & 0x80) { let n = 0; for (let i = 125; i < 136; i++) n = n * 256 + h[i]; return n; } // base-256(아주 큰 파일)
  const raw = h.slice(124, 136).toString('latin1').replace(/\0.*$/, '').trim();
  return /^[0-7]*$/.test(raw) ? parseInt(raw || '0', 8) : NaN;
}

// 백업 전체 검사: 처음부터 끝까지 머리를 따라가며(합 확인) 끝 표시(0 블록 둘)까지, 그리고 파일을 끝까지 읽을 수 있는지.
// read(pos, len) → Buffer, size: 파일 크기, readAll(): 끝까지 읽은 바이트 수
async function scanTar({ read, size, readAll }) {
  if (typeof readAll !== 'function') return { ok: false, why: 'read' };
  let pos = 0, entries = 0;
  while (pos + 512 <= size) {
    const h = await read(pos, 512);
    if (h.length < 512) return { ok: false, why: 'short' };
    if (h.every(b => b === 0)) {
      const h2 = pos + 1024 <= size ? await read(pos + 512, 512) : null;
      if (!h2 || !h2.every(b => b === 0)) return { ok: false, why: 'end' };
      if (!entries) return { ok: false, why: 'empty' };
      // 끝 표시 뒤는 전부 0이어야(중간이 0으로 덮여 앞부분만 읽히는 백업을 거름, 교차 검토)
      for (let p = pos + 1024; p < size; p += 1 << 20) {
        const c = await read(p, Math.min(1 << 20, size - p));
        if (!c.length || c.some(b => b !== 0)) return { ok: false, why: 'trailing', at: p };
      }
      const n = await readAll();
      return n === size ? { ok: true, entries } : { ok: false, why: 'read' };
    }
    if (!tarHeaderOk(h)) return { ok: false, why: 'header', at: pos };
    const len = tarSize(h); if (!Number.isFinite(len) || len < 0) return { ok: false, why: 'size', at: pos };
    entries++; pos += 512 + Math.ceil(len / 512) * 512;
  }
  return { ok: false, why: 'end' };
}

// tar 안에서 몇 파일(작은 것)만 꺼내 읽기 — 들이기(import) 전에 백업을 보려고. 머리 512바이트를 건너뛰며 걷는다.
async function tarPick({ read, size }, want, { maxBytes = 65536 } = {}) {
  const left = new Set(want), got = {};
  const name = h => { const s = (o, n) => h.subarray(o, o + n).toString('utf8').replace(/\0.*$/s, ''); const pre = s(345, 155); const n = s(0, 100); return (pre ? pre + '/' + n : n).replace(/^\.\//, '').replace(/^\/+/, ''); };
  let pos = 0;
  while (pos + 512 <= size) {
    const h = await read(pos, 512); if (h.length < 512 || h.every(b => b === 0)) break;
    if (!tarHeaderOk(h)) break;
    const len = tarSize(h); if (!Number.isFinite(len) || len < 0) break;
    const n = name(h), type = String.fromCharCode(h[156] || 48);
    if (left.has(n) && (type === '0' || type === '\0') && len <= maxBytes) got[n] = (await read(pos + 512, len)).toString('utf8'); // 같은 이름이 뒤에 또 있으면 뒤의 것(tar가 풀 때처럼 — 지니 #6500)
    else if (left.has(n)) delete got[n]; // 같은 이름의 다른 종류(링크 등)가 뒤에 오면 앞의 것도 무효
    pos += 512 + Math.ceil(len / 512) * 512;
  }
  return got;
}

module.exports = { mountSource, sameWinPath, devtoolsScript, restoreScript, wslConf, fwKnown, tarPick, liveCheckScript, refenceScript, NAME, USER, MARK, FW, CHECKS, userVerifyScript, rootVerifyScript, checkMounts, fwScript, canCreate, scanTar, tarSize, importArgs, exportArgs, terminateArgs, unregisterArgs, rootArgs, userArgs, initScript, verifyScript, parseVerify, mountPlan, canDelete, tarHeaderOk };
