'use strict';
// 1.0 아이기스 리포트: 정상 0건 / 취소 / 오류 / AI 답 해석 실패를 내보낸 파일만 보고도 구분할 수 있어야 한다(가짜 점검 기록만 씀).
const test = require('node:test');
const assert = require('node:assert/strict');
const { toMarkdown, toSarif, state, VERSION } = require('../plugins/aegis/report');

const base = (over = {}) => ({ id: 'a'.repeat(16), target: { name: 'demo' }, depth: 'normal', status: 'done', step: 'done', startedAt: '2026-11-21T00:00:00.000Z', finishedAt: '2026-11-21T00:01:00.000Z',
  snapshot: { files: 3 }, findings: [], dropped: [], notes: [], cost: 0, hunter: { label: 'A' }, skeptic: { label: 'B' }, ...over });

test('정상 완료 0건: 완료 + "선택한 범위에서 발견 없음", SARIF 성공', () => {
  const s = base(); const md = toMarkdown(s, { lang: 'ko' }), sarif = toSarif(s);
  assert.equal(state(s).complete, true);
  assert.match(md, /상태: \*\*완료\*\*/); assert.match(md, /선택한 범위에서 발견된 문제가 없어요/); assert.match(md, /깊이: 보통/);
  assert.equal(sarif.runs[0].invocations[0].executionSuccessful, true); assert.equal(sarif.runs[0].invocations[0].toolExecutionNotifications, undefined);
  assert.equal(sarif.runs[0].tool.driver.version, VERSION); assert.equal(VERSION, require('../package.json').version);
});

test('취소·오류·해석 실패는 미완료 — "문제 없음"으로 읽히지 않음', () => {
  const cases = [
    [base({ status: 'cancelled', step: 'hunt', error: 'AEGIS_CANCELLED' }), /사람이 멈춤/, 'cancelled'],
    [base({ status: 'failed', step: 'hunt', error: 'PROVIDER_BUDGET' }), /오류 PROVIDER_BUDGET/, 'PROVIDER_BUDGET'],
    [base({ notes: [{ kind: 'hunter-unparsed', sample: 'raw-model-text' }] }), /AI의 답을 읽지 못함/, 'ai-answer-unreadable'],
  ];
  for (const [s, re, why] of cases) {
    const md = toMarkdown(s, { lang: 'ko' }), sarif = toSarif(s), inv = sarif.runs[0].invocations[0];
    assert.equal(state(s).complete, false);
    assert.match(md, /상태: \*\*미완료\*\*/); assert.match(md, re); assert.match(md, /'문제 없음'이라는 뜻이 아니에요/); assert.doesNotMatch(md, /발견된 문제가 없어요/);
    assert.equal(inv.executionSuccessful, false); assert.ok(inv.toolExecutionNotifications[0].message.text.includes(why));
    assert.equal(sarif.runs[0].properties.complete, false);
  }
  assert.match(toMarkdown(cases[0][0], { lang: 'ko' }), /마지막 단계: AI 찾기/);
  assert.match(toMarkdown(cases[1][0], { lang: 'en' }), /Status: \*\*Incomplete\*\* — error PROVIDER_BUDGET · last step: AI hunt/);
  assert.ok(!toMarkdown(cases[2][0], { lang: 'ko' }).includes('raw-model-text'), '못 읽은 답 내용은 리포트에 안 넣음');
});

test('빠른 점검(AI 없음)은 그렇게 적고, 반증 실패 수·일찍 마무리도 머리말에', () => {
  const q = toMarkdown(base({ depth: 'quick', hunter: null, skeptic: null }), { lang: 'ko' });
  assert.match(q, /깊이: 빠르게 — AI 없이/); assert.match(q, /AI 없이 한 빠른 검사/); assert.match(q, /상태: \*\*완료\*\*/);
  assert.equal(toSarif(base({ depth: 'quick' })).runs[0].properties.aiUsed, false);
  const n = toMarkdown(base({ notes: [{ kind: 'review-failed', id: 'x' }, { kind: 'review-failed', id: 'y' }, { kind: 'hunter-wrapped-early' }] }), { lang: 'ko' });
  assert.match(n, /반증을 못 받은 항목 2건/); assert.match(n, /일찍 마무리/); assert.match(n, /상태: \*\*완료\*\*/);
});
