'use strict';
const { createTranslator } = require('../shared/i18n');
// Conservative phrase rules, not semantic proof. Summary text never populates evidence.
const claims = {
  tests: /시험\s*통과|테스트\s*통과|tests?\s+(?:pass(?:ed)?|succeeded)|テスト(?:が)?(?:通過|成功|合格)/i,
  commit: /커밋했|커밋\s*완료|\bcommitted\b|コミット(?:した|しました|済み)/i,
  files: /파일\s*(?:고쳤|수정했)|\bedited\b|ファイル(?:を)?(?:修正|編集)(?:した|しました)/i,
  build: /빌드\s*성공|build\s+(?:succeeded|success(?:ful)?|passed)|ビルド(?:が)?成功/i,
};
const uncertain = /(?:\b(?:if|unless|when|would|could|might|not|never|didn't|hasn't|haven't)\b|못했|않았|않음|아니|하면|한다면|하려|예정|なら|たら|場合|ない|ません|なかった|予定)/i;
// Same secret patterns as B1; kept self-contained so this PR is independently usable.
function redact(value) {
  return String(value)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[REDACTED]')
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16})\b/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|(?:access[_-]?)?token|password|secret|authorization)["']?\s*[=:]\s*)(["'])(?:\\.|(?!\2)[^\\])*?\2/gi, '$1"[REDACTED]"')
    .replace(/((?:api[_-]?key|(?:access[_-]?)?token|password|secret|authorization)["']?\s*[=:]\s*["']?)(?:(?:Bearer|Basic|Token)\s+)?[^\s"',;]+/gi, '$1[REDACTED]');
}
function safeCommands(commands) {
  return commands.map(command => {
    if (!command || typeof command !== 'object') return command;
    const args = Array.isArray(command.args) ? command.args.map((arg, i, all) =>
      /^(?:--?)?(?:api[_-]?key|(?:access[_-]?)?token|password|secret|authorization)$/i.test(String(all[i - 1])) ? '[REDACTED]' : redact(arg)) : undefined;
    return { file: redact(command.file), args, exitCode: command.exitCode, kind: command.kind, rerun: command.rerun };
  });
}
function createReport(evidence, modelSummary = '', { locale = 'en' } = {}) {
  const t = createTranslator(locale), e = evidence && typeof evidence === 'object' ? evidence : {};
  const findings = [], summary = String(modelSummary).replace(/\r\n?/g, '\n');
  const clauses = summary.split(/[.!?。！？\n,;]+|\b(?:but|and|however)\b|했고|지만|しかし|けど/i);
  const sentences = clauses.filter(s => !uncertain.test(s));
  for (const clause of clauses.filter(s => uncertain.test(s))) {
    const matched = Object.keys(claims).filter(k => claims[k].test(clause));
    if (matched.length > 1) for (const claim of matched) findings.push({ claim, level: 'unknown', message: t('report.unknown', { claim: t('report.' + claim) }) });
  }
  const claimed = key => sentences.some(s => claims[key].test(s));
  const add = (claim, level) => findings.push({ claim, level, message: t('report.' + level, { claim: t('report.' + claim) }) });
  for (const [claim, kind] of [['tests', 'test'], ['build', 'build']]) {
    if (!claimed(claim)) continue;
    if (!Array.isArray(e.commands)) { add(claim, 'unknown'); continue; }
    const runs = e.commands.filter(c => c && c.kind === kind && (kind !== 'test' || c.rerun === true));
    if (!runs.length || runs.some(c => typeof c.exitCode === 'number' && c.exitCode !== 0)) add(claim, 'mismatch');
    else if (runs.some(c => c.exitCode !== 0)) add(claim, 'unknown');
  }
  if (claimed('commit')) {
    if (!e.startSha || !e.endSha) add('commit', 'unknown');
    else if (e.startSha === e.endSha) add('commit', 'mismatch');
  }
  if (claimed('files')) {
    if (!Array.isArray(e.changedFiles)) add('files', 'unknown');
    else if (!e.changedFiles.length) add('files', 'mismatch');
  }
  // Missing core evidence is never equivalent to a verified success, even without claims.
  const complete = !!e.startSha && !!e.endSha && Array.isArray(e.changedFiles) && Array.isArray(e.commands);
  if (!complete && !findings.some(f => f.level === 'unknown')) add('evidence', 'unknown');
  if (Array.isArray(e.commands) && e.commands.some(c => !c || c.exitCode !== 0) && !findings.length) add('evidence', 'unknown');
  const status = findings.length ? 'review' : 'completed';
  // Quote model prose and flatten evidence fields to prevent section impersonation.
  const safe = value => redact(value ?? t('report.unavailable')).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/`/g, '\\`');
  const field = (key, value) => '- ' + t('report.' + key) + ': ' + safe(value).replace(/[\r\n]/g, ' ');
  const lines = [status === 'review' ? '🔴 ' + t('report.review') : t('report.ready'), '', '## ' + t('report.automatic'),
    field('sha', `${e.startSha || '?'} → ${e.endSha || '?'}`), field('files', Array.isArray(e.changedFiles) ? JSON.stringify(e.changedFiles) : undefined),
    field('lines', `${e.addedLines ?? '?'} / ${e.deletedLines ?? '?'}`), field('model', e.model), field('tokens', e.tokens), field('turns', e.turns), field('time', Number.isFinite(e.elapsedMs) ? (e.elapsedMs / 1000).toFixed(1) : undefined),
    ...(Number.isFinite(e.costUsd) ? [field('cost', '$' + e.costUsd.toFixed(4))] : []),
    field('commands', Array.isArray(e.commands) ? JSON.stringify(safeCommands(e.commands)) : undefined), '', '## ' + t('report.summary'),
    ...safe(summary).split('\n').map(s => '> ' + s), '', '## ' + t('report.findings'), ...findings.map(f => '- ' + f.message)];
  if (!findings.length) lines.push(t('report.noMismatch'));
  return { markdown: lines.join('\n'), status, findings };
}
module.exports = { createReport };
