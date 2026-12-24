'use strict';
// 한집 데이터 폴더(설정·대화·열쇠·기록)를 어디에 둘지 한 곳에서 정한다(점검).
// - HANJIP_LOCAL 이 있으면 그것.
// - 앱 폴더 안에 .local 이 이미 있으면 그대로(지금까지 설치한 PC는 그대로 동작).
// - 새로 설치하면 앱 폴더 밖 <내 폴더>/HanjipData — ZIP으로 새 버전을 받아 새 폴더에 풀어도 설정·대화가 그대로 이어짐.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function localDir(root, { env = process.env, exists = fs.existsSync } = {}) {
  if (env.HANJIP_LOCAL) return env.HANJIP_LOCAL;
  const inApp = path.join(root, '.local');
  if (exists(inApp)) return inApp;
  const home = env.USERPROFILE || env.HOME || os.homedir();
  return path.join(home, 'HanjipData');
}

// 데이터 폴더의 짧은 이름표(경로 해시, 12-21): 같은 PC 다른 윈도 계정의 한집과 구별할 때만 쓴다. 경로 자체는 안 내보냄
function homeId(dir) {
  return require('node:crypto').createHash('sha256').update('hanjip-home:' + path.resolve(String(dir)).toLowerCase()).digest('hex').slice(0, 16);
}

module.exports = { localDir, homeId };
