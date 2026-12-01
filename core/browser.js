'use strict';
// 한집이 띄울 수 있는 브라우저(웨일·크롬·엣지) 찾기 — 화면 서버(web.js)와 창 열기(pc/process.cjs)가 같이 씀.
// 브라우저 실행 파일은 정해진 설치 위치에서만 찾음(아무 경로나 실행하지 않게)
function findBrowser(name, env = process.env, exists = f => { try { return require('node:fs').statSync(f).isFile(); } catch { return false; } }) {
  const P = { whale: ['Naver', 'Naver Whale', 'Application', 'whale.exe'], chrome: ['Google', 'Chrome', 'Application', 'chrome.exe'], edge: ['Microsoft', 'Edge', 'Application', 'msedge.exe'] }[name];
  if (!P) return null;
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  for (const r of roots) { const f = require('node:path').win32.join(r, ...P); if (exists(f)) return f; }
  return null;
}

module.exports = { findBrowser };
