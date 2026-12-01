'use strict';
// 검토함 「한 번에 모두 확인」에서 남겨 둘 일인지.
// 남김: ① 시간 제한으로 멈춘 일(보고 첫 글자 ⏱ — 모든 언어의 dispatcher.timeout이 ⏱로 시작) — "이어서 해 줘"로 이을 수 있음
//       ② GitHub에 아직 안 올렸고 되돌리지도 않은 프로젝트 커밋 — 확인 = 올리기라 하나씩만
function keepInBulk(row, projectJob) {
  if (projectJob && !projectJob.pushed && !projectJob.reverted) return 'project';
  if (String(row?.report || '').trimStart().startsWith('⏱')) return 'timeout';
  return '';
}
module.exports = { keepInBulk };
