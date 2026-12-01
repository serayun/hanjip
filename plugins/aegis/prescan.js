'use strict';
// 한집 아이기스: AI 없이 하는 사전 검사 — 결과가 글자 그대로 증거라서 프로그램이 직접 확인할 수 있는 것만.
//  1) 저장소에 들어간 비밀(형식이 분명하고 시험용 가짜가 아닌 것)  CWE-798
//  2) CI가 움직이는 태그(@v4)로 남의 액션을 불러옴                  CWE-829
//  3) 저장소 안내 파일(CLAUDE.md·AGENTS.md·GEMINI.md) 목록 — 결과가 아니라 "AI에게 주지 말 것" 표시
const { find } = require('./redact');
const { stableId } = require('./findings');

const isTestPath = p => /(^|\/)(test|tests|__tests__|spec|specs|fixtures?|examples?|samples?|mocks?|testdata)(\/|$)|\.(test|spec)\.[a-z]+$/i.test(p);
const KIND_TITLE = { 'private-key': 'Private key committed to the repository', 'assigned-secret': 'Hard-coded secret value in source' };

function prescan(index, { t = s => s } = {}) {
  const out = [], guides = [];
  for (const f of index.files.values()) {
    const name = f.path.split('/').pop();
    if (/^(CLAUDE|AGENTS|GEMINI)\.md$/i.test(name)) guides.push(f.path);
    const testFile = isTestPath(f.path);
    const seen = new Set();
    for (const s of find(f.raw.join('\n'), { testFile })) {
      if (s.likelyFake || seen.has(s.value)) continue;
      seen.add(s.value);
      const line = f.raw[s.line - 1] || '';
      // 인용에는 값 대신 가린 표시(리포트에 비밀을 다시 쓰지 않음)
      const quote = line.replace(s.value, '<REDACTED_1>').trim().slice(0, 200);
      const x = { source: 'prescan', rule: 'secret.' + s.kind, title: KIND_TITLE[s.kind] || `Committed ${s.kind.replace(/-/g, ' ')}`,
        attacker: 'Anyone who can read the repository or its history', impact: 'The credential can be used directly against the service it belongs to.',
        severity: s.kind === 'assigned-secret' ? 'medium' : 'high', cwe: 'CWE-798',
        steps: [{ file: f.path, line: s.line, quote, why: 'Literal credential in the file' }],
        fix: 'Revoke and rotate this credential now, remove it from the code and the git history, and load it from a secret store or environment at runtime.',
        grade: s.kind === 'assigned-secret' ? 'candidate' : 'confirmed', gradeWhy: s.kind === 'assigned-secret' ? 'name-based-match' : 'exact-format-match' };
      x.id = stableId(x); out.push(x);
    }
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path)) {
      f.code.forEach((l, i) => {
        const m = l.match(/^\s*-?\s*uses:\s*([\w.-]+\/[\w./-]+)@([^\s#]+)/);
        if (!m || /^[0-9a-f]{40}$/i.test(m[2]) || m[1].startsWith('./')) return;
        const x = { source: 'prescan', rule: 'ci.unpinned-action', title: `CI runs third-party action ${m[1]} from a movable tag (${m[2]})`,
          attacker: 'Whoever controls or compromises that action repository', impact: 'Unreviewed code can run on the CI runner and alter checks or build output.',
          severity: 'low', cwe: 'CWE-829', steps: [{ file: f.path, line: i + 1, quote: l.trim().slice(0, 200), why: 'Tag, not a 40-character commit SHA' }],
          fix: 'Pin the action to a reviewed full commit SHA (keep the tag in a comment) and set persist-credentials: false on checkout.',
          grade: 'confirmed', gradeWhy: 'literal-config' };
        x.id = stableId(x); out.push(x);
      });
    }
  }
  return { findings: out, guides };
}

module.exports = { prescan, isTestPath };
