'use strict';
// API 일꾼 한 번 일의 한도. 돈의 진짜 상한은 각 회사 콘솔에 방장이 건 값이다(22:55 "제한 걸지마").
// 여기 값은 한 번 일이 끝없이 도는 것만 막는 마지막 안전줄 — 보통 일은 여기 닿지 않게 넉넉히(방장 23:28 "멈춰 버리는데").
// 일 하나의 시간은 설정의 jobMinutes(기본 15분)가 먼저 끊으므로 그보다 짧게. 방장이 workers.<이름>.limits로 바꾼다.
// "다 풀어": 기본을 최대값으로. 돈의 상한은 회사 콘솔에서.
const DEFAULTS = Object.freeze({ steps: 200, milliseconds: 86400000, tokens: 50000000, outputTokens: 128000, bytes: 16777216 });
const DEFAULT_MAX_COST = 1e9; // 사실상 상한 없음 // 실제로 쓴 토큰 × 가장 비싼 값으로 센 어림 상한(달러). workers.<이름>.maxCost로 바꿈
const MAX = Object.freeze({ steps: 1000, milliseconds: 86400000, tokens: 50000000, outputTokens: 128000, bytes: 16777216 });

function apiLimits(w = {}) {
  const out = { ...DEFAULTS };
  const given = w && typeof w.limits === 'object' && !Array.isArray(w.limits) ? w.limits : {};
  for (const k of Object.keys(DEFAULTS)) {
    const v = given[k];
    if (Number.isSafeInteger(v) && v > 0) out[k] = Math.min(v, MAX[k]);
  }
  return out;
}

// 한도 근처에서 끊기기 전에 한 번: 빈손으로 끝나지 않게 지금까지 한 것을 답으로 받는다
const API_WRAP_UP = '(한도 근처야. 도구는 더 못 써. 지금까지 한 것과 아직 못 한 것을 적어서 바로 답해. 못 한 게 있으면 "⛔ 한도로 멈춤"이라고 첫 줄에 적어.)';

function apiMaxCost(w = {}) { return Number(w?.maxCost) > 0 ? Number(w.maxCost) : DEFAULT_MAX_COST; }

module.exports = { apiLimits, apiMaxCost, API_WRAP_UP, API_LIMIT_DEFAULTS: DEFAULTS, API_LIMIT_MAX: MAX };
