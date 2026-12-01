'use strict';
// 설정 옮기기(1.6): 비밀·경로는 안 나가고, 없는 멤버는 건너뜀
const test = require('node:test');
const assert = require('node:assert/strict');
const { exportSettings, importSettings } = require('../core/transfer');

function fakes() {
  let st = { dailyJobs: 20, autopilotPerDay: 40, jobMinutes: 15, maxParallel: 2, workRoot: 'C:\\Users\\x\\HanjipWork',
    workers: { Claude: { kind: 'claude-code', exe: 'C:\\x\\claude.exe', tone: '짧게', keepChat: 5, folders: [{ path: 'D:\\secret', write: true }] } } };
  let pf = { theme: 'dark', fontSize: 16, lang: 'ko', notify: true, sound: false, colors: { Claude: '#112233' }, packs: { board: true }, updateChannel: 'stable' };
  let rl = { ask: ['배포'], allow: [] };
  const saved = [];
  return { saved,
    settings: { get: () => JSON.parse(JSON.stringify(st)), save: p => { saved.push(p); st = { ...st, ...p }; return st; } },
    prefs: { get: () => ({ ...pf }), save: p => { pf = { ...pf, ...p }; return pf; }, rules: () => ({ locked: ['돈'], ...rl }), saveRules: r => { rl = r; return rl; } } };
}

test('내보내기: 열쇠·경로·폴더는 안 들어감', () => {
  const f = fakes();
  const out = exportSettings({ ...f, version: '1.6.0' });
  const txt = JSON.stringify(out);
  assert.equal(out.format, 'hanjip-settings');
  assert.ok(!/HanjipWork|claude\.exe|secret|D:\\\\/.test(txt));
  assert.deepEqual(out.workers, { Claude: { tone: '짧게', keepChat: 5 } });
  assert.equal(out.limits.dailyJobs, 20);
  assert.deepEqual(out.rules, { ask: ['배포'], allow: [] });
});

test('가져오기: 있는 멤버만 입히고 경로는 이 PC 것 그대로', () => {
  const f = fakes();
  const data = { format: 'hanjip-settings', v: 1, prefs: { theme: 'light', updateChannel: 'beta' }, rules: { ask: ['공개'], allow: ['읽기'] },
    limits: { dailyJobs: 30, nope: 1 }, workers: { Claude: { tone: '다정하게', level: 'careful' }, Ghost: { tone: 'x' } } };
  const r = importSettings(data, f);
  assert.deepEqual(r.skipped, ['Ghost']);
  assert.equal(f.prefs.get().theme, 'light');
  assert.equal(f.prefs.get().updateChannel, 'beta');
  const p = f.saved[0];
  assert.equal(p.dailyJobs, 30); assert.equal(p.nope, undefined);
  assert.equal(p.workers.Claude.tone, '다정하게');
  assert.equal(p.workers.Claude.exe, 'C:\\x\\claude.exe');
  assert.deepEqual(p.workers.Claude.folders, [{ path: 'D:\\secret', write: true }]);
  assert.equal(p.workers.Ghost, undefined);
});

test('가져오기: 한집 파일이 아니면 거절', () => {
  assert.throws(() => importSettings({ hello: 1 }, fakes()), { code: 'IMPORT_FORMAT' });
  assert.throws(() => importSettings(null, fakes()), { code: 'IMPORT_FORMAT' });
});
