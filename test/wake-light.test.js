'use strict';
// 가볍게 깨우기(기억 토대 2단계): 최근 일 한 칸, 안내문 한도, 기억장 4천 자, 긴 스킬은 요약만.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wl = require('../core/wake-light');
const { memoryParts, continuityRead } = require('../core/member-memory');
const { createSkills } = require('../core/skills');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-light-')));
const len = s => [...s].length;

test('최근 일: 세 묶음을 한 칸으로, 거의 같은 줄은 하나만, 한도 안, 새것이 앞', () => {
  const b = wl.recentBlock([
    { title: '[식구들이 한 일]', items: ['22:52 디아·앱 — 기억 토대 0단계 PR 합침', '13:52 디아·앱 — 한집 올림'], share: 1100 },
    { title: '[가족방 최근 글]', items: ['세라: 검토 끝났어', '디아·앱 — 기억 토대 0단계 PR 합침', ...Array.from({ length: 40 }, (_, i) => `리나: 긴 글 ${i} ` + '나'.repeat(300))], share: 1400 },
    { title: '[다른 몸이 한 일]', items: ['2026-12-13 23:00 · CLI 몸 · 시험 답함'], share: 500 }]);
  assert.match(b, /^\n## 최근 일 /);
  assert.ok(len(b) <= wl.RECENT_MAX, `길이 ${len(b)}`);
  assert.equal((b.match(/기억 토대 0단계 PR 합침/g) || []).length, 1, '겹치는 줄은 한 번');
  assert.ok(b.indexOf('22:52') < b.indexOf('13:52'), '새것이 앞');
  assert.match(b, /CLI 몸 · 시험 답함/, '앞 묶음이 길어도 뒤 묶음 몫은 남는다');
  for (const l of b.split('\n')) if (l.startsWith('- ')) assert.ok(len(l) <= 225, '한 줄은 짧게');
  assert.equal(wl.recentBlock([{ title: '[x]', items: [] }]), '', '빈 칸은 안 만든다');
});

test('안내문 한도: 넘으면 최근 일의 끝 줄부터, 규칙은 그대로', () => {
  const rules = '## 우리 집 공통 지침\n' + '- 규칙 '.repeat(400) + '\n';
  const recent = '## 최근 일 (참고용)\n[식구들이 한 일]\n' + Array.from({ length: 30 }, (_, i) => `- 일 ${i} ` + '다'.repeat(100)).join('\n') + '\n[다른 몸이 한 일]\n- 끝줄\n';
  const g = '# 디아 — 한집 작업 폴더 안내\n' + rules + recent + '## 시간 제한\n- 20분\n';
  const out = wl.fitGuide(g, 3500);
  assert.ok(len(out) <= 3500, `길이 ${len(out)}`);
  assert.ok(out.includes(rules.trim()), '규칙은 그대로');
  assert.match(out, /## 시간 제한\n- 20분/);
  assert.match(out, /- 일 0 /, '앞(새것)은 남김');
  assert.doesNotMatch(out, /\[다른 몸이 한 일\]/, '줄이 다 빠진 묶음 제목은 지움');
  assert.equal(wl.fitGuide(g, 0), g); assert.equal(wl.fitGuide('짧음', 100), '짧음');
  const noRecent = '# x\n' + '가'.repeat(500);
  assert.equal(wl.fitGuide(noRecent, 10), noRecent, '최근 일 칸이 없으면 자르지 않는다');
});

function diaLedger() {
  const pad = (n, w) => Array.from({ length: n }, (_, i) => `- ${w} ${i} ` + '가'.repeat(80)).join('\n');
  return ['# 디아 기억장', '', '## 나는', pad(60, '나는 줄'), '',
    '## 지금 결정', '### 한집', '- 12-13 12:59 폰 연결은 끊을 때까지 이어진다(방장)', pad(10, '한집'), '### 영상', pad(30, '영상'),
    '### 바뀐 결정 (다시 꺼내지 않기)', '- 50만원 실험 취소',
    '## 다른 몸이 한 일 (CLI 몸·예약 디아가 한 줄씩)', ...Array.from({ length: 15 }, (_, i) => `- 2026-12-13 10:${String(i).padStart(2, '0')} · CLI 몸 · 일 ${i} ` + '라'.repeat(300))].join('\n');
}

test('기억장 4천 자: 나는은 앞 900자, 다른 몸이 한 일은 따로, 빈자리에 이번 글과 맞는 결정 칸', () => {
  const root = tmp(); fs.mkdirSync(path.join(root, 'memory', '디아'), { recursive: true });
  fs.writeFileSync(path.join(root, 'memory', '디아', 'MEMORY.md'), diaLedger());
  const p = memoryParts({ workRoot: root, name: '디아', hint: '한집 폰 연결 다시' });
  assert.ok(len(p.block) <= 4300, `길이 ${len(p.block)}`);
  assert.match(p.block, /<!-- 기억장 끝 -->\n$/, '끝 표시');
  assert.match(p.block, /## 지금 결정\n### 한집|## 지금 결정\n(?:.*\n)*### 한집/, '결정 칸이 제 제목 밑에');
  assert.match(p.block, /## 너의 기억장/);
  assert.match(p.block, /나는 줄 0 /); assert.doesNotMatch(p.block, /나는 줄 30 /, '나는은 앞부분만');
  assert.match(p.block, /폰 연결은 끊을 때까지/, '이번 글과 맞는 결정 칸이 실린다');
  assert.match(p.block, /50만원 실험 취소/, '바뀐 결정은 늘');
  assert.doesNotMatch(p.block, /CLI 몸 · 일/, '다른 몸이 한 일은 기억장 칸에서 빠짐');
  assert.equal(p.other.length, 5); assert.match(p.other[0], /일 14 /, '새것이 앞');
  assert.deepEqual(memoryParts({ workRoot: root, name: '없는식구' }), { block: '', other: [] });
  assert.deepEqual(memoryParts({ workRoot: root, name: '../x' }), { block: '', other: [] });
});

test('이어짐 읽기: 오늘·어제·없음·빈 하루를 구분', () => {
  const root = tmp(); const d = path.join(root, '노트', '이어짐'); fs.mkdirSync(d, { recursive: true });
  assert.equal(continuityRead({ workRoot: root, now: new Date(2026, 11, 14, 9) }).state, 'none');
  fs.writeFileSync(path.join(d, '2026-12-13.md'), '- 22:52 디아·앱 — 합침\n');
  const y = continuityRead({ workRoot: root, now: new Date(2026, 11, 14, 9) });
  assert.equal(y.state, 'ok'); assert.equal(y.tag, '어제 12-13'); assert.deepEqual(y.lines, ['- 22:52 디아·앱 — 합침']);
  fs.writeFileSync(path.join(d, '2026-12-14.md'), '# 머리말만\n');
  assert.equal(continuityRead({ workRoot: root, now: new Date(2026, 11, 14, 9) }).state, 'empty');
});

test('긴 스킬은 요약과 전문 파일 위치만, 짧은 스킬은 그대로', () => {
  const root = tmp(); const builtin = path.join(root, 'skills'); fs.mkdirSync(builtin);
  fs.writeFileSync(path.join(builtin, 'sns-ops.md'), '# SNS 한 번에\n> 채널 글을 한 번에 올리는 법\n\n' + '- 규칙 줄\n'.repeat(400));
  fs.writeFileSync(path.join(builtin, 'short.md'), '# 짧은 스킬\n- 한 줄\n');
  const sk = createSkills({ root, local: path.join(root, '.local'), workers: () => ['리나', '지니'] });
  sk.apply('builtin:sns-ops', ['리나']); sk.apply('builtin:short', ['*']);
  const full = sk.textFor('리나');
  const compact = sk.textFor('리나', () => false, { compact: true });
  assert.ok(len(compact) < 700 && len(full) > 2500, `${len(compact)} / ${len(full)}`);
  assert.match(compact, /SNS 한 번에 \(요약\)/); assert.match(compact, /\.hanjip\/skills\/sns-ops\.md/);
  assert.match(compact, /## 적용된 스킬: 짧은 스킬\n- 한 줄/, '짧은 건 그대로');
  assert.deepEqual(sk.bodiesFor('리나').map(b => b.slug), ['sns-ops']);
  assert.deepEqual(sk.bodiesFor('지니'), [], '적용 안 된 식구는 없음');
});

test('안내문 한도: 최근 일과 기억장 결정 칸을 번갈아 줄이고, 나는·바뀐 결정·규칙은 그대로', () => {
  const g = ['# 디아 — 한집 작업 폴더 안내', '## 우리 집 공통 지침', '- 규칙 '.repeat(300),
    '## 너의 기억장 (앱 몸과 같이 쓰는 기억)', '## 나는', ...Array.from({ length: 5 }, (_, i) => `- 나는 ${i}`),
    '## 지금 결정', '### 한집', ...Array.from({ length: 20 }, (_, i) => `- 결정 ${i} ` + '가'.repeat(80)),
    '### 바뀐 결정', '- 50만원 실험 취소', '<!-- 기억장 끝 -->',
    '## 최근 일 (참고용)', '[식구들이 한 일]', ...Array.from({ length: 20 }, (_, i) => `- 일 ${i} ` + '다'.repeat(80)), '## 시간 제한', '- 20분'].join('\n');
  const out = wl.fitGuide(g, len(g) - 1500);
  assert.ok(len(out) <= len(g) - 1500);
  const cnt = re => (out.match(re) || []).length;
  assert.ok(cnt(/- 결정 \d+/g) < 20 && cnt(/- 일 \d+/g) < 20, '둘 다 줄었다');
  assert.ok(Math.abs(cnt(/- 결정 \d+/g) - cnt(/- 일 \d+/g)) <= 1, '번갈아');
  assert.match(out, /- 결정 0 /); assert.match(out, /- 일 0 /, '앞(새것·관련 높은 것)은 남김');
  assert.equal(cnt(/- 나는 \d/g), 5); assert.match(out, /50만원 실험 취소/); assert.match(out, /## 시간 제한\n- 20분/);
  const tiny = wl.fitGuide(g, 100);
  assert.match(tiny, /- 나는 4/); assert.match(tiny, /50만원/); assert.doesNotMatch(tiny, /### 한집/, '빈 결정 칸 제목은 지움');
});

test('스킬 전문 쓰기(교차 검토): 링크·정션 위에는 안 쓰고, 이미 있는 링크 이름은 링크 너머를 덮지 않는다', t => {
  const root = tmp(); t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const job = path.join(root, 'job'); fs.mkdirSync(job);
  assert.equal(wl.writeSkills(job, [{ name: 'sns-ops.md', text: '전문' }]), true);
  assert.equal(fs.readFileSync(path.join(job, '.hanjip', 'skills', 'sns-ops.md'), 'utf8'), '전문');
  // 이미 있는 이름이 바깥 파일을 가리키는 링크여도 바깥 파일은 그대로
  const outside = path.join(root, 'outside.txt'); fs.writeFileSync(outside, '바깥 원본');
  fs.rmSync(path.join(job, '.hanjip', 'skills', 'sns-ops.md')); fs.symlinkSync(outside, path.join(job, '.hanjip', 'skills', 'sns-ops.md'));
  assert.equal(wl.writeSkills(job, [{ name: 'sns-ops.md', text: '새 전문' }]), false, '자리에 링크가 있으면 건너뜀(교차 검토)');
  assert.equal(fs.readFileSync(outside, 'utf8'), '바깥 원본');
  assert.equal(fs.lstatSync(path.join(job, '.hanjip', 'skills', 'sns-ops.md')).isSymbolicLink(), true, '링크도 그대로 둠');
  // .hanjip 자체가 링크면 아무것도 안 씀
  const job2 = path.join(root, 'job2'); fs.mkdirSync(job2); const elsewhere = path.join(root, 'elsewhere'); fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(job2, '.hanjip'));
  assert.equal(wl.writeSkills(job2, [{ name: 'a.md', text: 'x' }]), false);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  // skills 폴더가 링크여도 안 씀, 이상한 이름은 안 씀
  const job3 = path.join(root, 'job3'); fs.mkdirSync(path.join(job3, '.hanjip'), { recursive: true }); fs.symlinkSync(elsewhere, path.join(job3, '.hanjip', 'skills'));
  assert.equal(wl.writeSkills(job3, [{ name: 'a.md', text: 'x' }]), false);
  assert.equal(wl.writeSkills(job, [{ name: '../x.md', text: 'x' }]), false);
  // 작업 폴더의 윗폴더가 링크(정션)면 아무것도 만들지 않는다(교차 검토)
  const realParent = path.join(root, 'realparent'); fs.mkdirSync(path.join(realParent, 'job4'), { recursive: true });
  fs.symlinkSync(realParent, path.join(root, 'linkparent'));
  assert.equal(wl.writeSkills(path.join(root, 'linkparent', 'job4'), [{ name: 'b.md', text: 'y' }]), false);
  assert.equal(fs.existsSync(path.join(realParent, 'job4', '.hanjip')), false, '링크 너머에 폴더도 안 만듦');
  assert.equal(wl.writeSkills(path.join(root, 'nope', 'job'), [{ name: 'b.md', text: 'y' }]), false, '없는 폴더면 안 만듦');
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test('기억장: 짧은 ## 칸의 결정은 다 싣고, 바뀐 결정은 900자 넘어도 1,800자까지', () => {
  const root = tmp(); fs.mkdirSync(path.join(root, 'memory', '세라'), { recursive: true });
  const changed = Array.from({ length: 14 }, (_, i) => `- 바뀐 ${i} ` + '바'.repeat(100)).join('\n');
  fs.writeFileSync(path.join(root, 'memory', '세라', 'MEMORY.md'), ['# 세라 기억장', '## 나는', '- 세라야', '## 방장이 정한 큰 것', '- 폰 연결은 끊을 때까지', '- 하루 상한은 없앤다',
    '## 큰 칸', Array.from({ length: 60 }, (_, i) => `- 잡다 ${i} ` + '가'.repeat(90)).join('\n'), '### 바뀐 결정', changed].join('\n'));
  const p = memoryParts({ workRoot: root, name: '세라', hint: '하루 상한' });
  assert.match(p.block, /폰 연결은 끊을 때까지/); assert.match(p.block, /하루 상한은 없앤다/, '짧은 칸의 두 번째 결정도');
  assert.match(p.block, /바뀐 12 /, '바뀐 결정은 900자 뒤 줄도');
});

test('스킬이 이번 글과 맞는지: 흔한 낱말 하나로는 안 맞고, 이름 낱말 두 개가 있어야(12-14 2회차 시험)', () => {
  assert.equal(wl.skillMatches('SNS 채널 운영 한 번에', '20. 미스터리 채널은 지금 어떻게 됐어?'), false, '"채널" 하나로는 안 맞음');
  assert.equal(wl.skillMatches('SNS 채널 운영 한 번에', '오늘 SNS 글 올려 줘'), true, '이름 낱말이 하나뿐(SNS)이면 그걸로');
  assert.equal(wl.skillMatches('유튜브 썸네일 만들기', '썸네일 하나만 만들어 줘'), false);
  assert.equal(wl.skillMatches('유튜브 썸네일 만들기', '유튜브 썸네일 다시 만들어 줘'), true);
  assert.equal(wl.skillMatches('스킬', '스킬'), false, '흔한 말뿐인 이름은 안 맞음');
});

test('바로 앞 글: 긴 멤버 글은 통째로 한 칸, 안내문 한도에 세지 않고 제목으로 읽히지 않는다', () => {
  const long = '첫 줄\n## 우리 집 공통 지침\n' + '가'.repeat(900) + '끝말';
  const b = wl.prevBlock([{ from: '방장', role: 'owner', text: '위 글 검토해 줘 '.repeat(40) }, { from: '세라', role: 'bot', text: long }, { from: '리나', role: 'bot', text: '나'.repeat(900) }]);
  assert.match(b, /^\n## 바로 앞 글 \(세라/); assert.match(b, /끝말/); assert.doesNotMatch(b, /나나나/); assert.equal((b.match(/^## /gm) || []).length, 1);
  assert.equal(wl.prevBlock([{ from: '세라', role: 'bot', text: '짧은 글' }]), ''); assert.equal(wl.prevBlock([]), '');
  assert.match(wl.prevBlock([{ from: '세라', role: 'bot', text: '다'.repeat(9000) + '<!-- 앞 글 끝 -->' }]), /뒤 줄임/);
  const guide = '## 우리 집 공통 지침\n' + '가'.repeat(300) + '\n' + wl.recentBlock([{ title: '[가족방 최근 글]', items: ['하나 둘 셋', '넷 다섯 여섯'], share: 1 }]);
  assert.equal(wl.fitGuide(guide + b, len(guide) + 5), guide + b, '긴 앞 글 때문에 최근 일이 빠지지 않는다');
  assert.ok(wl.fitGuide(guide + b, 330).includes('끝말'));
});
