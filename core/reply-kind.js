'use strict';
// 멤버의 답인지, 한집이 대신 붙인 알림인지 가른다 — 자동 진행(PLAN.md)과 끝까지 모드가 같이 쓴다.
// 이걸 진짜 답으로 세면 멀쩡한 일이 막힘이 된다(dogfood).
const SKIPPED = /^\s*⏸\s*너무 자주 불러서/;
const LIMITED = /^\s*⏸\s*오늘 작업 상한/;
const INCOMPLETE = /^⛔ 한도로 멈춤/;
// 한집이 붙이는 멈춤 알림 첫 줄 전체 꼴만: "🔴 이름 · 작업 #N 멈춤(CODE)[ · 안내]" (교차 검토: "실패 원인 검토 완료" 같은 답 오인 막기)
const STOP_LINE = /^\s*🔴\s*\S+\s*·\s*작업\s*#\d+\s*(멈춤|실패)\([A-Z][A-Z0-9_]*\)(\s*·[^\n]*)?\s*$/;
const NO_LOGIN = /이 PC에서 아직 로그인이 안 돼 있어요/;
const isStopped = t => { const lines = String(t).split(/\n/).filter(l => l.trim()); return lines.length >= 1 && lines.length <= 2 && STOP_LINE.test(lines[0]); };
// 답 끝에 한집이 붙이는 "(모델 · 시간)" 꼬리 떼기
const body = t => String(t || '').replace(/\n+\([^\n()]*·[^\n()]*\)\s*$/, '').trim();
const skipMinutes = t => (Number((/약\s*(\d+)\s*분/.exec(t) || [])[1]) || 10) + 1;
function replyKind(t) {
  if (SKIPPED.test(t)) return 'skipped';
  if (LIMITED.test(t)) return 'limited';
  if (isStopped(t)) return 'stopped';
  if (INCOMPLETE.test(t)) return 'incomplete';
  if (String(t).length < 600 && NO_LOGIN.test(t)) return 'login';
  return '';
}
// 다른 멤버의 글을 옮겨 적을 때: 안의 @이름이 부름이 되지 않게
const quiet = t => String(t || '').replace(/@(?=[\p{L}\p{N}_])/gu, '＠');
module.exports = { quiet, replyKind, replyBody: body, skipMinutes };
