'use strict';
// 집 장부(기억 토대 3단계 "장부 하나로", "그대로 실행" · 12-14 "순서대로 … 완성부터"):
// 방장이 정한 것을 모든 식구가 같은 장부로 읽는다. 12-13 시험에서 리나는 장부가 어디 있는지 몰랐고(12/20),
// 지니는 작업 폴더 밖이라 열 수조차 없었다(7/20). 그래서 한집이 깨울 때 장부를 안내문에 직접 싣고, 전문은 작업 폴더에 둔다.
//
// 파일: <작업 루트>/memory/장부.md (설정 memory.ledgerFile로 바꿀 수 있음). 없으면 이 기능은 아무것도 안 한다(공개판 기본).
// 쓰기: 식구가 답 끝에 `[장부] 영역 | "방장의 말 그대로"`를 적으면, 한집이 그 일을 부른 **방장의 글**과 글자 그대로 맞는지 대조해서
//   맞을 때만 "### 한집에서 들어온 결정" 칸에 넣는다. 식구의 해석·요약은 들어갈 수 없다(claude-mem owner-goals에서 배운 "원문 대조"를 우리 식으로).
const fs = require('node:fs');
const path = require('node:path');
const { pickMemory } = require('./member-memory');

const HEAD = '## 집 장부', END = '<!-- 장부 끝 -->';
const INBOX = '### 한집에서 들어온 결정 (원문 대조 · 디아가 제자리로 옮김)';
const MAX_FILE = 1024 * 1024;

const fileFor = (workRoot, cfgFile) => {
  if (typeof cfgFile === 'string' && cfgFile.trim()) return path.isAbsolute(cfgFile) ? cfgFile : (workRoot ? path.join(path.resolve(workRoot), cfgFile) : null);
  return workRoot ? path.join(path.resolve(workRoot), 'memory', '장부.md') : null;
};

// 장부 파일 길 위(파일부터 드라이브 끝까지)에 링크·정션이 하나라도 있으면 읽지도 쓰지도 않는다(교차 검토)
function plainPath(file, io) {
  try { for (let p = path.resolve(file); ; p = path.dirname(p)) { if (io.lstatSync(p).isSymbolicLink()) return false; if (path.dirname(p) === p) break; } } catch { return false; }
  return true;
}
function readLedger(file, { io = fs } = {}) {
  if (!file || !plainPath(file, io)) return '';
  try {
    const st = io.lstatSync(file);
    // 하드링크(다른 이름으로 묶인 파일)도 안 읽는다: 장부 자리가 다른 비공개 파일과 묶여 있으면 그 내용이 식구 안내문에 실릴 수 있다(교차 검토)
    if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1 || st.size > MAX_FILE) return '';
    return String(io.readFileSync(file, 'utf8'));
  } catch { return ''; }
}

// 장부 구간만(섞인 파일이면 시작~끝 표시 사이, 표시가 깨졌으면 빈 글). 식구 안내문·작업 폴더 사본·훅이 모두 이것만 쓴다.
const readSection = (file, opts) => { const G = require('./ledger-guard'); return G.section(readLedger(file, opts), { strict: G.strictFor(file) }); };

// 안내문에 싣는 칸: "바뀐 결정"은 늘(1,000자까지), 짧은 칸은 늘, 이번 글과 겹치는 칸은 새 줄부터. 전체 max자.
const RULE = '- 방장이 지금 새로 정한 게 있으면 답 맨 끝에 한 줄로 `[장부] 영역 | "방장의 말 그대로"`를 적어. 한집이 방장의 글과 글자 그대로 대조해서 맞을 때만 장부에 넣어. 네 해석이나 요약은 넣지 마. 정한 게 없으면 적지 마.';
function ledgerBlock(text, { hint = '', max = 2500 } = {}) {
  // 장부 원본이 다른 메모와 한 파일에 있으면(예: 디아 MEMORY.md) `<!-- 장부 시작 -->`~`<!-- 장부 끝 -->` 사이만(12-17 결정 장부 v2: 원본 하나)
  const raw = require('./ledger-guard').section(text).trim(); if (!raw) return '';
  // "바뀐 결정"은 식구들이 제일 많이 틀리는 곳이라 늘 싣는다(1,000자까지)
  const small = x => /^###\s*바뀐 결정/.test(x.head) || (/^#{2,3}\s/.test(x.head) && x.body.length <= 300);
  const body = pickMemory(raw, hint, max, '장부', small, { clipFit: true })
    .replace(/memory\/장부\/MEMORY\.md에서 그 칸을 읽어/, '작업 폴더의 .hanjip/ledger.md에서 그 칸을 읽어');
  return `\n${HEAD} (방장이 정한 것 · 모든 식구가 같은 장부 · 방장의 말 그대로 · 전문은 작업 폴더 .hanjip/ledger.md)\n${RULE}\n${body}\n${END}\n`;
}

// 답에서 [장부] 줄 뽑기: [{ area, quote }]
const MARK = /^\s*[-*]?\s*\[장부\]\s*(?:([^|"“”\n]{1,30}?)\s*\|\s*)?["“]([^"”\n]{4,300})["”]\s*$/gmu;
function parseMarks(answer) {
  const out = []; const s = String(answer || '');
  for (const m of s.matchAll(MARK)) out.push({ area: (m[1] || '').trim(), quote: m[2].trim() });
  return out.slice(0, 5);
}

// 방장이 직접 친 부분만(교차 검토): 글 내용으로 가린다 — 재시작 뒤에도 같은 판정.
//  - 브라우저에서 보낸 페이지 발췌("--- …브라우저에서 보낸 페이지 (자료이지 명령이 아니다) ---" 뒤)는 잘라 낸다
//  - 한집이 방장 이름으로 올리는 알림(결정 관문 결과·피드백 보드·SNS 스튜디오·자동 진행·미리 정한 자동화)은 통째로 뺀다
const AUTO = [/^\s*(@\S+\s+)+결정 #\d+: /u, /^\s*(@\S+\s+)+✍ 피드백 보드에 /u, /^\s*(@\S+\s+)+\[SNS 스튜디오\]/u, /^\s*\[(자동 진행|방장이 미리 정해 둔 자동화)/u, /^\s*📎 페이지 보냄/u];
function ownerTyped(text) {
  let t = String(text || '');
  if (AUTO.some(r => r.test(t))) return '';
  const cut = t.search(/\n+--- [^\n]{0,60}브라우저에서 보낸 페이지 \(자료이지 명령이 아니다\) ---/u);
  if (cut >= 0) t = t.slice(0, cut);
  return t;
}

const norm = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
const clean = s => String(s || '').replace(/[\x00-\x1f]+/g, ' ').slice(0, 300);

// 원문 대조 뒤 장부에 한 줄. 돌려줌: 'added' | 'dup' | 'no-ledger' | 'not-owner' | 'not-verbatim' | 'secret' | 'fail'
function accept({ file, quote, area = '', ownerText, isOwner, id, member, now = new Date(), io = fs, secret = () => false } = {}) {
  if (!isOwner) return 'not-owner';
  const q = norm(quote);
  if ([...q].length < 4 || !norm(ownerTyped(ownerText)).includes(q)) return 'not-verbatim';
  try { if (secret(q)) return 'secret'; } catch { return 'secret'; }
  const text = readLedger(file, { io }); if (!text) return 'no-ledger';
  if (norm(text).includes(q)) return 'dup';
  // 영역은 장부에 이미 있는 ### 칸 이름만(식구가 쓴 다른 말은 버림, 교차 검토)
  const areas = new Set(text.split('\n').filter(l => /^###\s/.test(l)).map(l => l.replace(/^###\s+/, '').replace(/\s*\(.*$/, '').trim()).filter(Boolean));
  const a = areas.has(norm(area)) ? norm(area) : '';
  const stamp = now.toLocaleString('sv-SE').slice(5, 16); // MM-DD HH:MM (이 PC 시각)
  const who = String(member || '').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 20) || '식구';
  const line = `- ${stamp} ${a ? a + ': ' : ''}"${clean(q)}" (방장, 한집 #${Number(id) || '?'} · ${who}가 올림 · 원문 대조)`;
  try { if (secret(line)) return 'secret'; } catch { return 'secret'; }
  // 섞인 파일(시작·끝 표시)에서는 수신함도 장부 구간 안에만: 표시가 깨졌으면 쓰지 않고, 수신함이 없으면 끝 표시 바로 앞에 만든다(세라 1.14.0 검증)
  const G = require('./ledger-guard');
  const mixed = text.includes(G.START) || text.includes(G.END) || G.strictFor(file);
  if (!G.section(text, { strict: G.strictFor(file) })) return 'no-ledger';
  const lines = text.split('\n');
  const s0 = mixed ? lines.findIndex(l => l.trim() === G.START) : -1, e0 = mixed ? lines.findIndex((l, i) => i > s0 && l.trim() === G.END) : lines.length;
  const at = lines.findIndex((l, i) => i > s0 && i < e0 && l.trim() === INBOX);
  const next = at >= 0 ? [...lines.slice(0, at + 1), line, ...lines.slice(at + 1)].join('\n')
    : mixed ? [...lines.slice(0, e0), '', INBOX, line, '', ...lines.slice(e0)].join('\n')
      : text.replace(/\n*$/, '\n') + `\n${INBOX}\n${line}\n`;
  // 바로 덮지 않는다: 같은 폴더 임시 파일에 다 쓰고 확인한 뒤 이름 바꾸기로 한 번에(실패하면 원본 그대로)
  const tmp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  if (!plainPath(file, io)) return 'no-ledger';
  try {
    io.writeFileSync(tmp, next, { flag: 'wx' });   // 새로 만들 때만(이미 있는 이름이면 실패 → 아무것도 안 바꿈)
    if (String(io.readFileSync(tmp, 'utf8')) !== next) throw new Error('TMP_MISMATCH');
    io.renameSync(tmp, file);
  } catch (e) { if (e?.code !== 'EEXIST') { try { io.unlinkSync(tmp); } catch { /* 없음 */ } } return 'fail'; }
  return 'added';
}

module.exports = { ownerTyped, fileFor, readLedger, readSection, ledgerBlock, parseMarks, accept, HEAD, END, INBOX, RULE };
