'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createJobView } = require('../core/jobview');


// Defense Factory 11-16: 연결된 프로젝트는 실제로 올라갈 커밋의 차이를 보여 줌(진짜 .git에서 증거 SHA를 찾다 실패하던 것)
test('연결된 프로젝트: 검토 diff는 올라갈 커밋(부모와 차이)', t => {
  const { execFileSync } = require('node:child_process');
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jvl-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, encoding: 'utf8' }).trim();
  g('init', '-q'); fs.writeFileSync(path.join(d, 'a.txt'), 'one\n'); g('add', '.'); g('commit', '-qm', 'base');
  fs.writeFileSync(path.join(d, 'a.txt'), 'two\n'); g('commit', '-qam', 'job');
  const sha = g('rev-parse', 'HEAD');
  const jv = createJobView({ reportDir: d, gitDirFor: () => true, commitFor: () => ({ sha, folder: d }) });
  const r = jv.diff({ id: 1, folder: d });
  assert.equal(r.available, true); assert.equal(r.commit, true); assert.match(r.text, /\+two/);
});
