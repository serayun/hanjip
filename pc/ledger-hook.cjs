#!/usr/bin/env node
'use strict';
// Claude Code 훅 입구(결정 장부 v2, core/ledger-guard.js). 한집이 Claude Code 식구를 깨울 때 --settings로 붙인다.
//   node pc/ledger-hook.cjs session-start | pre-compact | pre-tool     (표준 입력: Claude Code 훅 JSON)
// 환경: HANJIP_LEDGER_FILE(장부 원본), HANJIP_LEDGER_LOG(기록 파일), HANJIP_LEDGER_MODE(log|deny, 기본 log)
// 무엇이 잘못돼도 Claude Code 일을 멈추게 하지 않는다: 장부를 못 읽으면 아무 말 없이 통과(기록만).
// 제이미 v2는 "장부가 깨지면 쓰기를 막는다"였는데, 2주 기록 기간에는 식구 일을 멈추지 않는 쪽을 택함(디아).
const G = require('../core/ledger-guard');
const { readSection } = require('../core/house-ledger');

function main(event, input, env = process.env, out = s => process.stdout.write(s)) {
  const file = env.HANJIP_LEDGER_FILE, logFile = env.HANJIP_LEDGER_LOG;
  const mode = env.HANJIP_LEDGER_MODE === 'deny' ? 'deny' : 'log';
  const session = String(input.session_id || '').slice(0, 80);
  let list = null;
  // 한집 장부 읽기와 같은 검사(링크·정션·하드링크·1MB)를 거치고, 섞인 파일은 장부 구간만(표시가 깨졌으면 빈 목록 → 아무것도 안 넣음)
  try { list = G.parse(readSection(file)); } catch { list = null; }
  if (!list || !list.length) { G.log(logFile, { ev: event, session, error: 'LEDGER_UNREADABLE' }); return 0; }

  if (event === 'session-start') {
    // 새로 깨울 때는 한집이 안내문에 장부를 이미 싣는다 → 압축 뒤·대화 비운 뒤에만 다시 넣는다
    const src = String(input.source || '');
    // 모든 시작을 기록(훅이 실제로 붙었는지 확인용), 다시 넣기는 압축·비우기 뒤에만
    G.log(logFile, { ev: 'session-start', session, source: src.slice(0, 20), hash: G.activeHash(list) });
    if (src !== 'compact' && src !== 'clear') return 0;
    out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: G.snapshot(list) } }));
    return 0;
  }
  if (event === 'pre-compact') {
    // PreCompact의 표준 출력은 압축 요약 지침이 된다(최대 10,000자)
    G.log(logFile, { ev: 'pre-compact', session, trigger: String(input.trigger || ''), hash: G.activeHash(list) });
    out('요약에 아래 결정 장부를 고치지 말고 그대로 남겨. 요약과 장부가 다르면 장부가 맞다고도 적어.\n' + G.snapshot(list, { max: 6000 }));
    return 0;
  }
  if (event === 'pre-tool') {
    const r = G.check(list, input.tool_name, input.tool_input || {});
    if (!r.hit) return 0;
    const denied = mode === 'deny';
    G.log(logFile, { ev: 'pre-tool', session, tool: String(input.tool_name || '').slice(0, 60), hit: true, id: r.id, rule: r.rule, denied });
    if (denied) out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `[결정 장부 ${r.id}] 접은 결정이 "${r.rule}"를 막아 둠: ${r.text}\n다시 열기는 방장만 해. 다른 길을 찾거나 방장에게 물어.` } }));
    return 0;
  }
  return 0;
}

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', c => { if (buf.length < 1024 * 1024) buf += c; });
  process.stdin.on('end', () => {
    let input = {}; try { input = buf.trim() ? JSON.parse(buf) : {}; } catch { input = {}; }
    try { main(process.argv[2], input); } catch { /* 훅이 Claude Code 일을 멈추면 안 됨 */ }
    process.exitCode = 0;
  });
}
module.exports = { main };
