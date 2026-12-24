'use strict';
// 안내문 다이어트(디아 12-10): 기억장은 칸 단위로 고르고, 가족방 글 대신 이어짐 끝 10줄, 웹 모드 규칙 충돌 제거, 같은 채널 오류는 한 번만.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { memoryBlock, continuityBlock, pickMemory } = require('../core/member-memory');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hj-diet-'));

function bigLedger() {
  const pad = n => Array.from({ length: n }, (_, i) => `- 줄 ${i} ` + '가'.repeat(80)).join('\n');
  return ['# 디아 기억장', '', '## 나는', '- 나는 디아야', '', '## 지금 결정', '### 방향·돈', pad(60),
    '### 게임 파란헬멧', '- 지형과 고도를 신경 쓴다', pad(40), '### 영상', pad(60),
    '### 바뀐 결정 (다시 꺼내지 않기)', '- 50만원 실험 취소',
    '## 다른 몸이 한 일', ...Array.from({ length: 30 }, (_, i) => `- 2026-12-10 10:${String(i).padStart(2, '0')} · CLI 몸 · 일 ${i}`)].join('\n');
}

test('작은 기억장은 그대로 싣는다', () => {
  const s = '# 기억\n## 나는\n- 디아';
  assert.strictEqual(pickMemory(s, ''), s);
});

test('큰 기억장: 늘 싣는 칸 + 관련 칸, 줄 중간에서 안 자르고 빠진 칸 이름을 적는다', () => {
  const out = pickMemory(bigLedger(), '파란헬멧 지형 고도', 12000, '디아');
  assert.ok(out.length <= 12600, `길이 ${out.length}`);
  assert.match(out, /## 나는\n- 나는 디아야/);
  assert.match(out, /50만원 실험 취소/, '바뀐 결정은 늘');
  assert.match(out, /지형과 고도/, '이번 글과 겹치는 칸이 먼저');
  assert.match(out, /CLI 몸 · 일 29/, '다른 몸이 한 일 마지막 줄');
  assert.doesNotMatch(out, /CLI 몸 · 일 10\b/, '다른 몸이 한 일은 끝 15줄만');
  assert.match(out, /이번에 싣지 않은 칸: .*(방향·돈|영상)/);
  assert.match(out, /memory\/디아\/MEMORY\.md/);
  for (const line of out.split('\n')) if (line.startsWith('- 줄 ')) assert.match(line, /가{80}$/, '줄이 중간에 잘리지 않음');
});

test('memoryBlock은 hint를 받아 큰 장부에서도 다른 몸이 한 일을 놓치지 않는다', () => {
  const root = tmp(); fs.mkdirSync(path.join(root, 'memory', '디아'), { recursive: true });
  fs.writeFileSync(path.join(root, 'memory', '디아', 'MEMORY.md'), bigLedger());
  const b = memoryBlock({ workRoot: root, name: '디아', hint: '영상' });
  assert.match(b, /## 너의 기억장/);
  assert.match(b, /CLI 몸 · 일 29/);
});

const day = (root, name, text) => { const d = path.join(root, '노트', '이어짐'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, name), text); };

test('이어짐: 오늘 파일의 끝 10줄만, 형식에 맞는 줄만', () => {
  const root = tmp();
  day(root, '2026-12-10.md', '# 이어짐\n규칙 설명\n' + Array.from({ length: 14 }, (_, i) => `- ${10 + i}:00 디아·앱 — 일 ${i} / 어디 / 다음`).join('\n'));
  const c = continuityBlock({ workRoot: root, now: new Date(2026, 11, 10, 23, 0) });
  assert.match(c, /이어짐 \(오늘/);
  assert.strictEqual(c.split('\n').filter(l => l.startsWith('- ')).length, 10);
  assert.match(c, /일 13/); assert.doesNotMatch(c, /일 3 /); assert.doesNotMatch(c, /규칙 설명/);
});

test('이어짐: 3줄이면 3줄, 오늘 없으면 어제 표시, 둘 다 없으면 없음', () => {
  const root = tmp();
  day(root, '2026-12-10.md', '- 09:00 세라·CLI — a\n- 10:00 리나·앱 — b\n- 11:00 지니·앱 — c\n');
  const today = continuityBlock({ workRoot: root, now: new Date(2026, 11, 10, 12, 0) });
  assert.strictEqual(today.split('\n').filter(l => l.startsWith('- ')).length, 3);
  assert.match(continuityBlock({ workRoot: root, now: new Date(2026, 11, 11, 9, 0) }), /어제 12-10/);
  assert.match(continuityBlock({ workRoot: root, now: new Date(2026, 11, 13, 9, 0) }), /파일 없음/);
});

test('이어짐: 빈 파일은 "첫 줄을 기다리는 중", 열 수 없는 것은 "못 읽음"으로 따로', () => {
  const root = tmp();
  day(root, '2026-12-10.md', '# 머리말만\n');
  assert.match(continuityBlock({ workRoot: root, now: new Date(2026, 11, 10, 12, 0) }), /첫 줄을 기다리는 중/);
  const root2 = tmp(); fs.mkdirSync(path.join(root2, '노트', '이어짐', '2026-12-10.md'), { recursive: true }); // 폴더라 파일로 못 읽음
  assert.match(continuityBlock({ workRoot: root2, now: new Date(2026, 11, 10, 12, 0) }), /못 읽음/);
});

test('기억장: 나는·바뀐 결정이 함께 길어도 상한 안, 마지막 넘김은 보존 (교차 검토)', () => {
  const long = n => Array.from({ length: n }, (_, i) => `- 긴 줄 ${i} ` + '나'.repeat(90)).join('\n');
  const t = ['# 기억장', '## 나는', long(80), '### 바뀐 결정', long(80), '### 다른 칸', long(30),
    '## 다른 몸이 한 일', ...Array.from({ length: 20 }, (_, i) => `- 2026-12-10 11:${String(i).padStart(2, '0')} · CLI 몸 · 넘김 ${i}`)].join('\n');
  const out = pickMemory(t, '', 12000, '디아');
  assert.ok(out.length <= 12000, `길이 ${out.length}`);
  assert.match(out, /넘김 19/, '마지막 넘김');
  assert.match(out, /## 나는/); assert.match(out, /### 바뀐 결정/);
  for (const line of out.split('\n')) if (line.startsWith('- 긴 줄 ')) assert.match(line, /나{90}$/, '줄 중간에서 안 자름');
});

test('기억장: 선택 칸이 20개·600개여도 마지막 넘김 보존, 상한 안, 빠진 칸은 "외 N칸" (교차 검토)', () => {
  const long = n => Array.from({ length: n }, (_, i) => `- 긴 줄 ${i} ` + '나'.repeat(90)).join('\n');
  for (const extra of [20, 600]) {
    const t = ['# 기억장', '## 나는', long(80), '### 바뀐 결정', long(80),
      ...Array.from({ length: extra }, (_, i) => `### 선택 칸 ${i}\n${long(3)}`),
      '## 다른 몸이 한 일', ...Array.from({ length: 20 }, (_, i) => `- 2026-12-10 11:${String(i).padStart(2, '0')} · CLI 몸 · 넘김 ${i}`)].join('\n');
    const out = pickMemory(t, '', 12000, '디아');
    assert.ok(out.length <= 12000, `칸 ${extra}: 길이 ${out.length}`);
    assert.match(out, /넘김 19/, `칸 ${extra}: 마지막 넘김`);
    assert.match(out, /싣지 않은 칸/);
    if (extra === 600) assert.match(out, /외 \d+칸/);
  }
});

test('이어짐: 파일은 있는데 읽기가 실패하면 "못 읽음" (빈 파일과 다름)', () => {
  const root = tmp(); day(root, '2026-12-10.md', '- 09:00 디아·앱 — a\n');
  const io = { ...fs, lstatSync: fs.lstatSync, readFileSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } };
  const c = continuityBlock({ workRoot: root, io, now: new Date(2026, 11, 10, 12, 0) });
  assert.match(c, /못 읽음/); assert.doesNotMatch(c, /첫 줄을 기다리는/);
});

test('이어짐: 서머타임이 있는 PC에서도 전날은 달력으로 (교차 검토)', () => {
  const root = tmp(); day(root, '2026-03-08.md', '- 23:00 디아·앱 — 전날 줄\n');
  const { execFileSync } = require('node:child_process');
  const code = `const m=require(${JSON.stringify(path.join(__dirname, '..', 'core', 'member-memory.js'))});process.stdout.write(m.continuityBlock({workRoot:${JSON.stringify(root)},now:new Date(2026,2,9,0,5)}))`;
  const out = execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8' });
  assert.match(out, /어제 03-08/); assert.match(out, /전날 줄/);
});

test('이어짐: 집 전체 공책 한 권 — 1:1방도 같은 줄 (방 대화는 첫 호출엔 그 방 최근 대화, 이어지면 turnContext가 가족방 새 글을 덧붙임)', () => {
  const root = tmp(); day(root, '2026-12-10.md', '- 09:00 세라·CLI — 가족방 일\n- 10:00 디아·앱 — 1:1방 일\n');
  const now = new Date(2026, 11, 10, 12, 0);
  const family = continuityBlock({ workRoot: root, now }), oneOnOne = continuityBlock({ workRoot: root, now });
  assert.strictEqual(family, oneOnOne);
  assert.doesNotMatch(family, /가족방 최근 글/, '가족방 글 통째 싣기는 없어짐');
});

test('"다 풀어": 웹 일도 허용 폴더·git·gh 안내가 실림. 보낸 이 모르는 일만 폴더 안', () => {
  const { guideFor } = require('../core/workers/cli-agent');
  if (typeof guideFor !== 'function') return; // 내보내지 않는 판이면 건너뜀
  const g = guideFor('디아', 'Claude', '', '', true, [{ path: 'D:/x', write: true }], [], false, '방장', false, 'claude-code');
  assert.match(g, /읽기·쓰기/); assert.match(g, /git·gh/);
  const low = guideFor('디아', 'Claude', '', '', false, [{ path: 'D:/x', write: true }], [], false, '방장', true, 'claude-code');
  assert.doesNotMatch(low, /읽기·쓰기/); assert.doesNotMatch(low, /git·gh로 .*열어 봐/);
  const codex = guideFor('세라', 'Codex', '', '', false, [], [], false, '방장', false, 'codex');
  assert.match(codex, /git·gh/);
});

test('같은 채널 오류는 한 번만 적는다', async () => {
  const { createSeratalkChannel } = require('../channels/seratalk');
  const logs = [];
  const ch = createSeratalkChannel({ url: 'http://127.0.0.1:1', keyFor: () => null, owner: '방장', workers: ['오푸스'], pollMs: 5, log: s => logs.push(s), fetch: async () => { throw new Error('no'); } });
  ch.start?.();
  await new Promise(r => setTimeout(r, 60));
  ch.stop?.();
  assert.strictEqual(logs.filter(s => /오푸스 CHANNEL_NO_KEY/.test(s)).length, 1, logs.join('\n'));
  // 열쇠는 있는데 계속 실패해도(3초마다 도는 판을 5ms로) 같은 오류는 한 줄
  const logs2 = []; let n = 0;
  const ch2 = createSeratalkChannel({ url: 'http://127.0.0.1:1', keyFor: () => 'k', owner: '방장', workers: ['세라'], pollMs: 5, log: s => logs2.push(s), fetch: async () => { n++; throw new Error('no'); } });
  ch2.start(); await new Promise(r => setTimeout(r, 80)); ch2.stop();
  assert.ok(n >= 3, `여러 번 돌았어야 함 ${n}`);
  assert.strictEqual(logs2.filter(s => /^seratalk 세라 /.test(s)).length, 1, logs2.join('\n'));
});
