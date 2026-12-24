'use strict';
// "지금 뭘 하는 중인지" 한 줄: 멤버 프로그램이 일하는 동안 내보내는 신호를 작업 번호별로 잠깐 들고 있다가 화면에 보여 준다.
// 파일에 남기지 않는다(다시 켜면 비움). 신호는 { k: 종류, d: 짧은 덧말 } — 문장은 화면이 만든다(번역은 화면 몫).
const KINDS = new Set(['start', 'think', 'cmd', 'file', 'web', 'tool', 'plan', 'answer', 'net', 'busy']);
// 1.9 실시간 작업 보기("cli가 하는 일 아무것도 알 수 없잖아"): 멤버가 하는 말·계획은 길게, 끝난 일도 잠깐 남겨 작업 창에서 다시 봄
const MAX_JOBS = 50, MAX_STEPS = 200, MAX_DETAIL = 80, LONG_DETAIL = 240, LONG = new Set(['answer', 'plan']);

function createLive({ now = () => Date.now() } = {}) {
  const map = new Map();
  const clean = (d, k) => (typeof d === 'string' ? d.replace(/\s+/g, ' ').trim().slice(0, LONG.has(k) ? LONG_DETAIL : MAX_DETAIL) : '');
  return {
    set(id, ev) {
      if (!Number.isSafeInteger(id) || !ev || !KINDS.has(ev.k)) return false;
      const at = now(), step = { k: ev.k, d: clean(ev.d, ev.k), at };
      let e = map.get(id);
      if (!e) { e = { started: at, steps: [] }; map.set(id, e); if (map.size > MAX_JOBS) map.delete(map.keys().next().value); }
      const last = e.steps[e.steps.length - 1];
      if (e.done) { e.done = false; e.started = at; e.steps = []; }
      if (last && last.k === step.k && last.d === step.d) last.at = at;
      // 다시 거는 횟수는 한 줄에서 숫자만 바뀜
      else if (last && last.k === step.k && (step.k === 'net' || step.k === 'busy')) { last.d = step.d; last.at = at; }
      // 조각으로 오는 말(Gemini 등)은 한 줄로 이어 붙임
      else if (last && step.k === 'answer' && last.k === 'answer' && step.d && at - last.at < 15000 && last.d.length < LONG_DETAIL) { last.d = clean(last.d + ' ' + step.d, 'answer'); last.at = at; }
      else e.steps.push(step);
      if (e.steps.length > MAX_STEPS) e.steps.splice(0, e.steps.length - MAX_STEPS);
      e.at = at;
      return true;
    },
    get(id) { const e = map.get(id); return e ? { started: e.started, at: e.at, done: !!e.done, steps: e.steps.map(s => ({ ...s })) } : null; },
    // 끝난 일은 지우지 않고 표시만(작업 창에서 다시 봄). 파일에는 안 남김, 50개 넘으면 오래된 것부터 버림
    end(id) { const e = map.get(id); if (e) e.done = true; },
  };
}
module.exports = { createLive, KINDS };
