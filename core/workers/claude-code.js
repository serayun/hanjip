'use strict';
// 진짜 디아 = 방장 PC의 Claude Code CLI(방장 구독 로그인 그대로). 실행기는 식구 공통(cli-agent.js), 여기는 디아 이름표만.
// - 실행: `claude -p` (헤드리스), 프롬프트는 표준 입력, 결과는 --output-format json.
// - 울타리: 작업 폴더가 cwd. 파일 도구만 허용, 셸·웹은 막음. "권한 전부 건너뛰기" 옵션은 절대 안 씀.
//   (Read 도구가 폴더 밖을 읽는 것까지 막는 강제 경계는 아님 — 별도 검증 항목.)
const { createCliWorker, killTree, guideFor, CLAUDE_ALLOWED: ALLOWED, CLAUDE_DENIED: DENIED } = require('./cli-agent');

const GUIDE = (name, tone = '') => guideFor(name, 'Claude', tone);
const createClaudeCodeWorker = ({ name = '디아', ...rest } = {}) => createCliWorker({ kind: 'claude-code', name, ...rest });

module.exports = { createClaudeCodeWorker, ALLOWED, DENIED, GUIDE, killTree };
