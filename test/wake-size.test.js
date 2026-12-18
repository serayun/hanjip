'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ws = require('../core/wake-size');
const { createCliWorker } = require('../core/workers/cli-agent');
const { createGitEvidence } = require('../core/workers/git-evidence');

test('모르는 제목(방 이름·기억장 소제목·작업 제목)은 기록에 남지 않고 앞 칸에 글자 수만 더한다(교차 검토)', () => {
  const g = '## 이 방 지침 (비밀방-ZQX)\n가\n## 너의 기억장 (디아)\n## 소제목-QQW\n나다\n## 가람 규칙 (위 규칙이 먼저)\n라\n## 2026-12-13 · 세라 · 작업 #9 (비밀작업-KKP)\n마\n';
  const e = ws.entry({ name: '디아', guide: g });
  const j = JSON.stringify(e);
  for (const bad of ['ZQX', 'QQW', 'KKP', '가람', '세라 ·']) assert.ok(!j.includes(bad), bad);
  assert.deepEqual(e.sections.map(s => s.title), ['이 방 지침', '너의 기억장', '방장 규칙']);
  assert.equal(e.sections.reduce((a, s) => a + s.chars, 0), e.guide, '글자 수는 빠짐없이');
});

test('칸마다 글자 수: 같은 제목은 합치고, 한글은 한 글자로 센다', () => {
  const g = '# 디아\n머리 줄\n## 나는\n가나다\n## 이어짐\n12345\n## 나는\n라마\n';
  const m = ws.measure(g);
  assert.equal(m.total, [...g].length);
  assert.deepEqual(m.sections.map(s => s.title), ['(머리)', '나는', '이어짐']);
  assert.equal(m.sections.find(s => s.title === '나는').chars, ('## 나는'.length + 1) * 2 + 4 + 3);
  assert.equal(ws.measure('').total, 0);
});

test('한 줄 기록: 본문은 안 남기고 숫자와 제목만, 실제로 지고 가는 양(carried)', () => {
  const e = ws.entry({ name: '디아', kind: 'claude-code', guide: '## 나는\n본문 내용 열쇠같은글', handoff: 100, news: 7, resume: false, at: 0 });
  assert.equal(e.carried, e.guide + 100);
  assert.ok(!JSON.stringify(e).includes('본문 내용'));
  assert.equal(ws.entry({ guide: 'abc', handoff: 100, news: 7, resume: true }).carried, 3 + 7, '이어 가는 세션은 소식만 붙음');
  assert.equal(ws.entry({ guide: 'abc', handoff: -5 }).handoff, 0);
});

test('기록은 이어 쓰고, 2MB를 넘으면 .1로 옮겨 새로 시작', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const f = path.join(dir, 'd', 'wake-size.jsonl');
  ws.record(f, { name: '세라', carried: 10 }); ws.record(f, { name: '세라', carried: 30 });
  assert.equal(fs.readFileSync(f, 'utf8').trim().split('\n').length, 2);
  fs.appendFileSync(f, 'x'.repeat(ws.MAX_BYTES + 1));
  ws.record(f, { name: '세라', carried: 5 });
  assert.ok(fs.existsSync(f + '.1'));
  assert.equal(fs.readFileSync(f, 'utf8').trim().split('\n').length, 1);
});

test('요약: 식구별 마지막·평균·최대, 깨진 줄은 건너뜀', () => {
  const lines = [JSON.stringify({ name: '디아', carried: 100, guide: 90, sections: [{ title: 'a', chars: 10 }, { title: 'b', chars: 80 }] }), '{깨짐', JSON.stringify({ name: '디아', carried: 300, guide: 200, sections: [] }), JSON.stringify({ name: '지니', carried: 50, guide: 50, sections: [] })];
  const s = ws.summarize(lines);
  assert.deepEqual([s.디아.count, s.디아.last, s.디아.avg, s.디아.max], [2, 300, 200, 300]);
  assert.equal(s.지니.last, 50);
});

test('식구를 깨울 때 안내문을 재서 넘긴다(행동은 그대로, 재기가 터져도 일은 계속)', async t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-cli-'))); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const tmp = path.join(dir, 'tmp'); fs.mkdirSync(tmp);
  const got = [];
  const mk = weigh => createCliWorker({ kind: 'codex', name: '세라', exe: path.join(__dirname, 'fake-cli.js'), evidence: createGitEvidence(), tmpDir: tmp, policyDir: path.join(dir, 'local'),
    readMessage: id => id === 3 ? { from: '방장', text: 'hello.txt에 안녕 윤아 써 줘' } : null, weigh });
  const out = await mk(e => got.push(e))({ messageId: 3, folder: path.join(dir, 'job-3'), signal: new AbortController().signal });
  assert.equal(out.summary, 'hello.txt 만들었어');
  assert.equal(got.length, 1);
  assert.equal(got[0].name, '세라');
  assert.equal(got[0].guide, fs.readFileSync(path.join(dir, 'job-3', 'AGENTS.md'), 'utf8'), '쓴 안내문 그대로');
  const out2 = await mk(() => { throw new Error('boom'); })({ messageId: 3, folder: path.join(dir, 'job-4'), signal: new AbortController().signal });
  assert.equal(out2.summary, 'hello.txt 만들었어');
});

test('보고 도구: 기록이 없어도 안내, 노드 버전과 전문 검색 여부', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-r-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const { report, text } = require('../pc/wake-size.cjs');
  const r = report({ root: dir, env: { HANJIP_LOCAL: path.join(dir, '.local') } });
  assert.equal(r.records, 0);
  assert.equal(typeof r.sqlite, 'boolean');
  assert.match(text(r), /아직 기록이 없어요/);
});
