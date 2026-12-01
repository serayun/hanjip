'use strict';
// 한집 아이기스: 리포트 — 사람용 마크다운, 개발 도구용 SARIF 2.1.0(GitHub 코드 스캐닝·IDE가 읽음).
// 숫자(머리말 통계)는 언제나 본문 목록에서 다시 센다. 비밀 값은 쓰지 않는다(인용은 이미 가린 것).
const VERSION = (() => { try { return require('../../package.json').version; } catch { return '1.0.0'; } })();
// 1.0(교차 검토 지적): 취소·오류·AI 답을 못 읽은 점검이 '정상 완료 0건'과 똑같이 보이면 안 된다.
//   완료 = 끝까지 돌았고(status done) AI 답을 못 읽은 일이 없음. 그 밖은 전부 미완료 — 리포트 머리말과 SARIF에 그대로 적는다.
const STEP = { ko: { snapshot: '사본 만들기', index: '코드 지도', prescan: '사전 검사', hunt: 'AI 찾기', review: '다른 AI 반증', done: '끝' },
  en: { snapshot: 'snapshot', index: 'code map', prescan: 'pre-scan', hunt: 'AI hunt', review: 'cross-vendor review', done: 'finished' } };
const DEPTH = { ko: { quick: '빠르게 — AI 없이 비밀·설정만 검사', normal: '보통 — AI 찾기 + 반증', deep: '꼼꼼하게 — AI 찾기 + 반증(더 많이)' },
  en: { quick: 'quick — no AI, secrets and settings only', normal: 'normal — AI hunt + review', deep: 'deep — AI hunt + review (more)' } };
function state(scan) {
  const notes = Array.isArray(scan.notes) ? scan.notes : [];
  const why = [];
  if (scan.status === 'cancelled') why.push('cancelled');
  else if (scan.status !== 'done') why.push(scan.error ? `error:${String(scan.error).slice(0, 60)}` : `status:${scan.status || 'unknown'}`);
  if (notes.some(n => n.kind === 'hunter-unparsed')) why.push('ai-answer-unreadable');
  const failedReviews = notes.filter(n => n.kind === 'review-failed').length;
  const invalidItems = notes.filter(n => n.kind === 'hunter-invalid-items').reduce((a, n) => a + (Number(n.count) || 0), 0);
  return { complete: why.length === 0, why, failedReviews, invalidItems, wrapped: notes.some(n => n.kind === 'hunter-wrapped-early'), ai: scan.depth !== 'quick' };
}
const WHY = { ko: { cancelled: '사람이 멈춤', 'ai-answer-unreadable': 'AI의 답을 읽지 못함(찾은 것이 빠졌을 수 있음)' }, en: { cancelled: 'cancelled by the user', 'ai-answer-unreadable': 'the AI answer could not be read (findings may be missing)' } };
const GRADE = {
  ko: { reproduced: '재현됨', confirmed: '확인됨', candidate: '후보', refuted: '반증됨' },
  en: { reproduced: 'Reproduced', confirmed: 'Confirmed', candidate: 'Candidate', refuted: 'Refuted' }
};
const SEV_LEVEL = { critical: 'error', high: 'error', medium: 'warning', low: 'note' };
const SEV_SCORE = { critical: '9.5', high: '8.0', medium: '5.5', low: '3.0' };   // SARIF security-severity(대략값, CVSS 아님)

function counts(list) {
  const c = { total: list.length, reproduced: 0, confirmed: 0, candidate: 0, refuted: 0, critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of list) { c[f.grade] = (c[f.grade] || 0) + 1; if (f.grade !== 'refuted') c[f.severity]++; }
  return c;
}

function toMarkdown(scan, { lang = 'ko' } = {}) {
  const G = GRADE[lang] || GRADE.en, ko = lang === 'ko';
  const shown = scan.findings.filter(f => f.grade !== 'refuted'), c = counts(scan.findings);
  const L = [];
  L.push(`# ${ko ? '한집 아이기스 점검 결과' : 'Hanjip Aegis report'} — ${scan.target.name}`, '');
  const st = state(scan), lk = ko ? 'ko' : 'en';
  const whyText = st.why.map(w => WHY[lk][w] || (w.startsWith('error:') ? `${ko ? '오류' : 'error'} ${w.slice(6)}` : w)).join(', ');
  L.push(`- ${ko ? '상태' : 'Status'}: ${st.complete ? (ko ? '**완료**' : '**Complete**') : `**${ko ? '미완료' : 'Incomplete'}** — ${whyText}`} · ${ko ? '마지막 단계' : 'last step'}: ${STEP[lk][scan.step] || scan.step || '-'}`);
  L.push(`- ${ko ? '깊이' : 'Depth'}: ${DEPTH[lk][scan.depth] || scan.depth || '-'}`);
  if (st.failedReviews) L.push(`- ${ko ? `반증을 못 받은 항목 ${st.failedReviews}건(후보로 남김)` : `${st.failedReviews} finding(s) could not be reviewed (left as Candidate)`}`);
  if (st.invalidItems) L.push(`- ${ko ? `AI가 낸 항목 ${st.invalidItems}건은 모양이 맞지 않아 버림(파일·줄·인용이 없음)` : `${st.invalidItems} item(s) from the AI were dropped as malformed (no file, line or quote)`}`);
  if (st.wrapped) L.push(`- ${ko ? '예산·걸음 상한에 닿아 AI가 일찍 마무리함(덜 살펴본 곳이 있을 수 있음)' : 'The AI wrapped up early at the budget or step limit (some areas may be unexamined)'}`);
  L.push(`- ${ko ? '점검 시각' : 'Scanned at'}: ${scan.finishedAt || scan.startedAt}`);
  L.push(`- ${ko ? '파일' : 'Files'}: ${scan.snapshot.files} · ${ko ? '찾기' : 'Hunter'}: ${scan.hunter?.label || '-'} · ${ko ? '뒤집기' : 'Reviewer'}: ${scan.skeptic?.label || '-'}`);
  L.push(`- ${G.reproduced} ${c.reproduced} · ${G.confirmed} ${c.confirmed} · ${G.candidate} ${c.candidate} · ${G.refuted} ${c.refuted}`);
  L.push(`- ${ko ? '추정 AI 비용 상한' : 'AI cost upper bound'}: $${(scan.cost || 0).toFixed(2)}`, '');
  L.push(ko ? '> 확인됨 = 모든 단계의 인용이 실제 코드와 맞고 다른 회사 AI가 반증하지 못함. 후보 = 사람이 봐야 함. 자동 점검이며 어떤 인증·감사도 대신하지 않습니다.'
    : '> Confirmed = every cited step matches the code and an independent model from another vendor failed to refute it. Candidate = needs a human. Automated review; not a certification or audit.', '');
  shown.forEach((f, i) => {
    L.push(`## ${i + 1}. [${G[f.grade]}] ${f.title}`, '');
    L.push(`- ${ko ? '심각도' : 'Severity'}: ${f.severity}${f.cwe ? ` · ${f.cwe}` : ''}`);
    if (f.attacker) L.push(`- ${ko ? '누가' : 'Attacker'}: ${f.attacker}`);
    if (f.impact) L.push(`- ${ko ? '무슨 일이' : 'Impact'}: ${f.impact}`);
    L.push(`- ${ko ? '길' : 'Path'}:`);
    for (const s of f.steps) L.push(`  - \`${s.file}:${s.line}\` — ${s.why || ''}\n    \`${s.quote.replace(/`/g, "'")}\``);
    if (f.skeptic?.reason) L.push(`- ${ko ? '뒤집기 의견' : 'Reviewer'}: ${f.skeptic.verdict} — ${f.skeptic.reason}`);
    if (f.fix) L.push(`- ${ko ? '고치는 방법' : 'Fix'}: ${f.fix}`);
    L.push(`- ID: \`${f.id}\``, '');
  });
  if (!shown.length) L.push(!st.complete
    ? (ko ? `점검이 끝까지 가지 못했어요. 위 "상태"를 확인하고 다시 점검해 주세요. 이 리포트는 '문제 없음'이라는 뜻이 아니에요.` : 'This scan did not finish. See "Status" above and run it again. This report does not mean "no problems".')
    : !st.ai ? (ko ? 'AI 없이 한 빠른 검사(비밀·설정)에서는 발견된 문제가 없어요. 코드 논리 문제는 보지 않았어요.' : 'The quick check without AI (secrets and settings) found nothing. Logic flaws in the code were not examined.')
    : (ko ? '선택한 범위에서 발견된 문제가 없어요. 안전하다는 보장은 아니에요.' : 'No findings in the selected scope. This is not a guarantee that none exist.'));
  L.push('', '— Hanjip Aegis by SeraYun');
  return L.join('\n');
}

function toSarif(scan) {
  const shown = scan.findings.filter(f => f.grade !== 'refuted');
  const rules = new Map();
  for (const f of shown) {
    const rid = f.cwe || (f.rule || 'AEGIS');
    if (!rules.has(rid)) rules.set(rid, { id: rid, name: rid.replace(/[^A-Za-z0-9]/g, ''), shortDescription: { text: f.title },
      properties: { tags: ['security', ...(f.cwe ? [`external/cwe/${f.cwe.toLowerCase()}`] : [])], 'security-severity': SEV_SCORE[f.severity] } });
  }
  const st = state(scan);
  const loc = s => ({ physicalLocation: { artifactLocation: { uri: s.file }, region: { startLine: s.line } } });
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'Hanjip Aegis', version: VERSION, informationUri: 'https://serayun.com/hanjip/', rules: [...rules.values()] } },
      // 미완료 점검을 '결과 없는 성공'으로 읽히지 않게(SARIF 2.1.0 invocations)
      invocations: [{ executionSuccessful: st.complete, ...(scan.startedAt ? { startTimeUtc: scan.startedAt } : {}), ...(scan.finishedAt ? { endTimeUtc: scan.finishedAt } : {}),
        ...(st.complete ? {} : { toolExecutionNotifications: st.why.map(w => ({ level: 'error', message: { text: `Scan incomplete: ${w}. Last step: ${scan.step || 'unknown'}.` } })) }) }],
      properties: { complete: st.complete, depth: scan.depth || '', lastStep: scan.step || '', aiUsed: st.ai, reviewsFailed: st.failedReviews },
      results: shown.map(f => ({
        ruleId: f.cwe || (f.rule || 'AEGIS'), level: SEV_LEVEL[f.severity] || 'warning',
        message: { text: [f.title, f.impact, f.fix && `Fix: ${f.fix}`].filter(Boolean).join(' — ') },
        locations: [loc(f.steps[f.steps.length - 1])],
        codeFlows: f.steps.length > 1 ? [{ threadFlows: [{ locations: f.steps.map(s => ({ location: { ...loc(s), message: { text: s.why || '' } } })) }] }] : undefined,
        partialFingerprints: { aegisId: f.id },
        properties: { grade: f.grade, gradeReason: f.gradeWhy || '', severity: f.severity }
      }))
    }]
  };
}

module.exports = { toMarkdown, toSarif, counts, state, GRADE, VERSION };
