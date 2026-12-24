'use strict';
// 설치 파일 재료 모으기(12-17 전용 창). 빌드할 때만 쓰고, 한집 실행에는 안 쓴다. Node 기본 모듈만.
//   node desktop/stage.cjs <win-x64|darwin-arm64|darwin-x64|linux-x64>
// 1) 공식 Node.js를 nodejs.org에서 받아 **아래 적어 둔 SHA-256과 맞을 때만** desktop/build/node/에 node(.exe)와 LICENSE를 둔다.
// 2) 공개판(pc/public-export.cjs 결과)을 desktop/build/hanjip/에 둔다 — 개인 표시 검사가 통과한 것만. desktop/·시험은 뺀다.
// 받은 압축 파일과 임시 폴더는 끝나면 지운다.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const https = require('node:https');
const { execFileSync } = require('node:child_process');

// 2주 넘게 지난 LTS만 쓴다(22.23.5 = 2026-11-11). 바꿀 땐 nodejs.org/dist/<버전>/SHASUMS256.txt에서 지문을 옮겨 적는다.
const NODE = 'v22.23.5';
const SUMS = {
  'win-x64': { file: `node-${NODE}-win-x64.zip`, sha256: '4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3' },
  'darwin-arm64': { file: `node-${NODE}-darwin-arm64.tar.gz`, sha256: 'e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d' },
  'darwin-x64': { file: `node-${NODE}-darwin-x64.tar.gz`, sha256: 'c53383238206b9ae4db23c5d8a63645e2e753bec8ab51a49cc81939aa64e9422' },
  'linux-x64': { file: `node-${NODE}-linux-x64.tar.xz`, sha256: 'cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8' },
};
const ROOT = path.resolve(__dirname, '..');
const BUILD = path.join(__dirname, 'build');

function get(url, dest, left = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'user-agent': 'hanjip-desktop-stage' } }, res => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && left > 0) { res.resume(); return resolve(get(new URL(res.headers.location, url).toString(), dest, left - 1)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`받기 실패 ${res.statusCode} ${url}`)); }
      const out = fs.createWriteStream(dest); res.pipe(out); out.on('finish', () => out.close(resolve)); out.on('error', reject);
    }).on('error', reject);
  });
}

async function stageNode(target) {
  const want = SUMS[target];
  if (!want) throw new Error('모르는 대상: ' + target + ' (' + Object.keys(SUMS).join(', ') + ')');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-node-'));
  try {
    const arc = path.join(tmp, want.file);
    await get(`https://nodejs.org/dist/${NODE}/${want.file}`, arc);
    const got = crypto.createHash('sha256').update(fs.readFileSync(arc)).digest('hex');
    if (got !== want.sha256) throw new Error(`Node 지문이 달라요: ${got} (적어 둔 것 ${want.sha256}) — 설치 파일에 넣지 않음`);
    // 윈도 10 이상의 tar(bsdtar)는 zip도 푼다
    execFileSync('tar', ['-xf', arc, '-C', tmp], { stdio: 'inherit' });
    const top = path.join(tmp, want.file.replace(/\.(zip|tar\.gz|tar\.xz)$/, ''));
    const dest = path.join(BUILD, 'node');
    fs.rmSync(dest, { recursive: true, force: true }); fs.mkdirSync(dest, { recursive: true });
    const exe = target.startsWith('win') ? 'node.exe' : 'node';
    const from = target.startsWith('win') ? path.join(top, exe) : path.join(top, 'bin', exe);
    fs.copyFileSync(from, path.join(dest, exe)); if (!target.startsWith('win')) fs.chmodSync(path.join(dest, exe), 0o755);
    fs.copyFileSync(path.join(top, 'LICENSE'), path.join(dest, 'LICENSE'));
    console.log(`Node ${NODE} ${target} 지문 확인 → ${path.relative(ROOT, dest)}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function stageHanjip() {
  const dest = path.join(BUILD, 'hanjip');
  fs.rmSync(dest, { recursive: true, force: true });
  // 공개판 만들기는 빈 폴더를 원한다. 개인 표시가 하나라도 있으면 0이 아닌 값으로 끝난다 → 여기서 멈춤.
  const exporter = path.join(ROOT, 'pc', 'public-export.cjs');
  if (fs.existsSync(exporter)) execFileSync(process.execPath, [exporter, dest], { stdio: 'inherit' });
  else {
    // 공개 저장소에서 만들 때(12-24): 이미 공개판이라 올라간 파일(git ls-files)만 그대로 복사한다.
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
    if (!files.includes('app.js')) throw new Error('git ls-files에 app.js가 없어요 — 저장소에서 돌려 주세요');
    for (const f of files) { const to = path.join(dest, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), to); }
  }
  for (const x of ['desktop', 'test', '.github']) fs.rmSync(path.join(dest, x), { recursive: true, force: true });
  if (!fs.existsSync(path.join(dest, 'app.js')) || !fs.existsSync(path.join(dest, 'pc', 'process.cjs'))) throw new Error('공개판에 app.js·pc/process.cjs가 없어요');
  console.log('한집 공개판 → ' + path.relative(ROOT, dest));
}

async function main(target) {
  fs.mkdirSync(BUILD, { recursive: true });
  await stageNode(target);
  stageHanjip();
}

if (require.main === module) main(process.argv[2]).catch(e => { console.error(String(e.message || e)); process.exitCode = 1; });
module.exports = { SUMS, NODE };
