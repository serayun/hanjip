'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { fixJosa } = require('../shared/josa');
test('조사: 방장 기본 이름 "나"도, 받침 있는 이름도, 영어 이름도 자연스럽게', () => {
  assert.equal(fixJosa('👉 나이 할 일', '나'), '👉 내가 할 일'); assert.equal(fixJosa('나을 거치지 말고 나은 나과', '나'), '나를 거치지 말고 나는 나와');
  assert.equal(fixJosa('방장이 정한, 방장을 위해', '방장'), '방장이 정한, 방장을 위해'); assert.equal(fixJosa('제이미이 할 일 · 제이미을', '제이미'), '제이미가 할 일 · 제이미를'); assert.equal(fixJosa('Alex이 할 일', 'Alex'), 'Alex이(가) 할 일');
  assert.equal(fixJosa('하나는 두나이 나이', '나'), '하나는 두나이 내가', '다른 낱말 속은 안 건드림'); assert.equal(fixJosa('나이(가) 직접', '나'), '내가 직접'); assert.equal(fixJosa('방장이라고', '방장'), '방장이라고');
});
test('안내문에 "나이 할 일"이 남지 않는다', () => {
  const { guideFor } = require('../core/workers/cli-agent'); if (!guideFor) return;
  const g = guideFor('클로드', 'Claude', '말은 짧게', '', false, [], [], false, '나', false, 'claude-code', '', true); assert.match(g, /👉 내가 할 일/); assert.doesNotMatch(g, /(?<![가-힣])나(이|을|은|과)(?![가-힣])/);
});
