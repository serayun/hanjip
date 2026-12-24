'use strict';
// 한집 자동화(정기 작업, ). 그록 자동화처럼 "한 번 설명해 두면 정해진 때 알아서".
// - 실행 = 방장이 정해 둔 지시를 방장 이름의 "자동화 글"로 방에 올려 식구를 부른다(검토함·진행 바·인계·하루 상한 그대로).
//   리마인더는 식구 없이 알림 글만.
// - 시간은 이 PC 시계(방장 PC = 서울). 꺼져 있다 켜지면 2시간 안에 놓친 것만 한 번 하고, 더 오래된 건 "건너뜀"으로 남긴다.
// - 비상정지 중이면 안 한다(건너뜀 기록).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const fail = code => Object.assign(new Error(code), { code });
const KINDS = ['daily', 'weekdays', 'weekly', 'monthly', 'once'];
const CATCH_UP_MS = 2 * 3600 * 1000;
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

// 기본 세트(방장이 고르면 칸이 채워짐 — 바꿔도 됨). 숫자·사실은 직접 확인한 것만, 공개는 방장 승인.
const TEMPLATES = Object.freeze([
  { id: 'briefing', icon: '☀️', name: '아침 브리핑', member: '디아', web: true, schedule: { kind: 'daily', time: '08:00' },
    prompt: '아침 브리핑을 써 줘. ① 오늘 AI·테크 주요 소식 5개(출처 링크, 확인한 것만) ② 한집이 같이 넘겨준 상황 요약(검토함·할 일)에서 오늘 이어서 할 일 — 한집 기록 파일은 열 수 없으니 열려고 하지 말고, 요약에 없는 건 "요약에 없음"으로 ③ 한 줄 응원. 결과는 briefing.md에 저장하고 답에는 요약만.' },
  { id: 'news', icon: '📰', name: '뉴스·트렌드 정리', member: '디아', web: true, schedule: { kind: 'weekdays', time: '10:00' },
    prompt: '이 주제의 최근 24시간 소식을 정리해 줘: (주제를 여기에, 예: AI 영상 만들기). 기사마다 제목·출처 링크·한 줄 요약·내가 써먹을 만한 점. 추측과 확인한 사실을 나눠 적어. news-날짜.md로 저장.' },
  { id: 'remind', icon: '⏰', name: '리마인더', member: '', web: false, schedule: { kind: 'monthly', time: '09:00', dom: 25 },
    prompt: '이번 달 결제·갱신할 것 확인하기' },
  { id: 'progress', icon: '📋', name: '프로젝트 하루 정리', member: '디아', web: false, schedule: { kind: 'weekdays', time: '21:00' },
    prompt: '이 프로젝트의 진행기록.md와 오늘 바뀐 파일을 보고 오늘 한 일·남은 일·막힌 것을 한 장으로 정리해 줘. 정리-날짜.md로 저장. 파일은 고치지 마.' },
  { id: 'channel', icon: '📺', name: '채널 주간 보고', member: '디아', web: true, schedule: { kind: 'weekly', time: '10:00', dow: 1 },
    prompt: '이 채널의 지난주를 정리해 줘: (채널 주소를 여기에). 숫자는 직접 확인한 것만(못 읽으면 "모름"), 이번 주 해 볼 것 3개, 댓글 답 초안은 따로 표로. 올리기·댓글 달기는 하지 마(내가 직접 해). report-주간.md로 저장.' },
  { id: 'watch', icon: '👀', name: '웹 페이지 변화 감시', member: '디아', web: true, schedule: { kind: 'daily', time: '12:00' },
    prompt: '이 페이지가 지난번과 달라졌는지 봐 줘: (주소를 여기에). 지난 결과는 watch.md에 있어. 바뀐 점만 짧게, 없으면 "변화 없음". watch.md를 새 내용으로 갱신.' },
]);

const pad = n => String(n).padStart(2, '0');
function validSchedule(s) {
  if (!s || !KINDS.includes(s.kind) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.time || ''))) throw fail('AUTO_SCHEDULE');
  const out = { kind: s.kind, time: s.time };
  if (s.kind === 'weekly') { const d = Number(s.dow); if (!Number.isInteger(d) || d < 0 || d > 6) throw fail('AUTO_SCHEDULE'); out.dow = d; }
  if (s.kind === 'monthly') { const d = Number(s.dom); if (!Number.isInteger(d) || d < 1 || d > 28) throw fail('AUTO_SCHEDULE'); out.dom = d; }
  if (s.kind === 'once') { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')) || isNaN(Date.parse(s.date))) throw fail('AUTO_SCHEDULE'); out.date = s.date; }
  return out;
}
// from(포함하지 않음) 다음 실행 시각(이 PC 시간대). 없으면 null(한 번짜리가 지난 경우).
function nextRun(s, from) {
  const [h, m] = s.time.split(':').map(Number);
  if (s.kind === 'once') { const [y, mo, d] = s.date.split('-').map(Number); const t = new Date(y, mo - 1, d, h, m); return t > from ? t : null; }
  const c = new Date(from.getFullYear(), from.getMonth(), from.getDate(), h, m);
  for (let i = 0; i < 400; i++) {
    const ok = s.kind === 'daily' || (s.kind === 'weekdays' && c.getDay() >= 1 && c.getDay() <= 5) || (s.kind === 'weekly' && c.getDay() === s.dow) || (s.kind === 'monthly' && c.getDate() === s.dom);
    if (ok && c > from) return c;
    c.setDate(c.getDate() + 1);
  }
  return null;
}
function describe(s) {
  if (!s) return '';
  const t = s.time;
  return s.kind === 'daily' ? `매일 ${t}` : s.kind === 'weekdays' ? `평일 ${t}` : s.kind === 'weekly' ? `매주 ${DOW[s.dow]}요일 ${t}` :
    s.kind === 'monthly' ? `매달 ${s.dom}일 ${t}` : `${s.date} ${t} 한 번`;
}

function createAutomations({ file, io = fs, now = () => new Date(), workers = () => [], fire, isStopped = () => false, log = () => {} } = {}) {
  let list = [];
  try { const j = JSON.parse(io.readFileSync(file, 'utf8')); if (Array.isArray(j?.list)) list = j.list; } catch { /* 처음 */ }
  const save = () => { io.mkdirSync(path.dirname(file), { recursive: true }); io.writeFileSync(file + '.tmp', JSON.stringify({ list }, null, 1)); io.renameSync(file + '.tmp', file); };
  const stamp = d => (d ? d.toISOString() : null);
  const view = a => ({ ...a, when: describe(a.schedule), runs: (a.runs || []).slice(-10) });

  function clean(input, old = {}) {
    const name = String(input.name ?? old.name ?? '').replace(/[\x00-\x1f]/g, ' ').trim();
    if (!name || name.length > 40) throw fail('AUTO_NAME');
    const prompt = String(input.prompt ?? old.prompt ?? '').replace(/\r\n/g, '\n').trim();
    if (!prompt || prompt.length > 3000) throw fail('AUTO_PROMPT');
    const member = String(input.member ?? old.member ?? '');
    if (member && !workers().includes(member)) throw fail('AUTO_MEMBER');
    const room = String(input.room ?? old.room ?? '');
    if (!room) throw fail('AUTO_ROOM');
    return { name, prompt, member, room, web: !!(input.web ?? old.web) && !!member, schedule: validSchedule(input.schedule ?? old.schedule),
      icon: String(input.icon ?? old.icon ?? '⏰').slice(0, 4), enabled: input.enabled === undefined ? (old.enabled ?? true) : !!input.enabled };
  }
  function upsert(input) {
    const old = input.id ? list.find(a => a.id === input.id) : null;
    if (input.id && !old) throw fail('AUTO_MISSING');
    const c = clean(input, old || {});
    const a = old || { id: crypto.randomBytes(5).toString('hex'), created: stamp(now()), runs: [] };
    Object.assign(a, c);
    a.next = a.enabled ? stamp(nextRun(a.schedule, now())) : null;
    if (!old) list.push(a);
    save(); return view(a);
  }
  function remove(id) { const i = list.findIndex(a => a.id === id); if (i < 0) throw fail('AUTO_MISSING'); list.splice(i, 1); save(); return true; }
  function toggle(id, on) {
    const a = list.find(x => x.id === id); if (!a) throw fail('AUTO_MISSING');
    a.enabled = !!on; a.next = a.enabled ? stamp(nextRun(a.schedule, now())) : null; save(); return view(a);
  }
  function record(a, entry) { a.runs = [...(a.runs || []), { at: stamp(now()), ...entry }].slice(-30); }
  async function runNow(id, { manual = true } = {}) {
    const a = list.find(x => x.id === id); if (!a) throw fail('AUTO_MISSING');
    if (isStopped()) { record(a, { result: 'skipped', why: '비상정지' }); save(); throw fail('AUTO_STOPPED'); }
    try { const r = await fire(a); record(a, { result: 'started', message: r?.messageId || null, manual }); }
    catch (e) { record(a, { result: 'failed', why: String(e?.code || 'ERROR').slice(0, 40), manual }); save(); throw e; }
    save(); return view(a);
  }
  // 30초마다: 때가 된 것 실행. 오래 놓친 건 건너뛰고 다음 때로.
  async function tick() {
    const t = now();
    for (const a of list) {
      if (!a.enabled || !a.next) continue;
      const due = new Date(a.next);
      if (due > t) continue;
      a.next = stamp(nextRun(a.schedule, t));
      if (a.schedule.kind === 'once' && !a.next) a.enabled = false;
      if (t - due > CATCH_UP_MS) { record(a, { result: 'skipped', why: 'PC 꺼짐·놓침', due: stamp(due) }); save(); continue; }
      if (isStopped()) { record(a, { result: 'skipped', why: '비상정지', due: stamp(due) }); save(); continue; }
      try { const r = await fire(a); record(a, { result: 'started', message: r?.messageId || null, due: stamp(due) }); }
      catch (e) { record(a, { result: 'failed', why: String(e?.code || 'ERROR').slice(0, 40), due: stamp(due) }); log(`자동화 실패: ${a.name} (${e?.code || 'ERROR'})`); }
      save();
    }
  }
  let timer = null;
  return Object.freeze({
    list: () => list.map(view), get: id => { const a = list.find(x => x.id === id); return a ? view(a) : null; },
    upsert, remove, toggle, runNow, tick,
    start(ms = 30000) { if (!timer) { timer = setInterval(() => { tick().catch(() => {}); }, ms); timer.unref?.(); tick().catch(() => {}); } },
    stop() { clearInterval(timer); timer = null; },
  });
}

module.exports = { createAutomations, TEMPLATES, nextRun, describe, validSchedule };
