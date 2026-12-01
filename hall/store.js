// 세라톡 저장소: 전부 이 PC의 data/ 폴더에만 저장한다. 외부 의존성 없음.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { extractMentions } = require('./mentions');
const { createTranslator } = require('../shared/i18n');
const { validAvatarPath } = require('./avatar');
const { taskFields, taskView, requireAssignee, fail } = require('./task-fields');

const MAX_TEXT = 8000;
// 글 상한(Defense Factory: 봇 글이 끝없이 쌓임). 방장 글에는 없음. 하루 = UTC 날짜.
const DAILY_MSGS = 600, DAILY_BYTES = 1500000, DAILY_ALL_BOTS = 3000;
const UNREAD_MAX = 200, UNREAD_BYTES = 120000;   // 한 번에 돌려주는 안 읽은 글(개수·글자 크기)
// 오래된 글 보관(Defense Factory: 글 파일·메모리가 끝없이 커짐): 최근 글만 messages.jsonl과 메모리에 두고,
// 나머지는 archive/messages-YYYY-MM.jsonl 로 옮긴다(지우지 않음). 여유분(slack)을 넘을 때만 한 번에 정리.
const KEEP = Object.freeze({ msgs: 5000, slack: 1000, bytes: 16 * 1024 * 1024, slackBytes: 8 * 1024 * 1024 });
const ARCHIVE_NAME = /^messages-(?:\d{4}-\d{2}|unknown)\.jsonl$/;
// 듣는 중: 지금 wait_for_messages 중이거나 2분 안에 도구를 부름. 6시간 넘게 소식 없으면 '상태 미확인'.
const PRESENCE = { listenMs: 2 * 60e3, staleMs: 6 * 3600e3 };

function createStore(dataDir, { locale = 'ko', keep = {} } = {}) {
  const lim = (v, d) => (Number.isSafeInteger(v) && v > 0 ? v : d);
  const keepN = lim(keep.msgs, KEEP.msgs), slackN = lim(keep.slack, KEEP.slack), keepB = lim(keep.bytes, KEEP.bytes), slackB = lim(keep.slackBytes, KEEP.slackBytes);
  const t = createTranslator(locale);
  // 열쇠·비밀 글이 있는 곳: 맥·리눅스에서 나만 읽게(0700/0600, Defense Factory). 윈도는 사용자 폴더 권한을 따름
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(dataDir, 0o700); } catch { /* 윈도 등 */ }
  const msgFile = path.join(dataDir, 'messages.jsonl');
  const stateFile = path.join(dataDir, 'state.json');
  const archiveDir = path.join(dataDir, 'archive');

  const messages = [];
  let liveBytes = 0;   // messages.jsonl 크기(대략) — 정리할 때를 알려고
  if (fs.existsSync(msgFile)) {
    for (const line of fs.readFileSync(msgFile, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { messages.push(JSON.parse(line)); liveBytes += Buffer.byteLength(line, 'utf8') + 1; } catch { /* 깨진 줄은 건너뜀 */ }
    }
  }
  let state = { tasks: [], cursors: {}, profiles: {}, mentionReads: {}, lastSeen: {}, notes: '', nextTask: 1 };
  if (fs.existsSync(stateFile)) {
    try { state = { ...state, ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) }; } catch { /* 기본값 */ }
  }
  // 글 번호는 보관으로 옮긴 글까지 이어서(정리 때 state.lastId에 적어 둠 — 남은 글이 적어도 번호가 되돌아가지 않게)
  let nextMsg = Math.max(messages.length ? messages[messages.length - 1].id + 1 : 1, (Number.isSafeInteger(state.lastId) ? state.lastId : 0) + 1);
  const waiters = new Set();
  const liveSeen = new Map();
  const waiting = new Map(); // member.id → 대기 중인 wait_for_messages 수 (메모리만)

  function saveState() {
    const tmp = stateFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, stateFile);
  }
  let quotaDay = '', quotaUse = { by: {}, all: 0 };
  function quota() {
    const today = new Date().toISOString().slice(0, 10);
    if (quotaDay !== today) {
      quotaDay = today; quotaUse = { by: {}, all: 0 };
      for (let i = messages.length - 1; i >= 0; i--) {             // 오늘 것만(끝에서부터, 어제 글을 만나면 멈춤)
        const m = messages[i]; if (String(m.ts || '').slice(0, 10) !== today) break;
        if (m.role === 'owner') continue;
        const u = quotaUse.by[m.from] || (quotaUse.by[m.from] = { n: 0, bytes: 0 });
        u.n += 1; u.bytes += Buffer.byteLength(String(m.text || ''), 'utf8'); quotaUse.all += 1;
      }
    }
    return quotaUse;
  }
  function clean(text, max = MAX_TEXT) {
    if (typeof text !== 'string') throw Object.assign(new Error('text가 필요해'), { code: 'BAD_INPUT' });
    const t = text.replace(/\u0000/g, '').trim();
    if (!t) throw Object.assign(new Error('빈 글은 못 보내'), { code: 'BAD_INPUT' });
    if (t.length > max) throw Object.assign(new Error(`글이 너무 길어 (최대 ${max}자)`), { code: 'BAD_INPUT' });
    return t;
  }
  function fileView(m) {
    if(!m.files)return m;
    if(m.room==='cage') { const {files,...safe}=m;return safe; }
    return {...m,files:m.files.map(f=>storeFileView(f))};
  }
  function storeFileView(f){const stored=state.fileRecords?.[f.id];return !stored||stored.deleted ? {id:f.id,name:'지워진 파일',size:0,kind:'file',deleted:true} : {id:stored.id,name:stored.name,size:stored.size,kind:stored.kind};}
  const listeners = new Set();
  function notify(event) {
    for (const w of [...waiters]) w();
    if (event) for (const listener of [...listeners]) {
      try { Promise.resolve(listener(event)).catch(() => {}); } catch { /* observers cannot stop writes */ }
    }
  }

  // ---------- 오래된 글 보관 ----------
  const archiveFileOf = m => { const d = String(m.ts || '').slice(0, 7); return `messages-${/^\d{4}-\d{2}$/.test(d) ? d : 'unknown'}.jsonl`; };
  // 오래된 달부터. 날짜 없는 옛 글(unknown)은 맨 앞(가장 오래된 것으로 봄)
  const archiveFiles = () => { try { const all = fs.readdirSync(archiveDir).filter(f => ARCHIVE_NAME.test(f)).sort(); return [...all.filter(f => f.includes('unknown')), ...all.filter(f => !f.includes('unknown'))]; } catch { return []; } };
  // 순서가 중요하다(글을 잃지 않게): ① 보관 파일에 덧붙임 → ② 남길 글로 새 파일을 써서 바꿔치기 → ③ 메모리.
  // ①과 ② 사이에 꺼지면 같은 글이 보관 파일에 한 번 더 들어갈 수 있다 — 읽을 때 번호로 한 번만 센다.
  // 고정한 글·끝나지 않은 할 일에 묶인 글·첨부 글은 오래돼도 남긴다(화면·할 일이 그 글을 찾음).
  function compact() {
    if (messages.length <= keepN + slackN && liveBytes <= keepB + slackB) return 0;
    const sizes = messages.map(m => Buffer.byteLength(JSON.stringify(m), 'utf8') + 1);
    let cut = messages.length, bytes = 0;
    while (cut > 0 && messages.length - cut < keepN && (cut === messages.length || bytes + sizes[cut - 1] <= keepB)) { cut--; bytes += sizes[cut]; }
    if (cut <= 0) return 0;
    const hold = new Set([...(state.pins || []), ...state.tasks.filter(x => x.status !== 'done' && Number.isSafeInteger(x.message_id)).map(x => x.message_id)]);
    const old = [], stay = [];
    for (let i = 0; i < cut; i++) (hold.has(messages[i].id) || messages[i].files?.length ? stay : old).push(messages[i]);
    if (!old.length) return 0;
    const byFile = new Map();
    for (const m of old) { const f = archiveFileOf(m); if (!byFile.has(f)) byFile.set(f, []); byFile.get(f).push(JSON.stringify(m)); }
    fs.mkdirSync(archiveDir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(archiveDir, 0o700); } catch { /* 윈도 등 */ }
    for (const [f, lines] of byFile) fs.appendFileSync(path.join(archiveDir, f), lines.join('\n') + '\n', { mode: 0o600 });
    const rest = [...stay, ...messages.slice(cut)];
    const body = rest.map(m => JSON.stringify(m)).join('\n') + '\n';
    const tmp = msgFile + '.tmp';
    fs.writeFileSync(tmp, body, { mode: 0o600 });
    fs.renameSync(tmp, msgFile);
    messages.splice(0, messages.length, ...rest);
    liveBytes = Buffer.byteLength(body, 'utf8');
    // 보관된 글에 딸린 읽음 표시는 더 쓸 데가 없다(방장 '부름 읽음' 목록이 끝없이 길어지던 것)
    const live = new Set(rest.map(m => m.id));
    for (const k of Object.keys(state.mentionReads || {})) state.mentionReads[k] = (state.mentionReads[k] || []).filter(id => live.has(id));
    state.lastId = nextMsg - 1;
    saveState();
    return old.length;
  }
  const safeCompact = () => { try { return compact(); } catch { return 0; } };   // 정리에 실패해도 글쓰기는 계속(다음에 다시)
  // 보관 파일에서 찾기: 최근 달부터, need개가 모이면 멈춤. 같은 번호는 한 번만.
  function fromArchive(pred, need) {
    const got = new Map();
    for (const f of archiveFiles().reverse()) {
      let text = ''; try { text = fs.readFileSync(path.join(archiveDir, f), 'utf8'); } catch { continue; }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m && Number.isSafeInteger(m.id) && !got.has(m.id) && pred(m)) got.set(m.id, m);
      }
      if (got.size >= need) break;
    }
    return [...got.values()];
  }
  safeCompact();   // 켤 때 한 번(이미 크게 쌓여 있던 집)

  // 이 사람이 볼 수 있는 글인가: 전체방 글, 본인이 보냈거나 받는 사람에 든 글. 방장은 모든 글을 본다.
  // 격리방(room 'cage') 글: 손님·방장만 자동으로 본다. 우리 봇은 read_cage로만(자료로 감싸서) 본다.
  function visible(m, member, { cage = false } = {}) {
    if ((state.deletedMessages||[]).includes(m.id)) return false;
    if (member.role === 'owner') return true;
    const inCage = m.room === 'cage';
    if (member.role === 'guest') { if (!inCage) return false; }
    else if (inCage !== cage) return false;
    if (!m.to || !m.to.length) return true;
    return m.from === member.name || m.to.includes(member.name);
  }

  function linkedMessage(task, actor, members) {
    const m = messages.find(m => m.id === task.message_id);
    const assignee = members.find(m => m.name === task.owner && !m.disabled);
    return m && m.room !== 'cage' && visible(m, actor) &&
      (!task.owner || (assignee && visible(m, assignee))) ? m : undefined;
  }
  function linkMessage(task, args, actor, members) {
    if (args.message_id === undefined) return;
    const candidate = { ...task, message_id: args.message_id };
    if (!Number.isSafeInteger(args.message_id) || !linkedMessage(candidate, actor, members))
      fail(t('waker.invalidLink'));
    task.message_id = args.message_id;
  }

  return {
    ownerMessages() { return messages.filter(m => !(state.deletedMessages || []).includes(m.id)).map(m => this.fileView ? this.fileView(m) : m); },
    messages, state, fileView, notify,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    saveFileRecords(records){const prev=state.fileRecords;state.fileRecords=records;try{saveState();}catch(e){state.fileRecords=prev;throw e;}notify();},
    // 첨부 글을 지우면 고정도 같이 푼다. 안 그러면 보이지도 않는 글이 고정 20칸을 차지한다.
    deleteFileMessage(member,id){
      if(member.role!=='owner')fail('방장만 삭제할 수 있어.','FORBIDDEN');
      const m=messages.find(m=>m.id===id);
      if(!m?.files?.length)fail('첨부 글만 삭제할 수 있어.');
      state.deletedMessages=[...new Set([...(state.deletedMessages||[]),id])];
      state.pins=(state.pins||[]).filter(x=>x!==id);
      saveState();notify();
    },
    pin(member, id, pinned) {
      if (member.role !== 'owner') fail('방장만 고정할 수 있어.', 'FORBIDDEN');
      if (!Number.isSafeInteger(id) || typeof pinned !== 'boolean') fail('잘못된 글 번호');
      // 삭제는 state.deletedMessages(묘비)로 표시한다. 지워진 글은 다시 고정할 수 없다.
      const gone = (state.deletedMessages || []).includes(id);
      if (pinned && (gone || !messages.some(m => m.id === id))) fail('잘못된 글 번호');
      const pins = new Set(state.pins || []);
      if (pinned) pins.add(id); else pins.delete(id);   // 풀기는 지워진 글에도 허용(정리용)
      if (pins.size > 20) fail('고정 글은 최대 20개예요.');
      state.pins = [...pins]; saveState(); notify();
    },
    // 오늘 이 식구가 쓴 글 수·크기(방장 제외). 켤 때 한 번 세고, 그 뒤로는 더해 간다.
    dailyUse(member) { const u = quota(); return { ...(u.by[member.name] || { n: 0, bytes: 0 }), all: u.all, limits: { msgs: DAILY_MSGS, bytes: DAILY_BYTES, all: DAILY_ALL_BOTS } }; },
    addMessage(member, { text, to, reply_to, room, files }, members, extra = {}) {
      const names = new Set(members.map(x => x.name));
      let target = null;
      const cage = member.role === 'guest' || room === 'cage';
      if (member.role === 'guest' && Array.isArray(to) && to.length) throw Object.assign(new Error('이 방에서는 전체 대화만 돼'), { code: 'BAD_INPUT' });
      if (Array.isArray(to) && to.length) {
        target = [...new Set(to.map(String))].filter(n => n !== member.name);
        const unknown = target.filter(n => !names.has(n));
        if (unknown.length) throw Object.assign(new Error('없는 이름: ' + unknown.join(', ')), { code: 'BAD_INPUT' });
      }
      let attached;
      if(files!==undefined){
        if(member.role!=='owner'||cage)fail('전체방 방장 글에만 첨부할 수 있어.','FORBIDDEN');
        if(!Array.isArray(files)||files.length>5||new Set(files).size!==files.length)fail('첨부는 최대5개예요.');
        attached=files.map(id=>{const f=state.fileRecords?.[id];if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id)||!f||f.deleted||messages.some(m=>m.files?.some(x=>x.id===id)))fail('사용할 수 없는 첨부예요.');return storeFileView(f);});
      }
      const body = clean(text);
      if (member.role !== 'owner') {
        const u = quota(), mine = u.by[member.name] || (u.by[member.name] = { n: 0, bytes: 0 }), size = Buffer.byteLength(body, 'utf8');
        if (mine.n >= DAILY_MSGS || mine.bytes + size > DAILY_BYTES || u.all >= DAILY_ALL_BOTS) fail('오늘 쓸 수 있는 글 상한에 닿았어요. 내일 다시 쓸 수 있어요.', 'DAILY_LIMIT');
        mine.n += 1; mine.bytes += size; u.all += 1;
      }
      const m = { id: nextMsg++, ts: new Date().toISOString(), from: member.name, role: member.role, text: body };
      if(attached?.length)m.files=attached;
      if (target && target.length) m.to = target;
      if (cage) m.room = 'cage';
      Object.assign(m, extra);
      m.mentions = extractMentions(m.text, members);
      if (Number.isInteger(reply_to) && messages.some(x => x.id === reply_to)) m.reply_to = reply_to;
      const line = JSON.stringify(m) + '\n';
      fs.appendFileSync(msgFile, line, { mode: 0o600 });
      messages.push(m); liveBytes += Buffer.byteLength(line, 'utf8');
      safeCompact();
      // 계속 참여(core/attend.js)가 글 내용을 봐야 함 — 전엔 번호·이름만 넘겨서 리나가 빈 줄만 받고 인사만 했음(#52, 11-14)
      notify({ type: 'message', messageId: m.id, id: m.id, from: m.from, room: m.room,
        to: m.to, mentions: m.mentions, text: m.text, reply_to: m.reply_to });
      return m;
    },
    // 안 읽은 글: 최근 것부터 UNREAD_MAX개·UNREAD_BYTES까지만 만든다(오래 떠나 있던 식구가 전부를 한 번에 받지 않게). total = 전체 수.
    unread(member) {
      const c = state.cursors[member.id] || 0;
      const out = []; let total = 0, bytes = 0;
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]; if (m.id <= c) break;
        if (m.from === member.name || !visible(m, member)) continue;
        total++;
        if (out.length < UNREAD_MAX && bytes < UNREAD_BYTES) { bytes += String(m.text || '').length; out.push(fileView(m)); }
      }
      out.reverse(); out.total = total; return out;
    },
    pendingMentions(member, now = Date.now()) {
      return messages.filter(m => m.from !== member.name && m.mentions?.includes(member.name) && visible(m, member) &&
        now - Date.parse(m.ts) >= 0 && now - Date.parse(m.ts) <= 24 * 3600e3 &&
        !messages.some(reply => reply.id > m.id && reply.from === member.name &&
          (reply.room === 'cage') === (m.room === 'cage') && visible(reply, member)))
        .slice(-5).map(fileView);
    },
    unreadMentions(member) {
      const seen = new Set(state.mentionReads[member.id] || []);
      return messages.filter(m => m.from !== member.name && m.mentions?.includes(member.name) && visible(m, member) &&
        (member.role === 'owner' ? !seen.has(m.id) : m.id > (state.cursors[member.id] || 0)));
    },
    markMentionsRead(member, ids) {
      const requested = new Set(ids);
      const seen = new Set(state.mentionReads[member.id] || []);
      for (const m of this.unreadMentions(member)) if (requested.has(m.id)) seen.add(m.id);
      state.mentionReads[member.id] = [...seen]; saveState();
    },
    markRead(member, upto) {
      const last = upto ?? (messages.length ? messages[messages.length - 1].id : 0);
      if ((state.cursors[member.id] || 0) < last) { state.cursors[member.id] = last; saveState(); }
    },
    // 최근 글. 메모리에 있는 것으로 모자라면 보관 파일에서 더 찾는다(read_messages의 before로 옛 글까지 넘겨 볼 수 있게).
    recent(member, limit = 30, before, opts) {
      const n = Math.min(Math.max(limit | 0, 1), 200);
      // after(1.8, since_id): 마지막으로 읽은 글 번호 뒤만, 오래된 것부터 n개(건너뛰지 않게) — 앱 식구 토큰 절약
      const after = Number.isSafeInteger(opts?.after) && opts.after > 0 ? opts.after : 0;
      if (after) {
        const okA = m => m.id > after && visible(m, member, opts) && (!before || m.id < before);
        const live = messages.filter(okA);
        // 메모리 앞쪽이 이미 보관으로 갔으면 보관에서 채움(번호 순으로, 빠짐없이)
        const older = messages.length && messages[0].id > after + 1 ? fromArchive(m => okA(m) && m.id < messages[0].id, 100000) : [];
        return [...older, ...live].sort((a, b) => a.id - b.id).slice(0, n).map(fileView);
      }
      const ok = m => visible(m, member, opts) && (!before || m.id < before);
      const list = messages.filter(ok);
      if (list.length >= n) return list.slice(-n).map(fileView);
      const have = new Set(list.map(m => m.id));
      const older = fromArchive(m => !have.has(m.id) && ok(m), n - list.length);
      return [...older, ...list].sort((a, b) => a.id - b.id).slice(-n).map(fileView);
    },
    // 보관 상태(화면·시험용): 메모리에 둔 글 수, 보관 파일 수
    archiveInfo() { return { live: messages.length, files: archiveFiles().length }; },
    compact: safeCompact,
    waitFor(member, ms) {
      const p = new Promise(resolve => {
        const check = () => this.unread(member).length > 0;
        if (check() || ms <= 0) return resolve();
        let timer;
        const w = () => { if (check()) { clearTimeout(timer); waiters.delete(w); resolve(); } };
        waiters.add(w);
        timer = setTimeout(() => { waiters.delete(w); resolve(); }, ms);
      });
      waiting.set(member.id, (waiting.get(member.id) || 0) + 1);
      return p.finally(() => { const n = (waiting.get(member.id) || 1) - 1; if (n > 0) waiting.set(member.id, n); else waiting.delete(member.id); this.touch(member); });
    },
    // #6 상태 표시: 도구를 부를 때마다 마지막 확인 시각을 남긴다(디스크 저장은 1분에 한 번까지).
    touch(member, now = Date.now()) {
      const prev = state.lastSeen[member.id] || 0;
      liveSeen.set(member.id, now);
      if (now - prev >= 60e3) { state.lastSeen[member.id] = now; saveState(); }
    },
    presence(member, now = Date.now()) {
      const seen = Math.max(liveSeen.get(member.id) || 0, state.lastSeen[member.id] || 0) || null;
      const listening = waiting.has(member.id) || (seen !== null && now - seen <= PRESENCE.listenMs);
      const status = listening ? 'listening' : seen !== null && now - seen <= PRESENCE.staleMs ? 'seen' : 'unknown';
      return { status, last_seen: seen ? new Date(seen).toISOString() : null };
    },
    nextChange(ms) {
      return new Promise(resolve => {
        let timer;
        const w = () => { clearTimeout(timer); waiters.delete(w); resolve(true); };
        waiters.add(w);
        timer = setTimeout(() => { waiters.delete(w); resolve(false); }, ms);
      });
    },
    listTasks(now) { return state.tasks.map(t => taskView(t, now)); },
    addTask(member, args, members = []) {
      const { title, take } = args;
      if (member.role === 'guest') fail('손님은 할 일을 바꿀 수 없어.', 'FORBIDDEN');
      const now = new Date().toISOString();
      const t = taskFields(member, args, { id: state.nextTask, title: clean(title, 200), status: take ? 'taken' : 'open',
        owner: take ? member.name : null, by: member.name, note: '', created: now, updated: now }, members);
      if (args.status !== undefined) { if (!['open', 'taken', 'stuck', 'done'].includes(args.status)) fail('잘못된 상태'); t.status = args.status; }
      if (t.status === 'done') t.done_at = now;
      requireAssignee(t);
      if (args.note !== undefined) t.note = String(args.note).trim() ? clean(String(args.note), 1000) : '';
      linkMessage(t, args, member, members);
      state.nextTask++;
      state.tasks.push(t); saveState(); notify();
      return t;
    },
    updateTask(member, args, members = []) {
      const { task_id, status, note, title } = args;
      const t = state.tasks.find(x => x.id === task_id);
      if (!t) throw Object.assign(new Error('없는 할 일 번호'), { code: 'BAD_INPUT' });
      if (args.expected_updated !== undefined && args.expected_updated !== t.updated) fail('다른 사람이 바꾼 항목이에요. 닫고 다시 열어 확인해 주세요.', 'CONFLICT');
      if (member.role === 'guest' || (member.role !== 'owner' && (t.owner ? t.owner !== member.name : (t.by !== member.name && !(t.status === 'open' && status === 'taken')))))
        throw Object.assign(new Error(`${t.owner}이(가) 맡은 일이라 못 바꿔. 메시지로 물어봐.`), { code: 'FORBIDDEN' });
      let next = { ...t, created: t.created || t.updated };
      const selfRelease = status === 'open' && t.owner === member.name;
      if (status !== undefined) {
        if (!['open', 'taken', 'stuck', 'done'].includes(status)) throw Object.assign(new Error('status는 open/taken/stuck/done'), { code: 'BAD_INPUT' });
        next.status = status;
        // Explicit self-return is allowed even for work originally assigned by the owner.
        if (selfRelease) next.owner = null;
        // Only the legacy bot claim command assigns implicitly; owner status edits never do.
        if (!next.owner && status === 'taken' && member.role === 'bot' && t.status === 'open') next.owner = member.name;
      }
      const fields = { ...args };
      if (member.role !== 'owner' && selfRelease && fields.assignee === '') delete fields.assignee;
      next = taskFields(member, fields, next, members);
      requireAssignee(next);
      if (note !== undefined) next.note = String(note).trim() ? clean(String(note), 1000) : '';
      if (title !== undefined) next.title = clean(title, 200);
      next.updated = new Date().toISOString();
      // 끝난 때(현황판·폰 달력이 '끝낸 날'로 씀): 끝남으로 바뀔 때만 적고, 다시 열면 지움
      if (next.status === 'done' && t.status !== 'done') next.done_at = next.updated;
      else if (next.status !== 'done') delete next.done_at;
      linkMessage(next, args, member, members);
      const previousStatus = t.status;
      Object.assign(t, next);
      saveState();
      const source = linkedMessage(t, member, members);
      notify({ type: 'task', messageId: source?.id, from: member.name,
        owner: t.owner, status: t.status, previousStatus });
      return t;
    },
    setProfile(member, good_at, avatar_path) {
      if (!['owner', 'bot'].includes(member.role)) fail('프로필을 바꿀 수 없어.', 'FORBIDDEN');
      if (good_at === undefined && avatar_path === undefined) fail('good_at 또는 avatar_path가 필요해.');
      const text = good_at === undefined ? undefined : clean(good_at, 200);
      if (avatar_path !== undefined && !validAvatarPath(member.id, avatar_path)) fail('avatar_path는 본인 ID 또는 ID-별칭으로 시작하는 png/jpg/webp 파일명만 가능해. 빈 문자열은 기본 이미지로 복원해.');
      if (text !== undefined) state.profiles[member.id] = text;
      if (avatar_path !== undefined) {
        state.profileAvatars ||= {};
        if (avatar_path) state.profileAvatars[member.id] = avatar_path;
        else delete state.profileAvatars[member.id];
      }
      saveState(); notify();
    },
    setNotes(text) { state.notes = clean(text, 4000); saveState(); },
    newId: () => crypto.randomBytes(4).toString('hex'),
  };
}

module.exports = { createStore, MAX_TEXT, DAILY_MSGS, DAILY_BYTES, DAILY_ALL_BOTS, UNREAD_MAX, KEEP };

