'use strict';
const test = require('node:test'), assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createDayCount } = require('../core/day-count');

test('하루 횟수: 상한까지만, 다시 켜도 그날은 이어 세고, 날이 바뀌면 0부터', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-day-')), file = path.join(dir, 'data', 'c.json');
  let day = '2026-12-12T03:00:00Z';
  const mk = () => createDayCount({ file, now: () => new Date(day), limit: () => 1 });
  const a = mk();
  assert.equal(a.charge('리나'), true); assert.equal(a.charge('리나'), false);
  assert.equal(a.charge('지니'), true, '멤버마다 따로');
  const b = mk();                                   // 같은 날 다시 켬
  assert.equal(b.charge('리나'), false, '다시 켜도 그날 상한은 그대로'); assert.equal(b.used('리나'), 1);
  day = '2026-12-13T03:00:00Z';
  assert.equal(mk().charge('리나'), true, '다음 날은 0부터');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('하루 횟수: 저장이 안 되면 허용하지 않음, 기존 기록이 깨졌거나 못 읽으면 원본을 두고 막음(교차 검토)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-day-')), file = path.join(dir, 'c.json');
  const noWrite = { ...fs, writeFileSync() { throw new Error('disk'); } };
  assert.equal(createDayCount({ file, io: noWrite, limit: () => 5 }).charge('리나'), false);
  for (const bad of ['{broken', '[]', '{"d":1,"n":{}}', '{"d":"2026-12-12","n":[]}', '{"d":"어제","n":{}}', '{"d":"2026-12-12","n":{"리나":"많이"}}', '{"d":"2026-12-12","n":{"리나":-3}}', '{"d":"2026-12-12","n":{"지니":1.5}}', '{"d":"2026-12-12","n":{"리나":null}}']) {
    fs.writeFileSync(file, bad);
    assert.equal(createDayCount({ file, limit: () => 5 }).charge('리나'), false, bad);
    assert.equal(fs.readFileSync(file, 'utf8'), bad, '원본 보존');
  }
  const noRead = { ...fs, readFileSync() { const e = new Error('perm'); e.code = 'EACCES'; throw e; } };
  assert.equal(createDayCount({ file, io: noRead, limit: () => 5 }).charge('리나'), false, '읽기 오류도 막음');
  fs.rmSync(file);
  assert.equal(createDayCount({ file, limit: () => 5 }).charge('리나'), true, '처음부터 없을 때만 0부터');
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
