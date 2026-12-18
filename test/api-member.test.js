'use strict';
// 0.37.2 API 멤버 더하기: 설정 → API 키에 키를 넣은 공급자로 프로그램 설치 없이 멤버를 더한다.
// 키가 없거나·모르는 공급자·이상한 모델 이름·가족 이름이면 거절하고 명단도 그대로.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { startHanjip } = require('../app');
const { createSettings } = require('../settings');

test('API 멤버: 키 있는 공급자만, 명단에 열쇠 생기고 일꾼은 kind api로', t => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hanjip-apim-')));
  const local = path.join(dir, 'local');
  const saved = process.env.USERPROFILE; process.env.USERPROFILE = dir;
  t.after(() => { if (saved === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = saved; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  startHanjip({ local, listen: false, log: () => {} }).stop();
  const have = new Set(['anthropic']);
  const keyStore = { has: n => have.has(n), setValue: () => {}, remove: () => false, read: () => 'x' };
  const st = createSettings({ local, root: path.join(__dirname, '..'), findCli: () => null, keyStore });
  const count = () => JSON.parse(fs.readFileSync(path.join(local, 'hall', 'members.json'), 'utf8')).members.length;
  const n0 = count();

  assert.throws(() => st.addMember({ name: '오픈', kind: 'api', provider: 'openai', model: 'gpt-x' }), { code: 'MEMBER_NO_KEY' }, '키 없는 공급자');
  assert.throws(() => st.addMember({ name: '모름', kind: 'api', provider: 'nope', model: 'm' }), { code: 'CONFIG_PROVIDER' });
  assert.throws(() => st.addMember({ name: '클로드', kind: 'api', provider: 'anthropic', model: 'bad model!' }), { code: 'CONFIG_MODEL' });
  assert.equal(count(), n0, '거절되면 명단 그대로');

  const r = st.addMember({ name: '클로드', kind: 'api', provider: 'anthropic', model: 'claude-haiku-5-5' });
  assert.equal(r.workers.클로드.kind, 'api'); assert.equal(r.workers.클로드.provider, 'anthropic'); assert.equal(r.workers.클로드.model, 'claude-haiku-5-5');
  assert.ok(!JSON.stringify(r).match(/[a-f0-9]{64}/), '돌려주는 값에 열쇠 없음');
  assert.equal(count(), n0 + 1);
  assert.throws(() => st.addMember({ name: '클로드', kind: 'api', provider: 'anthropic', model: 'claude-haiku-5-5' }), { code: 'MEMBER_EXISTS' });
  assert.throws(() => st.addMember({ name: '이상', kind: 'shell' }), { code: 'MEMBER_KIND' });
});
