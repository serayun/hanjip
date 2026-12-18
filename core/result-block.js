'use strict';
// "끝남" 약속(1.7, 범고래 worker_done에서 배움): 일하는 멤버는 답 맨 끝에 결과 한 덩어리를 꼭 남긴다.
//   결과: 성공|일부|실패 · 한 일: … · 남은 것: …(없으면 없음) · 바뀐 파일: N
// 한집은 이걸 읽어 ① 실패·일부면 확인 필요로 ② 바뀐 파일을 말했는데 Git 증거가 0이면 확인 필요로(리나 "바뀐 파일 0" 오집계) 돌린다.
// 모양이 없으면 아무것도 바꾸지 않는다(옛 멤버·대화 모드) — 다만 화면에 "결과 요약 없음"을 남긴다.
const STATUS = [
  [/^(?:성공|완료|done|success(?:ful)?|ok|成功|完了|completado|éxito)$/i, 'ok'],
  [/^(?:일부|부분|partial|一部|部分|parcial)$/i, 'partial'],
  [/^(?:실패|못\s*함|fail(?:ed|ure)?|失敗|fallido|fallo)$/i, 'fail'],
];
const HEAD = /^\s*(?:[-*>]\s*)?(?:\*\*)?(?:결과|result|結果|结果|resultado)(?:\*\*)?\s*[:：]\s*/i;
const FIELD = {
  done: /^(?:한\s*일|did|done|やったこと|做了|hecho)$/i,
  left: /^(?:남은\s*것|left|remaining|残り|剩余|pendiente)$/i,
  files: /^(?:바뀐\s*파일|files?(?:\s*changed)?|changed\s*files|変更ファイル|改动文件|archivos)$/i,
};

function parseResult(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
  // 맨 끝 8줄 안에서 마지막 "결과:" 줄(본문 중간 인용은 무시)
  const tail = lines.slice(-8);
  let at = -1; for (let i = tail.length - 1; i >= 0; i--) if (HEAD.test(tail[i])) { at = i; break; }
  if (at < 0) return null;
  const block = tail.slice(at).map(l => l.replace(/^[-*>]\s*/, '')).join(' · ').replace(HEAD, '');
  const parts = block.split(/\s*[·|•;]\s*/).map(s => s.replace(/\*\*/g, '').trim()).filter(Boolean);
  const first = (parts.shift() || '').replace(/[.。!]+$/, '');
  const st = STATUS.find(([re]) => re.test(first));
  if (!st) return null;
  const out = { status: st[1], done: '', left: '', files: null };
  for (const p of parts) {
    const m = /^([^:：]{1,20})[:：]\s*(.*)$/.exec(p); if (!m) continue;
    const k = m[1].trim(), v = m[2].trim();
    if (FIELD.done.test(k)) out.done = v.slice(0, 300);
    else if (FIELD.left.test(k)) out.left = /^(?:없음|none|no|なし|无|ninguno|-)$/i.test(v) ? '' : v.slice(0, 300);
    else if (FIELD.files.test(k)) { const n = /\d+/.exec(v); out.files = n ? Number(n[0]) : null; }
  }
  return out;
}

// 보고 상태에 결과 블록을 입힌다. evidenceFiles: Git 증거의 바뀐 파일 수(모르면 null).
function applyResult(status, rb, evidenceFiles) {
  if (!rb) return { status, why: '' };
  if (rb.status === 'fail') return { status: 'review', why: 'fail' };
  if (rb.status === 'partial') return { status: 'review', why: 'partial' };
  // 말과 증거를 나눠 본다(세라 12-15 감사): 증거를 알 때만, 멤버가 말한 파일 수가 실제보다 많거나(부풀림)
  // "0개"라 했는데 실제로 바뀌었으면(숨김) 확인 필요. 실제보다 적게 말한 건 해가 적어 그대로 둔다.
  if (Number.isInteger(rb.files) && Number.isInteger(evidenceFiles)) {
    if (rb.files > 0 && evidenceFiles === 0) return { status: 'review', why: 'files' };
    if (rb.files > evidenceFiles) return { status: 'review', why: 'filesMore' };
    if (rb.files === 0 && evidenceFiles > 0) return { status: 'review', why: 'filesHidden' };
  }
  return { status, why: '' };
}

module.exports = { parseResult, applyResult };
