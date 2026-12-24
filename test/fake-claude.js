'use strict';
// 시험용 가짜 Claude Code CLI. 받은 인자를 args.json에 남기고, 표준 입력(프롬프트)에 따라 행동한다.
const fs = require('node:fs');
let input = '';
process.stdin.on('data', c => { input += c; });
process.stdin.on('end', () => {
  fs.writeFileSync('args.json', JSON.stringify(process.argv.slice(2)));
  // 한집이 새 세션 앞에 붙인 지난 대화(12-12)는 남겨 두고 떼어 낸 뒤 원래 글로 행동한다
  if (input.startsWith('## 지난 대화')) { const cut = input.indexOf('\n---\n'); fs.writeFileSync('handoff.txt', input.slice(0, cut)); input = input.slice(cut + 5); }
  if (/잠깐 멈춰/.test(input)) return setTimeout(() => {}, 60000); // 오래 걸리는 일
  if (/쪼개서/.test(input)) {   // #106: 한글 한 글자의 바이트가 두 조각으로 나뉘어 도착
    const b = Buffer.from(JSON.stringify({ type: 'result', is_error: false, result: '가나다라마바사' }) + '\n'), at = b.indexOf(Buffer.from('다')) + 1;
    process.stdout.write(b.subarray(0, at)); return void setTimeout(() => process.stdout.write(b.subarray(at)), 250);
  }
  if (/이상한 출력/.test(input)) { process.stdout.write('not json'); return; }
  const line = o => process.stdout.write(JSON.stringify(o) + '\n');
  if (/빈결과/.test(input)) {   // 교차 검토: 답이 비어도 생각·도구 출력이 새지 않게
    line({ type: 'system', subtype: 'init', session_id: 's' });
    line({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '숨은생각' }] } });
    line({ type: 'result', is_error: false, result: '', num_turns: 1 });
    return;
  }
  if (/긴출력/.test(input)) {   // 교차 검토: 도구 출력이 1MiB를 넘어도 뒤의 답을 읽음
    line({ type: 'system', subtype: 'init', session_id: 's' });
    const big = 'x'.repeat(200000);
    for (let i = 0; i < 8; i++) line({ type: 'user', message: { content: [{ type: 'tool_result', content: big }] } });
    line({ type: 'assistant', message: { content: [{ type: 'text', text: '긴 일 끝' }] } });
    process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: '긴 일 끝', num_turns: 9 }));   // 마지막 줄은 줄바꿈 없이
    return;
  }
  // 대화 이어 가기 시험: --resume 이 있으면 그 번호를 기억했다고 답하고, '잊어'면 이어 붙이기 실패 흉내
  if (/대화/.test(input)) {
    const i = process.argv.indexOf('--resume');
    if (i > 0 && /잊어/.test(input)) { process.stderr.write('No conversation found'); process.exitCode = 1; return; }
    process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: i > 0 ? '이어서: ' + process.argv[i + 1] : '처음 대화', session_id: 'sess-' + (i > 0 ? 'next' : 'first0') }));
    return;
  }
  // 집 장부 시험(3단계): 방장 글의 "장부시험: …" 뒤를 그대로 [장부] 줄로 + 말을 바꾼 줄 하나(이건 장부에 들어가면 안 됨)
  if (/장부시험: /.test(input)) {
    const q = (input.match(/장부시험: ([^\n]+)/) || [])[1] || '';
    process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: `알았어\n[장부] 한집 | "${q.trim()}"\n[장부] 한집 | "방장이 대충 그렇게 정한 것 같아"` }));
    return;
  }
  if (/로그인 안 됨/.test(input)) { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' })); process.exitCode = 1; return; }
  if (/인터넷 끊김/.test(input)) { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: 'API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)' })); process.exitCode = 1; return; }
  if (/괄호 실패/.test(input)) { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: '(중간) 못 했어' })); process.exitCode = 1; return; }
  if (/실패/.test(input)) { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: '못 했어' })); process.exitCode = 1; return; }
  fs.writeFileSync('hello.txt', '안녕 윤아');
  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'hello.txt 만들었어', total_cost_usd: 0.01, num_turns: 2 }));
});
