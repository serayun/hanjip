'use strict';
// 한집 아이기스: 비밀 찾기·가리기.
// - find(text): 진짜 열쇠일 가능성이 높은 것만(형식이 정해진 열쇠·개인 키 블록·이름이 비밀인 값). 시험용 가짜 값은 낮춤.
// - redact(text): AI 회사로 보내기 전에 비밀을 <REDACTED_n>으로 바꾼다. 같은 값은 같은 번호.
const crypto = require('node:crypto');

// 형식이 분명한 열쇠(이름, 정규식, CWE). 앞뒤 경계로 다른 단어 속 일치를 막는다.
const KINDS = [
  { id: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b/g },
  { id: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{60,255}\b/g },
  { id: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{32,}\b/g },
  { id: 'openai-key', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/g },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { id: 'stripe-key', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/g },
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----[\s\S]{20,}?-----END (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/g },
  { id: 'assigned-secret', re: /\b([A-Za-z0-9_]*(?:secret|password|passwd|api_?key|apikey|access_?token|auth_?token|private_?key)[A-Za-z0-9_]*)\s*[:=]\s*(['"])([^'"\s]{12,200})\2/gi, group: 3 }
];
// 시험·예시로 보이는 값(이 값들은 비밀로 세지 않음)
const FAKE = /(example|sample|dummy|fake|test|placeholder|changeme|your[_-]?|xxxx|0000|1234|abcd|redacted|should[_-]?not|lorem|<|\$\{|process\.env)/i;
const entropy = s => { const m = new Map(); for (const c of s) m.set(c, (m.get(c) || 0) + 1); let e = 0; for (const n of m.values()) { const p = n / s.length; e -= p * Math.log2(p); } return e; };

// 반복·순서 글자(abcdef…, xxxx…)는 사람이 만든 가짜 값
function looksFake(v) {
  if (FAKE.test(v)) return true;
  const body = v.replace(/^[a-z]+[-_]/i, '');
  if (/(.)\1{7,}/.test(body)) return true;
  if (/abcdefgh|bcdefghi|01234567|12345678/i.test(body)) return true;
  return entropy(body) < 3.0;
}

function find(text, { testFile = false } = {}) {
  const out = [], lines = String(text).split(/\r?\n/), starts = [0];
  for (const l of lines) starts.push(starts[starts.length - 1] + l.length + 1);
  const lineOf = i => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= i) lo = mid; else hi = mid - 1; } return lo + 1; };
  for (const k of KINDS) {
    k.re.lastIndex = 0; let m;
    while ((m = k.re.exec(text))) {
      const value = k.group ? m[k.group] : m[0];
      const fake = looksFake(value);
      if (k.id === 'assigned-secret' && (fake || entropy(value) < 3.5)) continue;   // 이름만 비밀이고 값은 평범 → 버림
      out.push({ kind: k.id, line: lineOf(m.index), value, likelyFake: fake || testFile });
    }
  }
  return out;
}

// 보낼 글자에서 비밀을 지운다. 진짜·가짜 구분 없이 모두 가린다(가리는 쪽은 넉넉하게).
function createRedactor() {
  const map = new Map(); let n = 0;
  const tag = v => { if (!map.has(v)) map.set(v, `<REDACTED_${++n}>`); return map.get(v); };
  return {
    redact(text) {
      let s = String(text ?? ''), count = 0;
      for (const k of KINDS) {
        s = s.replace(k.re, (...a) => {
          const whole = a[0];
          if (k.group) { const v = a[k.group]; if (entropy(v) < 3.0) return whole; count++; return whole.replace(v, tag(v)); }
          count++; return tag(whole);
        });
      }
      return { text: s, count };
    },
    count: () => map.size,
    // 지운 값의 지문만(값 자체는 남기지 않음)
    fingerprints: () => [...map.keys()].map(v => crypto.createHash('sha256').update(v).digest('hex').slice(0, 12))
  };
}

module.exports = { find, createRedactor, looksFake, entropy, KINDS };
