'use strict';
// Exercise the actual app.js council adapter with local rooms, without starting
// a server or a paid worker. Keep this separate from the full app smoke test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const vm = require('node:vm');
const { createCouncil } = require('../core/council');
const { createLocalChannel } = require('../channels/local');

test('app council adapter preserves explicit recipients through all three stages', async t => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const wiring = source.match(/const council = (createCouncil\(\{[\s\S]*?\}\));/);
  assert.ok(wiring, 'app council constructor must be exercised');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-wiring-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const names = ['Alpha', 'Beta', 'Other'], called = [], explicit = [];
  const rooms = createLocalChannel({ dir, owner: 'Owner', workers: () => names,
    workRoot: path.join(dir, 'work'), onCall: name => called.push(name) });
  const room = rooms.create({ kind: 'chat', name: 'Test' });
  const c = vm.runInNewContext(wiring[1], {
    createCouncil: options => createCouncil({ ...options,
      setTimer: () => null, clearTimer: () => {} }),
    rooms: { ...rooms, say: (id, text, opts) => {
      explicit.push(opts?.call ? Array.from(opts.call) : null);
      return rooms.say(id, text, opts);
    } }, memory: null, names, log: () => {}, cfg: {},
  });
  // Synthetic values only; no provider or worker process is started.
  assert.throws(() => c.start({ roomId: room.id, question: 'sk-ant-' + 'x'.repeat(30),
    members: ['Alpha', 'Beta'] }), { code: 'SECRET' });
  assert.equal(rooms.feed(room.id).length, 0);
  assert.equal(called.length, 0);
  c.start({ roomId: room.id, question: 'Ask @Other?', members: ['Alpha', 'Beta'], chair: 'Alpha' });
  for (let stage = 0; stage < 2; stage++) {
    const id = rooms.feed(room.id).at(-1).id;
    for (const from of ['Alpha', 'Beta']) c.onReply({ roomId: room.id,
      from, replyTo: id, text: 'Consider @Other as well' });
  }
  assert.deepEqual(explicit, [['Alpha', 'Beta'], ['Alpha', 'Beta'], ['Alpha']]);
  assert.deepEqual(called, ['Alpha', 'Beta', 'Alpha', 'Beta', 'Alpha']);
  c.onReply({ roomId: room.id, from: 'Alpha', replyTo: rooms.feed(room.id).at(-1).id, text: 'Done' });
  assert.equal(c.status(room.id), null);
});
