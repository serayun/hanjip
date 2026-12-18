'use strict';
// 앱 몸 먼저(10:03): 앱으로 참여하는 식구(디아·세라)는 가족방 @부름을 앱 몸이 먼저 받는다.
// N분 안에 앱 몸이 **그 부름 글에 답장**하면 CLI를 깨우지 않고, 아니면 그때만 CLI 몸을 한 번 깨운다(교차 검토: 다른 글·듣기만은 답이 아님).
// 부름마다 상태 하나(교차 검토):
//   waiting → app(앱이 답함)
//   waiting → dispatching → cli(일이 실제로 접수됨) → answered(한집이 CLI 답을 실제로 올림)
//                         ↘ open(접수 안 됨: 상한·거절) / cli → open(실패·취소·시간 초과로 답 없이 끝남) — 앱 답장 길을 되돌림
// 같은 부름은 한 번만 기다린다. 기다림은 30분을 넘지 않는다.
// 한집이 다시 시작해도 기다리던 부름을 잃지 않게(18:04 "호출은 안 되네": 5분 기다리는 중 설정 저장으로 다시 시작 → 타이머가 사라짐)
// 기다리는 부름을 작은 파일(store)에 적어 두고, 시작할 때 resume으로 남은 시간만큼 다시 기다린다. 30분 넘게 지난 건 버린다.
const MAX_MIN = 30;

function createAppFirst({ minutes, answered, onAnswered = () => {}, setTimer = setTimeout, log = () => {}, unitMs = 60e3, store = null, now = Date.now } = {}) {
  if (typeof minutes !== 'function' || typeof answered !== 'function') throw Object.assign(new Error('APP_FIRST_CONFIG'), { code: 'APP_FIRST_CONFIG' });
  const state = new Map();
  const minFor = name => { const n = Number(minutes(name)); return Number.isFinite(n) && n > 0 ? Math.min(MAX_MIN, n) : 0; };
  const replied = (name, id) => { try { return !!answered(name, id); } catch { return false; } };
  const k = (name, id) => name + '|' + id;
  // 기다리는 부름 목록(파일): [{ name, id, due }]. 읽기·쓰기 실패는 조용히 — 기다림 자체는 메모리로 계속
  const saved = () => { try { const l = store?.read?.(); return Array.isArray(l) ? l.filter(x => x && typeof x.name === 'string' && Number.isInteger(x.id) && Number.isFinite(x.due)) : []; } catch { return []; } };
  const keep = list => { try { store?.write?.(list.slice(-200)); } catch { /* 무시 */ } };
  const remember = (name, id, due, since) => { if (store) keep([...saved().filter(x => !(x.name === name && x.id === id)), { name, id, due, since }]); };
  const forget = (name, id) => { if (store) keep(saved().filter(x => !(x.name === name && x.id === id))); };

  // true면 부른 쪽은 지금 멈춘다(나중에 proceed가 불리거나, 앱 몸이 답해서 안 불린다)
  // 기록은 결과가 확정될 때만 지운다(교차 검토): 앱이 답함·CLI 일 접수됨. 접수가 안 되면(재시작 직후 원글을 아직 못 읽음 등)
  // 기록을 남기고 1분 뒤 다시 — 처음 부른 때부터 30분까지.
  const RETRY_MS = 60e3;
  function hold(name, id, proceed, { waitMs = null, since = null } = {}) {
    const min = minFor(name);
    if (!min) return false;
    const key = k(name, id);
    if (state.has(key)) return true;
    state.set(key, 'waiting');
    if (state.size > 500) state.delete(state.keys().next().value);
    const ms = waitMs === null ? min * unitMs : Math.max(0, waitMs);
    const first = since ?? now();
    if (waitMs === null) log(`${name}: 앱 몸 먼저 — ${min}분 기다림(#${id})`);
    remember(name, id, now() + ms, first);
    const settled = () => {
      if (state.get(key) === 'dispatching') state.set(key, 'open');   // proceed가 접수 결과를 알려 주지 않았으면 막지 않음
      if (['cli', 'answered'].includes(state.get(key))) return forget(name, id);
      if (replied(name, id)) { state.set(key, 'app'); return forget(name, id); }
      if (now() - first >= MAX_MIN * 60e3) { log(`${name}: 30분 동안 접수되지 않아 그만 기다림(#${id})`); return forget(name, id); }
      remember(name, id, now() + RETRY_MS, first);
      const r = setTimer(fire, RETRY_MS); r?.unref?.();
    };
    function fire() {
      if (replied(name, id)) { state.set(key, 'app'); forget(name, id); return log(`${name}: 앱 몸이 그 글에 답함 → CLI 안 깨움(#${id})`); }
      state.set(key, 'dispatching');
      log(`${name}: 앱 몸 답장이 없어 CLI 몸을 깨움(#${id})`);
      let p = null;
      try { p = proceed(); } catch { state.set(key, 'open'); log(`${name}: 대신 깨우기 실패(#${id})`); }
      if (p && typeof p.then === 'function') p.then(settled, () => { state.set(key, 'open'); settled(); }); else settled();
    }
    const t = setTimer(fire, ms);
    t?.unref?.();
    return true;
  }
  // 시작할 때: 지난번에 기다리던 부름을 남은 시간만큼 다시 기다림. proceedFor(name, id) → 깨울 함수
  function resume(proceedFor) {
    const list = saved(), t = now(), back = [];
    for (const x of list) {
      if (t - (Number.isFinite(x.since) ? x.since : x.due) > MAX_MIN * 60e3 || !minFor(x.name)) continue;   // 너무 오래됐거나 이제 앱 몸 먼저가 꺼짐
      back.push(x);
    }
    keep(back);
    for (const x of back) {
      const wait = Math.max(0, x.due - t);
      log(`${x.name}: 다시 시작 전에 기다리던 부름 이어서 기다림(#${x.id} · ${Math.ceil(wait / 1000)}초 남음)`);
      hold(x.name, x.id, proceedFor(x.name, x.id), { waitMs: wait, since: Number.isFinite(x.since) ? x.since : null });
    }
    return back.length;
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
  return { hold, resume, settle, cliAnswered, ended, status, isFallback, locked, minFor };
}

module.exports = { createAppFirst, MAX_MIN };
