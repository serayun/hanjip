'use strict';
// 0.37.3 외부 보안 점검(INV-PROC-01): 방장·가족 일에도 이 PC의 다른 서비스 열쇠는 멤버 프로그램에 넘기지 않는다.
// 이름만 보고 거르고(값은 안 봄), 그 회사 프로그램 자신의 설정(ANTHROPIC_·OPENAI_ 등 접두어)과 평범한 변수는 그대로.
const test = require('node:test');
const assert = require('node:assert/strict');
const { childEnv, lowEnv, KINDS } = require('../core/workers/cli-agent');

const HOST = {
  PATH: '/bin', USERPROFILE: 'u', JAVA_HOME: 'j', ANDROID_HOME: 'a', NODE_OPTIONS: '--x', PWD: '/w', HTTPS_PROXY: 'p',
  GITHUB_TOKEN: 'g', gh_token: 'g2', NPM_TOKEN: 'n', AWS_ACCESS_KEY_ID: 'k', AWS_SECRET_ACCESS_KEY: 's', AWS_PROFILE: 'pr',
  OPENAI_API_KEY: 'o', ANTHROPIC_API_KEY: 'c', XAI_API_KEY: 'x', DB_PASSWORD: 'd', MY_SECRET: 'm', STRIPE_KEY: 'st',
  SLACK_WEBHOOK: 'sl', SSH_PRIVATE_KEY: 'pk', GOOGLE_APPLICATION_CREDENTIALS: 'gc', TOKENIZERS_PARALLELISM: 'false'
};

test('방장·가족 일: 다른 서비스 열쇠는 빠지고, 빌드에 필요한 평범한 변수는 남음', () => {
  const e = childEnv(HOST, KINDS['claude-code'], 'claude-code');
  for (const k of ['PATH', 'USERPROFILE', 'JAVA_HOME', 'ANDROID_HOME', 'NODE_OPTIONS', 'PWD', 'HTTPS_PROXY', 'TOKENIZERS_PARALLELISM']) assert.ok(k in e, '남아야 함: ' + k);
  for (const k of ['GITHUB_TOKEN', 'gh_token', 'NPM_TOKEN', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_PROFILE', 'OPENAI_API_KEY', 'XAI_API_KEY',
    'DB_PASSWORD', 'MY_SECRET', 'STRIPE_KEY', 'SLACK_WEBHOOK', 'SSH_PRIVATE_KEY', 'GOOGLE_APPLICATION_CREDENTIALS']) assert.ok(!(k in e), '빠져야 함: ' + k);
  assert.equal(e.ANTHROPIC_API_KEY, 'c', 'Claude Code 자신의 설정(ANTHROPIC_)은 그대로');
});

test('회사마다 자기 접두어만 남김: Codex는 OPENAI_만, Claude 쪽 열쇠는 빠짐', () => {
  const e = childEnv(HOST, KINDS.codex, 'codex');
  assert.equal(e.OPENAI_API_KEY, 'o');
  assert.ok(!('ANTHROPIC_API_KEY' in e) && !('GITHUB_TOKEN' in e));
});

test('봇 일(낮은 권한)은 원래대로 허용 목록만 — 더 넓어지지 않음', () => {
  const e = lowEnv(HOST, KINDS['claude-code'], 'claude-code');
  assert.ok(!('JAVA_HOME' in e) && !('GITHUB_TOKEN' in e) && !('NODE_OPTIONS' in e));
  assert.equal(e.PATH, '/bin'); assert.equal(e.ANTHROPIC_API_KEY, 'c');
});

test('dropEnv·고정값(spec.env)은 그대로 적용', () => {
  const e = childEnv({ GOOGLE_CLOUD_PROJECT: 'p', PATH: '/bin', GEMINI_API_KEY: 'w' }, KINDS['gemini-cli'], 'gemini-cli');
  assert.ok(!('GOOGLE_CLOUD_PROJECT' in e) && !('GEMINI_API_KEY' in e));
  assert.equal(e.GEMINI_CLI_TRUST_WORKSPACE, 'true');
});
