'use strict';
// 한집 아이기스 0.38.3: API 키 없이 각자 구독 플랜(로그인된 회사 CLI)으로 찾기·뒤집기.
// 원칙: 읽기 전용으로만 띄운다 · 비밀을 가린 사본 폴더에서만 · 쓰기·셸·인터넷 도구는 끈다 · 이 PC의 다른 서비스 열쇠는 안 넘긴다.
//   Claude Code: --allowedTools 를 주지 않는다 → 작업 폴더 안 읽기 도구만 자동 허용, 그 밖(폴더 밖 읽기·쓰기·셸)은 물을 사람이 없어 거절.
//                쓰기·셸·웹 도구는 --disallowedTools 로 한 번 더 막음.
//   Codex:       -s read-only (쓰기·네트워크 없음). 폴더 밖 읽기까지 막지는 못해서 화면에 그대로 알린다.
//   Gemini CLI:  관리자 정책으로 셸·웹·MCP·쓰기 도구를 거절, 승인 모드 default(헤드리스는 자동 거절).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn: nodeSpawn } = require('node:child_process');
const { KINDS, childEnv, killTree, GEMINI_DENY } = require('../../core/workers/cli-agent');

const SUPPORTED = Object.freeze({ 'claude-code': 'anthropic', codex: 'openai', 'gemini-cli': 'google' });
const CLAUDE_DENY = Object.freeze(['Bash', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task']);
const GEMINI_RO_POLICY = '# 한집 아이기스(읽기 전용). 고치지 마세요.\n' +
  [...GEMINI_DENY, 'write_file', 'replace'].map(t => `[[rule]]\ntoolName = "${t}"\ndecision = "deny"\npriority = 950\n`).join('\n') +
  '\n[[rule]]\nmcpName = "*"\ntoolName = "*"\ndecision = "deny"\npriority = 950\n';
// 0.38.4(카운슬 #2326 세라 발견): 구독으로 돌린다면서 이 PC에 그 회사 API 키 변수가 있으면 CLI가 구독 로그인보다 API 키를 먼저 씀
// (Claude Code 인증 우선순위 등) → 쓴 만큼 요금. 구독 멤버 실행에선 API 키·토큰 변수를 뺀다.
const PLAN_DROP = Object.freeze({
  'claude-code': ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_BASE_URL'],
  codex: ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL'],
  'gemini-cli': ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_APPLICATION_CREDENTIALS']
});
const planEnv = (env, spec, kind) => { const drop = new Set(PLAN_DROP[kind] || []); const out = {};
  for (const [k, v] of Object.entries(childEnv(env, spec, kind))) if (!drop.has(k.toUpperCase())) out[k] = v; return out; };
const OUT_MAX = 4 * 1024 * 1024;
const fail = code => Object.assign(new Error(code), { code });

function readOnlyArgs(kind, { cwd, lastFile, policyFile }) {
  if (kind === 'claude-code') return ['-p', '--output-format', 'json', '--permission-mode', 'default', '--disallowedTools', CLAUDE_DENY.join(',')];
  if (kind === 'codex') return ['-a', 'never', 'exec', '-C', cwd, '-s', 'read-only', '--skip-git-repo-check', '--ephemeral', '--json', '-o', lastFile, '-'];
  if (kind === 'gemini-cli') return ['-p', '표준 입력으로 받은 점검 요청을 이 폴더 안에서 읽기만 해서 처리해.', '--output-format', 'json', '--approval-mode', 'default', '--admin-policy', policyFile];
  throw fail('AEGIS_CLI_KIND');
}

// run({ cwd, prompt, signal, timeoutMs }) → { text }  (실패면 throw: AEGIS_CLI_START·AEGIS_CLI_FAILED·AEGIS_CLI_TIMEOUT·PROVIDER_CANCELLED)
function createCliRun({ kind, exe, env = process.env, spawn = nodeSpawn, io = fs, platform = process.platform, tmpDir = os.tmpdir() } = {}) {
  const spec = KINDS[kind];
  if (!SUPPORTED[kind] || !spec || typeof exe !== 'string' || !path.isAbsolute(exe) || (platform === 'win32' && !/\.(exe|js|cjs|mjs)$/i.test(exe))) throw fail('AEGIS_CLI_CONFIG');
  const viaNode = /\.(c|m)?js$/i.test(exe);
  return async function run({ cwd, prompt, signal, timeoutMs = 15 * 60e3 }) {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw fail('AEGIS_CLI_CONFIG');
    const tag = crypto.randomBytes(8).toString('hex');
    const lastFile = path.join(tmpDir, `hanjip-aegis-last-${tag}.txt`);
    let policyFile = '';
    if (kind === 'gemini-cli') { policyFile = path.join(tmpDir, `hanjip-aegis-policy-${tag}.toml`); io.writeFileSync(policyFile, GEMINI_RO_POLICY); }
    const args = readOnlyArgs(kind, { cwd, lastFile, policyFile });
    try {
      const r = await new Promise(resolve => {
        let out = '', done = false, child = null, timer = null;
        const finish = v => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener?.('abort', abort); resolve(v); };
        const abort = () => { killTree(child, { platform, env }); finish({ code: 'PROVIDER_CANCELLED' }); };
        try {
          child = spawn(viaNode ? process.execPath : exe, viaNode ? [exe, ...args] : args,
            { cwd, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: planEnv(env, spec, kind) });
        } catch { return finish({ code: 'AEGIS_CLI_START' }); }
        if (signal?.aborted) return abort();
        signal?.addEventListener?.('abort', abort, { once: true });
        timer = setTimeout(() => { killTree(child, { platform, env }); finish({ code: 'AEGIS_CLI_TIMEOUT' }); }, timeoutMs);
        child.on('error', () => finish({ code: 'AEGIS_CLI_START' }));
        child.stdout.setEncoding?.('utf8');   // 조각 경계에 걸린 한글이 깨지지 않게(#106)
        child.stdout.on('data', c => { if (out.length < OUT_MAX) out += c; });
        child.stderr?.on('data', () => {});
        child.on('close', exitCode => finish({ exitCode, out }));
        child.stdin.on('error', () => {});
        child.stdin.end(prompt);
      });
      if (r.code) throw fail(r.code);
      let lastText = ''; try { lastText = io.readFileSync(lastFile, 'utf8'); } catch { lastText = ''; }
      const p = spec.parse(r.out, { lastText });
      if (p.failed || !p.text) throw fail('AEGIS_CLI_FAILED');
      return { text: p.text };
    } finally {
      for (const f of [lastFile, policyFile]) if (f) { try { io.rmSync(f, { force: true }); } catch { /* 다음에 */ } }
    }
  };
}

module.exports = { createCliRun, readOnlyArgs, planEnv, SUPPORTED, CLAUDE_DENY, GEMINI_RO_POLICY, PLAN_DROP };
