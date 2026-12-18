'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createMemory, tokens } = require('../core/memory');

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return path.join(d, 'data', 'memory.json'); };

test('기억: 남기기·찾기·지우기·모두 지우기, 파일에 저장되고 다시 열어도 그대로', t => {
  const f = tmp(t), m = createMemory({ file: f });
  const a = m.add({ text: '공개일은 11월 18일, 무료 오픈소스(MIT)로', kind: 'decision', room: '가족방', by: '방장' });
  m.add({ text: '포럼은 GitHub Discussions로 간다' });
  assert.equal(m.list().total, 2);
  assert.equal(m.list({ q: 'github' }).items.length, 1);
  const again = createMemory({ file: f });
  assert.equal(again.list().items[1].id, a.id);
  again.remove(a.id); assert.equal(again.list().total, 1);
  assert.throws(() => again.remove('nope'), { code: 'MEMORY_NONE' });
  again.clear(); assert.equal(again.list().total, 0);
});

test('기억: 열쇠·비밀번호처럼 보이면 저장 안 함, 빈 글·같은 글 두 번(source) 안 됨, 끄면 저장·넘기기 둘 다 안 함', t => {
  const m = createMemory({ file: tmp(t) });
  assert.throws(() => m.add({ text: '키는 sk-ant-' + 'a'.repeat(30) }), { code: 'MEMORY_SECRET' });
  assert.throws(() => m.add({ text: '비밀번호: hunter2222' }), { code: 'MEMORY_SECRET' });
  assert.throws(() => m.add({ text: '   ' }), { code: 'MEMORY_EMPTY' });
  m.add({ text: '첫 화면은 추천 칩 세 개', source: 1000000005 });
  assert.throws(() => m.add({ text: '첫 화면은 추천 칩 세 개', source: 1000000005 }), { code: 'MEMORY_DUP' });
  m.setEnabled(false);
  assert.throws(() => m.add({ text: '꺼졌을 때' }), { code: 'MEMORY_OFF' });
  assert.equal(m.block('첫 화면 추천 칩 어떻게 했지?'), '');
  m.setEnabled(true);
  assert.match(m.block('첫 화면 추천 칩 어떻게 했지?'), /추천 칩 세 개/);
});

test('관련 기억 고르기: 한글은 두 글자씩 겹침, 관련 없는 건 안 넣음, 결정이 메모보다 앞', t => {
  const m = createMemory({ file: tmp(t) });
  m.add({ text: '로고는 영문 HANJIP만 쓴다', kind: 'decision' });
  m.add({ text: '로고 색은 주황이 좋다는 의견' });
  m.add({ text: '저녁 회의는 19시' });
  const r = m.relevant('새 로고를 홈페이지에 넣을 때 영문으로?');
  assert.equal(r[0].text, '로고는 영문 HANJIP만 쓴다');
  assert.ok(!r.some(x => x.text.includes('19시')));
  assert.ok(tokens('추천칩을').has('추천'));
  assert.deepEqual(m.relevant('전혀 상관없는 날씨 이야기'), []);
});

test('기억 글자 수 상한: 넘기는 블록은 chars 안', t => {
  const m = createMemory({ file: tmp(t) });
  for (let i = 0; i < 20; i++) m.add({ text: `카운슬 결론 ${i}: ` + '한집 기억 실험 '.repeat(60), kind: 'council' });
  const r = m.relevant('한집 기억 실험 결론', { limit: 10, chars: 1500 });
  assert.ok(r.length >= 1 && r.reduce((n, x) => n + x.text.length, 0) <= 1500);
});
