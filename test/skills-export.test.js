'use strict';
// 한집 스킬 내보내기: 원본 한 장 → 다른 도구가 읽는 <이름>/SKILL.md 두 자리. 사람이 둔 스킬은 안 건드림.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { exportSkills, render, describe, main, MARK } = require('../pc/skills-export.cjs');

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-skx-')), to = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-skx-to-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); fs.rmSync(to, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  fs.mkdirSync(path.join(root, 'skills'));
  fs.writeFileSync(path.join(root, 'skills', 'handoff.md'), '# 이어가기\r\n\r\n> 넘김 글.\r\n\r\n본문 H\r\n');
  fs.writeFileSync(path.join(root, 'skills', 'debugging.md'), '# 디버깅\n\n본문 D\n');
  fs.writeFileSync(path.join(root, 'skills', 'no-index.md'), '# 목록에 없음\n');
  fs.writeFileSync(path.join(root, 'skills', 'index.json'), JSON.stringify({ _: '설명', handoff: { name: '이어가기', description: '일을 넘길 때: "확인한 것"\n과 다음 한 걸음' }, debugging: { name: '원인 찾기', description: 'x'.repeat(300) } }));
  return { root, to };
}

test('두 자리에 <이름>/SKILL.md: 머리말(name·한 줄 description 200자 안) + 표시 + 본문 + 한집 없이 쓸 때', t => {
  const { root, to } = setup(t);
  const r = exportSkills({ root, to });
  assert.equal(r.written.length, 4); assert.deepEqual(r.skipped, []);
  for (const base of ['.agents/skills', '.claude/skills']) {
    const s = fs.readFileSync(path.join(to, ...base.split('/'), 'handoff', 'SKILL.md'), 'utf8');
    assert.match(s, /^---\nname: handoff\ndescription: "이어가기 — 일을 넘길 때: \\"확인한 것\\" 과 다음 한 걸음"\n---\n/);
    assert.ok(s.includes(MARK) && s.includes('본문 H') && s.includes('## 한집 없이 쓸 때') && !s.includes('\r'));
  }
  assert.ok(!fs.existsSync(path.join(to, '.agents', 'skills', 'no-index')), '목록(index.json)에 없는 파일은 안 내보냄');
  const d = describe({ name: '원인 찾기', description: 'x'.repeat(300) }, 'debugging');
  assert.equal(d.length, 200); assert.ok(d.endsWith('…'));
  assert.equal(describe(undefined, 'abc'), 'abc');
  assert.match(render('a-b', '본문', { name: '가', description: '나' }), /^---\nname: a-b\ndescription: "가 — 나"\n---\n/);
});

test('고른 것만 · 모르는 이름은 건너뜀 · 사람이 둔 같은 이름 스킬은 안 덮어씀 · 우리가 만든 사본은 새로 씀', t => {
  const { root, to } = setup(t);
  const mine = path.join(to, '.claude', 'skills', 'handoff', 'SKILL.md');
  fs.mkdirSync(path.dirname(mine), { recursive: true }); fs.writeFileSync(mine, '사람이 쓴 스킬');
  const r = exportSkills({ root, to, only: ['handoff', '../evil', 'nope'] });
  assert.equal(r.written.length, 1); assert.match(r.written[0], /\.agents[\\/]skills[\\/]handoff[\\/]SKILL\.md$/);
  assert.equal(fs.readFileSync(mine, 'utf8'), '사람이 쓴 스킬');
  assert.deepEqual(r.skipped.map(s => s.why).sort(), ['not-ours', 'unknown', 'unknown']);
  assert.ok(!fs.existsSync(path.join(to, 'evil')) && !fs.existsSync(path.join(to, '..', 'evil', 'SKILL.md')));
  fs.writeFileSync(path.join(root, 'skills', 'handoff.md'), '# 이어가기\n\n새 본문\n');
  exportSkills({ root, to, only: ['handoff'] });
  assert.ok(fs.readFileSync(path.join(to, '.agents', 'skills', 'handoff', 'SKILL.md'), 'utf8').includes('새 본문'));
});

// 교차 검토: 링크·정션을 따라 --to 밖에 쓰지 않고, 못 읽는 파일은 "없음"으로 치지 않음
test('링크·정션은 따라가지 않음(--to 밖에 안 씀) · 못 읽는 기존 파일은 안 덮어씀', t => {
  const { root, to } = setup(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-skx-out-')); t.after(() => fs.rmSync(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.symlinkSync(outside, path.join(to, '.agents'), process.platform === 'win32' ? 'junction' : 'dir');
  fs.mkdirSync(path.join(to, '.claude', 'skills', 'handoff'), { recursive: true });
  fs.symlinkSync(outside, path.join(to, '.claude', 'skills', 'debugging'), process.platform === 'win32' ? 'junction' : 'dir');
  const r = exportSkills({ root, to });
  assert.deepEqual(fs.readdirSync(outside), [], '밖에는 아무것도 안 생김');
  assert.equal(r.written.length, 1); assert.match(r.written[0], /\.claude[\\/]skills[\\/]handoff[\\/]SKILL\.md$/);
  assert.deepEqual(r.skipped.map(s => s.why), ['link', 'link', 'link']);
  // 읽기가 막힌 기존 파일: 가짜 io로 읽기만 실패시키면 쓰지 않아야 함
  const to2 = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-skx-ro-')); t.after(() => fs.rmSync(to2, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const f = path.join(to2, '.agents', 'skills', 'handoff', 'SKILL.md'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '사람 것');
  const io = { ...fs, readFileSync: (p, ...a) => { if (p === f) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return fs.readFileSync(p, ...a); } };
  const r2 = exportSkills({ root, to: to2, only: ['handoff'], io });
  assert.equal(fs.readFileSync(f, 'utf8'), '사람 것'); assert.ok(r2.skipped.some(s => s.file === f && s.why === 'unreadable'));
});

// 교차 검토: 바깥 파일과 하드링크로 이어진 사본은 안 건드리고, 고칠 땐 새 파일로 바꿔 끼움
test('하드링크로 이어진 사본은 건너뜀 · 고칠 때 있던 파일 안에 덮어쓰지 않음(이름 바꿔 끼우기)', t => {
  const { root, to } = setup(t);
  exportSkills({ root, to, only: ['handoff'] });
  const f = path.join(to, '.agents', 'skills', 'handoff', 'SKILL.md');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-skx-hl-')); t.after(() => fs.rmSync(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const twin = path.join(outside, 'twin.md'); fs.linkSync(f, twin);
  const before = fs.readFileSync(twin, 'utf8');
  const g = path.join(to, '.claude', 'skills', 'handoff', 'SKILL.md'), ino = fs.statSync(g).ino;
  fs.writeFileSync(path.join(root, 'skills', 'handoff.md'), '# 이어가기\n\n바뀐 본문\n');
  const r = exportSkills({ root, to, only: ['handoff'] });
  assert.equal(fs.readFileSync(twin, 'utf8'), before, '바깥 파일은 그대로');
  assert.ok(r.skipped.some(s => s.file === f && s.why === 'link'));
  assert.ok(fs.readFileSync(g, 'utf8').includes('바뀐 본문')); assert.ok(!fs.existsSync(g + '.hanjip-tmp'));
  if (process.platform !== 'win32') assert.notEqual(fs.statSync(g).ino, ino, '새 파일로 바꿔 끼움');
});

test('폴더가 없거나 상대 경로면 거절, 명령줄은 사용법·결과를 알림', t => {
  const { root, to } = setup(t);
  assert.throws(() => exportSkills({ root, to: 'rel/path' }), { code: 'EXPORT_TO' });
  assert.throws(() => exportSkills({ root, to: path.join(to, 'none') }), { code: 'EXPORT_TO' });
  const lines = []; assert.equal(main([], { out: s => lines.push(s), root }), 2); assert.match(lines[0], /사용:/);
  lines.length = 0; assert.equal(main(['--to', to, '--only', 'debugging'], { out: s => lines.push(s), root }), 0);
  assert.match(lines[0], /내보냄 2개 파일/); assert.match(lines[1], /실제로 불리는지는 따로 확인/);
  assert.equal(main(['--to', path.join(to, 'none')], { out: s => lines.push(s), root }), 1);
});

test('진짜 한집 skills/: 전부 내보내지고 기본 습관(넘김 글 포함)이 들어 있음', t => {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-skx-real-')); t.after(() => fs.rmSync(to, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const r = exportSkills({ to });
  assert.equal(r.skipped.length, 0); assert.ok(r.written.length >= 4);
  const s = fs.readFileSync(path.join(to, '.agents', 'skills', 'basics', 'SKILL.md'), 'utf8');
  assert.match(s, /^---\nname: basics\ndescription: "기본 습관 — /); assert.ok(s.includes('**넘김 글:**'));
});
