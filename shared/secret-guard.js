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
  ['aws', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['stripe', /\b[sr]k_live_[A-Za-z0-9]{20,}/],
  ['slack', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  // 한집 식구 열쇠·폰 주소(/o/<64자>)는 이 집의 문 열쇠라 특히 막는다
  ['hanjip-key', /(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])/], // 앞뒤 글자를 먹지 않게(교차 검토: 붙어 나온 두 번째 열쇠가 남던 문제)
  ['password', /(?:password|passwd|비밀번호|비번)\s*[:=]\s*\S{4,}/i],
  ['assignment', /\b(?:api[_-]?key|secret|access[_-]?token)\s*[:=]\s*["']?[A-Za-z0-9_\-./+]{16,}/i],
];

// skip: 이 종류는 건너뜀 — 예: 방에 올리는 답에서는 64자 hex(SHA-256과 모양이 같음)를 모양만으로 가리지 않고, 실제 이 집 열쇠와 같은지로 봄(교차 검토)
function secretKind(text, { skip = [] } = {}) {
  const s = String(text || '');
  for (const [kind, re] of PATTERNS) if (!skip.includes(kind) && re.test(s)) return kind;
  return null;
}

// 값을 [가림:종류]로 바꿔 돌려준다(작업실 출력·로그처럼 남이 볼 수도 있는 글에 — 교차 검토)
const KEY_BLOCK = /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )?PRIVATE KEY-----|$(?![\s\S]))/g;
function redactSecrets(text, { skip = [] } = {}) {
  let s = String(text ?? '');
  if (!skip.includes('private-key')) s = s.replace(KEY_BLOCK, '[가림:private-key]'); // 여러 줄 본문까지 통째로(끝 줄이 없으면 끝까지)
  for (const [kind, re] of PATTERNS) {
    if (skip.includes(kind)) continue;
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    s = s.replace(g, `[가림:${kind}]`);
  }
  return s;
}

// 보고서·줄인 출력용(값 → [REDACTED]): 예전엔 core/report.js 와 core/output-diet.js 가 똑같은 식을 한 벌씩 따로 들고 있었고,
// 위 목록에만 있던 열쇠(구글·xAI·슬랙)가 보고서에 그대로 남을 수 있었다(12-22). 이제 열쇠 모양은 위 PATTERNS 한 곳만 고친다.
// 64자 hex는 보고서에선 파일 지문(SHA-256)일 때가 많아 모양만으로 가리지 않는다.
const NAMED = `(?:api[_-]?key|(?:access[_-]?)?token|password|secret|authorization)`;
const LOG_RULES = [
  [/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[REDACTED]'],
  ...PATTERNS.filter(([k]) => !['private-key', 'hanjip-key', 'password', 'assignment'].includes(k)).map(([, re]) => [new RegExp(re.source, 'g'), '[REDACTED]']),
  [/\bsk-[a-zA-Z0-9_-]{16,}\b/g, '[REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]'],
  [new RegExp(`(${NAMED}["']?\\s*[=:]\\s*)(["'])(?:\\\\.|(?!\\2)[^\\\\])*?\\2`, 'gi'), '$1"[REDACTED]"'],
  [new RegExp(`(${NAMED}["']?\\s*[=:]\\s*["']?)(?:(?:Bearer|Basic|Token)\\s+)?[^\\s"',;]+`, 'gi'), '$1[REDACTED]'],
];
const redactForLog = text => LOG_RULES.reduce((s, [re, to]) => s.replace(re, to), String(text));

module.exports = { secretKind, redactSecrets, redactForLog };
