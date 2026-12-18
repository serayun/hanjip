'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createQueue, transitions } = require('../core/queue');
const owner = { id: 'owner', name: 'Owner', role: 'owner' }, bot = { id: 'bot', name: 'Bot', role: 'bot' };
const other = { id: 'other', name: 'Other', role: 'bot' }, guest = { id: 'guest', name: 'Guest', role: 'guest' };
const members = [owner, bot, other, guest];
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return { dir, queue: createQueue(dir, () => members, { now: () => 1000 }) };
}
const add = queue => queue.add(bot, { title: 'Synthetic job', assignee: bot.name, folder: 'synthetic-work' });
const update = (queue, row, status, extra = {}) => queue.update(row.status === 'review' ? owner : bot, { id: row.id, status, expected_updated: row.updated, ...extra });
test('every permitted transition and forbidden transition', t => {
  for (const from of Object.keys(transitions)) for (const to of Object.keys(transitions)) {
    const { queue } = fixture(t); let row = add(queue);
    if (from !== 'waiting') row = update(queue, row, 'running');
    if (['paused', 'cancelled', 'completed', 'review'].includes(from)) row = update(queue, row, from, { report: 'synthetic/report.md' });
    if (transitions[from].includes(to)) assert.equal(update(queue, row, to, { report: 'synthetic/report.md' }).status, to);
    else assert.throws(() => update(queue, row, to), { code: 'BAD_INPUT' });
  }
});
test('owner/assignee only, active member identity, guests excluded', t => {
  const { queue } = fixture(t); const row = add(queue);
  for (const member of [guest, { id: 'unknown', role: 'owner' }]) assert.throws(() => queue.list(member), { code: 'FORBIDDEN' });
  for (const status of ['running', 'paused', 'cancelled', 'completed']) assert.throws(() => queue.update(other, { id: row.id, status, expected_updated: row.updated }), { code: 'FORBIDDEN' });
  assert.throws(() => queue.add(other, { title: 'x', assignee: bot.name, folder: 'x' }), { code: 'FORBIDDEN' });
  assert.equal(queue.update(owner, { id: row.id, status: 'cancelled', expected_updated: row.updated }).status, 'cancelled');
  assert.throws(() => queue.list({ ...guest, role: 'owner' }), { code: 'FORBIDDEN' });
});
test('restart, copies, stale edits and required completion evidence', t => {
  const { queue, dir } = fixture(t); let row = add(queue);
  row = update(queue, row, 'running');
  assert.throws(() => update(queue, row, 'completed'), { code: 'BAD_INPUT' });
  assert.throws(() => queue.update(bot, { id: row.id, status: 'paused' }), { code: 'BAD_INPUT' });
  const old = row; row = update(queue, row, 'paused');
  assert.throws(() => update(queue, old, 'cancelled'), { code: 'BAD_INPUT' });
  const reopened = createQueue(dir, () => members); assert.deepEqual(reopened.list(bot), queue.list(bot));
  reopened.list(bot)[0].status = 'completed'; assert.equal(reopened.list(bot)[0].status, 'paused');
  assert.deepEqual(fs.readdirSync(dir), ['queue.json']);
});
test('bad input is rejected', t => {
  const { queue, dir } = fixture(t);
  for (const args of [{}, { title: 'x', assignee: guest.name, folder: 'x' }, { title: 'x', assignee: bot.name, folder: '\0' }]) assert.throws(() => queue.add(owner, args));

});
test('corrupt storage is preserved without replacing backups; empty queue stays usable', t => {
  const { dir } = fixture(t), file = path.join(dir, 'queue.json'), warnings = [];
  fs.writeFileSync(file + '.broken-1000', 'older-backup');
  for (const broken of ['{unfinished', '{"not":"a list"}']) {
    fs.writeFileSync(file, broken);
    const queue = createQueue(dir, () => members, { now: () => 1000, warn: text => warnings.push(text) });
    assert.equal(queue.recovered, true); assert.deepEqual(queue.list(bot), []);
    assert.ok(fs.readdirSync(dir).filter(p => p.startsWith('queue.json.broken-')).some(p => fs.readFileSync(path.join(dir, p), 'utf8') === broken));
    assert.equal(fs.readFileSync(file + '.broken-1000', 'utf8'), 'older-backup');
    add(queue); assert.equal(createQueue(dir, () => members).list(bot).length, 1);
  }
  assert.equal(warnings.length, 2); assert.ok(warnings.every(w => w.includes('empty queue')));
  assert.equal(fs.readdirSync(dir).filter(p => p.startsWith('queue.json.broken-')).length, 3);
});
