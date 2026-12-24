'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { localDir } = require('../core/localdir');

test('데이터 폴더: HANJIP_LOCAL > 앱 폴더의 기존 .local > 새 설치는 앱 폴더 밖 HanjipData', () => {
  const root = path.join('/x', 'app'), home = path.join('/h', 'me');
  assert.equal(localDir(root, { env: { HANJIP_LOCAL: '/data' }, exists: () => true }), '/data');
  assert.equal(localDir(root, { env: { HOME: home }, exists: p => p === path.join(root, '.local') }), path.join(root, '.local'));
  assert.equal(localDir(root, { env: { HOME: home }, exists: () => false }), path.join(home, 'HanjipData'));
  assert.equal(localDir(root, { env: { USERPROFILE: 'C:\\Users\\a', HOME: home }, exists: () => false }), path.join('C:\\Users\\a', 'HanjipData'));
});

// 12-21 새 계정 시험: 한 PC 두 윈도 계정 — 데이터 폴더가 다르면 이름표가 다르고, 경로 자체는 이름표에 안 보인다
test('homeId: 같은 폴더는 같고 다른 계정 폴더는 다르며 경로를 드러내지 않는다', () => {
  const { homeId } = require('../core/localdir');
  const a = path.join('C:', 'Users', 'yoon', 'HanjipData'), b = path.join('C:', 'Users', 'test', 'HanjipData');
  assert.equal(homeId(a), homeId(a));
  assert.equal(homeId(a), homeId(a.toUpperCase()), '윈도 경로는 대소문자 무시');
  assert.notEqual(homeId(a), homeId(b));
  assert.match(homeId(a), /^[0-9a-f]{16}$/);
  assert.doesNotMatch(homeId(a), /yoon/);
});
