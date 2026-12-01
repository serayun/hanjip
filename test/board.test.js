'use strict';
// 현황판(0.37): 할 일·작업·프로젝트·자동화를 한 장으로 — 읽기만, 비밀·경로·메모는 안 나감
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBoard, localDay, planCount, scrub } = require('../plugins/board/board');

const NOW = new Date(2026, 10, 20, 12, 0, 0).getTime();   // 지역 시간 11-20 12:00
const iso = (d, h = 10) => new Date(2026, 10, d, h, 0, 0).toISOString();

const tasks = [
  { id: 1, title: '결정: 판매 날짜', status: 'open', needs_owner: true, created: iso(10), updated: iso(10), note: '비밀 메모', hub_url: 'https://github.com/example/hub/x', review_due: true },
  { id: 2, title: '사이트 개편', status: 'done', stage: 'implemented', created: iso(19), updated: iso(20, 9), owner: '디아' },
  { id: 3, title: '막힌 일', status: 'stuck', owner: '세라', created: iso(18), updated: iso(19) },
  { id: 4, title: '진행 중', status: 'taken', owner: '디아', created: iso(20, 8), updated: iso(20, 8), needs_owner: true },
  { id: 5, title: '지난주 끝남', status: 'done', created: iso(1), updated: iso(5) },
  { id: 'x', title: '깨진 줄' }, null
];
const jobs = [
  { id: 'j1', title: '홈 고치기', who: '디아', status: 'completed', created: iso(20, 9), updated: iso(20, 10), project: '세라윤', report: 'C:\\Users\\secret\\report.md' },
  { id: 'j2', title: '검토', who: '세라', status: 'review', created: iso(19, 9), updated: iso(19, 11), project: '세라윤' },
  { id: 'j3', title: '지금 하는 일', who: '디아', status: 'running', created: iso(20, 11), updated: iso(20, 11), project: '한집', progress: { pct: 40.4 } },
  { id: 'j4', title: '어제 끝', who: '지니', status: 'completed', created: iso(19, 8), updated: iso(19, 9) }
];

test('방장이 할 것: 결정 필요한 열린 할 일만, 오래된 것부터, 메모·링크 없음', () => {
  const b = buildBoard({ tasks, jobs, now: NOW });
  assert.deepEqual(b.ownerTodo.map(t => t.id), [1, 4]);
  assert.equal(b.ownerTodo[0].age, 10);
  const s = JSON.stringify(b);
  assert.ok(!s.includes('비밀 메모') && !s.includes('github.com/example/hub') && !s.includes('C:\\\\Users') && !s.includes('secret'));
});

test('숫자: 상태·단계·다시 볼 일·작업', () => {
  const b = buildBoard({ tasks, jobs, now: NOW });
  assert.deepEqual(b.count, { open: 1, taken: 1, stuck: 1, done: 2 });
  assert.deepEqual(b.stage, { none: 4, implemented: 1, applied: 0 });
  assert.equal(b.reviewDue, 1);
  assert.deepEqual(b.jobs, { running: 1, waiting: 0, review: 1 });
});

test('이번 주 7일: 지역 날짜로, 오늘이 마지막 칸', () => {
  const b = buildBoard({ tasks, jobs, now: NOW });
  assert.equal(b.week.length, 7);
  assert.equal(b.week[6].day, localDay(NOW));
  assert.deepEqual(b.week[6], { day: localDay(NOW), tasks: 1, jobs: 1 });   // 할 일 #2, 작업 j1
  assert.deepEqual(b.week[5], { day: localDay(NOW - 864e5), tasks: 0, jobs: 1 });   // j4(검토 중 j2는 끝난 게 아님)
  assert.equal(b.doneWeek, 3);
});

test('프로젝트: PLAN 진행률, 바쁜 순서, 경로는 안 나감', () => {
  const b = buildBoard({ tasks, jobs, now: NOW, projects: [
    { id: 'r1', name: '세라윤', repo: 'serayun/serayun-web', folder: 'Z:\\work\\x', plan: { done: 3, total: 4 } },
    { id: 'r2', name: '한집', progress: null }, { name: '' }] });
  assert.deepEqual(b.projects.map(p => p.name), ['한집', '세라윤']);
  const sy = b.projects[1];
  assert.equal(sy.pct, 75); assert.equal(sy.review, 1); assert.equal(sy.week, 1);
  assert.equal(b.projects[0].pct, null); assert.equal(b.projects[0].running, 1);
  assert.ok(!JSON.stringify(b).includes('Z:\\\\work'));
});

test('오늘 흐름·식구·다음 자동화', () => {
  const b = buildBoard({ tasks, jobs, now: NOW,
    family: [{ name: '디아', busy: true, job: '지금 하는 일', today: 2 }, { name: '세라', busy: false, job: '숨김', listening: true }],
    automations: [{ name: '아침 브리핑', enabled: true, next: iso(21, 7) }, { name: '꺼짐', enabled: false, next: iso(21, 8) }, { name: '지난 것', enabled: true, next: iso(19) }] });
  assert.deepEqual(b.today.map(j => j.id), ['j3', 'j1']);
  assert.equal(b.today[0].pct, 40); assert.equal(b.today[0].end, null); assert.ok(b.today[1].end);
  assert.deepEqual(b.family[1], { name: '세라', busy: false, job: '', listening: true, today: 0 });
  assert.deepEqual(b.next.map(a => a.name), ['아침 브리핑']);
});

test('빈 한집·이상한 입력에도 깨지지 않음', () => {
  const b = buildBoard({ tasks: null, jobs: 'x', projects: {}, automations: [null], family: [null], now: NOW });
  assert.equal(b.ownerTodo.length, 0); assert.equal(b.week.length, 7); assert.deepEqual(b.projects, []);
});

test('PLAN 세기: [ ]·[x]·[!] 줄만, 없으면 null', () => {
  assert.deepEqual(planCount('# 계획\n- [x] 하나\n  - [ ] 둘\n* [!] 막힘\n- [x]\n- 그냥 줄\r\n- [X] 넷'), { done: 2, total: 4, blocked: 1 });
  assert.equal(planCount('아무것도 없음'), null); assert.equal(planCount(null), null);
});

test('방장 할 일: 결정 필요 + 방장에게 맡긴 열린 일', () => {
  const b = buildBoard({ owner: '방장', now: NOW, tasks: [
    { id: 1, title: 'a', status: 'open', owner: '방장', created: iso(19) }, { id: 2, title: 'b', status: 'done', owner: '방장', created: iso(19) },
    { id: 3, title: 'c', status: 'taken', owner: '세라', created: iso(19) }] });
  assert.deepEqual(b.ownerTodo.map(t => t.id), [1]);
});

test('지우기: 경로·열쇠 모양은 지우고 보통 주소·글은 그대로', () => {
  const s = scrub('C:\\Users\\a\\b.txt Z:/work/x /home/me/f ' + ['s', 'k-'].join('') + 'x'.repeat(16) + ' ' + 'f'.repeat(40) + ' https://serayun.com/a 먹빛 2.0');
  for (const w of ['Users', 'Z:/work', '/home/me', 'sk-xxx', 'ffff']) assert.ok(!s.includes(w), w);
  assert.ok(s.includes('https://serayun.com/a') && s.includes('먹빛 2.0'));
});
