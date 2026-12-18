'use strict';
// 결정 관문(1.8)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createGates } = require('../core/gates');
const { createTools } = require('../hall/tools');

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-gate-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return path.join(d, 'gates.json'); };

test('올리고·정하고·판이 다르면 거절·다시 켜도 남음', t => {
  const file = tmp(t);
  const g = createGates({ file });
  const a = g.open({ by: '세라', question: 'A안과 B안 중?', options: ['A', 'B'] });
  assert.equal(a.id, 1); assert.match(a.ver, /^[0-9a-f]{12}$/);
  assert.throws(() => g.decide(1, { choice: 'C' }), { code: 'GATE_OPTIONS' });
  assert.throws(() => g.decide(1, { choice: 'A', ver: 'ffffffffffff' }), { code: 'GATE_CHANGED' });
  const d = g.decide(1, { choice: 'A', ver: a.ver, note: '빨리' });
  assert.equal(d.decided.choice, 'A'); assert.equal(d.decided.ver, a.ver);
  assert.throws(() => g.decide(1, { choice: 'B' }), { code: 'GATE_DONE' });
  assert.equal(createGates({ file }).list().length, 0);
  assert.equal(createGates({ file }).list({ all: true })[0].decided.note, '빨리');
});

test('선택지 검사', t => {
  const g = createGates({ file: tmp(t) });
  assert.throws(() => g.open({ by: 'x', question: 'q', options: ['하나'] }), { code: 'GATE_OPTIONS' });
  assert.throws(() => g.open({ by: 'x', question: 'q', options: ['a', 'a'] }), { code: 'GATE_OPTIONS' });
  assert.throws(() => g.open({ by: 'x', question: '', options: ['a', 'b'] }), { code: 'GATE_TEXT' });
});

test('MCP 도구 ask_owner_decision: 올리면 번호·판을 알려 줌, 비밀은 거절', async t => {
  const decisions = createGates({ file: tmp(t) });
  const store = { state: { tasks: [] }, touch() {} };
  const tools = createTools(store, () => [], { decisions });
  const out = await tools.call({ name: '세라', role: 'bot' }, 'ask_owner_decision', { question: '이름?', options: ['한집', '한채'] });
  assert.match(out, /결정 관문 #1 올림/);
  assert.equal(decisions.list()[0].by, '세라');
  await assert.rejects(tools.call({ name: '세라', role: 'bot' }, 'ask_owner_decision', { question: 'key sk-' + 'a'.repeat(40), options: ['a', 'b'] }));
  assert.ok(tools.TOOLS.some(x => x.name === 'ask_owner_decision'));
});
