'use strict';
// 현황판 → 폰 달력(ICS, RFC 5545). 아이폰·안드로이드(구글 캘린더)·아웃룩이 1시간마다 다시 읽는 구독용.
// - 줄 끝 CRLF, 75바이트에서 접기(한글 3바이트가 잘리지 않게), TEXT 이스케이프(\ ; , 줄바꿈)
// - 하루짜리는 DATE(지역 날짜), 시간 있는 일은 UTC(Z)
// - 메모·hub 링크·보고서·폴더 경로·열쇠는 넣지 않는다. hide면 제목도 숨기고 설명은 뺀다.
const crypto = require('node:crypto');
const { localDay, startOfLocalDay, taskDoneAt, scrub } = require('./board');

const DAY = 864e5, BACK = 30 * DAY, AHEAD = 14 * DAY, MAX = 300, MIN_LEN = 15 * 60e3, JOB_LEN = 30 * 60e3, LIVE_CAP = 12 * 3600e3;
const ms = s => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };
const pad = n => String(n).padStart(2, '0');
const utc = t => { const d = new Date(t); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`; };
const dateOf = t => localDay(t).replace(/-/g, '');
const nextDate = t => { const d = new Date(t); d.setDate(d.getDate() + 1); return dateOf(d.getTime()); };
const oneLine = (s, n = 200) => scrub(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').slice(0, n);
// TEXT 값 이스케이프
function esc(s) { return oneLine(s, 2000).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
// 75바이트 접기: 글자 단위로 자르고(UTF-8이 중간에 안 잘림), 이어지는 줄은 공백 하나로 시작
function fold(line) {
  const out = []; let cur = '', bytes = 0, limit = 75;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > limit) { out.push(cur); cur = ' ' + ch; bytes = 1 + b; limit = 75; }
    else { cur += ch; bytes += b; }
  }
  out.push(cur);
  return out.join('\r\n');
}
const uidPart = s => String(s).replace(/[^A-Za-z0-9._-]/g, '') || crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);

const KO = {
  calName: '한집 현황', calDesc: '한집 식구들이 한 일과 할 일',
  taskDone: '✅ {0}', taskHidden: '✅ 한집 할 일 #{0}', review: '🔎 다시 볼 날 · {0}', reviewHidden: '🔎 한집 할 일 #{0} 다시 볼 날',
  decisions: '📌 결정 기다리는 일 {0}건', job: '{0} {1} · {2}', jobHidden: '{0} 한집 작업', auto: '⏰ {0}', autoHidden: '⏰ 한집 자동화',
  running: '진행 중', taskOf: '할 일 #{0}', who: '담당 {0}',
  reviewLate: '🔎 다시 볼 날 지남 · {0}', reviewLateHidden: '🔎 한집 할 일 #{0} 다시 볼 날 지남',
  connected: '📅 한집 달력 연결됨', gone: '이 한집 달력 주소는 끊겼어요 — 폰 달력에서 구독을 지워 주세요', off: '한집 현황판이 꺼져 있어요'
};
const fill = (s, v) => String(s).replace(/\{(\d)\}/g, (_, i) => (v[i] ?? ''));
const JOB_MARK = { completed: '✅', review: '📥', cancelled: '✖', running: '⏳', waiting: '⏳', paused: '⏸' };

// mode: 'ok'(보통) · 'gone'(끊긴 주소: 지우라는 안내 하나) · 'off'(플러그인 꺼짐: 안내 하나). 빈 달력은 안 보냄(엄격한 앱이 거부)
function toIcs({ tasks = [], jobs = [], automations = [], now = Date.now(), hide = true, text = {}, made = null, mode = 'ok' } = {}) {
  const T = { ...KO, ...(text && typeof text === 'object' ? text : {}) };
  const from = now - BACK, to = now + AHEAD, stamp = utc(now), ev = [];
  const add = (uid, start, fields) => ev.push({ uid, start, fields });
  const allDay = t => [`DTSTART;VALUE=DATE:${dateOf(t)}`, `DTEND;VALUE=DATE:${nextDate(t)}`, 'TRANSP:TRANSPARENT'];
  const timed = (a, b) => [`DTSTART:${utc(a)}`, `DTEND:${utc(Math.max(b ?? a, a + MIN_LEN))}`];
  const mod = t => (t != null ? [`LAST-MODIFIED:${utc(t)}`] : []);
  const today0 = startOfLocalDay(now);
  if (mode === 'gone' || mode === 'off') {
    add(`notice-${mode}@hanjip`, now, [...allDay(now), `SUMMARY:${esc(mode === 'gone' ? T.gone : T.off)}`]);
    return wrap(ev, T, utc(now));
  }
  const madeAt = ms(made) ?? now;
  add(`cal-connected@hanjip`, madeAt, [...allDay(madeAt), `SUMMARY:${esc(T.connected)}`]);

  for (const t of Array.isArray(tasks) ? tasks : []) {
    if (!t || !Number.isSafeInteger(t.id)) continue;
    const done = taskDoneAt(t);
    if (done != null && done >= from && done <= to) {
      add(`task-${t.id}-done@hanjip`, done, [...allDay(done), ...mod(ms(t.updated)), `SUMMARY:${esc(hide ? fill(T.taskHidden, [t.id]) : fill(T.taskDone, [oneLine(t.title, 160)]))}`,
        ...(hide ? [] : [`DESCRIPTION:${esc(fill(T.taskOf, [t.id]) + (t.owner ? ' · ' + fill(T.who, [oneLine(t.owner, 40)]) : ''))}`])]);
    }
    const born = ms(t.created) ?? ms(t.updated);
    if (['open', 'taken', 'stuck'].includes(t.status) && born != null) {
      const due = born + 14 * DAY, late = due < today0;
      // 다시 볼 날이 지났으면 오늘에 붙여 둔다(지난 30일 밖으로 빠지지 않게)
      const on = late ? now : due;
      if (on <= to) add(`task-${t.id}-review@hanjip`, on, [...allDay(on), `SUMMARY:${esc(hide ? fill(late ? T.reviewLateHidden : T.reviewHidden, [t.id]) : fill(late ? T.reviewLate : T.review, [oneLine(t.title, 160)]))}`]);
    }
  }
  const waiting = (Array.isArray(tasks) ? tasks : []).filter(t => t && t.needs_owner && ['open', 'taken', 'stuck'].includes(t.status));
  if (waiting.length) {
    add(`owner-${dateOf(now)}@hanjip`, now, [...allDay(now), `SUMMARY:${esc(fill(T.decisions, [waiting.length]))}`,
      ...(hide ? [] : [`DESCRIPTION:${esc(waiting.slice(0, 20).map(t => `#${t.id} ${oneLine(t.title, 120)}`).join('\n'))}`])]);
  }
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (!j || j.id == null) continue;
    const c = ms(j.created), u = ms(j.updated) ?? c; if (c == null) continue;
    const live = ['running', 'waiting', 'paused'].includes(j.status);
    // 만든 때~바뀐 때에는 기다린 시간·검토 기다림까지 들어가서 여러 날이 될 수 있음 → 끝난 일은 끝난 때 앞 30분, 진행 중은 최대 12시간
    const b = live ? now : u, a = live ? Math.max(u, now - LIVE_CAP) : Math.max(c, b - JOB_LEN);
    if (b < from || a > to) continue;
    const mark = JOB_MARK[j.status] || '•';
    add(`job-${uidPart(j.id)}@hanjip`, a, [...timed(a, b), ...mod(u), `SUMMARY:${esc(hide ? fill(T.jobHidden, [mark]) : fill(T.job, [mark, oneLine(j.who, 40), oneLine(j.title, 120)]))}`,
      ...(!hide && j.project ? [`LOCATION:${esc(oneLine(j.project, 60))}`] : []),
      ...(live ? [`STATUS:TENTATIVE`] : [`STATUS:CONFIRMED`])]);
  }
  for (const au of Array.isArray(automations) ? automations : []) {
    if (!au || !au.enabled) continue;
    const n = ms(au.next); if (n == null || n < now - 60e3 || n > to) continue;
    add(`auto-${uidPart(au.id ?? au.name)}-${utc(n)}@hanjip`, n, [...timed(n, n + MIN_LEN), `SUMMARY:${esc(hide ? T.autoHidden : fill(T.auto, [oneLine(au.name, 60)]))}`]);
  }

  return wrap(ev, T, stamp);
}
function wrap(ev, T, stamp) {
  ev.sort((x, y) => y.start - x.start);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SeraYun//Hanjip Board//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(T.calName)}`, `X-WR-CALDESC:${esc(T.calDesc)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  for (const e of ev.slice(0, MAX)) lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${stamp}`, ...e.fields, 'END:VEVENT');
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { toIcs, fold, esc, KO };
