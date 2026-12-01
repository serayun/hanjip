'use strict';
// 현황판: 한집이 이미 가진 할 일·작업·프로젝트·자동화·식구 상태를 한 장으로 모은다.
// 읽기만 한다(아무것도 바꾸지 않음). 메모·hub 링크·보고서·폴더 경로·열쇠는 내보내지 않는다.
// 날짜는 이 PC의 지역 시간으로 하루를 나눈다(한집은 방장 PC에서 돈다).

const DAY = 864e5;
const DONE_JOBS = new Set(['completed']);
const OPEN_TASK = new Set(['open', 'taken', 'stuck']);
// 제목에 섞여 들어온 경로·열쇠 모양 글자는 지운다(금붕어 검토 P1: 비밀 막기를 force로 넘긴 글이 제목이 될 수 있음)
function scrub(s) {
  return String(s ?? '')
    .replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>|]*/g, '…')                       // C:\Users\…, E:/work/…
    .replace(/(?:^|(?<=\s))(?:\/(?:home|Users|root|mnt|var|tmp|sessions)\/)[^\s"'<>]*/g, '…')
    .replace(/\b(?:sk|pk|rk|ghp|gho|github_pat|xox[abpr]|AKIA|AIza)[-_A-Za-z0-9]{12,}/g, '…')   // 흔한 열쇠 모양
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '…')
    .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '…');
}
const clean = (s, n = 140) => scrub(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const ms = s => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };
const pad = n => String(n).padStart(2, '0');
// 지역 날짜 'YYYY-MM-DD'
function localDay(t) { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function startOfLocalDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }

// 할 일이 끝난 시각: done이면 마지막으로 바뀐 때(그 뒤 손대지 않으므로)
const taskDoneAt = t => (t.status === 'done' ? (ms(t.done_at) ?? ms(t.updated)) : null);
const jobEndAt = j => (['completed', 'cancelled'].includes(j.status) || j.status === 'review' ? ms(j.updated) : null);

function buildBoard({ tasks = [], jobs = [], projects = [], automations = [], family = [], owner = '', now = Date.now() } = {}) {
  tasks = Array.isArray(tasks) ? tasks.filter(t => t && Number.isSafeInteger(t.id)) : [];
  jobs = Array.isArray(jobs) ? jobs.filter(j => j && j.id != null) : [];
  const today0 = startOfLocalDay(now), week0 = today0 - 6 * DAY;

  // 1) 방장이 할 것: 결정·손이 필요한 열린 할 일(오래된 것부터)
  const ownerName = String(owner || '');
  const ownerTodo = tasks.filter(t => OPEN_TASK.has(t.status) && (t.needs_owner || (ownerName && t.owner === ownerName)))
    .map(t => ({ id: t.id, title: clean(t.title, 160), age: Math.max(0, Math.floor((now - (ms(t.created) ?? ms(t.updated) ?? now)) / DAY)) }))
    .sort((a, b) => b.age - a.age || a.id - b.id).slice(0, 30);

  // 2) 숫자들
  const count = { open: 0, taken: 0, stuck: 0, done: 0 };
  for (const t of tasks) if (t.status in count) count[t.status]++;
  const stage = { none: 0, implemented: 0, applied: 0 };
  for (const t of tasks) { const s = t.stage || 'none'; if (s in stage) stage[s]++; }
  const reviewDue = tasks.filter(t => t.review_due).length;
  const jobsNow = { running: jobs.filter(j => j.status === 'running').length, waiting: jobs.filter(j => ['waiting', 'paused'].includes(j.status)).length, review: jobs.filter(j => j.status === 'review').length };

  // 3) 이번 주 7일 막대(끝낸 할 일 + 끝난 작업)
  const week = [];
  for (let i = 0; i < 7; i++) {
    const a = week0 + i * DAY, b = a + DAY, inDay = t => t != null && t >= a && t < b;
    week.push({ day: localDay(a), tasks: tasks.filter(t => inDay(taskDoneAt(t))).length, jobs: jobs.filter(j => DONE_JOBS.has(j.status) && inDay(ms(j.updated))).length });
  }

  // 4) 프로젝트: 프로젝트 방마다 PLAN 진행률 + 작업 수
  const projList = (Array.isArray(projects) ? projects : []).filter(p => p && p.name).map(p => {
    const mine = jobs.filter(j => j.project === p.name);
    const last = mine.map(j => ms(j.updated)).filter(x => x != null).sort((a, b) => b - a)[0] ?? null;
    // 진행률은 프로젝트 폴더 PLAN.md의 '- [ ]'·'- [x]' 줄(app.js가 세어서 plan으로 넘김)
    const pr = p.plan && Number.isFinite(p.plan.total) && p.plan.total > 0 ? p.plan : null;
    return { id: clean(p.id, 60), name: clean(p.name, 60), repo: clean(p.repo, 80),
      pct: pr ? Math.max(0, Math.min(100, Math.round(pr.done / pr.total * 100))) : null, done: pr ? pr.done : null, total: pr ? pr.total : null,
      running: mine.filter(j => j.status === 'running').length, review: mine.filter(j => j.status === 'review').length,
      week: mine.filter(j => DONE_JOBS.has(j.status) && (ms(j.updated) ?? 0) >= week0).length, last: last ? new Date(last).toISOString() : null };
  }).sort((a, b) => (b.running - a.running) || ((ms(b.last) ?? 0) - (ms(a.last) ?? 0))).slice(0, 24);

  // 5) 오늘 흐름: 오늘 만들어졌거나 오늘 끝난 작업
  const todayJobs = jobs.filter(j => (ms(j.created) ?? 0) >= today0 || (ms(j.updated) ?? 0) >= today0)
    .map(j => ({ id: clean(j.id, 60), title: clean(j.title, 120), who: clean(j.who, 40), status: clean(j.status, 20), project: clean(j.project, 60),
      start: ms(j.created) ? new Date(ms(j.created)).toISOString() : null, end: jobEndAt(j) ? new Date(jobEndAt(j)).toISOString() : null,
      pct: j.progress && Number.isFinite(j.progress.pct) ? Math.max(0, Math.min(100, Math.round(j.progress.pct))) : null }))
    .sort((a, b) => String(b.start).localeCompare(String(a.start))).slice(0, 40);

  // 6) 식구: 바쁜지·무슨 일인지(이름과 작업 제목만)
  const fam = (Array.isArray(family) ? family : []).filter(f => f && f.name).map(f => ({ name: clean(f.name, 40), busy: !!f.busy, job: f.busy ? clean(f.job, 80) : '', listening: !!(f.listening || f.attend), today: Number.isFinite(f.today) ? f.today : 0 })).slice(0, 16);

  // 7) 다음 자동화
  const next = (Array.isArray(automations) ? automations : []).filter(a => a && a.enabled && ms(a.next) && ms(a.next) >= now - 60e3)
    .sort((a, b) => ms(a.next) - ms(b.next)).slice(0, 5).map(a => ({ name: clean(a.name, 60), icon: clean(a.icon, 4), next: new Date(ms(a.next)).toISOString() }));

  const doneWeek = week.reduce((s, d) => s + d.tasks + d.jobs, 0);
  return { at: new Date(now).toISOString(), owner: clean(owner, 40), ownerTodo, count, stage, reviewDue, jobs: jobsNow, week, doneWeek, projects: projList, today: todayJobs, family: fam, next };
}

// PLAN.md 진행 세기: '- [ ]' 할 일, '- [x]' 끝남, '- [!]' 막힘(자동 진행 형식과 같음)
function planCount(text) {
  let done = 0, total = 0, blocked = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s+\[( |x|X|!)\]\s+\S/); if (!m) continue;
    total++; if (m[1] === 'x' || m[1] === 'X') done++; else if (m[1] === '!') blocked++;
  }
  return total ? { done, total, blocked } : null;
}

module.exports = { buildBoard, localDay, startOfLocalDay, taskDoneAt, scrub, planCount };
