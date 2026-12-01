'use strict';
// 현황판 폰 달력(ICS): RFC 5545 모양을 엄격하게 읽어 보고, 숨김 모드에서 제목·설명이 안 나가는지
const test = require('node:test');
const assert = require('node:assert/strict');
const { toIcs, fold, esc } = require('../plugins/board/ics');
// 열쇠 모양 시험 값은 실행할 때 만든다(진짜 열쇠가 아님 — 보안 검사기가 헷갈리지 않게)
const FAKE_GH = ['gh', 'p_'].join('') + 'x'.repeat(30);

const NOW = new Date(2026, 10, 20, 12, 0, 0).getTime();
const iso = (d, h = 10) => new Date(2026, 10, d, h, 0, 0).toISOString();
const tasks = [
  { id: 2, title: '사이트 개편, 먹빛; 2.0 \\ 끝', status: 'done', owner: '디아', created: iso(19), updated: iso(20, 9), note: '메모는 안 나감', hub_url: 'https://github.com/example/hub/a' },
  { id: 1, title: '판매 날짜 정하기', status: 'open', needs_owner: true, created: iso(10), updated: iso(10) },
  { id: 9, title: '아주 오래 전에 끝남', status: 'done', created: iso(1), updated: new Date(2026, 8, 1).toISOString() }
];
const jobs = [
  { id: 'a1b2-c3', title: '홈 고치기', who: '디아', status: 'completed', created: iso(20, 9), updated: iso(20, 9), project: '세라윤', report: 'Z:\\work\\x\\report.md' },
  { id: 'r1', title: '지금 하는 일', who: '세라', status: 'running', created: iso(20, 11), updated: iso(20, 11) }
];
const automations = [{ id: 'morning', name: '아침 브리핑', enabled: true, next: iso(21, 7) }];

// 엄격한 읽기: 접힌 줄 펴기 → 속성 묶음
function parse(text) {
  assert.ok(text.endsWith('\r\n'), 'CRLF로 끝남');
  assert.ok(!/[^\r]\n/.test(text), '맨 \\n 없음');
  const raw = text.slice(0, -2).split('\r\n');
  for (const l of raw) assert.ok(Buffer.byteLength(l) <= 75, '75바이트 넘는 줄: ' + l);
  const lines = [];
  for (const l of raw) { if (l.startsWith(' ')) lines[lines.length - 1] += l.slice(1); else lines.push(l); }
  assert.equal(lines[0], 'BEGIN:VCALENDAR'); assert.equal(lines.at(-1), 'END:VCALENDAR');
  const events = []; let cur = null;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') { assert.equal(cur, null); cur = {}; continue; }
    if (l === 'END:VEVENT') { events.push(cur); cur = null; continue; }
    const i = l.indexOf(':'); assert.ok(i > 0, '이름:값 아님 ' + l);
    if (cur) cur[l.slice(0, i)] = l.slice(i + 1);
  }
  for (const e of events) {
    assert.ok(e.UID && /@hanjip$/.test(e.UID), 'UID'); assert.match(e.DTSTAMP, /^\d{8}T\d{6}Z$/);
    const allDay = 'DTSTART;VALUE=DATE' in e;
    if (allDay) { assert.match(e['DTSTART;VALUE=DATE'], /^\d{8}$/); assert.ok(e['DTEND;VALUE=DATE'] > e['DTSTART;VALUE=DATE']); }
    else { assert.match(e.DTSTART, /^\d{8}T\d{6}Z$/); assert.ok(e.DTEND > e.DTSTART, '끝이 시작보다 뒤'); }
  }
  return { lines, events };
}
const unesc = s => s.replace(/\\n/g, '\n').replace(/\\([,;\\])/g, '$1');

test('모양: 머리·구독 새로 고침·고유 UID·지난 30일 밖은 뺌', () => {
  const { lines, events } = parse(toIcs({ tasks, jobs, automations, now: NOW, hide: false }));
  for (const h of ['VERSION:2.0', 'METHOD:PUBLISH', 'CALSCALE:GREGORIAN', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H']) assert.ok(lines.includes(h), h);
  assert.ok(lines.some(l => l.startsWith('PRODID:')) && lines.some(l => l.startsWith('X-WR-CALNAME:')));
  const uids = events.map(e => e.UID);
  assert.equal(new Set(uids).size, uids.length);
  assert.ok(uids.includes('task-2-done@hanjip') && uids.includes('job-a1b2-c3@hanjip') && uids.some(u => u.startsWith('auto-morning-')));
  assert.ok(!uids.includes('task-9-done@hanjip'), '30일보다 오래된 건 안 넣음');
  assert.ok(uids.includes('cal-connected@hanjip'), '연결됨 일정은 늘 하나');
  assert.ok(uids.some(u => u.startsWith('owner-')), '결정 대기 요약');
  const rv = events.find(e => e.UID === 'task-1-review@hanjip');
  assert.ok(rv, '열린 할 일은 만든 날 + 14일에 다시 볼 날');
  assert.equal(rv['DTSTART;VALUE=DATE'], '20261124');
});

test('글자: 이스케이프가 되돌려지고, 메모·hub·보고서 경로는 안 나감', () => {
  const text = toIcs({ tasks, jobs, automations, now: NOW, hide: false });
  const { events } = parse(text);
  const t2 = events.find(e => e.UID === 'task-2-done@hanjip');
  assert.match(t2['LAST-MODIFIED'], /^\d{8}T\d{6}Z$/);
  assert.equal(unesc(t2.SUMMARY), '✅ 사이트 개편, 먹빛; 2.0 \\ 끝');
  assert.equal(t2['DTSTART;VALUE=DATE'], '20261120');
  const own = events.find(e => e.UID.startsWith('owner-'));
  assert.match(unesc(own.DESCRIPTION), /#1 판매 날짜 정하기/);
  const run = events.find(e => e.UID === 'job-r1@hanjip');
  assert.equal(run.STATUS, 'TENTATIVE');
  for (const bad of ['메모는 안 나감', 'github.com/example/hub', 'report.md', 'Z:\\\\work']) assert.ok(!text.includes(bad), bad);
});

test('숨김(기본값): 제목·설명·장소 없이 번호와 표시만', () => {
  const text = toIcs({ tasks, jobs, automations, now: NOW });
  const { events } = parse(text);
  for (const word of ['사이트 개편', '판매 날짜', '홈 고치기', '지금 하는 일', '아침 브리핑', '세라윤', '디아', '세라']) assert.ok(!text.includes(word), word);
  assert.ok(events.every(e => !('DESCRIPTION' in e) && !('LOCATION' in e)));
  assert.match(unesc(events.find(e => e.UID === 'task-2-done@hanjip').SUMMARY), /#2/);
});

test('접기: 긴 한글이 바이트 중간에서 안 잘림', () => {
  const long = 'SUMMARY:' + '가나다라마바사아자차카타파하'.repeat(10);
  const f = fold(long);
  for (const l of f.split('\r\n')) { assert.ok(Buffer.byteLength(l) <= 75); assert.ok(!l.includes('\ufffd')); }
  assert.equal(f.split('\r\n').map((l, i) => (i ? l.slice(1) : l)).join(''), long);
  assert.equal(esc('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
});

test('빈 한집: 빈 달력 대신 연결됨 일정 하나(만든 날)', () => {
  const { events } = parse(toIcs({ now: NOW, made: iso(18) }));
  assert.equal(events.length, 1);
  assert.equal(events[0].UID, 'cal-connected@hanjip');
  assert.equal(events[0]['DTSTART;VALUE=DATE'], '20261118');
});

test('끊긴 주소·꺼진 현황판: 안내 일정 하나만, 다른 내용은 없음', () => {
  for (const mode of ['gone', 'off']) {
    const text = toIcs({ tasks, jobs, automations, now: NOW, hide: false, mode });
    const { events } = parse(text);
    assert.equal(events.length, 1); assert.equal(events[0].UID, `notice-${mode}@hanjip`);
    for (const word of ['사이트 개편', '판매 날짜', '홈 고치기', '아침 브리핑']) assert.ok(!text.includes(word), word);
  }
  assert.match(unesc(parse(toIcs({ now: NOW, mode: 'gone' })).events[0].SUMMARY), /구독을 지워/);
});

test('다시 볼 날이 지났으면 오늘에 붙고, 오래 기다린 작업도 한 시간짜리 막대', () => {
  const old = [{ id: 5, title: '아주 오래 열린 일', status: 'open', created: new Date(2026, 6, 1).toISOString() }];
  const long = [{ id: 'L', title: '사흘 기다림', who: '세라', status: 'completed', created: iso(17, 9), updated: iso(20, 9) },
    { id: 'R', title: '어제부터 도는 중', who: '디아', status: 'running', created: iso(19, 8), updated: iso(19, 8) }];
  const { events } = parse(toIcs({ tasks: old, jobs: long, now: NOW, hide: false }));
  const rv = events.find(e => e.UID === 'task-5-review@hanjip');
  assert.equal(rv['DTSTART;VALUE=DATE'], '20261120'); assert.match(unesc(rv.SUMMARY), /지남/);
  const span = e => Date.parse(e.DTEND.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z')) - Date.parse(e.DTSTART.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/, '$1-$2-$3T$4:$5:$6Z'));
  assert.equal(span(events.find(e => e.UID === 'job-L@hanjip')), 30 * 60e3, '끝난 작업은 끝나기 전 30분');
  assert.ok(span(events.find(e => e.UID === 'job-R@hanjip')) <= 12 * 3600e3, '도는 중인 작업은 최대 12시간');
});

test('제목에 섞인 경로·열쇠 모양은 지워짐', () => {
  const bad = [{ id: 7, title: 'C:\\Users\\someone\\secret.txt 고침 ' + FAKE_GH, status: 'done', updated: iso(20, 9) }];
  const text = toIcs({ tasks: bad, now: NOW, hide: false });
  parse(text);
  for (const w of ['Users', 'someone', 'ghp_']) assert.ok(!text.includes(w), w);
  assert.ok(text.includes('고침'));
});

test('접기: 4바이트 이모지가 경계에 걸려도 안 잘림', () => {
  for (let k = 60; k < 80; k++) {
    const line = 'SUMMARY:' + 'a'.repeat(k - 8) + '🎉'.repeat(30);
    const f = fold(line);
    for (const l of f.split('\r\n')) { assert.ok(Buffer.byteLength(l) <= 75); assert.ok(!l.includes('\ufffd')); }
    assert.equal(f.split('\r\n').map((l, i) => (i ? l.slice(1) : l)).join(''), line);
  }
});
