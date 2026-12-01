'use strict';
const { stripVTControlCharacters } = require('node:util');
const { createTranslator } = require('../shared/i18n');
const bytes = text => Buffer.byteLength(text, 'utf8');
const errorLine = /Error|FAIL|Traceback|not ok|AssertionError/i;
function redact(text) {
  return String(text)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[REDACTED]')
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16})\b/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|(?:access[_-]?)?token|password|secret|authorization)["']?\s*[=:]\s*)(["'])(?:\\.|(?!\2)[^\\])*?\2/gi, '$1"[REDACTED]"')
    .replace(/((?:api[_-]?key|(?:access[_-]?)?token|password|secret|authorization)["']?\s*[=:]\s*["']?)(?:(?:Bearer|Basic|Token)\s+)?[^\s"',;]+/gi, '$1[REDACTED]');
}
function prefix(text, budget) {
  let result = '', size = 0;
  for (const char of text) { const n = bytes(char); if (size + n > budget) break; result += char; size += n; }
  return result;
}
function testOutput(lines, t) {
  const tap = lines.some(l => /^TAP version|^# tests \d/.test(l));
  const python = lines.some(l => /^Ran \d+ tests? in|^=+ .*\d+ (?:passed|failed|error)/.test(l));
  const jest = lines.some(l => /^Test Suites:|^Tests:/.test(l));
  if (!tap && !python && !jest) return lines;
  const summary = l => /^# (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b|^1\.\.\d|^Ran \d+ tests? in|^(?:OK|FAILED)(?:\b|$)|^=+ .*\d+ (?:passed|failed|error)|^Test Suites:|^Tests:|^Snapshots:|^Time:/.test(l);
  const failed = lines.some(l => /^\s*(?:not ok\b|FAIL\b|ERROR\b|FAILED\b|_{3,})|^\s*●|^# fail [1-9]|[1-9]\d* failed/.test(l));
  if (!failed && lines.some(summary)) return [t('diet.passed', { summary: lines.filter(summary).join(' · ') })];
  const result = []; let block = false;
  for (const line of lines) {
    if (/^\s*(?:not ok\b|FAIL\b|ERROR\b|FAILED\b|_{3,}|={3,} FAILURES)|^\s*●/.test(line)) block = true;
    if (/^\s*(?:ok \d|PASS\b|# Subtest:)/.test(line)) block = false;
    if (block || summary(line) || errorLine.test(line)) result.push(line);
  }
  return result.length ? result : lines;
}
function cap(lines, maxBytes, t) {
  const full = lines.join('\n'); if (bytes(full) <= maxBytes) return full;
  // Reserve a visible omission marker; prioritize error lines, then head/tail context.
  const marker = t('diet.omitted', { count: lines.length });
  if (bytes(marker) >= maxBytes) return prefix(marker, maxBytes);
  const selected = new Map(); let remaining = maxBytes - bytes(marker) - 1;
  const add = i => {
    if (selected.has(i) || remaining <= 1) return;
    const value = prefix(lines[i], remaining - 1);
    if (value) { selected.set(i, value); remaining -= bytes(value) + 1; }
  };
  lines.forEach((line, i) => { if (errorLine.test(line)) add(i); });
  for (let i = 0; i < Math.ceil(lines.length / 2) && remaining > 1; i++) { add(i); add(lines.length - 1 - i); }
  const ordered = [...selected].sort((a, b) => a[0] - b[0]);
  const omission = t('diet.omitted', { count: lines.length - selected.size });
  const mid = Math.ceil(ordered.length / 2);
  return prefix([...ordered.slice(0, mid).map(x => x[1]), omission, ...ordered.slice(mid).map(x => x[1])].join('\n'), maxBytes);
}
function reduceOutput(input, { maxBytes = 8192, locale = 'en' } = {}) {
  const t = createTranslator(locale), original = String(input ?? '');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError(t('diet.limit'));
  // Redact before shortening: cutting a token first can defeat the secret patterns.
  const clean = redact(stripVTControlCharacters(original)).replace(/\r\n/g, '\n');
  let lines = clean.split('\n').map(line => line.split('\r').filter(Boolean).pop() || '')
    .filter(line => !/^\s*[|/\\\-⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s*$/.test(line));
  let noise = 0;
  lines = lines.filter(line => {
    if (/^\s*(?:npm (?:WARN deprecated|http fetch)|Downloading |Collecting |Using cached |\d+%[ |█])/i.test(line)) { noise++; return false; }
    return true;
  });
  lines = testOutput(lines, t);
  if (noise) lines.push(t('diet.install', { count: noise }));
  const compact = [];
  for (let i = 0; i < lines.length;) {
    let end = i + 1; while (end < lines.length && lines[end] === lines[i]) end++;
    compact.push(lines[i]); if (end - i > 1) compact.push(t('diet.repeated', { count: end - i }));
    i = end;
  }
  const text = cap(compact, maxBytes, t), originalBytes = bytes(original), keptBytes = bytes(text);
  return { text, originalBytes, keptBytes, savedRatio: originalBytes ? Math.max(0, 1 - keptBytes / originalBytes) : 0 };
}
module.exports = { reduceOutput, redact };
