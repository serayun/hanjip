'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLive } = require('../core/live');
const { KINDS, briefCommand, veil } = require('../core/workers/cli-agent');

test('지금 하는 일: 작업 번호별로 마지막 신호와 지나온 일을 들고, 같은 신호는 시간만 고침', () => {
  let t = 1000; const live = createLive({ now: () => t });
  assert.equal(live.get(7), null);
  assert.equal(live.set(7, { k: 'start' }), true);
  t = 2000; live.set(7, { k: 'cmd', d: '  python   run.py\n--seed 1 ' });
  t = 3000; live.set(7, { k: 'cmd', d: 'python run.py --seed 1' });
  const v = live.get(7);
  assert.equal(v.started, 1000); assert.equal(v.at, 3000);
  assert.deepEqual(v.steps, [{ k: 'start', d: '', at: 1000 }, { k: 'cmd', d: 'python run.py --seed 1', at: 3000 }]);
  assert.equal(live.set(7, { k: 'nope' }), false, '모르는 종류는 안 받음');
  assert.equal(live.set('7', { k: 'start' }), false);
  live.set(7, { k: 'think', d: 'x'.repeat(500) }); assert.equal(live.get(7).steps.at(-1).d.length, 80);
  live.set(7, { k: 'answer', d: 'y'.repeat(500) }); assert.equal(live.get(7).steps.at(-1).d.length, 240, '말·계획은 240자까지');
  for (let i = 0; i < 300; i++) live.set(7, { k: 'file', d: 'f' + i });
  assert.equal(live.get(7).steps.length, 200, '지나온 일은 200개까지');
  live.end(7); assert.equal(live.get(7).done, true, '끝난 일은 지우지 않고 표시만(작업 창에서 다시 봄)');
  t = 9000; live.set(7, { k: 'start' }); assert.equal(live.get(7).done, false); assert.equal(live.get(7).steps.length, 1, '같은 번호가 다시 돌면 새로');
  // 조각으로 오는 말은 한 줄로
  live.set(8, { k: 'answer', d: '안녕' }); t = 9500; live.set(8, { k: 'answer', d: '하세요' });
  assert.equal(live.get(8).steps.length, 1); assert.equal(live.get(8).steps[0].d, '안녕 하세요');
  for (let i = 1; i <= 60; i++) live.set(i, { k: 'start' });
  assert.equal(live.get(1), null, '오래된 작업부터 비움'); assert.ok(live.get(60));
});

test('Codex 사건을 신호로: 생각·명령·파일·답만, 모르는 사건은 넘김', () => {
  const f = KINDS.codex.live;
  assert.deepEqual(f({ type: 'turn.started' }), { k: 'start' });
  assert.deepEqual(f({ type: 'item.completed', item: { type: 'reasoning', text: '**Checking the queue**\n\nmore' } }), { k: 'think' }, '생각 요약 글은 안 내보냄');
  assert.deepEqual(f({ type: 'item.started', item: { type: 'command_execution', command: 'python run_h3.py' } }), { k: 'cmd', d: 'python' });
  assert.deepEqual(f({ type: 'item.completed', item: { type: 'web_search', query: 'my secret plan' } }), { k: 'web' }, '검색어는 안 내보냄');
  assert.equal(f({ type: 'item.completed', item: { type: 'command_execution', command: 'x' } }), null, '끝난 명령은 다시 알리지 않음');
  assert.deepEqual(f({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'a/b/report.md', kind: 'add' }] } }), { k: 'file', d: 'report.md' });
  assert.deepEqual(f({ type: 'item.completed', item: { type: 'agent_message', text: 'done' } }), { k: 'answer', d: 'done' });
  assert.equal(f({ type: 'item.started', item: { type: 'agent_message', text: '' } }), null, '말은 끝났을 때 한 번');
  const k = f({ type: 'item.completed', item: { type: 'agent_message', text: '키는 ' + 'sk-' + 'a'.repeat(30) + ' 이야' } });
  assert.ok(!k.d.includes('a'.repeat(30)), '긴 토큰은 가림');
  assert.deepEqual(f({ type: 'item.completed', item: { type: 'todo_list', items: [{ text: '읽기', completed: true }, { text: '고치기', completed: false }, { text: '시험', completed: false }] } }), { k: 'plan', d: '1/3 · 고치기' });
  assert.equal(f({ type: 'thread.started' }), null); assert.equal(f({ type: 'item.completed', item: { type: 'unknown' } }), null); assert.equal(f(null), null);
});

// 교차 검토: 명령 줄 원문·옵션 값이 화면으로 새지 않게 — 프로그램 이름과 첫 대상 이름만
test('명령 덧말: 옵션·값·환경 변수·따옴표 안 글은 버리고 이름 둘만. 긴 토큰과 열쇠 낱말 뒤 값은 가림', () => {
  assert.equal(briefCommand('python studio/local/run_h3.py --shot C2 --seed 20261124'), 'python');
  assert.equal(briefCommand('C:\\tools\\ffmpeg.exe -i in.mp4 out.mp4'), 'ffmpeg'); assert.equal(briefCommand('git status'), 'git status');
  assert.equal(briefCommand('curl --password DEMO_ONLY --token DEMO_ONLY https://example.com/x'), 'curl');
  assert.equal(briefCommand('bash -lc "API_KEY=DEMO_ONLY node tool.js --token DEMO_ONLY"'), 'node');
  assert.equal(briefCommand('powershell.exe -NoProfile -Command "Get-Content .\\notes.txt"'), 'get-content');
  assert.equal(briefCommand('TOKEN=DEMO_ONLY ./deploy.sh'), '', '목록에 없는 프로그램은 덧말 없음');
  assert.equal(briefCommand('git -c http.extraheader="Authorization: Bearer DEMO_ONLY" fetch'), 'git fetch');
  assert.equal(briefCommand('echo abcdefghijklmnopqrstuvwxyz0123456789'), 'echo');
  assert.equal(briefCommand('npm run test -- --grep x'), 'npm run'); assert.equal(briefCommand('login.exe admin Hunter2Pass'), '');
  assert.equal(briefCommand('git DEMO_ONLY'), 'git', '하위 명령도 허용 목록만'); assert.equal(briefCommand('python secret-name.py'), 'python', '파일 이름은 안 보임');
  for (const c of ['x --password DEMO_ONLY', 'x -p DEMO_ONLY', 'x PASSWORD=DEMO_ONLY', 'sh -c "x; y DEMO_ONLY"', 'mysql -uroot -pDEMO_ONLY']) assert.doesNotMatch(briefCommand(c), /DEMO_ONLY/, c);
  assert.equal(veil('Use the token: DEMO_ONLY for login'), 'Use the token: … for login');
  assert.equal(veil('password=DEMO_ONLY and api_key "DEMO_ONLY"').includes('DEMO_ONLY'), false);
  // 교차 검토: Bearer 뒤 짧은 값도 가림(24자 미만이라 일반 규칙에 안 걸리는 것)
  for (const s of ['curl -H "Authorization: Bearer DEMO_x1"', 'Authorization: bearer DEMO_x1', 'auth=Basic DEMO_x1;', 'Bearer DEMO_x1'])
    assert.equal(veil(s).includes('DEMO_x1'), false, s);
  assert.equal(briefCommand(''), ''); assert.equal(briefCommand(null), '');
  const think = KINDS.codex.live({ type: 'item.completed', item: { type: 'reasoning', text: 'Authorization: Bearer DEMO_ONLY' } });
  assert.deepEqual(think, { k: 'think' });
  assert.deepEqual(KINDS.codex.live({ type: 'item.started', item: { type: 'mcp_tool_call', tool: 'DEMO_ONLY' } }), { k: 'tool' });
});
