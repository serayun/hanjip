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
