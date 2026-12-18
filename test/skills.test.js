'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createSkills, PLUGINS, meta } = require('../core/skills');

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-sk-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return d; };

test('설명 뽑기: 제목 다음 인용·첫 문단', () => {
  assert.deepEqual(meta('# 채널 운영\n\n> 스킬팩 3차.\n> 두 번째 줄\n\n## 0', 'x.md'), { title: '채널 운영', description: '스킬팩 3차. 두 번째 줄' });
  assert.equal(meta('본문만', 'abc.md').title, 'abc');
});

test('스킬: 목록·적용·해제·내 스킬 추가·지우기, 안내 글은 적용된 식구에게만', t => {
  const root = tmp(t), local = path.join(root, '.local');
  fs.mkdirSync(path.join(root, 'skills'));
  fs.writeFileSync(path.join(root, 'skills', 'planning.md'), '# 계획 세우기\n\n> 큰 일은 쪼갠다.\n\n본문 PLAN\n');
  fs.writeFileSync(path.join(root, 'skills', 'README.md'), '# 목록\n');
  const sk = createSkills({ root, local, workers: () => ['디아', '지니'] });
  let l = sk.list();
  assert.equal(l.length, 1, 'README는 빼기');
  assert.deepEqual([l[0].id, l[0].title, l[0].description, l[0].applied], ['builtin:planning', '계획 세우기', '큰 일은 쪼갠다.', []]);
  assert.equal(sk.textFor('디아'), '');
  assert.deepEqual(sk.apply('builtin:planning', ['지니']), ['지니']);
  assert.match(sk.textFor('지니'), /적용된 스킬: 계획 세우기[\s\S]*본문 PLAN/);
  assert.equal(sk.textFor('디아'), '');
  assert.deepEqual(sk.apply('builtin:planning', ['디아', '*']), ['*']);
  assert.match(sk.textFor('디아'), /본문 PLAN/);
  assert.deepEqual(sk.apply('builtin:planning', []), []);
  assert.equal(sk.textFor('지니'), '');
  assert.throws(() => sk.apply('builtin:planning', ['모르는이']), e => e.code === 'SKILL_MEMBERS');
  assert.throws(() => sk.apply('builtin:../../etc', ['*']), e => e.code === 'SKILL_ID');
  assert.throws(() => sk.apply('builtin:nope', ['*']), e => e.code === 'SKILL_MISSING');
  assert.throws(() => sk.remove('builtin:planning'), e => e.code === 'SKILL_BUILTIN');
  // 내 스킬
  const id = sk.add('블로그-말투', '존댓말, 짧게');
  assert.equal(id, 'local:블로그-말투');
  assert.match(sk.view(id), /^# 블로그-말투\n\n존댓말/);
  assert.throws(() => sk.add('../x', 'a'), e => e.code === 'SKILL_NAME');
  assert.throws(() => sk.add('빈것', '  '), e => e.code === 'SKILL_TEXT');
  assert.throws(() => sk.add('큰것', 'x'.repeat(70000)), e => e.code === 'SKILL_TEXT');
  sk.apply(id, ['디아']);
  l = sk.list(); assert.deepEqual(l.map(k => k.id), ['builtin:planning', 'local:블로그-말투']);
  sk.remove(id);
  assert.equal(sk.list().length, 1); assert.equal(sk.textFor('디아'), '', '지우면 적용도 빠짐');
});

test('스킬: 너무 많으면 60KB에서 자름', t => {
  const root = tmp(t), local = path.join(root, '.local'); fs.mkdirSync(path.join(root, 'skills'));
  for (let i = 0; i < 4; i++) fs.writeFileSync(path.join(root, 'skills', `s${i}.md`), `# s${i}\n\n` + 'y'.repeat(20000));
  const sk = createSkills({ root, local, workers: () => ['디아'] });
  for (let i = 0; i < 4; i++) sk.apply(`builtin:s${i}`, ['*']);
  const t1 = sk.textFor('디아');
  assert.ok(Buffer.byteLength(t1) < 62 * 1024); assert.match(t1, /나머지는 생략/);
});

test('한집에 든 가족 공용 스킬은 모두 제목·설명이 있고, 확장 목록은 켜짐/준비 중만', () => {
  const sk = createSkills({ root: path.join(__dirname, '..'), local: fs.mkdtempSync(path.join(os.tmpdir(), 'hj-sk-')) });
  const l = sk.list(); for (const id of ['basics', 'coding']) assert.ok(l.some(k => k.id === 'builtin:' + id), id); // 12-11 스킬 20개 → 넷(공개판엔 basics·coding 둘만 들어가서 그 둘만 이름으로 찾음)
  for (const k of l) assert.ok(k.title && k.description, k.id);
  for (const p of PLUGINS) assert.ok(['on', 'soon'].includes(p.status) && p.name && p.description);
});

test('12-11 예전 스킬 이름으로 적용해 둔 것은 새 스킬로 이어짐, 없어진 것은 빠짐 (교차 검토)', () => {
  const local = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-sk-mv-'));
  fs.writeFileSync(path.join(local, 'skills.json'), JSON.stringify({ apply: { 'builtin:handoff': ['세라'], 'builtin:token-diet': ['디아'], 'builtin:debugging': ['*'], 'builtin:cloud-session': ['디아'], 'builtin:channel-ops': ['리나'] } }));
  const sk = createSkills({ root: path.join(__dirname, '..'), local, workers: () => ['디아', '세라', '리나'] });
  const got = Object.fromEntries(sk.list().filter(k => k.applied.length).map(k => [k.id, k.applied]));
  assert.deepEqual(got['builtin:basics'].sort(), ['디아', '세라']);
  assert.deepEqual(got['builtin:coding'], ['*']);
  assert.ok(!Object.keys(got).some(id => /cloud-session|handoff|token-diet/.test(id)));
  assert.match(sk.textFor('세라'), /## 적용된 스킬: 기본 습관/);
  if (fs.existsSync(path.join(__dirname, '..', 'skills', 'channel-ops.md'))) assert.deepEqual(got['builtin:channel-ops'], ['리나']);
});
