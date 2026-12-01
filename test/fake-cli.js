'use strict';
// 시험용 가짜 Codex / Gemini CLI. 인자로 어느 쪽인지 알아보고 그 출력 모양을 흉내 낸다.
const fs = require('node:fs');
const argv = process.argv.slice(2);
let input = '';
process.stdin.on('data', c => { input += c; });
process.stdin.on('end', () => {
  fs.writeFileSync('args.json', JSON.stringify(argv));
  if (/잠깐 멈춰/.test(input)) return setTimeout(() => {}, 60000);
  const bad = /실패/.test(input);
  if (/한도초과/.test(input)) { process.stderr.write('Error: 429 RESOURCE_EXHAUSTED quota exceeded\n'); process.exitCode = 1; return; }
  if (/빈손/.test(input)) { process.exitCode = 1; return; }
  if (/여러줄/.test(input) && !argv.includes('stream-json')) {   // 교차 검토: Gemini json 모드는 여러 줄 한 객체(warnings 배열 포함)
    process.stdout.write(JSON.stringify({ session_id: 's', response: '여러 줄 답', stats: {}, warnings: ['"조각 문자열"', 'w2'] }, null, 2));
    return;
  }
  if (argv.includes('--mode')) { // Antigravity(agy): 요청은 파일로, 표준 입력은 비어 있어야
    const req = fs.readFileSync('HANJIP_REQUEST.md', 'utf8');
    fs.writeFileSync('agy-seen.json', JSON.stringify({ stdin: input, adc: process.env.AGY_ADC_AUTH || '', gcp: process.env.GOOGLE_CLOUD_PROJECT || '',
      sdk: process.env.CLOUDSDK_CONFIG || '' }));
    if (/실패/.test(req)) { process.stdout.write(JSON.stringify({ status: 'ERROR', error: 'x' })); process.exitCode = 1; return; }
    fs.writeFileSync('hello.txt', '안녕 윤아');
    process.stdout.write(JSON.stringify({ conversation_id: 'c', status: 'SUCCESS', response: 'hello.txt 만들었어', usage: { total_tokens: 321 } }));
    return;
  }
  if (argv.includes('exec')) { // Codex
    if (!bad) fs.writeFileSync('hello.txt', '안녕 윤아');
    const ev = [{ type: 'thread.started', thread_id: 't' }, { type: 'turn.started' },
      bad ? { type: 'turn.failed', error: { message: 'x' } } : { type: 'item.completed', item: { id: 'i', type: 'agent_message', text: 'hello.txt 만들었어(jsonl)' } },
      { type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 20 } }];
    process.stdout.write(ev.map(e => JSON.stringify(e)).join('\n') + '\n');
    const o = argv[argv.indexOf('-o') + 1];
    if (!bad && !/마지막 없음/.test(input)) fs.writeFileSync(o, 'hello.txt 만들었어\n');
    if (bad) process.exitCode = 1;
    return;
  }
  // Gemini
  const policy = argv[argv.indexOf('--admin-policy') + 1];
  fs.writeFileSync('policy-seen.txt', fs.existsSync(policy) ? 'yes' : 'no');
  fs.writeFileSync('trust-seen.txt', String(process.env.GEMINI_CLI_TRUST_WORKSPACE));
  if (bad) process.stderr.write('Error: folder not trusted\n    at x (y.js:1)\nkey AIzaSy' + 'Z'.repeat(35) + '\n');
  if (bad) { process.stdout.write(JSON.stringify({ error: { type: 'Error', message: 'x', code: 1 } })); process.exitCode = 1; return; }
  fs.writeFileSync('hello.txt', '안녕 윤아');
  process.stdout.write(JSON.stringify({ response: 'hello.txt 만들었어', stats: { models: {} } }));
});
