'use strict';
// 시험용 가짜 Claude Code 대기형(-p --input-format stream-json --output-format stream-json --verbose).
const fs = require('node:fs');
const argv = process.argv.slice(2);
if (!argv.includes('--input-format')) { require('./fake-claude.js'); return; }
fs.appendFileSync('stream-starts.txt', JSON.stringify(argv) + '\n');
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
const sid = argv.includes('--resume') ? argv[argv.indexOf('--resume') + 1] : 'sess-claude-1';
out({ type: 'system', subtype: 'init', session_id: sid });
let buf = '', turns = 0;
process.stdin.on('data', c => {
  buf += c; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.type !== 'user' || m.message.content[0].type !== 'text') process.exit(3);
    const text = m.message.content[0].text; turns++;
    out({ type: 'assistant', message: { content: [{ type: 'text', text: '…' }] }, session_id: sid });
    out({ type: 'result', subtype: 'success', is_error: false, result: `${turns}번째: ${text.split('\n').pop()}`, session_id: sid, total_cost_usd: 0.01 });
  }
});
