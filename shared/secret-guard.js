'use strict';
// 대화창에 실수로 붙여 넣은 열쇠·비밀번호를 보내기 전에 알아채기(카운슬: 보안 2·비밀 입력 창).
// 값은 돌려주지 않고 "무슨 종류처럼 보이는지"만 알려 준다 — 로그·화면에도 값이 남지 않게.
const PATTERNS = [
  ['private-key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  ['anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['openai', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/],
  ['google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['xai', /\bxai-[A-Za-z0-9]{20,}/],
  ['github', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['aws', /\bAKIA[A-Z0-9]{16}\b/],
  ['slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  // 한집 식구 열쇠·폰 주소(/o/<64자>)는 이 집의 문 열쇠라 특히 막는다
  ['hanjip-key', /(?:^|[^a-f0-9])[a-f0-9]{64}(?:[^a-f0-9]|$)/],
  ['password', /(?:password|passwd|비밀번호|비번)\s*[:=]\s*\S{4,}/i],
  ['assignment', /\b(?:api[_-]?key|secret|access[_-]?token)\s*[:=]\s*["']?[A-Za-z0-9_\-./+]{16,}/i],
];

// skip: 이 종류는 건너뜀 — 예: 방에 올리는 답에서는 64자 hex(SHA-256과 모양이 같음)를 모양만으로 가리지 않고, 실제 이 집 열쇠와 같은지로 봄(교차 검토)
function secretKind(text, { skip = [] } = {}) {
  const s = String(text || '');
  for (const [kind, re] of PATTERNS) if (!skip.includes(kind) && re.test(s)) return kind;
  return null;
}

module.exports = { secretKind };
