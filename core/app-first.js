'use strict';
// 앱 몸 먼저(10:03): 앱으로 참여하는 식구(디아·세라)는 가족방 @부름을 앱 몸이 먼저 받는다.
// N분 안에 앱 몸이 **그 부름 글에 답장**하면 CLI를 깨우지 않고, 아니면 그때만 CLI 몸을 한 번 깨운다(교차 검토: 다른 글·듣기만은 답이 아님).
// 부름마다 상태 하나(교차 검토):
//   waiting → app(앱이 답함)
//   waiting → dispatching → cli(일이 실제로 접수됨) → answered(한집이 CLI 답을 실제로 올림)
//                         ↘ open(접수 안 됨: 상한·거절) / cli → open(실패·취소·시간 초과로 답 없이 끝남) — 앱 답장 길을 되돌림
// 같은 부름은 한 번만 기다린다. 기다림은 30분을 넘지 않는다.
const MAX_MIN = 30;

function createAppFirst({ minutes, answered, onAnswered = () => {}, setTimer = setTimeout, log = () => {}, unitMs = 60e3 } = {}) {
  if (typeof minutes !== 'function' || typeof answered !== 'function') throw Object.assign(new Error('APP_FIRST_CONFIG'), { code: 'APP_FIRST_CONFIG' });
  const state = new Map();
  const minFor = name => { const n = Number(minutes(name)); return Number.isFinite(n) && n > 0 ? Math.min(MAX_MIN, n) : 0; };
  const replied = (name, id) => { try { return !!answered(name, id); } catch { return false; } };
  const k = (name, id) => name + '|' + id;

  // true면 부른 쪽은 지금 멈춘다(나중에 proceed가 불리거나, 앱 몸이 답해서 안 불린다)
  function hold(name, id, proceed) {
    const min = minFor(name);
    if (!min) return false;
    const key = k(name, id);
    if (state.has(key)) return true;
    state.set(key, 'waiting');
    if (state.size > 500) state.delete(state.keys().next().value);
    log(`${name}: 앱 몸 먼저 — ${min}분 기다림(#${id})`);
    const t = setTimer(() => {
      if (replied(name, id)) { state.set(key, 'app'); return log(`${name}: 앱 몸이 그 글에 답함 → CLI 안 깨움(#${id})`); }
      state.set(key, 'dispatching');
      log(`${name}: ${min}분 동안 앱 몸 답장이 없어 CLI 몸을 깨움(#${id})`);
      try { proceed(); } catch { state.set(key, 'open'); log(`${name}: 대신 깨우기 실패(#${id})`); }
      if (state.get(key) === 'dispatching') state.set(key, 'open');   // proceed가 접수 결과를 알려 주지 않았으면 막지 않음
    }, min * unitMs);
    t?.unref?.();
    return true;
  }
  // 깨운 일이 실제로 접수됐는지(dispatcher.wake 결과·하루 상한)
  function settle(name, id, ok) {
    const key = k(name, id); if (state.get(key) !== 'dispatching') return;
    state.set(key, ok ? 'cli' : 'open');
    if (!ok) log(`${name}: CLI 몸 일이 접수되지 않음 → 앱 몸이 답할 수 있게 둠(#${id})`);
  }
  // 한집이 CLI 몸의 답을 실제로 올렸을 때만
  function cliAnswered(name, id) {
    const key = k(name, id); if (state.get(key) !== 'cli') return;
    state.set(key, 'answered'); log(`${name}: CLI 몸이 대신 답함(#${id})`);
    try { onAnswered(name, id); } catch { /* 기록 실패는 무시 */ }
  }
  // 일이 답 없이 끝남(실패·취소·시간 초과·중복 답 막힘)
  function ended(name, id, posted) {
    const key = k(name, id); if (state.get(key) !== 'cli' || posted) return;
    state.set(key, 'open'); log(`${name}: CLI 몸 일이 답 없이 끝남 → 앱 몸이 답할 수 있게 둠(#${id})`);
  }
  const status = (name, id) => state.get(k(name, id)) || '';
  const isFallback = (name, id) => ['dispatching', 'cli', 'answered'].includes(status(name, id));
  const locked = (name, id) => ['cli', 'answered'].includes(status(name, id));
  return { hold, settle, cliAnswered, ended, status, isFallback, locked, minFor };
}

module.exports = { createAppFirst, MAX_MIN };
