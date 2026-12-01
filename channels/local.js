'use strict';
// 한집 자체 대화 창구 — 새 채팅방·1:1·프로젝트(방장 2026-11-08 "프로젝트나 새 채팅방도 있으면 편할 테고").
// 세라톡 전체방은 세라톡 플러그인 그대로, 이 창구는 한집 안(.local/data/rooms)에만 저장한다.
// - 글 번호는 LOCAL_BASE(10억)부터: 세라톡 글 번호와 절대 안 겹친다(연결기는 글 번호로 일을 구분).
// - 부름 = 방장 글이 @식구 하거나, 1:1 방(그 식구와 둘만)에 방장이 쓴 글. 식구 글·인용은 부름이 아니다.
// - 프로젝트 = 작업 폴더가 고정된 방. 폴더는 <작업 루트>/projects/<이름> 안에만 만든다
//   (방장의 다른 Git 폴더에 한집 증거 커밋이 섞이지 않게).
// - 첨부는 그 일의 작업 폴더(프로젝트면 프로젝트 폴더)의 '첨부' 안에 저장 → 식구가 그대로 읽는다.
// - 프로젝트 대화방(thread, ): 프로젝트 방 자체가 "일반" 대화방, 그 밑에 대화방을 더 만든다.
//   폴더·지침·진행기록·GitHub는 프로젝트 것을 같이 쓰고, 대화만 나뉜다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { mentions } = require('./seratalk');

const LOCAL_BASE = 1_000_000_000;
const ROOM_ID = /^[a-z0-9]{6,24}$/;
const NAME = /^[\p{L}\p{N} _().,-]{1,40}$/u;
const FILE_NAME = /^[^\\/:*?"<>|\x00-\x1f]{1,120}$/;
const fail = code => Object.assign(new Error(code), { code });
// 방별 기억 단계: 가볍게(기존 그대로)·표준·깊게 — 글은 하나당 500자까지
const MEMORY = { light: { count: 10, chars: 3000 }, standard: { count: 25, chars: 8000 }, deep: { count: 50, chars: 16000 } };

function createLocalChannel({ dir, owner, workers, workRoot, onCall = () => {}, onBotPost = () => {}, now = Date.now, io = fs, log = () => {} } = {}) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || typeof workRoot !== 'string' || !path.isAbsolute(workRoot)) throw fail('LOCAL_CONFIG');
  const metaFile = path.join(dir, 'rooms.json');
  const msgDir = path.join(dir, 'rooms');
  io.mkdirSync(msgDir, { recursive: true });
  let meta = { next: LOCAL_BASE + 1, rooms: [], read: {} };
  try { const m = JSON.parse(io.readFileSync(metaFile, 'utf8')); if (m && Array.isArray(m.rooms)) meta = { read: {}, ...m }; } catch { /* 처음 */ }
  const cache = new Map(); // room id → messages
  const index = new Map(); // message id → room id
  const save = () => { io.writeFileSync(metaFile + '.tmp', JSON.stringify(meta, null, 1)); io.renameSync(metaFile + '.tmp', metaFile); };
  const roomFile = id => path.join(msgDir, id + '.jsonl');
  function messages(id) {
    if (cache.has(id)) return cache.get(id);
    let list = [];
    try { list = io.readFileSync(roomFile(id), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { /* 빈 방 */ }
    cache.set(id, list);
    for (const m of list) index.set(m.id, id);
    return list;
  }
  for (const r of meta.rooms) messages(r.id);
  const room = id => meta.rooms.find(r => r.id === id) || null;
  // 방 번호를 붙여 같은 이름·보관된 프로젝트와 폴더가 겹치지 않게(검토 P2)
  const projectFolder = (name, id) => path.join(workRoot, 'projects', name.replace(/[ ().,]/g, '_') + '-' + id.slice(0, 6));

  // 대화방이면 그 프로젝트, 프로젝트면 자기 자신
  const projectRoom = r => (r?.kind === 'thread' ? room(r.parent) : r?.kind === 'project' ? r : null);
  function create({ kind = 'chat', name, with: partner, repo = null, parent = null } = {}) {
    if (!['chat', 'project', 'dm', 'thread'].includes(kind)) throw fail('ROOM_KIND');
    if (kind === 'thread') {
      const pr = room(String(parent || ''));
      if (!pr || pr.kind !== 'project' || pr.archived) throw fail('ROOM_MISSING');
      name = String(name || '').trim(); if (!NAME.test(name)) throw fail('ROOM_NAME');
      if (name === '일반' || meta.rooms.some(r => r.kind === 'thread' && r.parent === pr.id && r.name === name)) throw fail('ROOM_EXISTS');
      const t = { id: crypto.randomBytes(6).toString('hex'), kind, name, parent: pr.id, created: new Date(now()).toISOString() };
      meta.rooms.push(t); save(); return { ...t };
    }
    if (kind === 'dm') {
      if (!workers().includes(partner)) throw fail('ROOM_MEMBER');
      const found = meta.rooms.find(r => r.kind === 'dm' && r.with === partner);
      if (found) return { ...found };
      name = partner;
    }
    name = String(name || '').trim();
    if (!NAME.test(name)) throw fail('ROOM_NAME');
    if (kind !== 'dm' && meta.rooms.some(r => r.kind === kind && r.name === name && !r.archived)) throw fail('ROOM_EXISTS');
    const r = { id: crypto.randomBytes(6).toString('hex'), kind, name, created: new Date(now()).toISOString() };
    if (kind === 'dm') r.with = partner;
    if (kind === 'project') {
      r.folder = projectFolder(name, r.id);
      // GitHub 연결 프로젝트: 폴더는 clone이 만든다(연결 끝날 때까지 글쓰기 막음). 아니면 빈 폴더.
      if (repo && typeof repo.name === 'string' && typeof repo.url === 'string') { r.repo = { name: repo.name, url: repo.url }; r.link = 'linking'; }
      else io.mkdirSync(r.folder, { recursive: true });
    }
    meta.rooms.push(r); save();
    return { ...r };
  }
  function rename(id, name) {
    const r = room(id); if (!r || r.kind === 'dm') throw fail('ROOM_MISSING');
    name = String(name || '').trim(); if (!NAME.test(name)) throw fail('ROOM_NAME');
    if (r.kind === 'thread' && (name === '일반' || meta.rooms.some(x => x.kind === 'thread' && x.parent === r.parent && x.name === name && x.id !== r.id))) throw fail('ROOM_EXISTS');
    r.name = name; save(); return { ...r }; // 프로젝트 폴더는 그대로(이름만)
  }
  // 연결 결과 기록: linked(branch) / failed(error code)
  function setLink(id, { status, error, branch } = {}) {
    const r = room(id); if (!r || !r.repo) throw fail('ROOM_MISSING');
    r.link = ['linking', 'linked', 'failed'].includes(status) ? status : 'failed';
    if (branch) r.branch = String(branch).slice(0, 100); else delete r.branch;
    if (r.link === 'failed') r.linkError = String(error || 'REPO_CLONE').slice(0, 40); else delete r.linkError;
    save(); return { ...r };
  }
  // 이 폴더가 GitHub에 연결된 프로젝트 폴더인지(한집 기록으로만 판단 — 폴더 안 파일로 바뀌지 않게)
  const projectOf = folder => meta.rooms.find(r => r.kind === 'project' && r.folder && path.resolve(r.folder) === path.resolve(String(folder || ''))) || null;
  const linked = folder => { const r = projectOf(folder); return !!(r && r.repo && r.link === 'linked'); };
  function archive(id, on = true) { const r = room(id); if (!r) throw fail('ROOM_MISSING'); r.archived = !!on; save(); return { ...r }; }
  // 방 설정("필요한 것만"): 설명(프로젝트)·지침(이 방에서 일하는 식구가 매번 읽음)·알림 끄기
  function update(id, { description, instructions, muted, memory } = {}) {
    const r = room(id); if (!r) throw fail('ROOM_MISSING');
    if (description !== undefined) { const d = String(description).replace(/[\x00-\x1f]/g, ' ').trim(); if (d.length > 200) throw fail('ROOM_DESC'); if (d) r.description = d; else delete r.description; }
    if (instructions !== undefined) { const t = String(instructions).replace(/\r\n/g, '\n').trim(); if (t.length > 2000) throw fail('ROOM_INSTRUCTIONS'); if (t) r.instructions = t; else delete r.instructions; }
    if (muted !== undefined) { if (muted) r.muted = true; else delete r.muted; }
    if (memory !== undefined) { if (!MEMORY[memory]) throw fail('ROOM_MEMORY'); if (memory === 'light') delete r.memory; else r.memory = memory; }
    save(); return { ...r };
  }
  // 방 지우기: 목록에서 빼고 대화 기록은 한집 안 보관함(rooms-trash)으로 옮긴다(영구 삭제 아님).
  // 프로젝트 폴더는 여기서 안 건드림 — 휴지통으로 보낼지는 호출하는 쪽(방장 확인)이 정한다.
  function trashOne(r) {
    const trash = path.join(dir, 'rooms-trash'); io.mkdirSync(trash, { recursive: true });
    const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-');
    try { io.renameSync(roomFile(r.id), path.join(trash, `${r.id}-${stamp}.jsonl`)); } catch { /* 글 없던 방 */ }
    io.writeFileSync(path.join(trash, `${r.id}-${stamp}.room.json`), JSON.stringify(r, null, 1));
    for (const m of cache.get(r.id) || []) index.delete(m.id);
    cache.delete(r.id); delete meta.read[r.id];
    meta.rooms.splice(meta.rooms.findIndex(x => x.id === r.id), 1);
  }
  function remove(id) {
    const r = room(id); if (!r) throw fail('ROOM_MISSING');
    if (r.kind === 'project') for (const t of meta.rooms.filter(x => x.kind === 'thread' && x.parent === r.id)) trashOne(t); // 대화방도 같이 보관함으로
    trashOne(r); save();
    return { ...r };
  }
  // 이 글이 쓰인 방의 지침(일꾼 안내에 넣음)
  // 이 글이 속한 방(프로젝트 방이면 프로젝트) 이름 — 기억의 범위로 쓴다
  const nameFor = msgId => { const r = projectRoom(room(index.get(msgId))) || room(index.get(msgId)); return r?.name || ''; };
  const instructionsFor = msgId => { const r = projectRoom(room(index.get(msgId))) || room(index.get(msgId)); return r?.instructions ? { room: r.name, text: r.instructions } : null; };
  // 이 글 앞의 같은 대화방 최근 글(부른 식구에게 참고로) — 글 수·글자 수 상한이 있어 쌓이지 않는다
  // 기억 단계(카운슬): 방마다 최근 글을 얼마나 넘길지. 길수록 매번 더 많이 읽어서 느리고 사용량이 늘어요.
  function recentFor(msgId, opts = {}) {
    const roomId = index.get(msgId); if (!roomId) return [];
    const lv = MEMORY[room(roomId)?.memory] || MEMORY.light;
    const { count = lv.count, chars = lv.chars } = opts;
    const list = messages(roomId), at = list.findIndex(m => m.id === msgId); if (at < 0) return [];
    const out = []; let total = 0;
    for (let i = at - 1; i >= 0 && out.length < count; i--) {
      const m = list[i], text = String(m.text || '').slice(0, 500);
      if (total + text.length > chars) break;
      out.unshift({ from: m.from, role: m.role, at: m.at, text }); total += text.length;
    }
    return out;
  }
  // GitHub 없이 만든 프로젝트를 나중에 연결: 연결 중 표시만(실제 연결은 호출하는 쪽)
  function startLink(id, repo) {
    const r = room(id); if (!r || r.kind !== 'project') throw fail('ROOM_MISSING');
    if (r.repo && r.link !== 'failed') throw fail('ROOM_LINKED');
    r.repo = { name: repo.name, url: repo.url }; r.link = 'linking'; delete r.linkError; save(); return { ...r };
  }

  function append(roomId, m) {
    const list = messages(roomId);
    list.push(m); index.set(m.id, roomId);
    io.appendFileSync(roomFile(roomId), JSON.stringify(m) + '\n');
    if (list.length > 5000) cache.delete(roomId); // 메모리 아끼기(파일은 그대로)
  }
  // 이 글로 일할 폴더: 프로젝트면 프로젝트 폴더, 아니면 작업 루트/job-<글 번호>
  function folderFor(id) {
    const r = projectRoom(room(index.get(id)));
    return r?.folder ? r.folder : path.join(workRoot, 'job-' + id);
  }
  function saveFiles(id, files) {
    const saved = [];
    if (!Array.isArray(files) || !files.length) return saved;
    if (files.length > 10) throw fail('FILE_COUNT');
    const target = path.join(folderFor(id), '첨부');
    io.mkdirSync(target, { recursive: true });
    for (const f of files) {
      const name = String(f?.name || '').trim();
      if (!FILE_NAME.test(name) || name === '.' || name === '..' || /^\./.test(name)) throw fail('FILE_NAME');
      const bytes = Buffer.from(String(f.data || ''), 'base64');
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw fail('FILE_SIZE');
      let out = path.join(target, name), n = 1;
      while (io.existsSync(out)) out = path.join(target, name.replace(/(\.[^.]*)?$/, m => `(${n++})${m}`));
      io.writeFileSync(out, bytes, { flag: 'wx' });
      saved.push('첨부/' + path.basename(out));
    }
    return saved;
  }

  // 방장 글 쓰기(한집 화면). 부름이면 onCall(식구, 글 번호).
  function say(roomId, text, { files = [], replyTo, auto = null, call = null, fresh = false, paced = false, readOnly = false } = {}) {
    const r = room(roomId);
    if (!r || r.archived) throw fail('ROOM_MISSING');
    const pr = projectRoom(r);
    if (r.kind === 'thread' && (!pr || pr.archived)) throw fail('ROOM_MISSING');
    if (pr?.repo && pr.link !== 'linked') throw fail('ROOM_LINKING'); // GitHub 받는 중·실패면 일 안 시킴 // GitHub 받는 중·실패면 일 안 시킴
    text = String(text || '').trim();
    if ((!text && !files.length) || text.length > 8000) throw fail('TEXT');
    const id = meta.next++; save();
    index.set(id, roomId); // 첨부 폴더 계산용(먼저)
    const attached = saveFiles(id, files);
    const names = workers();
    // 1:1은 늘 그 식구, 그 밖엔 @이름 — @이 없고 식구 글에 ↩답장이면 그 식구
    const replyFrom = Number.isSafeInteger(replyTo) && index.get(replyTo) === roomId ? messages(roomId).find(x => x.id === replyTo) : null;
    const tagged = mentions(text, names);
    // call: 부를 식구를 정해서 넘김(카운슬 — 글 안에 인용된 @이름이 부름이 되지 않게, 교차 검토)
    const called = Array.isArray(call) ? call.filter(n => names.includes(n))
      : r.kind === 'dm' ? [r.with] : tagged.length ? tagged : replyFrom?.role === 'bot' && names.includes(replyFrom.from) ? [replyFrom.from] : [];
    const m = { id, from: owner, role: 'owner', at: new Date(now()).toISOString(), text, mentions: called,
      ...(r.kind === 'dm' ? { to: [r.with] } : {}), ...(attached.length ? { files: attached } : {}),
      ...(Number.isSafeInteger(replyTo) && index.get(replyTo) === roomId ? { replyTo } : {}),
      // 자동화가 방장 대신 올린 글(방장이 미리 정해 둔 지시) — 화면에 ⏰ 표시, 인터넷 읽기 허용 여부
      // fresh(혼자 카운슬): 이 글은 방 대화 세션을 잇지 않고 새 세션으로 처리
      ...(fresh === true ? { fresh: true } : {}),
      // paced(카운슬): 부름 수가 정해져 있고 하루 상한은 그대로 거치는 글 — 10분 창 상한에서만 뺌
      ...(paced === true ? { paced: true } : {}),
      // readOnly(1.8 읽기 전용 회의): 이 부름은 말만 — 프로그램을 읽기 전용으로 띄움(파일·셸 쓰기 막음)
      ...(readOnly === true ? { readOnly: true } : {}),
      ...(auto && typeof auto.id === 'string' ? { auto: { id: auto.id, name: String(auto.name || '').slice(0, 40), web: !!auto.web } } : {}) };
    append(roomId, m);
    meta.read[roomId] = id; save();
    for (const name of called) { try { onCall(name, id); } catch { log('local onCall error'); } }
    return { ...m };
  }

  return Object.freeze({
    LOCAL_BASE, owns: id => Number.isSafeInteger(id) && id > LOCAL_BASE,
    rooms: () => meta.rooms.map(r => {
      const list = messages(r.id), last = list[list.length - 1];
      return { ...r, last: last ? { from: last.from, text: String(last.text || '').slice(0, 80), at: last.at, id: last.id } : null,
        unread: list.filter(m => m.id > (meta.read[r.id] || 0) && m.from !== owner).length };
    }),
    room, create, rename, archive, update, remove, instructionsFor, nameFor, recentFor, startLink, say, folderFor, setLink, projectOf, linked,
    feed: (roomId, limit = 60) => messages(roomId).slice(-limit).map(m => ({ ...m })),
    older: (roomId, before, limit = 60) => { const b = Number(before); if (!Number.isSafeInteger(b)) return []; return messages(roomId).filter(m => m.id < b).slice(-Math.min(Math.max(limit | 0, 1), 200)).map(m => ({ ...m })); },
    markRead(roomId) { const list = messages(roomId); if (list.length) { meta.read[roomId] = list[list.length - 1].id; save(); } },
    // 이 글이 자동화 글인지(자동화 일에 한집 상황을 붙이려고)
    // 대화방인지: 보통 대화방·1:1방의 사람 글이면 그 방 id(대화 모드), 프로젝트·쓰레드·자동화 글이면 null(일감 모드)
    chatRoomOf(id) { const roomId = index.get(id); const r = roomId && room(roomId); if (!r || !['chat', 'dm'].includes(r.kind)) return null; const m = messages(roomId).find(x => x.id === id); return m && !m.auto && !m.fresh && !(Array.isArray(m.files) && m.files.length) ? r.id : null; }, // 첨부가 있으면 일감 모드(첨부는 job 폴더에 저장되므로)
    pacedOf(id) { const roomId = index.get(id); const m = roomId && messages(roomId).find(x => x.id === id); return m?.paced === true; },
    autoOf(id) { const roomId = index.get(id); const m = roomId && messages(roomId).find(x => x.id === id); return m?.auto ? { ...m.auto } : null; },
    // 연결기용 메타데이터(본문 없음)
    envelope(id) {
      const roomId = index.get(id); if (!roomId) return null;
      const m = messages(roomId).find(x => x.id === id);
      return m && { from: m.from, to: m.to || [], room: undefined, mentions: m.mentions || [] };
    },
    // 식구용: 방장 글만(부른 식구가 읽음). 첨부는 파일 이름만 알려 줌(내용은 작업 폴더에 있음)
    reader(name) {
      return id => {
        const roomId = index.get(id); const m = roomId && messages(roomId).find(x => x.id === id);
        if (!m || m.role !== 'owner' || !(m.mentions || []).includes(name)) return null;
        const extra = m.files?.length ? `\n\n(첨부: ${m.files.join(', ')} — 작업 폴더 안)` : '';
        // 자동 진행은 PLAN.md(멤버가 쓴 계획)에서 온 글 — "방장이 정한 자동화"로 보이면 안 됨(교차 검토 메모)
        const head = !m.auto ? '' : m.auto.id === 'autopilot' ? '[자동 진행 · PLAN.md에서 온 할 일 — 방장의 새 지시 아님]\n' : `[방장이 미리 정해 둔 자동화 · ${m.auto.name}]\n`;
        return { from: m.from, text: head + m.text + extra, room: undefined, web: !!m.auto?.web, ...(m.readOnly === true ? { readOnly: true } : {}) };
      };
    },
    // 알림 글(식구 없이): 리마인더 등. 부름 아님.
    notice(roomId, text, { auto = null } = {}) {
      const r = room(roomId); if (!r || r.archived) throw fail('ROOM_MISSING');
      const id = meta.next++; save();
      const m = { id, from: '한집', role: 'system', at: new Date(now()).toISOString(), text: String(text || '').slice(0, 4000),
        ...(auto ? { auto: { id: String(auto.id), name: String(auto.name || '').slice(0, 40) } } : {}) };
      append(roomId, m); return { ...m };
    },
    async reply(as, { text, reply_to }) {
      const roomId = index.get(reply_to); if (!roomId) throw fail('ROOM_MISSING');
      const id = meta.next++; save();
      append(roomId, { id, from: as.name, role: 'bot', at: new Date(now()).toISOString(), text: String(text || ''), replyTo: reply_to });
      try { onBotPost({ room: room(roomId), from: as.name, text: String(text || ''), id, replyTo: reply_to }); } catch { /* 알림 실패가 답을 막지 않게 */ }
    },
  });
}

module.exports = { MEMORY, createLocalChannel, LOCAL_BASE };
