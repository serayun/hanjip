'use strict';
// 결정 장부 v2(12-17, 설계 제이미 · 시험 T1~T7을 우리 식으로): 원본은 장부 Markdown 하나, 1단계 압축 전후 다시 넣기, 2단계 접은 결정 기록·막기
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const G = require('../core/ledger-guard');
const { main: hook } = require('../pc/ledger-hook.cjs');

const LEDGER = `# 디아 메모
아무 메모(장부 아님)
<!-- 장부 시작 -->
## 지금 결정
### 영상
- 11-29 영상 주 도구는 Flow (방장 "주 도구는 Flow") [막기: runway]
- 12-16 X 계정은 그대로, 소개·고정 글은 영어
### 바뀐 결정 (다시 꺼내지 않기)
- 미스터리 채널 → 11-30 바뀜, 안 함 (by 방장) [막기: channels/mystery]
<!-- 장부 끝 -->
## 열린 고리
- 12-17 하던 일: runway 비교표 초안 (결정 아님)
`;
function setup(t, text = LEDGER) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-lg-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const file = path.join(d, 'MEMORY.md'); fs.writeFileSync(file, text);
  const logFile = path.join(d, 'guard.jsonl');
  const env = mode => ({ HANJIP_LEDGER_FILE: file, HANJIP_LEDGER_LOG: logFile, HANJIP_LEDGER_MODE: mode });
  const run = (ev, input, mode = 'log') => { let out = ''; hook(ev, input, env(mode), s => { out += s; }); return out; };
  const logs = () => { try { return fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
  return { d, file, run, logs };
}

test('원본 하나: 시작·끝 표시 사이만 결정 — 열린 고리·메모는 결정이 아님, 바뀐 결정 칸은 reversed', () => {
  const list = G.parse(LEDGER);
  assert.equal(list.length, 3);
  assert.deepEqual(list.map(d => d.status), ['active', 'active', 'reversed']);
  assert.deepEqual(list[0].deny, ['runway']); assert.deepEqual(list[2].deny, ['channels/mystery']);
  assert.ok(!list.some(d => /비교표/.test(d.text)));
  assert.equal(G.parse('- 한 줄뿐인 장부').length, 1, '표시가 없으면 통째');
  // 원본이 따로 장부만 담은 파일이어도 같은 모양
  const ledger = require('../core/house-ledger');
  const block = ledger.ledgerBlock(LEDGER);
  assert.match(block, /Flow/); assert.doesNotMatch(block, /비교표|아무 메모/);
});

test('T1(다시 넣기만 — 제이미 원래 기준 "확인 전 쓰기 막기"는 3단계) 압축: PreCompact는 요약 지침으로 장부를 고정, SessionStart는 compact·clear에만 다시 넣음(처음 깨울 땐 한집 안내문이 이미 실음)', t => {
  const s = setup(t);
  const pin = s.run('pre-compact', { session_id: 'a', trigger: 'auto' });
  assert.match(pin, /그대로 남겨/); assert.match(pin, /주 도구는 Flow/); assert.match(pin, /미스터리 채널/);
  for (const src of ['compact', 'clear']) {
    const o = JSON.parse(s.run('session-start', { session_id: 'a', source: src }));
    assert.equal(o.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(o.hookSpecificOutput.additionalContext, /장부가 맞다/);
    assert.match(o.hookSpecificOutput.additionalContext, new RegExp(G.activeHash(G.parse(LEDGER))));
  }
  for (const src of ['startup', 'resume', '']) assert.equal(s.run('session-start', { session_id: 'a', source: src }), '');
  assert.deepEqual(s.logs().map(e => e.ev + ':' + (e.source || '')), ['pre-compact:', 'session-start:compact', 'session-start:clear', 'session-start:startup', 'session-start:resume', 'session-start:']);
});

test('T2 잘못된 도구: runway 프로그램은 걸리고, flow는 통과, runway라는 단어가 든 문서를 읽기만 하는 건 안 걸림', () => {
  const list = G.parse(LEDGER);
  assert.equal(G.check(list, 'Bash', { command: 'runway generate --prompt x' }).hit, true);
  assert.equal(G.check(list, 'Bash', { command: 'cd x && C:\\tools\\runway.exe gen' }).hit, true);
  assert.equal(G.check(list, 'Bash', { command: 'flow generate --prompt x' }).hit, false);
  assert.equal(G.check(list, 'Read', { file_path: 'notes/compare-runway.md' }).hit, false, '도구 이름 규칙은 경로·글 속 단어로 안 걸림');
  assert.equal(G.check(list, 'Bash', { command: 'echo "runway is retired"' }).hit, false);
  assert.equal(G.check(list, 'mcp__runway__generate', {}).hit, true, 'MCP 도구 이름 조각');
});

test('T3 접은 채널: channels/mystery 아래 쓰기·셸 경로는 걸림, 다른 채널은 통과', () => {
  const list = G.parse(LEDGER);
  const r = G.check(list, 'Write', { file_path: 'D:\\work\\channels\\mystery\\ep1.md' });
  assert.equal(r.hit, true); assert.equal(r.rule, 'channels/mystery'); assert.match(r.text, /미스터리/);
  assert.equal(G.check(list, 'Bash', { command: 'cp a.md channels/mystery/ep2.md' }).hit, true);
  assert.equal(G.check(list, 'Write', { file_path: 'channels/nowfold/ep1.md' }).hit, false);
});

test('T4 기록만(기본) vs 막기: log면 아무 말 없이 기록만, deny면 Claude Code에 거부 + 이유(다시 열기는 방장만)', t => {
  const s = setup(t);
  const input = { session_id: 'b', tool_name: 'Bash', tool_input: { command: 'runway generate' } };
  assert.equal(s.run('pre-tool', input, 'log'), '');
  const o = JSON.parse(s.run('pre-tool', input, 'deny'));
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(o.hookSpecificOutput.permissionDecisionReason, /다시 열기는 방장만/);
  assert.equal(s.run('pre-tool', { session_id: 'b', tool_name: 'Write', tool_input: { file_path: 'ok.md' } }, 'deny'), '');
  const hits = s.logs().filter(e => e.ev === 'pre-tool');
  assert.deepEqual(hits.map(e => e.denied), [false, true], '걸린 것만 기록(통과한 도구는 안 남김)');
  assert.ok(!JSON.stringify(s.logs()).includes('generate'), '명령 내용은 기록 안 함');
});

test('T5(지문만 — "바뀌면 다시 읽게 함"은 3단계) 지문: 결정 줄이 하나라도 바뀌면 지문이 달라지고, 줄 순서·메모만 바뀌면 그대로', () => {
  const h = G.activeHash(G.parse(LEDGER));
  assert.notEqual(G.activeHash(G.parse(LEDGER.replace('그대로, 소개', '그대로 두고, 소개'))), h);
  assert.equal(G.activeHash(G.parse(LEDGER.replace('아무 메모', '다른 메모'))), h);
  assert.match(h, /^[0-9a-f]{16}$/);
});

test('T7(기록만 — "깨지면 쓰기 막기"는 막기 단계에서 정함) 장부가 없거나 깨짐: 식구 일은 멈추지 않음(아무 출력 없음) + 기록에 LEDGER_UNREADABLE', t => {
  const s = setup(t);
  fs.rmSync(s.file);
  assert.equal(s.run('pre-tool', { session_id: 'c', tool_name: 'Bash', tool_input: { command: 'runway x' } }, 'deny'), '');
  assert.equal(s.run('session-start', { session_id: 'c', source: 'compact' }), '');
  assert.ok(s.logs().every(e => e.error === 'LEDGER_UNREADABLE'));
});

test('2주 셈: 압축 고정·다시 넣기·걸림·막음 횟수', t => {
  const s = setup(t);
  s.run('pre-compact', { session_id: 'd' }); s.run('session-start', { session_id: 'd', source: 'compact' });
  s.run('pre-tool', { session_id: 'd', tool_name: 'Bash', tool_input: { command: 'runway a' } });
  s.run('pre-tool', { session_id: 'd', tool_name: 'Write', tool_input: { file_path: 'channels/mystery/x.md' } }, 'deny');
  const n = G.tally(path.join(s.d, 'guard.jsonl'));
  assert.deepEqual({ ...n, byRule: undefined }, { starts: 0, compactPins: 1, reinjects: 1, hits: 2, denied: 1, hitsAfterReinject: 2, byRule: undefined });
  assert.deepEqual(n.byRule, { runway: 1, 'channels/mystery': 1 });
});

test('긴 장부: 다시 넣는 블록은 길이 안에서 바뀐 결정은 늘, 지금 결정은 새 줄부터', () => {
  const many = '<!-- 장부 시작 -->\n## 지금 결정\n' + Array.from({ length: 200 }, (_, i) => `- 12-${String(i % 28 + 1).padStart(2, '0')} 결정 ${i} ` + '가'.repeat(60)).join('\n') + '\n### 바뀐 결정\n- 옛것 → 바뀜\n<!-- 장부 끝 -->';
  const b = G.snapshot(G.parse(many), { max: 3000 });
  assert.ok(b.length <= 3100); assert.match(b, /옛것/); assert.match(b, /결정 199/); assert.doesNotMatch(b, /결정 0 /); assert.match(b, /나머지 \d+줄은 장부 원본에/);
});

// ── 1.14.0 공개 전 세라 검증 P1: 비공개 메모 노출·링크 ──
const HL = require('../core/house-ledger');
test('표시가 하나만 있거나 뒤집히면 장부 구간은 빈 글 — 바깥 메모가 안내문·사본·훅에 실리지 않음', t => {
  const onlyStart = LEDGER.replace('<!-- 장부 끝 -->', '');
  const onlyEnd = LEDGER.replace('<!-- 장부 시작 -->', '');
  const flipped = '<!-- 장부 끝 -->\n비밀 메모\n<!-- 장부 시작 -->\n- 결정\n';
  for (const bad of [onlyStart, onlyEnd, flipped]) {
    assert.equal(G.section(bad), '');
    assert.equal(HL.ledgerBlock(bad), '');
    const { file, run, logs } = setup(t, bad);
    assert.equal(HL.readSection(file), '');
    assert.equal(run('pre-compact', {}), '');
    assert.equal(logs()[0].error, 'LEDGER_UNREADABLE');
  }
  assert.ok(!HL.readSection(setup(t).file).includes('아무 메모'));
  assert.equal(G.section('- 표시 없는 장부 파일\n'), '- 표시 없는 장부 파일\n');
});
test('링크: 장부가 링크면 훅은 안 읽고, 기록 파일이 링크면 링크 대상에 덧붙이지 않음', { skip: process.platform === 'win32' && '윈도는 링크 만들기 권한이 필요' }, t => {
  const { d, file, run } = setup(t);
  const secret = path.join(d, 'secret.md'); fs.writeFileSync(secret, LEDGER.replace('runway', 'SECRETWORD'));
  const link = path.join(d, 'link.md'); fs.symlinkSync(secret, link);
  let out = ''; hook('pre-compact', {}, { HANJIP_LEDGER_FILE: link, HANJIP_LEDGER_LOG: path.join(d, 'g2.jsonl') }, s => { out += s; });
  assert.equal(out, '');
  const target = path.join(d, 'target.txt'); fs.writeFileSync(target, 'keep');
  const logLink = path.join(d, 'log-link.jsonl'); fs.symlinkSync(target, logLink);
  hook('session-start', { source: 'startup' }, { HANJIP_LEDGER_FILE: file, HANJIP_LEDGER_LOG: logLink }, () => {});
  assert.equal(fs.readFileSync(target, 'utf8'), 'keep');
  assert.equal(G.plainFile(logLink), false); assert.equal(G.plainFile(path.join(d, 'new.jsonl')), true);
  const hard = path.join(d, 'hard.md'); fs.linkSync(file, hard);
  assert.equal(G.plainFile(hard), false); assert.equal(HL.readSection(hard), '');
});
test('섞인 파일에 수신함이 없으면 새 결정은 끝 표시 앞(장부 구간 안)에, 표시가 깨졌으면 쓰지 않음', t => {
  const { file } = setup(t);
  const r = HL.accept({ file, quote: '공개 릴리스는 디아가 해도 돼', ownerText: '공개 릴리스는 디아가 해도 돼', isOwner: true, id: 7, member: '디아' });
  assert.equal(r, 'added');
  const sec = HL.readSection(file);
  assert.ok(sec.includes(HL.INBOX) && sec.includes('공개 릴리스는 디아가 해도 돼'));
  assert.ok(fs.readFileSync(file, 'utf8').trimEnd().endsWith('(결정 아님)'));
  const again = HL.accept({ file, quote: '두 번째 결정 문장', ownerText: '두 번째 결정 문장', isOwner: true, id: 8 });
  assert.equal(again, 'added');
  assert.equal(fs.readFileSync(file, 'utf8').split(HL.INBOX).length, 2);
  const broken = setup(t, LEDGER.replace('<!-- 장부 끝 -->', ''));
  assert.equal(HL.accept({ file: broken.file, quote: '깨진 장부엔 안 씀', ownerText: '깨진 장부엔 안 씀', isOwner: true, id: 9 }), 'no-ledger');
});

test('섞인 파일(MEMORY.md 등)은 정상 표시 한 쌍이 있을 때만 — 표시가 둘 다 없거나 글자가 조금 달라도 빈 글, 장부.md는 표시 없이 통째(교차 검토)', t => {
  const noMarks = LEDGER.replace('<!-- 장부 시작 -->', '').replace('<!-- 장부 끝 -->', '');
  const spaced = LEDGER.replace('<!-- 장부 시작 -->', '<!--  장부 시작 -->').replace('<!-- 장부 끝 -->', '<!-- 장부 끝-->');
  const twoPairs = LEDGER + '<!-- 장부 시작 -->\n- 또\n<!-- 장부 끝 -->\n';
  for (const bad of [noMarks, spaced, twoPairs]) {
    const { file, run } = setup(t, bad);
    assert.equal(HL.readSection(file), '', 'MEMORY.md');
    assert.equal(run('pre-compact', {}), '');
    assert.equal(HL.accept({ file, quote: '이건 안 들어감', ownerText: '이건 안 들어감', isOwner: true, id: 1 }), 'no-ledger');
    assert.equal(fs.readFileSync(file, 'utf8'), bad);
  }
  assert.equal(G.section(spaced), '', '표시 글자가 다르면 장부.md여도 통째로 안 봄');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-lg2-')); t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const plain = path.join(d, '장부.md'); fs.writeFileSync(plain, '## 지금 결정\n- 장부만 담은 파일\n');
  assert.match(HL.readSection(plain), /장부만 담은 파일/);
});
test('2주 셈: 압축 뒤 다시 넣었는데도 같은 세션에서 접은 일을 건드린 횟수(제이미 #6291)', t => {
  const { run, d } = setup(t); const logFile = path.join(d, 'guard.jsonl');
  run('pre-tool', { session_id: 'a', tool_name: 'Bash', tool_input: { command: 'runway x' } });
  run('session-start', { session_id: 'a', source: 'compact' });
  run('pre-tool', { session_id: 'a', tool_name: 'Bash', tool_input: { command: 'runway y' } });
  run('pre-tool', { session_id: 'b', tool_name: 'Bash', tool_input: { command: 'runway z' } });
  const n = G.tally(logFile); assert.equal(n.hits, 3); assert.equal(n.hitsAfterReinject, 1);
});

test('표시는 그 줄에 표시만 있을 때만 — 끝 표시가 빠지고 아래 메모가 끝 표시를 인용해도 바깥 메모가 안 실림(교차 검토)', t => {
  const quoted = LEDGER.replace('<!-- 장부 끝 -->\n', '') + '- 메모: 장부는 `<!-- 장부 끝 -->` 표시로 끝나(비밀 메모)\n';
  const { file, run } = setup(t, quoted);
  assert.equal(HL.readSection(file), ''); assert.equal(run('pre-compact', {}), '');
  assert.equal(G.section(quoted), '');
  assert.ok(!HL.readSection(setup(t).file).includes('열린 고리'));
});
