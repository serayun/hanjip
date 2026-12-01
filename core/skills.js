'use strict';
// 한집 스킬: 식구에게 "이 일은 이렇게" 알려 주는 설명서(.md). "설정에서 확인하고 적용 버튼, 설명도".
// - 가족 공용: 한집 폴더 skills/ (hub skills/에서 가져옴, 한집 업데이트로 같이 새로워짐)
// - 내 스킬: .local/skills/ (방장이 화면에서 쓰거나 파일을 넣음, Git 제외)
// - 적용: .local/skills.json { apply: { "<id>": ["*"] 또는 ["디아", "지니"] } }
//   적용된 스킬은 그 식구의 작업 안내 파일(CLAUDE.md·AGENTS.md·GEMINI.md, 일꾼은 첫 지시문) 끝에 붙는다 → 다음 일부터.
const fs = require('node:fs');
const path = require('node:path');

const fail = code => Object.assign(new Error(code), { code });
const FILE = /^[\p{L}\p{N}_-]{1,60}\.md$/u;
const ID = /^(builtin|local):([\p{L}\p{N}_-]{1,60})$/u;
const MAX_FILE = 64 * 1024, MAX_TOTAL = 60 * 1024;

function meta(text, file) {
  const lines = String(text).split(/\r?\n/);
  const title = (lines.find(l => /^#\s+/.test(l)) || '# ' + file.replace(/\.md$/, '')).replace(/^#\s+/, '').trim();
  // 설명: 제목 다음의 첫 인용(>)이나 첫 문단 한 줄
  let desc = '';
  const start = lines.findIndex(l => /^#\s+/.test(l)) + 1;
  for (const l of lines.slice(start)) {
    const t = l.trim();
    if (!t) { if (desc) break; continue; }
    if (/^#/.test(t)) break;
    desc += (desc ? ' ' : '') + t.replace(/^>\s?/, '');
    if (desc.length > 220) break;
  }
  return { title: title.slice(0, 80), description: desc.slice(0, 240) };
}

function createSkills({ root, local, io = fs, workers = () => [] } = {}) {
  const dirs = { builtin: path.join(root, 'skills'), local: path.join(local, 'skills') };
  const stateFile = path.join(local, 'skills.json');
  const readState = () => { try { const s = JSON.parse(io.readFileSync(stateFile, 'utf8')); return s && typeof s.apply === 'object' ? s : { apply: {} }; } catch { return { apply: {} }; } };
  const writeState = s => { io.mkdirSync(local, { recursive: true }); io.writeFileSync(stateFile + '.tmp', JSON.stringify(s, null, 1)); io.renameSync(stateFile + '.tmp', stateFile); };
  function fileOf(id) {
    const m = ID.exec(String(id || '')); if (!m) throw fail('SKILL_ID');
    const f = path.join(dirs[m[1]], m[2] + '.md');
    try { const st = io.lstatSync(f); if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_FILE) throw 0; } catch { throw fail('SKILL_MISSING'); }
    return { kind: m[1], file: f };
  }
  // 가족 공용 스킬의 쉬운 설명(skills/index.json) — 없으면 파일 첫 줄
  const plain = () => { try { return JSON.parse(io.readFileSync(path.join(dirs.builtin, 'index.json'), 'utf8')) || {}; } catch { return {}; } };
  function list() {
    const st = readState(), out = [], idx = plain();
    for (const kind of ['builtin', 'local']) {
      let names = []; try { names = io.readdirSync(dirs[kind]).filter(n => FILE.test(n) && n !== 'README.md').sort(); } catch { /* 없음 */ }
      for (const n of names) {
        const id = `${kind}:${n.replace(/\.md$/, '')}`;
        let text = ''; try { const s = io.lstatSync(path.join(dirs[kind], n)); if (!s.isFile() || s.size > MAX_FILE) continue; text = io.readFileSync(path.join(dirs[kind], n), 'utf8'); } catch { continue; }
        const m = meta(text, n), e = kind === 'builtin' && idx[n.replace(/\.md$/, '')];
        out.push({ id, kind, title: (e && typeof e.name === 'string' && e.name) || m.title, fullTitle: m.title, description: (e && typeof e.description === 'string' && e.description) || m.description,
          suggest: e && typeof e.suggest === 'string' ? e.suggest : '', icon: e && typeof e.icon === 'string' ? e.icon.slice(0, 4) : (kind === 'local' ? '✏️' : '📄'), size: Buffer.byteLength(text), applied: st.apply[id] || [] });
      }
    }
    return out;
  }
  const view = id => io.readFileSync(fileOf(id).file, 'utf8');
  function apply(id, members) {
    fileOf(id);
    if (!Array.isArray(members)) throw fail('SKILL_MEMBERS');
    const known = workers();
    const clean = members.includes('*') ? ['*'] : [...new Set(members.map(String))];
    if (!clean.every(m => m === '*' || known.includes(m))) throw fail('SKILL_MEMBERS');
    const st = readState();
    if (clean.length) st.apply[id] = clean; else delete st.apply[id];
    writeState(st);
    return st.apply[id] || [];
  }
  function add(name, text) {
    name = String(name || '').trim();
    if (!/^[\p{L}\p{N}_-]{1,60}$/u.test(name)) throw fail('SKILL_NAME');
    text = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!text || Buffer.byteLength(text) > MAX_FILE) throw fail('SKILL_TEXT');
    if (!/^#\s/.test(text)) text = `# ${name}\n\n${text}`;
    io.mkdirSync(dirs.local, { recursive: true });
    io.writeFileSync(path.join(dirs.local, name + '.md'), text + '\n');
    return `local:${name}`;
  }
  function remove(id) {
    const { kind, file } = fileOf(id);
    if (kind !== 'local') throw fail('SKILL_BUILTIN'); // 가족 공용은 지우지 않고 "해제"만
    io.unlinkSync(file);
    const st = readState(); delete st.apply[id]; writeState(st);
    return true;
  }
  // 그 식구 안내 파일에 붙일 글(적용된 것만, 전체 60KB까지)
  // skip(title): 꺼진 플러그인의 스킬은 빼기(예: SNS 운영을 끄면 'SNS 한 번에'도 안 들어감)
  function textFor(name, skip = () => false) {
    const st = readState(); let out = '', total = 0;
    for (const [id, who] of Object.entries(st.apply)) {
      if (!who.includes('*') && !who.includes(name)) continue;
      let body; try { body = view(id); } catch { continue; }
      try { if (skip(meta(body, id).title)) continue; } catch { /* 그대로 */ }
      const block = `\n## 적용된 스킬: ${meta(body, id).title}\n${body.replace(/^#\s+.*\n/, '')}\n`;
      if (total + Buffer.byteLength(block) > MAX_TOTAL) { out += '\n(스킬이 많아 나머지는 생략 — 방장에게 알려 줘)\n'; break; }
      out += block; total += Buffer.byteLength(block);
    }
    return out;
  }
  return Object.freeze({ list, view, apply, add, remove, textFor, dirs });
}

// 한집 확장(플러그인) 목록 — 상태는 정직하게(안 만든 건 "준비 중")
const PLUGINS = Object.freeze([
  { id: 'seratalk', icon: '💬', name: '가족방', description: '모든 멤버가 함께 쓰는 방. 앱으로 참여하는 멤버도 여기로 들어와요. @이름으로 부르면 그 멤버가 일해요.', status: 'on' },
  { id: 'rooms', icon: '🏠', name: '한집 방', description: '새 채팅방·멤버 1:1·프로젝트(작업 폴더 고정). 글은 이 PC 한집 안에만 저장돼요.', status: 'on' },
  { id: 'review', icon: '📥', name: '리뷰', description: '"확인 필요"만 모아 보고, 보고서·파일·바뀐 내용을 본 뒤 확인·다시 부르기·취소.', status: 'on' },
  { id: 'memory', icon: '🧠', name: '한집 기억', description: '출처와 고친 이력이 남는 기억. 멤버가 남긴 기억은 방장이 확인한 뒤에 쓰여요. 이 PC 안에만 저장돼요.', status: 'on' },
  { id: 'schedule', icon: '⏰', name: '정기 보고·자동화', description: '아침 브리핑·하루 정리·주간 보고를 정해진 시간에. 결과는 방에, 공개는 늘 방장 승인.', status: 'on' },
  { id: 'aegis', icon: '🛡', name: '한집 아이기스', description: '프로젝트 방의 코드를 보안 점검해요. 한 AI가 찾고 다른 회사 AI가 뒤집어 본 뒤, 근거가 맞는 것만 확인됨으로. 코드는 실행하지 않아요.', status: 'on' },
  { id: 'board', icon: '📊', name: '현황판', description: '식구들이 하는 일·할 일·프로젝트 진행을 그림으로 한 장에. 폰 화면과 폰 달력(구독 주소)에서도 같이 봐요. 읽기만 해요.', status: 'on' },
  { id: 'pwa', icon: '📲', name: '앱으로 설치', description: '엣지에서 "앱으로 설치"를 누르면 작업 표시줄 아이콘과 윈도 알림이 생겨요.', status: 'on' },
  { id: 'update', icon: '🔄', name: '업데이트', description: 'tools/Hanjip-Update-Setup.bat을 한 번 실행하면 ⚙ 업데이트에서 새 버전을 받아요.', status: 'on' },
  { id: 'studio', icon: '🎬', name: '제작 방', description: '영상 3분 완성본처럼 오래 걸리는 제작. 그 방에서만 허락된 명령·공식 API, 비용 상한.', status: 'soon' },
  { id: 'channels', icon: '📡', name: '채널 연결', description: '유튜브·인스타·틱톡 공식 통로로 통계 읽기와 "게시 승인" 카드.', status: 'soon' },
]);

module.exports = { createSkills, PLUGINS, meta };
