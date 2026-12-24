'use strict';
// 1.9 @한가한식구
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractMentions, setIdlePicker } = require('../hall/mentions');
const { mentions } = require('../channels/seratalk');

test('@한가한식구·@idle은 고르는 함수가 정한 멤버 하나, 없으면 아무도', () => {
  const ms = [{ name: '방장', role: 'owner' }, { name: '디아', role: 'bot' }, { name: '세라', role: 'bot' }];
  setIdlePicker(null);
  assert.deepEqual(extractMentions('@한가한식구 이거 해 줘', ms), []);
  setIdlePicker(c => c.includes('세라') ? '세라' : null);
  assert.deepEqual(extractMentions('@한가한식구 이거 해 줘', ms), ['세라']);
  assert.deepEqual(extractMentions('@세라 @idle 둘이', ms), ['세라']);   // 이미 부른 멤버는 다시 안 고름 → 남은 후보 없음
  setIdlePicker(() => '방장');   // 방장은 고를 수 없음
  assert.deepEqual(extractMentions('@idle', ms), []);
  setIdlePicker(c => c[0]);
  assert.deepEqual(mentions('@한가한식구 봐 줘', ['디아', '세라']), ['디아']);
  assert.deepEqual(mentions('@디아 그리고 @한가한식구', ['디아', '세라']), ['디아', '세라']);
  assert.deepEqual(mentions('@디아만', ['디아', '세라']), []);
  setIdlePicker(null);
});

test('가족방 저장 글의 @all도 @모두처럼 모두(12-20 #6638)', () => {
  const ms = [{ name: '방장', role: 'owner' }, { name: '디아', role: 'bot' }, { name: '세라', role: 'bot' }];
  assert.deepEqual(extractMentions('@all 출근', ms).sort(), ['디아', '세라', '방장'].sort());
  assert.deepEqual(extractMentions('@allison 안녕', ms), []);
});
