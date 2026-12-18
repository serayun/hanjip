'use strict';
// Vertex AI 설정 고르기(1.12.5, 교차 검토 P1-1·2·3). app.js와 settings.js가 같은 규칙을 쓴다.
// - 설정에 vertex가 있으면 그것만 쓴다(틀렸으면 null — 식구 설정으로 넘어가지 않음).
// - vertex가 없을 때만 식구의 familyVertex를 쓰되, 서로 다른 값이 둘 이상이면 고르지 않는다(null).
// - 위치는 global만(주소 host가 목록과 같아야 해서). 로그인 파일은 이 PC 디스크 경로만(네트워크 공유 경로 거절).
const path = require('node:path');
const { vertexSettings } = require('./gemini-auth');

function localFile(p) {
  if (typeof p !== 'string' || /^(\\\\|\/\/)/.test(p) || /^\\\\\?\\UNC/i.test(p)) return false; // UNC·\\?\UNC 거절
  return /^[A-Za-z]:[\\/]/.test(p) || (process.platform !== 'win32' && path.posix.isAbsolute(p) && !p.startsWith('//'));
}

function pick(raw) {
  if (raw && raw.location !== undefined && raw.location !== 'global') return null; // 적은 위치가 global이 아니면(숫자 등 포함) 멈춤(교차 검토)
  const v = vertexSettings(raw);
  if (!v || v.location !== 'global' || !localFile(v.credentials)) return null;
  return v;
}

function vertexConfig(cfg) {
  if (cfg && cfg.vertex !== undefined) return pick(cfg.vertex);
  const found = Object.values(cfg?.workers || {}).filter(w => w && w.familyVertex !== undefined).map(w => pick(w.familyVertex));
  if (!found.length || found.some(x => !x)) return null;
  const same = found.every(x => x.credentials === found[0].credentials && x.project === found[0].project);
  return same ? found[0] : null;
}

module.exports = { vertexConfig, localFile };
