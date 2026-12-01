'use strict';
// 시험용 가짜 agy 대기형(stream-json). 방장 PC 시험 3차(11-13)에서 본 모양 그대로 흉내. 그 밖의 인자는 fake-cli.js로.
const fs = require('node:fs');
const argv = process.argv.slice(2);
if (!argv.includes('--input-format')) { require('./fake-cli.js'); return; }
fs.appendFileSync('stream-starts.txt', JSON.stringify(argv) + '\n');
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
const conv = argv.includes('--conversation') ? argv[argv.indexOf('--conversation') + 1] : 'conv-abc123';
out({ event: 'init', conversation_id: conv, init: { cwd: process.cwd(), permission_mode: 'request-review' } });
let buf = '', turns = 0;
process.stdin.on('data', c => {
  buf += c; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    const m = JSON.parse(line); const text = m.message.content;
    if (m.event !== 'user' || m.message.role !== 'user') process.exit(3);
    if (/끊겨/.test(text)) process.exit(1);
    turns++;
    out({ event: 'step_update', step_update: { text_delta: '…' } });
    if (/실패/.test(text)) out({ event: 'result', result: { status: 'ERROR', error: 'x' } });
    else out({ event: 'result', result: { status: 'SUCCESS', response: `${turns}번째: ${text.split('\n').pop()}`, usage: { total_tokens: 10 * turns } } });
  }
});
