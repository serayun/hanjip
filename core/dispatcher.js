'use strict';
const { secretKind } = require('../shared/secret-guard');
const fs = require('node:fs');
const path = require('node:path');
const { createReport } = require('./report');
const { parseResult, applyResult } = require('./result-block');
const { createTranslator } = require('../shared/i18n');

// C0: waker → queue → one worker at a time → B2 report → one SeraTalk reply.
// Message content is never carried here; workers read the message themselves.
// The dispatcher acts as the woken member (a bot may only queue and update its own rows).
// 답 길이 — 가족방 글 한도(8000) 안에서 넉넉히.
// 넘치면 주소·단어 중간이 아니라 줄·빈칸에서 자르고 잘렸다고 적음.
const ANSWER_MAX = 7000;
function clipAnswer(t) {
  t = String(t || '').trim(); if (t.length <= ANSWER_MAX) return t;
  let cut = t.slice(0, ANSWER_MAX); const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));
  if (at > ANSWER_MAX * 0.7) cut = cut.slice(0, at);
  return cut.trimEnd() + '\n…(길어서 여기까지 — 더 필요하면 "이어서"라고 해 줘)';
}
// 세라톡 글(세라톡 #N)과 한집 자체 방 글(한집 #N, 10억부터) 둘 다
const TITLE = /^(?:세라톡|가족방|한집) #(\d+)$/;

function createDispatcher({ queue, members, workers = {}, post, workRoot, getMessage = () => null,
  isStopped = () => false, cooldown = {}, now = Date.now, locale = 'en',
  writeReport = defaultWriteReport, onError = () => {}, defer = fn => setImmediate(fn), timeoutMs = 900000, timeoutFor = null, requireDirect = false, ownerOnly = false, allowBot = () => false, chairFor = () => null,
  titleFor = id => '가족방 #' + id, folderFor = null, chatFor = () => false, maxParallel = 3,
  laneOf = () => null, beforeJob = async () => {}, afterJob = async () => '', skipJob = () => false, skipPost = () => false, onAnswered = () => {}, onEnded = () => {},
  paced = () => false, selfChecked = () => false, knownSecrets = () => [] } = {}) {
  // locale은 글자나 함수(0.36: 화면 언어를 바꾸면 다음 일부터 그 언어로 보고)
  const lang = () => (typeof locale === 'function' ? locale() : locale) || 'en';
  const t = (key, values) => createTranslator(lang())(key, values);
  if (!queue || typeof members !== 'function' || typeof post !== 'function' ||
      typeof workRoot !== 'string' || !path.isAbsolute(workRoot))
    throw Object.assign(new Error(t('dispatcher.config')), { code: 'DISPATCHER_CONFIG' });
  const windowMs = Number.isSafeInteger(cooldown.windowMs) ? cooldown.windowMs : 600000;
  const maxPerWindow = Number.isSafeInteger(cooldown.max) ? cooldown.max : 3;
  // 대화 모드(가족방·1:1·채팅방 말 주고받기)는 일감보다 훨씬 자주 부름 → 따로 넉넉하게
  const chatPerWindow = Number.isSafeInteger(cooldown.chatMax) ? cooldown.chatMax : 30;
  const limitedTold = new Map(); // "sender\0member" → 마지막으로 '잠깐 쉼' 알린 시각
  const recent = new Map(); // "sender\0member" → wake timestamps (memory only)
  // 식구마다 한 줄씩(같은 식구는 한 번에 하나, 다른 식구는 동시에 — ). 전체 동시 상한 maxParallel.
  const active = new Map(); // assignee → { id, controller }
  let scheduled = false, recovered = false, idle = Promise.resolve();
  const limit = Number.isSafeInteger(maxParallel) && maxParallel > 0 ? maxParallel : Infinity;   // 0 = 상한 없음
  // Rows seen 'paused' in THIS process. Only these may be picked up again as 'running' (an owner resume).
  // A 'running' row we never saw paused = left over from a previous process → never auto-rerun.
  const seenPaused = new Set();
  const member = name => members().find(m => m.name === name && !m.disabled && m.role === 'bot') || null;
  const hasWorker = name => Object.hasOwn(workers, name) && typeof workers[name] === 'function';
  const report = error => { try { onError(error?.code || 'DISPATCHER_FAILED'); } catch { /* sink optional */ } };
  // Fail closed: only an explicit `false` means "running allowed" (undefined/null/'unknown'/throw = stopped).
  const stopped = () => { try { return isStopped() !== false; } catch { return true; } };
  const safeAllow = (env, name) => { try { return allowBot(env, name) === true; } catch { return false; } };
  const envelope = id => { try { const m = getMessage(id); return m && typeof m === 'object' ? m : null; } catch { return null; } };
  // Who may see the reply: public stays public; a private message keeps its sender + recipients only;
  // an unknown envelope goes to the owner only; cage or an empty private audience is never answered.
  function audience(messageId, actor) {
    const env = envelope(messageId), owner = members().find(m => m.role === 'owner');
    if (!env) return owner && owner.name !== actor.name ? [owner.name] : null;
    if (env.room === 'cage') return null;
    if (!Array.isArray(env.to) || env.to.length === 0) return [];
    const names = new Set([String(env.from ?? ''), ...env.to.map(String)].filter(Boolean));
    names.delete(actor.name);
    return names.size ? [...names] : null;
  }

  let closing = false;   // 1.0: 끝내는 중 — 새 일을 받지도 시작하지도 않는다(교차 검토 P1: 첫 일을 멈추자 다음 일이 시작되던 것)
  function wake(name, messageId) {
    if (closing || !hasWorker(name) || !Number.isSafeInteger(messageId) || messageId < 1 || stopped()) return false;
    const actor = member(name);
    if (!actor) return false;
    const env = envelope(messageId);
    if (env?.room === 'cage') return false; // guest-room text never becomes work
    // Work starts only when this member is addressed directly (@mention or private recipient).
    // The waker also wakes bots for every owner message; that alone must not start a job.
    // 예외(12-15 카운슬): 모임이 열려 있으면 방장이 @ 없이 쓴 글은 그 모임 진행자에게 간 것으로 본다(core/meeting.js가 판단)
    let chair = null; if (requireDirect) try { chair = chairFor(messageId); } catch { chair = null; }
    if (requireDirect && !(env?.mentions?.includes?.(name) || env?.to?.includes?.(name)) && chair !== name) return false;
    // Only the owner's own message may start paid work. A bot quoting "@일꾼" in prose (or an unknown
    // envelope) must never become a job (seen live: 지니 #862/#867 → queue #2/#3).
    // 예외("구조를 고치자"): 방장이 정해 둔 가족 봇의 직접 부름만, 연결기가 확인한 것(allowBot)에 한해.
    if (ownerOnly) {
      const owner = members().find(m => m.role === 'owner' && !m.disabled);
      if (!owner || !env || (env.from !== owner.name && !safeAllow(env, name))) return false;
    }
    const from = String(env?.from ?? '?'); // unknown sender shares one bucket
    const key = from + '\0' + name, at = now();
    const times = (recent.get(key) || []).filter(x => at - x < windowMs);
    let isChat = false; try { isChat = chatFor(messageId) === true; } catch { isChat = false; }
    // paced: 스스로 속도·하루 상한을 지키는 부름(자동 진행)은 10분 창 상한에서 뺌 — 담당·검토가 번갈아 불려 늘 걸리던 문제
    let selfPaced = false; try { selfPaced = paced(messageId) === true; } catch { selfPaced = false; }
    // 방장이 직접 부른 일은 10분 창 상한에서 뺌("10분에 3번 제약 없애. 플랜으로 하는데 무슨 문제야"):
    // 구독 플랜이라 부름마다 돈이 들지 않음. 봇끼리 부름·보낸 이를 모르는 글은 그대로 막고, 봇 부름 하루 상한도 그대로.
    let ownerCall = false; if (cooldown.ownerExempt !== false) try { ownerCall = !!env && env.botCall !== true && members().some(m => m.role === 'owner' && !m.disabled && m.name === env.from); } catch { ownerCall = false; }
    if (!selfPaced && !ownerCall && times.length >= (isChat ? chatPerWindow : maxPerWindow)) {
      recent.set(key, times);
      // 조용히 씹지 말고 방장에게 한 번 알림(같은 식구는 상한 시간 안에 한 번만)
      const owner = members().find(m => m.role === 'owner' && !m.disabled);
      if (owner && env?.from === owner.name && at - (limitedTold.get(key) || 0) >= windowMs) {
        limitedTold.set(key, at);
        const mins = Math.max(1, Math.ceil((windowMs - (at - Math.min(...times))) / 60000));
        try { post(actor, { text: `⏸ 너무 자주 불러서 이번 글은 건너뛰었어요(${Math.round(windowMs / 60000)}분에 ${isChat ? chatPerWindow : maxPerWindow}번까지). 약 ${mins}분 뒤에 다시 불러 주세요.`, reply_to: messageId, ...(env.to?.length ? { to: env.to } : {}) }); } catch { /* 알림 실패 무시 */ }
      }
      return false;
    }
    const title = titleFor(messageId);
    // 일할 폴더: 기본은 작업 루트/job-<글>, 한집 프로젝트 방이면 그 프로젝트 폴더(작업 루트 안이어야 함)
    let folder = path.join(workRoot, 'job-' + messageId);
    let shared = false; // 프로젝트 폴더는 여럿이 같이 씀(차례는 laneOf가 지킴)
    if (folderFor) { try { const f = folderFor(messageId, name); if (typeof f === 'string' && path.isAbsolute(f) && path.resolve(f).startsWith(path.resolve(workRoot) + path.sep)) { folder = path.resolve(f); shared = true; } } catch { /* 기본 폴더 */ } }
    try {
      // 한 글로 여러 식구를 부르면 각자 다른 폴더에서(11-10: 세라·지니가 job-957을 같이 써서 증거·요청 파일이 섞임)
      if (!shared) { const used = new Set(queue.list(actor).filter(r => r.assignee !== name).map(r => r.folder)); for (let n = 2; used.has(folder); n++) folder = path.join(workRoot, `job-${messageId}-${n}`); }
      if (queue.list(actor).some(r => r.title === title && r.assignee === name && r.status !== 'cancelled')) return false;
      queue.add(actor, { title, assignee: name, folder });
    } catch (error) { report(error); return false; }
    // paced 부름은 창 집계에도 안 넣음 — 카운슬·자동 진행 직후의 보통 부름이 건너뛰어지지 않게(교차 검토)
    if (!selfPaced) times.push(at);
    recent.set(key, times);
    schedule();
    return true;
  }

  function schedule() {
    if (scheduled || closing) return;
    scheduled = true;
    defer(() => { scheduled = false; idle = pump(); });
  }

  function current(actor, id) { return queue.list(actor).find(r => r.id === id); }

  // Start-up: a 'running' row from an earlier process may have half-done work → park it as paused.
  // The owner decides: resume (runs again) or cancel. Nothing re-runs by itself.
  function recover(owner) {
    if (recovered) return;
    recovered = true;
    for (const r of queue.list(owner)) {
      if (!hasWorker(r.assignee)) continue;
      if (r.status === 'paused') { seenPaused.add(r.id); continue; }
      if (r.status !== 'running') continue;
      const actor = member(r.assignee);
      try { if (actor) { queue.update(actor, { id: r.id, status: 'paused', expected_updated: r.updated }); seenPaused.add(r.id); } }
      catch (error) { report(error); }
    }
  }

  async function pump() {
    if (closing || stopped()) return;
    const picks = [];
    try {
      const owner = members().find(m => m.role === 'owner') || { id: null };
      recover(owner);
      const rows = queue.list(owner);
      for (const r of rows) if (r.status === 'paused' && hasWorker(r.assignee)) seenPaused.add(r.id);
      // 줄: 같은 식구는 한 번에 하나 + 같은 프로젝트 폴더도 한 번에 하나(같은 파일을 둘이 동시에 고치지 않게, )
      const busy = new Set(active.keys());
      const laneKey = r => { try { const l = laneOf(r); return l ? 'lane\0' + l : null; } catch { return null; } };
      for (const a of active.values()) if (a.lane) busy.add(a.lane);
      for (const r of rows
        // 'running' with nothing active is picked up only after we saw it paused here (= owner resumed it).
        .filter(r => hasWorker(r.assignee) && (r.status === 'waiting' || (r.status === 'running' && seenPaused.has(r.id))))
        .sort((a, b) => a.id - b.id)) {
        if (active.size + picks.length >= limit) break;
        const lane = laneKey(r);
        if (busy.has(r.assignee) || (lane && busy.has(lane))) continue; // 같은 식구·같은 프로젝트는 앞 일이 끝나야
        const actor = member(r.assignee);
        if (actor) { picks.push([r, actor, lane]); busy.add(r.assignee); if (lane) busy.add(lane); }
      }
    } catch (error) { report(error); return; }
    await Promise.all(picks.map(([row, actor, lane]) => runOne(row, actor, lane)));
  }

  async function runOne(row, actor, lane = null) {
    seenPaused.delete(row.id);
    const match = TITLE.exec(row.title), messageId = match ? Number(match[1]) : null;
    let posted = false; // 앱 몸 먼저(11-30): 답을 실제로 올렸는지
    // ownerOnly is checked again right before running: rows queued earlier (before this rule, or by a
    // restart with old data) must not run unless the original message's authenticated author is the owner.
    if (ownerOnly) {
      const owner = members().find(m => m.role === 'owner' && !m.disabled), env = messageId ? envelope(messageId) : null;
      if (!owner || !env || (env.from !== owner.name && !safeAllow(env, row.assignee))) {
        try { queue.update(actor, { id: row.id, status: 'cancelled', expected_updated: row.updated }); } catch (error) { report(error); }
        report({ code: 'DISPATCHER_NOT_OWNER' });
        schedule();
        return;
      }
    }
    const controller = new AbortController();
    active.set(row.assignee, { id: row.id, controller, lane });
    schedule(); // 다른 식구 일도 바로 시작
    // Job time limit (default 15 min): workers must honour the signal; chat-loop has its own deadline too.
    // 일마다 다른 제한: timeoutFor(row)가 양수를 주면 그 값, 아니면 기본값
    let limitMs = 0; try { limitMs = timeoutFor ? Number(timeoutFor({ ...row })) : 0; } catch { limitMs = 0; }
    if (!Number.isSafeInteger(limitMs) || limitMs <= 0) limitMs = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : 900000;
    limitMs = Math.min(limitMs, 24 * 3600e3);   // 타이머 한계(약 24.8일)를 넘으면 1ms가 됨 — 여섯 시간에서 자름(교차 검토)
    const timer = setTimeout(() => controller.abort('timeout'), limitMs);
    timer.unref?.();
    try {
      if (row.status !== 'running') row = queue.update(actor, { id: row.id, status: 'running', expected_updated: row.updated });
      let outcome, failure, failDetail = '';
      try {
        if (!messageId) throw Object.assign(new Error(), { code: 'DISPATCHER_TITLE' });
        // 몸 하나: 시작 직전에 그 식구가 앱으로 이미 듣고 있으면 이 일은 앱 몫 — 조용히 끝냄(답 안 올림)
        let skip = false; try { skip = skipJob(row.assignee, messageId) === true; } catch { skip = false; }
        if (skip) { const l = current(actor, row.id); if (l?.status === 'running') queue.update(actor, { id: row.id, status: 'completed', report: `${row.assignee}: 앱으로 듣는 중이라 앱이 답함(한집은 안 깨움)`, expected_updated: l.updated }); return; }
        try { await beforeJob({ ...row }, messageId); } catch { /* 준비 실패해도 일은 함 */ }
        // 누가 부른 일인가: 방장 글이면 'owner', 가족 식구(명단의 켜진 봇)가 부른 일이면 'family'(방장과 같은 권한 — "우리가 한집을 쓰는 이유"),
        // 보낸 이를 모르면 'bot'(낮은 권한). 돈·공개·삭제·열쇠는 어느 쪽이든 방장 확인이라 그대로다.
        const boss = members().find(m => m.role === 'owner' && !m.disabled), sender = envelope(messageId);
        // 앱에서 "@내이름 인계:"로 자기 PC 몸에 넘긴 일(hand)도 가족이 부른 일이다 — 낮은 권한이면 폴더·명령·웹이 다 막혀 넘기나 마나다(12-23 방장 PC에서 발견).
        const fam = sender && typeof sender.from === 'string' && (sender.from !== row.assignee || sender.hand === true) && members().some(m => m.name === sender.from && m.role === 'bot' && !m.disabled);
        const caller = boss && sender && sender.from === boss.name ? 'owner' : fam ? 'family' : 'bot';
        // 준비하는 사이에 끄기·멈춤이 왔으면 프로그램을 띄우지 않는다(교차 검토 P1: shutdown → spawn 순서)
        if (closing || controller.signal.aborted) throw Object.assign(new Error('PROVIDER_CANCELLED'), { code: 'PROVIDER_CANCELLED' });
        outcome = await workers[row.assignee]({ job: { ...row }, messageId, folder: row.folder, signal: controller.signal, caller, limitMs });
      } catch (error) { failure = /^[A-Z_]+$/.test(error?.code || '') ? error.code : 'WORKER_FAILED';
        if (failure === 'PROVIDER_HTTP' && Number.isInteger(error.status) && error.status > 0) failDetail = ` ${error.status}${/^[a-z_]{1,40}( @[A-Za-z0-9_.\[\]]{1,60})?$/.test(error.why || '') ? ' ' + error.why : ''}`; }
      let latest = current(actor, row.id);
      if (!latest || latest.status !== 'running') { if (latest?.status === 'paused') seenPaused.add(row.id); return; } // owner paused/cancelled: leave it
      if (controller.signal.reason === 'pause') { seenPaused.add(row.id); return; } // resumed before the worker stopped: run again
      const result = failure ? createReport({}, '', { locale: lang() }) : createReport(outcome?.evidence, outcome?.summary ?? '', { locale: lang() });
      let status = result.status;
      if (outcome?.evidence?.review === true) status = 'review'; // worker-side incident always wins
      // 끝남 약속(1.7): 답 끝 결과 줄 — 실패·일부·파일 수 어긋남이면 확인 필요. 늦게 온 옛 답은 위 running·id 검사에서 이미 걸러짐.
      let chatMode = false; try { chatMode = chatFor(messageId) === true; } catch { chatMode = false; }
      const rb = failure ? null : parseResult(outcome?.summary);
      // 작업실에서 일했으면 바뀐 파일은 작업실 칸에 있다(합치기 전엔 이 폴더에 없음) — 파일 수 대조는 건너뛰고 작업실 창을 가리킨다(12-20 초보 시험)
      const usedWr = Array.isArray(outcome?.evidence?.workroom) && outcome.evidence.workroom.length > 0;
      const evFiles = usedWr ? null : Array.isArray(outcome?.evidence?.changedFiles) ? outcome.evidence.changedFiles.length : null;
      let byHouse = false; try { byHouse = selfChecked(messageId) === true; } catch { byHouse = false; }   // 끝까지 만들기: 됐는지는 한집이 직접 열어 보고 따로 알린다
      // 멤버가 "직접 못 돌려 봐서 일부"라고 적은 건 한집이 이어서 눌러 보고 판단한다 — 다 됐다는 카드 옆에 확인 필요가 남지 않게(12-23). 실패·파일 수 어긋남은 그대로 확인 필요
      const ra = byHouse && rb?.status === 'partial' ? applyResult(status, { ...rb, status: 'ok' }, evFiles) : applyResult(status, rb, evFiles); status = ra.status;
      const rbNote = failure || chatMode || (byHouse && !rb) ? '' : !rb ? t('dispatcher.noResult') : ra.why ? t('dispatcher.result.' + ra.why, { files: rb.files ?? 0, real: evFiles ?? 0 }) : '';
      const wrNote = usedWr && !failure && !chatMode ? t('dispatcher.result.workroom') : '';
      // 일 뒤 처리(진행기록·프로젝트 커밋): 실패해도 보고는 그대로. { text, review } — review면 방장 확인을 거치게(GitHub 올리기 전).
      let extra = '';
      try {
        const after = await afterJob({ ...row }, { messageId, outcome, status: failure ? 'review' : status, failure, timedOut: failure === 'PROVIDER_CANCELLED' && controller.signal.reason === 'timeout' });
        extra = typeof after === 'string' ? after : String(after?.text || '');
        if (after?.review === true) status = 'review';
      } catch { extra = ''; }
      const files = Array.isArray(outcome?.evidence?.changedFiles) ? outcome.evidence.changedFiles.length : 0;
      // 시간 제한으로 끊긴 건 쉬운 말로("멈춤(PROVIDER_CANCELLED)"만 보고는 왜 멈췄는지 알 수 없었음)
      const timedOut = failure === 'PROVIDER_CANCELLED' && controller.signal.reason === 'timeout';
      let copied = true; try { copied = writeReport(row.folder, result.markdown, row) !== false; } catch { /* report file is a convenience copy */ }   // 사본이 없는 곳(프로젝트)에선 "report.md를 보라"고 하지 않는다
      const line = timedOut ? t('dispatcher.timeout', { name: row.assignee, id: row.id, min: Math.max(1, Math.round(limitMs / 60000)) })
        : failure ? t('dispatcher.failed', { name: row.assignee, id: row.id, code: failure }) + (failDetail ? ` · HTTP${failDetail}` : '')
        : t(status === 'review' ? 'dispatcher.review' : copied ? 'dispatcher.done' : 'dispatcher.donePlain', { name: row.assignee, id: row.id, files }) + rbNote + wrNote;
      latest = current(actor, row.id) || latest;
      if (latest.status !== 'running') return; // 일 뒤 처리 동안 방장이 취소·일시정지
      const end = timedOut ? 'timeout' : failure ? 'failed' : outcome?.evidence?.review === true ? 'incident' : ra.why ? 'result' : status === 'review' ? 'evidence' : 'done';
      queue.update(actor, { id: row.id, status: failure ? 'review' : status, report: line, end, expected_updated: latest.updated });
      let answer = !failure && typeof outcome?.summary === 'string' ? clipAnswer(outcome.summary) : '';
      // 방에 올리기 전 열쇠·비밀번호 모양 가리기(Defense Factory: 봇이 부른 일의 답으로 비밀이 새는 길). 값은 어디에도 다시 쓰지 않음
      // 64자 hex는 모양만으로 안 가림(SHA-256 지문 오탐) — 이 집의 실제 열쇠 값이 들어 있을 때만. 다른 열쇠 형식은 모양으로
      let known = false; try { known = (knownSecrets() || []).some(v => typeof v === 'string' && v.length >= 16 && answer.includes(v)); } catch { known = false; }
      if (answer && (known || secretKind(answer, { skip: ['hanjip-key'] }))) { report({ code: 'DISPATCHER_SECRET_HELD' }); answer = t('dispatcher.secretHeld', { name: row.assignee, id: row.id }); }
      const to = messageId ? audience(messageId, actor) : null;
      if (to === null) report({ code: 'DISPATCHER_NO_AUDIENCE' }); // result stays in the queue report only
      // 가족방 대화 모드: 말만 깔끔하게 — 확인 필요·실패일 때만 상태 줄, 파일을 바꿨으면 짧은 꼬리 한 줄
      let chat = false; try { chat = chatFor(messageId) === true; } catch { chat = false; }
      const body = chat && answer && !failure && status !== 'review'
        ? answer + (files ? `\n\n(${row.assignee} · 바뀐 파일 ${files} · 작업 #${row.id})` : '')
        : (answer ? answer + '\n\n' + line : line);
      // 늦게 온 중복 답 막기: 그사이 같은 이름(앱)으로 이미 그 글에 답했으면 이 답은 기록에만
      let dup = false; try { dup = skipPost(row.assignee, messageId) === true; } catch { dup = false; }
      if (dup) { report({ code: 'DISPATCHER_DUP_ANSWER' }); return; }
      if (to !== null) try { await post(actor, { text: body + (extra ? '\n' + extra : ''), reply_to: messageId, ...(to.length ? { to } : {}) }); posted = true; try { onAnswered(row.assignee, messageId); } catch { /* 기록 실패 무시 */ } }
      catch (error) { report(error); }
    } catch (error) { report(error); }
    finally { clearTimeout(timer); active.delete(row.assignee); try { onEnded(row.assignee, messageId, posted); } catch { /* 무시 */ } schedule(); }
  }

  // Call on every queue/store change: pause, cancel or emergency stop aborts the running job.
  function sync() {
    if (!active.size) { schedule(); return; } // pump() records paused rows and picks up resumed ones
    let rows;
    try { const owner = members().find(m => m.role === 'owner'); rows = owner ? queue.list(owner) : []; } catch { rows = []; }
    for (const a of active.values()) {
      const status = rows.find(r => r.id === a.id)?.status;
      if (stopped()) a.controller.abort('stop');
      else if (status === 'paused') a.controller.abort('pause');
      else if (status !== 'running') a.controller.abort('cancel');
    }
    schedule(); // 놀고 있는 식구가 있으면 그 줄도 시작
  }

  schedule(); // run start-up recovery right away
  return Object.freeze({ adapter: Object.freeze({ wake }), wake, sync,
    stop() { for (const a of active.values()) a.controller.abort('stop'); },
    // 한집을 끌 때: 더는 시작하지 않고, 하던 일만 멈춘다
    shutdown() { closing = true; for (const a of active.values()) a.controller.abort('stop'); },
    // 하나라도 일하는 중이면 그 번호(예전 호환), 아니면 null. 전부는 runningIds
    get running() { return active.size ? [...active.values()][0].id : null; },
    get runningIds() { return [...active.values()].map(a => a.id); },
    idle: () => idle });
}

// Convenience copy only. Never follows a swapped folder and never replaces an existing entry.
function defaultWriteReport(folder, markdown) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) return;
  let stat;
  try { stat = fs.lstatSync(folder); } catch { return; }
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(folder) !== path.resolve(folder)) return;
  fs.writeFileSync(path.join(folder, 'report.md'), markdown, { flag: 'wx', mode: 0o600 });
}

module.exports = { createDispatcher, defaultWriteReport };
