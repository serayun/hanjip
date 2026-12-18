'use strict';
// 깨어날 때 짐 보기(기억 토대 0단계) — 식구가 일을 시작할 때 읽는 글이 얼마나 되는지 숫자로 보여 준다.
//   node pc/wake-size.cjs           → 식구별 요약(사람이 읽는 표)
//   node pc/wake-size.cjs --json    → 같은 내용을 JSON으로
// 기록은 한집이 식구를 깨울 때마다 .local/data/wake-size.jsonl 에 한 줄씩 남긴다(숫자와 칸 제목뿐).
// 이 PC 밖으로 아무것도 보내지 않는다. 노드 버전과 node:sqlite(전문 검색) 사용 가능 여부도 같이 알려 준다(4단계 준비).
const fs = require('node:fs');
const path = require('node:path');
const { localDir } = require('../core/localdir');
const { summarize } = require('../core/wake-size');
const ROOT = path.resolve(__dirname, '..');

function sqliteOk() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const d = new DatabaseSync(':memory:');
    d.exec('create virtual table t using fts5(x)'); d.close();
    return true;
  } catch { return false; }
}

function report({ root = ROOT, env = process.env, io = fs } = {}) {
  const file = path.join(localDir(root, { env }), 'data', 'wake-size.jsonl');
  let lines = [];
  for (const f of [file + '.1', file]) { try { lines = lines.concat(io.readFileSync(f, 'utf8').split('\n').filter(Boolean)); } catch { /* 없음 */ } }
  return { node: process.versions.node, sqlite: sqliteOk(), records: lines.length, members: summarize(lines) };
}

const n = x => Number(x || 0).toLocaleString('ko-KR');
function text(r) {
  const out = [`노드 ${r.node} · 전문 검색(node:sqlite) ${r.sqlite ? '쓸 수 있음' : '못 씀'} · 기록 ${n(r.records)}줄`];
  const names = Object.keys(r.members);
  if (!names.length) out.push('', '아직 기록이 없어요. 식구가 한 번 일을 하면 생겨요.');
  for (const name of names.sort((a, b) => r.members[b].last - r.members[a].last)) {
    const m = r.members[name];
    out.push('', `${name} — 마지막 ${n(m.last)}자 (안내문 ${n(m.guide)} + 지난 대화 ${n(m.handoff)} / 소식 ${n(m.news)}) · 평균 ${n(m.avg)} · 최대 ${n(m.max)} · ${m.count}번`);
    for (const s of m.sections.slice(0, 6)) out.push(`   ${n(s.chars).padStart(7)}  ${s.title}`);
  }
  return out.join('\n');
}

if (require.main === module) {
  const r = report();
  console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 2) : text(r));
}
module.exports = { report, text, sqliteOk };
