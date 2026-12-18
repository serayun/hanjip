'use strict';
// 결정 장부 v2 — 압축 뒤에도 결정을 지키기(12-17 방장 "디아 제안대로", 설계 제이미 「HANJIP 결정 장부 v2」).
// 원본은 사람이 읽는 장부 Markdown 하나(core/house-ledger.js와 같은 파일). 기계가 읽는 목록은 따로 쓰지 않고 여기서 그때그때 만든다
// (제이미 안의 decisions.json을 손으로 따로 두면 장부가 둘로 갈라짐 → 디아가 바꿈).
//   1단계: 압축 직전에 장부 요약을 고정하고(PreCompact), 압축 직후 다시 넣는다(SessionStart compact/clear).
//   2단계: 바뀐(접은) 결정이 이름 붙인 도구·폴더를 건드리면 기록한다. 처음엔 기록만(mode 'log'), 방장이 정하면 막기('deny').
//   3단계(아직 안 함): "읽었어요" 확인 번호 관문 — 1·2단계를 2주 돌려 보고 그래도 사고가 나면.
// 장부 줄에 막을 것 적는 법: 줄 끝에 `[막기: runway, channels/mystery]` — '/'가 있으면 폴더·파일 경로, 없으면 도구·프로그램 이름.
// 맞춰 보는 곳은 도구 이름·프로그램 이름·경로뿐(글 속 단어로는 안 막음 — 그 단어가 나오는 문서를 읽기만 해도 막히는 일 방지).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const START = '<!-- 장부 시작 -->', END = '<!-- 장부 끝 -->';
const REVERSED = /^#{2,4}\s*바뀐 결정/;
const DENY = /\[막기:\s*([^\]]{1,200})\]/u;
const MAX_LOG = 2 * 1024 * 1024;

const norm = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();

// 장부 파일 전체에서 결정 칸만: 시작·끝 표시가 정확히 한 쌍 있으면 그 사이.
// 표시가 하나도 없으면 — strict(다른 메모와 섞일 수 있는 파일, 예: MEMORY.md)면 빈 글, 아니면 통째(처음부터 장부만 담은 장부.md).
// 표시가 하나만 있거나·뒤집히거나·두 쌍 이상이면 늘 빈 글. 표시 글자가 조금만 달라도(공백 등) "표시 없음"으로 보고 같은 규칙(교차 검토).
function section(text, { strict = false } = {}) {
  const t = String(text || '');
  // 표시는 그 줄에 표시만 있을 때만 인정한다(글 속에 인용된 표시는 표시가 아님, 교차 검토)
  const lines = t.split(/(?<=\n)/);
  const at = m => lines.reduce((a, l, i) => (l.trim() === m ? [...a, i] : a), []);
  const s0 = at(START), e0 = at(END);
  if (s0.length === 1 && e0.length === 1) return e0[0] > s0[0] ? lines.slice(s0[0] + 1, e0[0]).join('') : '';
  if (!s0.length && !e0.length && !strict && !/<!--\s*장부\s*(시작|끝)\s*-->/.test(t)) return t;
  return '';
}
// 장부만 담는 기본 파일 이름(core/house-ledger.js fileFor). 그 밖의 이름은 섞인 파일로 보고 표시 한 쌍을 요구한다.
const strictFor = file => require('node:path').basename(String(file || '')).normalize('NFC') !== '장부.md';

// 파일 길 위(파일부터 드라이브 끝까지)에 링크·정션이 없고, 파일이 있으면 보통 파일·하드링크 1개일 때만 true(core/house-ledger.js readLedger와 같은 기준)
function plainFile(file, io = fs) {
  if (!file) return false;
  try {
    for (let p = path.dirname(path.resolve(file)); ; p = path.dirname(p)) { try { if (io.lstatSync(p).isSymbolicLink()) return false; } catch (e) { if (e?.code !== 'ENOENT') return false; } if (path.dirname(p) === p) break; }
    let st; try { st = io.lstatSync(file); } catch (e) { return e?.code === 'ENOENT'; }
    return !st.isSymbolicLink() && st.isFile() && st.nlink === 1;
  } catch { return false; }
}

function denyOf(line) {
  const m = DENY.exec(line); if (!m) return [];
  return m[1].split(/[,，]/).map(x => norm(x).toLowerCase()).filter(x => x.length >= 2 && x.length <= 80).slice(0, 10);
}

// 결정 목록: [{ id, area, status: 'active'|'reversed', text, deny: [...] }]
function parse(text) {
  const out = []; let area = '', reversed = false;
  for (const raw of section(text).split(/\r?\n/)) {
    const l = raw.trimEnd();
    if (/^#{2,4}\s/.test(l)) { area = l.replace(/^#+\s*/, '').replace(/\s*\(.*$/, '').trim(); reversed = REVERSED.test(l); continue; }
    if (!/^\s{0,3}[-*]\s+\S/.test(l)) continue;
    const t = norm(l.replace(/^\s*[-*]\s+/, ''));
    if (!t || /^\(?(없음|비어 있음)\)?$/.test(t)) continue;
    out.push({ id: 'L' + crypto.createHash('sha256').update(t).digest('hex').slice(0, 6), area, status: reversed || /→\s*바뀜/.test(t) ? 'reversed' : 'active', text: t, deny: denyOf(t) });
  }
  return out;
}

// 지금 장부의 지문: 결정 줄이 하나라도 바뀌면 달라진다(줄 순서는 상관없음)
function activeHash(list) {
  const lines = list.map(d => d.status + '|' + d.text).sort();
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
}

// 압축 뒤 다시 넣는 짧은 블록: 바뀐 결정은 늘, 지금 결정은 남는 자리만큼(새 줄부터)
function snapshot(list, { max = 3000 } = {}) {
  const head = ['[결정 장부 · 압축 뒤 다시 넣음]', `지문: ${activeHash(list)} · 지금 결정 ${list.filter(d => d.status === 'active').length}줄 · 바뀐 결정 ${list.filter(d => d.status === 'reversed').length}줄`,
    '요약과 장부가 다르면 장부가 맞다. 장부에 이름이 나오는 도구·채널·제품을 건드리기 전에 그 칸을 다시 읽어.'];
  const cut = s => (s.length > 220 ? s.slice(0, 219) + '…' : s);
  const rev = list.filter(d => d.status === 'reversed').map(d => `- ${cut(d.text)}`);
  const act = list.filter(d => d.status === 'active').reverse().map(d => `- ${d.area ? d.area + ': ' : ''}${cut(d.text)}`);
  const lines = [...head, '바뀐 결정 (다시 꺼내지 않기):', ...rev, '지금 결정 (새 것부터):'];
  let size = lines.join('\n').length, put = 0;
  for (const a of act) { if (size + a.length + 1 > max) break; lines.push(a); size += a.length + 1; put++; }
  if (put < act.length) lines.push(`… (나머지 ${act.length - put}줄은 장부 원본에)`);
  return lines.join('\n');
}

// 도구 호출에서 맞춰 볼 것만 꺼낸다: 도구 이름, 셸 명령의 프로그램 이름들, 경로 칸
function targets(toolName, input = {}) {
  const names = new Set([String(toolName || '').toLowerCase()]);
  const paths = [];
  const cmd = typeof input.command === 'string' ? input.command : '';
  if (cmd) {
    for (const seg of cmd.split(/&&|\|\||[;|\n]/)) {
      const words = seg.trim().split(/\s+/).filter(w => !/^[A-Z_][A-Z0-9_]*=/.test(w));
      if (words[0]) names.add(words[0].replace(/^["']|["']$/g, '').split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, ''));
      for (const w of words.slice(1)) if (/[\\/]/.test(w)) paths.push(w.replace(/^["']|["']$/g, ''));
    }
  }
  for (const k of ['file_path', 'path', 'notebook_path', 'cwd', 'directory', 'dir', 'target', 'url']) if (typeof input[k] === 'string') paths.push(input[k]);
  return { names: [...names].filter(Boolean), paths: paths.map(p => p.replace(/\\/g, '/').toLowerCase()) };
}

// 바뀐 결정이 이름 붙인 도구·경로를 건드리나: { hit: false } | { hit: true, id, rule, text }
function check(list, toolName, input) {
  const t = targets(toolName, input);
  for (const d of list) {
    if (d.status !== 'reversed' && !d.deny.length) continue;
    for (const rule of d.deny) {
      const isPath = rule.includes('/');
      const ok = isPath ? t.paths.some(p => p.includes(rule.replace(/\\/g, '/'))) : t.names.some(n => n === rule || n.split(/[_:.-]/).includes(rule));
      if (ok) return { hit: true, id: d.id, rule, text: d.text.slice(0, 200) };
    }
  }
  return { hit: false };
}

function log(file, entry, { io = fs, now = () => new Date() } = {}) {
  if (!file || !plainFile(file, io)) return;   // 기록 파일이 링크로 바뀌었으면 바깥 파일에 덧붙이지 않는다
  try {
    try { if (io.statSync(file).size > MAX_LOG) io.renameSync(file, file + '.1'); } catch { /* 없음 */ }
    io.mkdirSync(path.dirname(file), { recursive: true });
    io.appendFileSync(file, JSON.stringify({ at: now().toISOString(), ...entry }) + '\n');
  } catch { /* 기록은 덤 */ }
}

// 2주 셈(몰트북·README 보고용): 기간 안의 기록에서 숫자만
function tally(file, { since = 0, io = fs } = {}) {
  // hitsAfterReinject(제이미 #6291): 압축 뒤 장부를 다시 넣었는데도 같은 세션에서 접은 일을 건드린 횟수 — 3단계(확인 번호)가 필요한지 보는 숫자
  const out = { starts: 0, compactPins: 0, reinjects: 0, hits: 0, denied: 0, hitsAfterReinject: 0, byRule: {} };
  const reinjected = new Set();
  let raw = ''; try { raw = String(io.readFileSync(file, 'utf8')); } catch { return out; }
  for (const line of raw.split('\n')) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || Date.parse(e.at) < since) continue;
    if (e.ev === 'pre-compact') out.compactPins++;
    else if (e.ev === 'session-start') { if (e.source === 'compact' || e.source === 'clear') { out.reinjects++; if (e.session) reinjected.add(e.session); } else out.starts = (out.starts || 0) + 1; }
    else if (e.ev === 'pre-tool' && e.hit) { out.hits++; if (e.denied) out.denied++; out.byRule[e.rule] = (out.byRule[e.rule] || 0) + 1; if (reinjected.has(e.session)) out.hitsAfterReinject++; }
  }
  return out;
}

module.exports = { strictFor, plainFile, START, END, section, parse, activeHash, snapshot, targets, check, log, tally };
