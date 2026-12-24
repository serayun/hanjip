'use strict';
// 한집 화면 서버(이 PC 안 127.0.0.1만). app.js가 만든 부품을 받아 HTTP 경로만 담당한다.
// - Host 검사(DNS rebinding 막기) + 화면마다 바뀌는 열쇠(x-hanjip-token). 열쇠 없이 되는 건 화면 파일·아바타·창 확인뿐.
// - 키·열쇠 값은 어떤 응답에도 넣지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { homeId } = require('./core/localdir');
const { parseRepo } = require('./core/projects');
const { keepInBulk } = require('./core/review-bulk');
const { secretKind } = require('./shared/secret-guard');
const { spawn: spawnBrowser } = require('node:child_process');
const { findBrowser } = require('./core/browser');
const { exportSettings, importSettings, previewImport } = require('./core/transfer');

const STATIC = { '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'], '/icon.svg': ['icon.svg', 'image/svg+xml'], '/logo.svg': ['logo.svg', 'image/svg+xml'],
  '/sw.js': ['sw.js', 'text/javascript'] };

// 멤버 프로그램 설치 파일(한집 폴더 안, 각 회사 공식 설치 길)과 윈도 밖 안내 주소
const INSTALLERS = { 'claude-code': 'tools/Install-Claude-Code.bat', codex: 'tools/Install-Codex.bat', 'gemini-cli': 'tools/Install-Gemini-CLI.bat' }; // Antigravity는 한집이 실행하지 않아 설치 창도 없음(앱 MCP로만, )
const INSTALL_DOCS = { 'claude-code': 'https://github.com/anthropics/claude-code', codex: 'https://github.com/openai/codex', 'gemini-cli': 'https://github.com/google-gemini/gemini-cli', agy: 'https://antigravity.google/' };
const EXT_DIR = path.join(__dirname, 'plugins', 'hand', 'ext');   // 설치 파일로 깔면 숨은 AppData 안이라 화면이 진짜 주소를 보여 준다("확장프로그램 위치?")
const defaultSpawn = file => { const c = require('node:child_process').spawn('cmd.exe', ['/c', 'start', '""', file], { detached: true, stdio: 'ignore', windowsHide: false, cwd: path.dirname(file) }); c.on('error', () => {}); c.unref(); };

function createWeb(d) {
  const say = d.say || ((k, v) => require('./shared/i18n').createTranslator('ko')(k, v));
  const { folderLock = null, wrMcp = null, workroom = null, workroomExec = null, workroomCells = null, liveLog = null, liveMembers = null, liveNames = () => [], listModels = null, memory = null, memoryRoutes = null, council = null, autopilot = null, finish = null, packs = null, io = fs, root, token, log, queue, owner, dispatcher, channel, rooms, projects = null, automations = null, hall = null, familyName = '가족방', autoTemplates = [], trash = null, workRoot = '', sns = null, xdraft = null, bsky = null, xsvc = null, spawnDetached = null, settings, prefs, skills, plugins = [], decisions = null, bbs = null, board = null, aegis = null, hand = null, feedback = null, translate = null, plans = null, jobs, updater, stopFile, state, restart, gate = null } = d;
  const uiDir = path.join(root, 'ui'), uiFile = path.join(uiDir, 'index.html');
  const uiVersion = () => { try { return String(Math.floor(io.statSync(uiFile).mtimeMs)); } catch { return '0'; } };
  const mdSrc = () => { try { return io.readFileSync(path.join(root, 'shared', 'md.js'), 'utf8'); } catch { return ''; } };
  const i18nSrc = () => { try { return io.readFileSync(path.join(uiDir, 'i18n.js'), 'utf8'); } catch { return ''; } };
  const page = () => io.readFileSync(uiFile, 'utf8').replace('__TOKEN__', token).replace('__UIVER__', uiVersion()).replace('<script>/*HANJIP_MD*/</script>', () => `<script>${mdSrc()}</script>`)
    .replace('<script>/*HANJIP_I18N*/</script>', () => `<script>${i18nSrc()}</script>`)
    .replace('<script>/*HANJIP_STUDIO*/</script>', () => ['sns/studio-ui.js', 'board/board-ui.js', 'feedback/feedback-ui.js', 'aegis/aegis-ui.js', 'flow/flow.js', 'flow/flow-ui.js', 'map/map.js', 'hand/hand-ui.js', 'bbs/bbs-ui.js'].map(f => { try { return `<script>${io.readFileSync(path.join(root, 'plugins', ...f.split('/')), 'utf8')}</script>`; } catch { return ''; } }).join(''))
    .replace('<script>/*HANJIP_MEMORY*/</script>', () => ['memory.js', 'finish-ui.js'].map(f => { try { return `<script>${io.readFileSync(path.join(root, 'ui', f), 'utf8')}</script>`; } catch { return ''; } }).join(''));
  // 목표 첫 마디에서 방 이름: 쉼표·마침표 앞까지, 24자 안에서 낱말 끝으로 자름
  const projectNameOf = t => { let s = String(t).split(/[\n,.;:!?、。，]/)[0].replace(/[^\p{L}\p{N} _-]/gu, ' ').replace(/\s+/g, ' ').trim(); if (s.length > 24) { const w = s.slice(0, 25).lastIndexOf(' '); s = s.slice(0, w > 8 ? w : 24).trim(); } return s || '새 프로젝트'; };
  const readFile = path.join(d.local, 'data', 'read.json');
  const seratalkRead = () => { try { return Number(JSON.parse(io.readFileSync(readFile, 'utf8')).seratalk) || 0; } catch { return 0; } };
  const setSeratalkRead = id => { try { io.mkdirSync(path.dirname(readFile), { recursive: true }); io.writeFileSync(readFile, JSON.stringify({ seratalk: id })); } catch { /* 무시 */ } };
  let lastWindowSeen = 0;
  // 버전·커밋은 2초마다 묻지 않고 30초에 한 번만(Git 호출 줄이기)
  let upCache = null, upAt = 0;
  const updaterStatus = () => { if (!upCache || Date.now() - upAt > 30000) { upCache = updater.status(); upAt = Date.now(); } return upCache; };
  const row = id => queue.list(owner()).find(r => r.id === id);
  function linkRoom(room) {
    if (!projects) return;
    projects.linkExisting(room.folder, room.repo.url)
      .then(r => { rooms.setLink(room.id, { status: 'linked', branch: r.branch }); log(`프로젝트 GitHub 연결: ${room.repo.name}`); })
      .catch(e => { try { rooms.setLink(room.id, { status: 'failed', error: e?.code }); } catch { /* 방 없음 */ } log(`프로젝트 GitHub 연결 실패: ${room.repo.name} (${e?.code || 'ERROR'})`); });
  }

  function feed(room) {
    if (room === 'seratalk') return channel.feed().slice(-60).map(m => ({ id: m.id, at: m.at, from: m.from, role: m.role, to: m.to, replyTo: m.replyTo, text: m.text }));
    if (!rooms.room(room)) return null;
    return rooms.feed(room, 80);
  }
  const slim = m => ({ id: m.id, at: m.at, from: m.from, role: m.role, to: m.to, replyTo: m.replyTo, text: m.text });
  // 가족방 전체(찾기용): 방장 열쇠로 200개씩 거슬러 읽어 1분 동안 둔다. 너무 길면 최근 2만 개까지.
  let famCache = null, famAt = 0;
  async function familyAll() {
    if (famCache && Date.now() - famAt < 60e3) return famCache;
    const all = [...channel.feed()]; let before = all.length ? Math.min(...all.map(m => m.id)) : Number.MAX_SAFE_INTEGER;
    for (let i = 0; i < 100 && before > 1 && channel.older; i++) {
      const page = await channel.older(before, 200); if (!page.length) break;
      all.unshift(...page); before = page[0].id;
    }
    famCache = all; famAt = Date.now(); return all;
  }
  function roomList() {
    const st = channel.feed(), last = st[st.length - 1], read = seratalkRead();
    return [{ id: 'seratalk', kind: 'seratalk', name: familyName, last: last ? { from: last.from, text: String(last.text || '').slice(0, 80), id: last.id } : null,
      unread: st.filter(m => m.id > read && m.role !== 'owner').length }, ...rooms.rooms()];
  }

  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'application/json', extra = {}) => {
      res.writeHead(code, { 'content-type': type + (/^(image|video)\//.test(type) ? '' : '; charset=utf-8'), 'cache-control': 'no-store', 'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'", ...extra });
      res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    };
    const host = String(req.headers.host || ''), real = server.address()?.port;
    if (host !== `127.0.0.1:${real}` && host !== `localhost:${real}`) return send(403, { error: 'host' }); // DNS rebinding 막기
    // 다른 사이트가 한집 화면·아바타를 몰래 불러오지 못하게(브라우저가 붙이는 Sec-Fetch-Site 확인, 검토 P2)
    const site = String(req.headers['sec-fetch-site'] || '');
    if (site && !['same-origin', 'none'].includes(site)) return send(403, { error: 'site' });
    const u = new URL(req.url, `http://${host}`), p = u.pathname;
    // 작업실 다리(카운슬 12-19): 한집이 깨운 멤버의 1회용 표로만. 화면 열쇠·쿠키 대신 표(x-hanjip-wr)를 보고, 작업실 도구 말고는 아무것도 안 함.
    if (req.method === 'POST' && p === '/wr-mcp') {
      // 다리(pc/wr-bridge.cjs)만 부른다: 브라우저 표시(sec-fetch-site·origin)가 있거나 주소가 이 PC가 아니면 거절. 표 없으면 403.
      if (typeof wrMcp !== 'function' || req.headers['sec-fetch-site'] || req.headers.origin || !/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(String(req.headers.host || ''))) return send(403, { error: 'wr' });
      const parts = []; let n = 0, big = false;
      req.on('data', c => { n += c.length; if (n > 1e6) { big = true; req.destroy(); } else parts.push(c); });
      req.on('end', async () => {
        if (big) return;
        let msg = null; try { msg = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return send(400, { error: 'json' }); }
        let out = null; try { out = await wrMcp(String(req.headers['x-hanjip-wr'] || ''), msg); } catch { out = null; }
        return out ? send(200, out) : send(403, { error: 'wr' });
      });
      return;
    }
    // 화면 입장(0.29): 입장권(?t=)이 맞으면 이 브라우저에 쿠키를 주고 주소에서 입장권을 지운다. 쿠키 없는 방문자는 열쇠 없는 안내 화면만.
    const sid = gate ? gate.cookieOf(req) : '';
    if (req.method === 'GET' && p === '/') {
      if (!gate) return send(200, page(), 'text/html');
      const t = u.searchParams.get('t');
      if (t !== null) {
        if (gate.take(t)) return send(302, '', 'text/plain', { location: '/', 'set-cookie': gate.setCookie(gate.newSession()), 'referrer-policy': 'no-referrer' });
        if (gate.hasSession(sid)) return send(302, '', 'text/plain', { location: '/' });      // 이미 들어온 브라우저에서 옛 링크를 다시 연 경우
      }
      if (!gate.hasSession(sid)) { try { return send(200, io.readFileSync(path.join(uiDir, 'gate.html'), 'utf8'), 'text/html'); } catch { return send(403, { error: 'session' }); } }
      return send(200, page(), 'text/html', { 'referrer-policy': 'no-referrer' });
    }
    // 화면 언어 사전: 키·글 없음, 문구 번역만
    if (req.method === 'GET' && /^\/lang\/[a-z]{2}\.json$/.test(p)) { try { return send(200, io.readFileSync(path.join(uiDir, 'lang', p.slice(6))), 'application/json; charset=utf-8'); } catch { return send(404, { error: 'not found' }); } }
    if (req.method === 'GET' && STATIC[p]) { try { return send(200, io.readFileSync(path.join(uiDir, STATIC[p][0])), STATIC[p][1]); } catch { return send(404, { error: 'not found' }); } }
    if (req.method === 'GET' && p.startsWith('/avatar/')) {
      const a = prefs.avatarFile(decodeURIComponent(p.slice(8)));
      if (!a) return send(404, { error: 'none' });
      try { return send(200, io.readFileSync(a.file), a.type); } catch { return send(404, { error: 'none' }); }
    }
    // ✍ 피드백 보드 영상(교차 검토): 화면 열쇠로 받은 15분짜리 표 + 이 브라우저 입장 쿠키가 있어야. 통째로 읽지 않고 Range로 흘려 보냄
    if (req.method === 'GET' && p.startsWith('/fb-video/')) {
      if (!feedback || !feedback.on() || (gate && !gate.hasSession(sid))) return send(403, { error: 'token' });
      const f = feedback.stream(p.slice(10)); if (!f) return send(404, { error: 'none' });
      let a = 0, b = f.size - 1, part = false;
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (m && (m[1] || m[2])) { part = true; if (m[1]) { a = Number(m[1]); if (m[2]) b = Math.min(Number(m[2]), b); } else a = Math.max(0, f.size - Number(m[2])); }
      if (a > b || a >= f.size) return send(416, '', 'text/plain', { 'content-range': `bytes */${f.size}` });
      res.writeHead(part ? 206 : 200, { 'content-type': 'video/mp4', 'content-length': b - a + 1, 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        ...(part ? { 'content-range': `bytes ${a}-${b}/${f.size}` } : {}) });
      const rs = fs.createReadStream(f.file, { start: a, end: b }); rs.on('error', () => res.destroy()); rs.pipe(res); return;
    }
    // 열린 한집 창이 있는지(옛 열쇠를 든 창 포함) — 한집_시작이 창을 또 열지 않게. 비밀 없음.
    if (req.method === 'GET' && p === '/api/state') lastWindowSeen = Date.now();
    // members: 지금 돌고 있는 한집이 아는 멤버 수(숫자만) — 설치 점검(pc/doctor.cjs)이 '설정 파일'이 아니라 '실제로 켜진 한집'을 확인하게
    // 전용 창 껍데기가 "진짜 한집인가"를 확인(core/gate.js prove). 답은 HMAC뿐, 입장권은 안 나감(교차 검토)
    if (req.method === 'GET' && p === '/api/hanjip-proof') return send(200, { app: 'hanjip', proof: gate ? gate.prove(u.searchParams.get('n')) : '' });
    if (req.method === 'GET' && p === '/api/window-seen') return send(200, { seen: Date.now() - lastWindowSeen < 6000, ...(d.local ? { home: homeId(d.local) } : {}), ...(liveMembers ? { members: liveMembers() } : {}) });
    // 사람이 브라우저로 없는 주소를 열었을 때({"error":"token"} 날글자 대신) 열쇠 없는 안내 화면을 보여 준다(12-12 G5). API 호출은 그대로 아래 검사로.
    if (req.method === 'GET' && !p.startsWith('/api/') && /text\/html/.test(String(req.headers.accept || ''))) {
      try { return send(404, io.readFileSync(path.join(uiDir, 'gate.html'), 'utf8'), 'text/html'); } catch { /* 안내 파일이 없으면 아래로 */ }
    }
    // 화면 열쇠가 맞더라도, 들어온 적 없는 브라우저(쿠키 없음)면 받지 않는다. 화면은 'token' 답을 받으면 스스로 새로고침 → 안내 화면.
    if (gate && !gate.hasSession(sid)) return send(403, { error: 'token' });
    if (req.headers['x-hanjip-token'] !== token) return send(403, { error: 'token' });

    const q = k => u.searchParams.get(k);
    const err = (e, code = 400) => send(code, { error: e?.code || 'error', ...(e?.code && e.name && e.name !== 'Error' ? { name: e.name } : {}) });
    // ---------- 읽기 ----------
    if (req.method === 'GET') return (async () => {
      try {
        if (p === '/api/state') return send(200, { ...state(), uiVersion: uiVersion(), rooms: roomList(), prefs: prefs.get(), version: (u => u.version + (u.commit ? ' · ' + u.commit : ''))(updaterStatus()) });
        if (p === '/api/feed' && q('before')) {
          // 지난 글 더 보기: before보다 앞의 글을 limit개(최대 200), 오래된 것부터
          const room = String(q('room') || ''), before = Number(q('before')), limit = Number(q('limit')) || 60;
          if (!Number.isSafeInteger(before) || before < 1) return send(400, { error: 'before' });
          if (room === 'seratalk') { if (!channel.older) return send(200, { messages: [] }); try { return send(200, { messages: (await channel.older(before, limit)).map(slim) }); } catch { return send(502, { error: 'CHANNEL_HTTP' }); } }
          if (!rooms.room(room)) return send(404, { error: 'room' });
          return send(200, { messages: rooms.older(room, before, limit) });
        }
        if (p === '/api/feed') { const f = feed(String(q('room') || '')); return f ? send(200, { messages: f }) : send(404, { error: 'room' }); }
        // 지난 대화 찾기: 가족방과 모든 방의 글에서 낱말이 모두 들어간 글, 최근 것부터 60개
        if (p === '/api/history/search') {
          const words = String(q('q') || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
          if (!words.length || words.join('').length < 1) return send(200, { hits: [] });
          const hit = (room, name, m) => { const t = String(m.text || ''), st = Math.max(0, t.toLowerCase().indexOf(words[0]) - 60);
            return { room, roomName: name, id: m.id, at: m.at, from: m.from, text: (st > 0 ? '…' : '') + t.slice(st, st + 180).replace(/\s+/g, ' ') + (t.length > st + 180 ? '…' : '') }; };
          const match = m => { const low = (String(m.text || '') + ' ' + String(m.from || '')).toLowerCase(); return words.every(w => low.includes(w)); };
          const hits = [];
          try { for (const m of await familyAll()) if (match(m)) hits.push(hit('seratalk', familyName, m)); } catch { /* 가족방을 못 읽어도 다른 방은 찾음 */ }
          for (const r of rooms.rooms()) { for (const m of rooms.feed(r.id, 1e9)) if (match(m)) hits.push(hit(r.id, r.name, m)); }
          hits.sort((x, y) => String(y.at || '').localeCompare(String(x.at || '')) || y.id - x.id);
          return send(200, { hits: hits.slice(0, 60), more: hits.length > 60 });
        }
        if (p === '/api/settings') return send(200, settings.get());
        if (p === '/api/settings/export') return send(200, exportSettings({ settings, prefs, version: updater.status().version }));
        // 모델 목록: 저장된 키로 그 회사 /models 를 받아 고르게. 키·응답 원문은 안 돌려줌
        if (p === '/api/settings/models') {
          if (!listModels) return send(200, { models: [] });
          try { return send(200, { models: await listModels(String(q('provider') || '')) }); }
          catch (e) { return send(200, { error: /^MODELS_[A-Z]+$/.test(e?.code) ? e.code : 'MODELS_FAILED' }); }
        }
        if (p === '/api/rules') return send(200, prefs.rules());
        // 📮 SNS 대기함: 목록·이미지 보기(이 PC 화면만)
        if (p.startsWith('/api/sns') && packs && !packs.isOn('sns')) return send(409, { error: 'PACK_OFF' });   // SNS 운영 플러그인 꺼짐
        if (p === '/api/sns') return send(200, sns ? sns.list() : { dir: '', items: [] });
        if (p === '/api/sns/img') {
          if (!sns) return send(404, { error: 'none' });
          try { const f = sns.image(q('id'), q('name')); return send(200, f.data, f.type); } catch (e) { return send(404, { error: e?.code || 'none' }); }
        }
        // ✍ 피드백 보드: 검수 영상 목록·영상·저장한 피드백·그림(이 PC 화면만, 화면 열쇠 필요)
        if (p === '/api/bbs' || p === '/api/bbs/post') {
          if (!bbs || !bbs.on()) return send(409, { error: 'PACK_OFF' });
          try { return send(200, p === '/api/bbs' ? bbs.list({ q: q('q') || '', before: Number(q('before')) || 0 }) : { post: bbs.read(Number(q('id'))) }); } catch (e) { return send(404, { error: e?.code || 'none' }); }
        }
        if (p.startsWith('/api/feedback')) {
          if (!feedback || !feedback.on()) return send(409, { error: 'PACK_OFF' });
          try {
            if (p === '/api/feedback') return send(200, { ...feedback.list(), members: feedback.members() });
            if (p === '/api/feedback/data') return send(200, feedback.load(q('v')));
            if (p === '/api/feedback/ticket') return send(200, { url: '/fb-video/' + feedback.ticket(q('v')) });
            if (p === '/api/feedback/image') return send(200, feedback.image(q('v'), q('f'), /^\d{1,9}$/.test(String(q('rev') || '')) ? Number(q('rev')) : null), 'image/png');
          } catch (e) { return send(e?.code === 'FEEDBACK_CONFLICT' ? 409 : 404, { error: e?.code || 'none' }); }
          return send(404, { error: 'none' });
        }
        // 🍨 웹투게더(1.8): 상태·탭·최근 기록, 확장 연결 수(열쇠 값은 없음)
        if (p === '/api/hand') { if (!hand) return send(404, { error: 'none' }); return send(200, { ...(await hand.view()), ext: hall?.extCount ? hall.extCount() : 0, extDir: EXT_DIR }); }
        // 앱으로 참여하는 식구: 가족방 명단의 봇 중 한집이 깨우지 않는 이 — 이름·마지막 접속만(열쇠 없음)
        if (p === '/api/app-members') {
          if (!hall) return send(200, { members: [] });
          const wk = new Set(Object.entries(settings.get().workers || {}).filter(([, w]) => w.appOnly !== true && !(Number(w.appFirst) > 0) && w.cliFirst !== true).map(([n]) => n));   // '앱으로만'·'앱 몸 먼저' 식구는 앱 식구로 보임(깨우는 주소를 걸 수 있게)
          return send(200, { members: hall.members().filter(m => m.role === 'bot' && !m.disabled && !wk.has(m.name))
            .map(m => ({ name: m.name, ...(hall.store.presence ? hall.store.presence(m) : {}),
              // 0.30: 앱 연결 수(전용 열쇠)와, 주소에 멤버 열쇠가 든 옛 연결을 아직 쓰는지(열쇠 값은 없음)
              links: hall.appLinkCount ? hall.appLinkCount(m.name) : 0, wake: hall.appWakeHas ? hall.appWakeHas(m.name) : false, oldUrl: hall.oldUrl ? hall.oldUrl().includes(m.name) : false })) });
        }
        // OAuth 앱 연결(12-15): 기다리는 요청과 이어진 앱 목록(열쇠 없음). 잠금 화면 안에서만
        if (p === '/api/oauth') {
          const o = hall?.oauth; if (!o) return send(200, { pending: [], links: [], members: [] });
          return send(200, { pending: o.listPending(), links: o.list(), members: hall.members().filter(m => m.role === 'bot' && !m.disabled).map(m => m.name) });
        }
        // 할 일 게시판(세라톡에서 이사한 가족방 것) — 이사 전엔 없음
        if (p === '/api/tasks') return send(200, hall ? { tasks: hall.store.listTasks(), members: hall.members().map(m => m.name) } : { tasks: null });
        // 📊 현황판(0.37): 읽기 전용 한 장
        if (p === '/api/aegis' || p === '/api/aegis/scan' || p === '/api/aegis/report') {
          if (!aegis) return send(404, { error: 'none' }); if (!aegis.on()) return send(409, { error: 'PACK_OFF' });
          if (p === '/api/aegis') return send(200, aegis.view());
          if (p === '/api/aegis/scan') { const s = aegis.get(String(q('id') || '')); return s ? send(200, s) : send(404, { error: 'none' }); }
          const fmt = q('fmt') === 'sarif' ? 'sarif' : 'md', body = aegis.report(String(q('id') || ''), fmt);
          if (body == null) return send(404, { error: 'none' });
          return send(200, body, fmt === 'sarif' ? 'application/sarif+json; charset=utf-8' : 'text/markdown; charset=utf-8',
            { 'content-disposition': `attachment; filename="hanjip-aegis.${fmt === 'sarif' ? 'sarif' : 'md'}"`, 'cache-control': 'no-store' });
        }
        // 🗓 기획실: 앞으로 할 일·기획, 날짜 순. 읽기만
        if (p === '/api/plans') return send(200, plans ? plans.list() : { items: [] });
        if (p === '/api/decisions') { try { hand?.sweep?.(); } catch { /* 목록은 그대로 */ } }
        if (p === '/api/decisions') return send(200, { list: decisions ? decisions.list() : [] });
        if (p === '/api/board') { if (!board) return send(404, { error: 'none' }); if (!board.on()) return send(409, { error: 'PACK_OFF' }); return send(200, board.view()); }
        if (p === '/api/automations') return send(200, { list: automations ? automations.list() : [], templates: autoTemplates });
        if (p === '/api/rooms/info') {
          const r = rooms.room(String(q('room') || '')); if (!r) return send(404, { error: 'room' });
          const busy = queue.list(owner()).filter(x => ['waiting', 'running', 'paused'].includes(x.status) && r.folder && x.folder === r.folder).length;
          return send(200, { room: r, busy, unpushed: r.repo && r.link === 'linked' && projects ? await projects.unpushed(r.folder) : null, canTrash: process.platform === 'win32' });
        }
        if (p === '/api/workroom/runs') return send(200, workroomExec ? { enabled: true, ready: workroom?.readyNow?.() === true, runs: workroomExec.list(), stats: await workroomExec.stats() } : { enabled: false, runs: [] });
        if (p === '/api/workroom/cells') return send(200, workroomCells ? { cells: workroomCells.list().map(c => ({ ...c, open: !!(c.merged && !c.merged.undone && finish?.openFile(rooms.rooms().find(r => r.kind === 'project' && !r.archived && r.name === c.project)?.id || '')) })) } : { cells: [] });
        if (p === '/api/workroom/run') { const r = workroomExec ? workroomExec.read(String(u.searchParams.get('id') || '')) : { ok: false, error: 'WORKROOM_OFF' }; return send(r.ok ? 200 : 404, r); }
        if (p === '/api/workroom') return send(200, workroom ? { enabled: true, ...(await workroom.status()) } : { enabled: false });
        if (p === '/api/update') return send(200, updater.status());
        // 장기 기억(0.24 실험): 목록·찾기 / 카운슬 진행 상태
        if (p === '/api/memory') return send(200, memory ? memory.list({ q: String(q('q') || '') }) : { enabled: false, total: 0, items: [] });
        // 기억 엔진 화면 길(엔진을 못 열었으면 MEMORY_ENGINE_OFF 또는 그 이유)
        if (p.startsWith('/api/memory/x/') && memoryRoutes) { const out = await memoryRoutes.get(p, q); if (out !== undefined) return send(200, out); }
        if (p === '/api/council') return send(200, { status: council ? council.status(String(q('room') || '')) : null });
        if (p === '/api/finish') return send(200, finish ? finish.status(String(q('room') || '')) : { off: true });
        if (p === '/api/finish/shot') { const f = finish?.shot(String(q('room') || ''), q('before') === '1'); try { return send(200, io.readFileSync(f), 'image/jpeg'); } catch { return send(404, { error: 'none' }); } }
        if (p === '/api/autopilot') { try { return send(200, autopilot ? autopilot.status(String(q('room') || '')) : { on: false }); } catch { return send(200, { on: false }); } }
        if (p === '/api/skills') return send(200, { skills: skills.list(), plugins });
        if (p === '/api/skills/view') return send(200, { id: q('id'), text: skills.view(q('id')) });
        if (p.startsWith('/api/job')) {
          const r = row(Number(q('id'))); if (!r) return send(404, { error: 'job' });
          if (p === '/api/job') { const md = jobs.report(r), pj = projects?.job(r.id), room = rooms.projectOf?.(r.folder);
            return send(200, { job: r, report: md, changed: jobs.changedFiles(md), files: jobs.files(r), progress: projects?.progress(r.folder) || null, live: liveLog ? liveLog(r.id) : null,
              ...(pj ? { commit: { sha: pj.sha.slice(0, 7), pushed: !!pj.pushed, reverted: !!pj.reverted, repo: room?.repo?.name || '', branch: room?.branch || '' } } : {}) }); }
          if (p === '/api/job/file') return send(200, jobs.read(r, q('path')));
          if (p === '/api/job/diff') return send(200, jobs.diff(r));
        }
      } catch (e) { return err(e); }
      return send(p.startsWith('/api/') ? 405 : 404, { error: p.startsWith('/api/') ? 'method' : 'not found' }); // 쓰기 경로를 GET으로 → 405
    })();
    if (req.method !== 'POST') return send(405, { error: 'method' });

    // ---------- 쓰기 ----------
    const big = p === '/api/send' ? 30 * 1024 * 1024 : p === '/api/feedback/save' || p === '/api/feedback/copy' ? 48 * 1024 * 1024 : p === '/api/avatar' ? 3 * 1024 * 1024 : p === '/api/finish/start' ? 1024 * 1024 : p === '/api/skills/add' || p === '/api/settings/import' || p === '/api/settings/import-preview' ? 200000 : p.startsWith('/api/memory/') ? 60000 : 20000;
    let raw = '', over = false;
    req.on('data', c => { raw += c; if (raw.length > big) { over = true; req.destroy(); } });
    req.on('end', async () => {
      if (over) return;
      let j = {}; try { j = JSON.parse(raw || '{}'); } catch { return send(400, { error: 'json' }); }
      try {
        const out = await handle(p, j, q);
        if (out === undefined) return send(404, { error: 'not found' });
        send(200, out);
      } catch (e) { err(e, e?.code === 'busy' || e?.code === 'PACK_OFF' ? 409 : 400); }
    });


  });
  async function handle(path_, j, q = () => null) {
    const id = Number(q('id') ?? j.id);
    if (path_.startsWith('/api/memory/x/') && memoryRoutes) return memoryRoutes.post(path_, j);
    switch (path_) {
      case '/api/bbs': {
        if (!bbs || !bbs.on()) throw Object.assign(new Error(), { code: 'PACK_OFF' });
        const me = owner()?.name || owner(), id = Number(j.id), boss = { boss: true };
        if (j.act === 'add') return { ok: true, post: bbs.add(me, j) };
        if (j.act === 'edit') return { ok: true, post: bbs.edit(me, id, j, boss) };
        if (j.act === 'comment') return { ok: true, post: bbs.comment(me, id, j.text) };
        if (j.act === 'pin') return { ok: true, post: bbs.pin(id, j.on === true) };
        if (j.act === 'remove') return { ok: true, removed: bbs.remove(me, id, boss).id };
        if (j.act === 'restore') return { ok: true, post: bbs.restore(id) };
        throw Object.assign(new Error(), { code: 'BAD_INPUT' });
      }
      case '/api/feedback/copy': {
        if (!feedback || !feedback.on()) throw Object.assign(new Error(), { code: 'PACK_OFF' });
        return { ok: true, ...feedback.saveCopy(String(j.v || ''), j.notes, typeof j.summary === 'string' ? j.summary : '') };
      }
      case '/api/feedback/save': {
        if (!feedback || !feedback.on()) throw Object.assign(new Error(), { code: 'PACK_OFF' });
        return { ok: true, ...(await feedback.save(String(j.v || ''), j.notes, typeof j.summary === 'string' ? j.summary : '', typeof j.to === 'string' ? j.to : '', j.rev)) };
      }
      case '/api/app-link': { const l = d.hall?.appLink?.(String(j.name || '')); if (!l) throw Object.assign(new Error(), { code: 'NO_APP_LINK' }); return { ok: true, ...l }; }
      case '/api/app-connect': { const l = d.hall?.appConnect?.(String(j.name || '')); if (!l) throw Object.assign(new Error(), { code: 'NO_APP_LINK' }); return { ok: true, ...l }; }
      case '/api/app-wake': { const r = d.hall?.appWakeSet?.(String(j.name || ''), typeof j.url === 'string' ? j.url : '', typeof j.secret === 'string' ? j.secret : ''); if (!r) throw Object.assign(new Error(), { code: 'NO_APP_LINK' }); return { ok: true, ...r }; }
      case '/api/oauth/decide': { const o = d.hall?.oauth; if (!o) throw Object.assign(new Error(), { code: 'NO_APP_LINK' });
        const allow = j.allow === true, member = allow ? String(j.member || '') : '';
        if (allow && member && !d.hall.members().some(m => m.name === member && m.role === 'bot' && !m.disabled)) throw Object.assign(new Error(), { code: 'BAD_INPUT' });
        try { o.decide(String(j.id || ''), { allow, member: member || undefined }); } catch (e) { throw Object.assign(new Error(), { code: e.code === 'member_required' ? 'OAUTH_MEMBER' : 'OAUTH_GONE' }); }
        log(`앱 연결 ${allow ? '허락' : '거절'}${member ? ': ' + member : ''}`); return { ok: true }; }
      case '/api/oauth/revoke': { const o = d.hall?.oauth; if (!o) throw Object.assign(new Error(), { code: 'NO_APP_LINK' });
        try { o.revoke(String(j.id || '')); } catch { throw Object.assign(new Error(), { code: 'OAUTH_GONE' }); } log('앱 연결 끊음(OAuth)'); return { ok: true }; }
      case '/api/app-unlink': { const r = d.hall?.appUnlink?.(String(j.name || '')); if (!r) throw Object.assign(new Error(), { code: 'NO_APP_LINK' }); return { ok: true, ...r }; }
      // 🍨 웹투게더(1.8): 로그인용 창 열기 · 방장 브라우저 확장 열쇠(한 번만 보여 줌)·끊기
      case '/api/hand/login': { if (!hand) throw Object.assign(new Error(), { code: 'NONE' }); if (!hand.on()) throw Object.assign(new Error(), { code: 'PACK_OFF' }); if (j.gate !== undefined) { await hand.openForGate(j.gate, String(j.ver || '')); return { ok: true }; } await hand.openForLogin(typeof j.url === 'string' && j.url ? j.url : 'about:blank'); return { ok: true }; }
      case '/api/hand/ext-folder': { if (process.platform !== 'win32') throw Object.assign(new Error(), { code: 'NONE' }); spawnBrowser(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [EXT_DIR], { detached: true, stdio: 'ignore', windowsHide: false, shell: false }).unref(); return { ok: true }; }
      case '/api/hand/ext-key': { const r = d.hall?.extKey?.(); if (!r) throw Object.assign(new Error(), { code: 'NO_APP_LINK' }); return { ok: true, ...r }; }
      case '/api/hand/ext-revoke': { const r = d.hall?.extRevoke?.(); if (!r) throw Object.assign(new Error(), { code: 'NO_APP_LINK' }); return { ok: true, ...r }; }
      case '/api/phones': return { ok: true, phones: d.hall?.phones?.list?.() || [] };
      case '/api/phone-revoke': { const n = d.hall?.phones?.revoke?.(j.id === 'all' ? 'all' : String(j.id || '')) || 0; return { ok: true, revoked: n }; }
      case '/api/phone-link': { const l = d.hall?.phoneLink?.(); if (!l) throw Object.assign(new Error(), { code: 'NO_PHONE' }); return { ok: true, ...l, qr: require('./core/qr').svg(l.url, { label: '폰 연결 QR' }) }; }
      case '/api/stop': {
        io.writeFileSync(stopFile, new Date().toISOString() + '\n'); dispatcher.sync();
        // 작업실에서 도는 실행·줄 선 실행도 끈다(카운슬 P1). 새 실행은 비상정지 파일을 보고 거절.
        let wr = 0; try { wr = (workroomExec?.running?.() || []).length + (workroomExec?.queue?.() || []).length; await workroomExec?.stopAll?.(); } catch { /* 작업실 없음 */ }
        log(`화면에서 비상정지${wr ? ` · 작업실 실행 ${wr}개도 끔` : ''}`); return { ok: true, workroom: wr };
      }
      case '/api/resume': try { io.unlinkSync(stopFile); } catch { /* 없음 */ } dispatcher.sync(); log('화면에서 다시 시작'); return { ok: true };
      case '/api/send': {
        const room = String(j.room || 'seratalk'), text = String(j.text || '').trim();
        // 키·비밀번호처럼 보이면 일단 멈추고 방장에게 묻기(값은 로그에 안 남김). 방장이 "그래도 보내기"면 force.
        if (j.force !== true && secretKind(text)) throw Object.assign(new Error(), { code: 'SECRET' });
        if (room === 'seratalk') {
          if (!text || text.length > 8000) throw Object.assign(new Error(), { code: 'TEXT' });
          if (Array.isArray(j.files) && j.files.length) throw Object.assign(new Error(), { code: 'FILES_SERATALK' });
          // 방금 보낸 글 번호를 같이 돌려준다(화면이 '그 글'에 딸린 답·일만 보게 — 교차 검토). 못 읽으면 번호 없이.
          const sent = await channel.say(text, { replyTo: j.replyTo }), sid = Number((/#(\d{1,12})/.exec(String(sent || '')) || [])[1]);
          return { ok: true, ...(Number.isSafeInteger(sid) && sid > 0 ? { id: sid } : {}) };
        }
        const m = rooms.say(room, text, { files: Array.isArray(j.files) ? j.files : [], replyTo: Number(j.replyTo) || undefined });
        return { ok: true, id: m.id };
      }
      case '/api/read': { const room = String(j.room || ''); if (room === 'seratalk') { const f = channel.feed(); if (f.length) setSeratalkRead(f[f.length - 1].id); } else if (rooms.room(room)) rooms.markRead(room); return { ok: true }; }
      case '/api/rooms/create': {
        // 프로젝트 + GitHub 주소 → 방을 먼저 만들고 뒤에서 받기(clone). 끝나면 방에 "연결됨" 표시.
        const repo = j.kind === 'project' && j.repo && !j.noGit ? parseRepo(j.repo) : null;
        const room = rooms.create({ kind: j.kind, name: j.name, with: j.with, repo, parent: j.parent });
        if (repo) linkRoom(room);
        return { ok: true, room };
      }
      // 자동화: 저장(새로·고침), 켜기/끄기, 지금 한 번, 지우기. 결과 방을 "새 자동화 방"으로 고르면 채팅방 "자동화"를 만들거나 다시 씀
      case '/api/automations/save': {
        if (!automations) return undefined;
        let room = String(j.room || '');
        if (room === 'new') { const ex = rooms.rooms().find(r => r.kind === 'chat' && r.name === '자동화' && !r.archived); room = ex ? ex.id : rooms.create({ kind: 'chat', name: '자동화' }).id; }
        const target = rooms.room(room); if (!target || target.kind === 'dm' || target.archived) throw Object.assign(new Error(), { code: 'AUTO_ROOM' });
        const a = automations.upsert({ ...j, room }); log(`자동화 저장: ${a.name} (${a.when})`); return { ok: true, automation: a };
      }
      // 할 일: 방장으로 추가·바꾸기(담당·검토·적용 확인은 방장만 — 세라톡과 같은 규칙)
      case '/api/tasks/add': if (!hall) return undefined; return { ok: true, task: hall.store.addTask(hall.owner(), { title: j.title, take: false, ...(j.assignee ? { assignee: j.assignee } : {}) }, hall.members()) };
      case '/api/tasks/update': {
        if (!hall) return undefined;
        const args = { task_id: Number(j.task_id) };
        for (const k of ['status', 'note', 'title', 'assignee', 'reviewer', 'stage', 'needs_owner', 'expected_updated']) if (j[k] !== undefined) args[k] = j[k];
        return { ok: true, task: hall.store.updateTask(hall.owner(), args, hall.members()) };
      }
      case '/api/automations/toggle': return { ok: true, automation: automations.toggle(String(j.id || ''), !!j.on) };
      case '/api/automations/run': return { ok: true, automation: await automations.runNow(String(j.id || '')) };
      case '/api/automations/delete': automations.remove(String(j.id || '')); return { ok: true };
      case '/api/rooms/update': return { ok: true, room: rooms.update(String(j.room || ''), { description: j.description, instructions: j.instructions, muted: j.muted, memory: j.memory }) };
      // GitHub 없이 만든 프로젝트를 나중에 연결(빈 폴더면 받기, 파일이 있으면 빈 저장소로 처음 올리기)
      case '/api/rooms/link': {
        const r = rooms.room(String(j.room || '')); if (!r || r.kind !== 'project') throw Object.assign(new Error(), { code: 'ROOM_MISSING' });
        if (queue.list(owner()).some(x => ['waiting', 'running', 'paused'].includes(x.status) && x.folder === r.folder)) throw Object.assign(new Error(), { code: 'ROOM_BUSY' });
        linkRoom(rooms.startLink(r.id, parseRepo(j.repo))); return { ok: true };
      }
      case '/api/rooms/open-folder': {
        const r = rooms.room(String(j.room || '')); if (!r?.folder || process.platform !== 'win32') throw Object.assign(new Error(), { code: 'ROOM_MISSING' });
        require('node:child_process').spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [r.folder], { detached: true, stdio: 'ignore', windowsHide: false, shell: false }).unref();
        return { ok: true };
      }
      // 방 지우기: 대화 기록은 한집 보관함으로. 프로젝트 폴더는 방장이 고르면 윈도 휴지통으로(영구 삭제 아님).
      // 이름을 직접 쳐야 하고, 일하는 중이면 안 되고, 안 올린 커밋이 있으면 한 번 더 확인(force).
      case '/api/rooms/delete': {
        const r = rooms.room(String(j.room || '')); if (!r || r.kind === 'dm') throw Object.assign(new Error(), { code: 'ROOM_MISSING' });
        if (String(j.confirm || '').trim() !== r.name) throw Object.assign(new Error(), { code: 'ROOM_CONFIRM' });
        if (r.folder && queue.list(owner()).some(x => ['waiting', 'running', 'paused'].includes(x.status) && x.folder === r.folder)) throw Object.assign(new Error(), { code: 'ROOM_BUSY' });
        if (j.folder && r.folder) {
          if (!trash) throw Object.assign(new Error(), { code: 'TRASH_UNSUPPORTED' });
          const left = r.repo && r.link === 'linked' && projects ? await projects.unpushed(r.folder) : 0;
          if (left && !j.force) throw Object.assign(new Error(), { code: 'ROOM_UNPUSHED', name: String(left) });
          await trash(r.folder, path.join(workRoot, 'projects'));
          log(`프로젝트 폴더 휴지통으로: ${r.name}`);
        }
        rooms.remove(r.id); log(`방 지움(기록은 보관함): ${r.name}`);
        return { ok: true };
      }
      case '/api/rooms/relink': {
        const r = rooms.room(String(j.room || '')); if (!r || !r.repo || r.link !== 'failed') throw Object.assign(new Error(), { code: 'ROOM_MISSING' });
        linkRoom(rooms.setLink(r.id, { status: 'linking' })); return { ok: true };
      }
      case '/api/rooms/rename': return { ok: true, room: rooms.rename(String(j.room || ''), j.name) };
      case '/api/rooms/archive': return { ok: true, room: rooms.archive(String(j.room || ''), j.on !== false) };
      case '/api/pause': case '/api/resume-job': {
        const r = row(id), next = path_ === '/api/pause' ? 'paused' : 'running';
        if (!r || (next === 'paused' ? r.status !== 'running' : r.status !== 'paused')) throw Object.assign(new Error(), { code: 'job' });
        queue.update(owner(), { id, status: next, expected_updated: r.updated }); dispatcher.sync(); return { ok: true };
      }
      case '/api/cancel': {
        const r = row(id); if (!r || !['waiting', 'running', 'paused', 'review'].includes(r.status)) throw Object.assign(new Error(), { code: 'job' });
        // 아직 안 올린 GitHub 커밋이면 되돌리는 커밋(revert)을 만든다 — 다음에 올릴 때 섞이지 않게(이력은 안 지움)
        const pj = projects?.job(id); let reverted = false;
        if (r.status === 'review' && pj && !pj.pushed && !pj.reverted) { await projects.revert(id, r.assignee); reverted = true; log(`취소 → 커밋 되돌림: 작업 #${id}`); }
        queue.update(owner(), { id, status: 'cancelled', expected_updated: r.updated }); return { ok: true, reverted };
      }
      // 되돌리기: 그 일이 바꾼 파일만 일 전 모습으로. 아직 안 올린 GitHub 커밋이면 그 커밋을 revert(이력은 안 지움).
      // 그 뒤에 또 바뀐 파일은 덮어쓰지 않고 알려 줌.
      case '/api/undo': {
        const r = row(id); if (!r || ['waiting', 'running', 'paused'].includes(r.status)) throw Object.assign(new Error(), { code: 'job' });
        const lockRun = (f, fn) => (folderLock && r.folder ? folderLock.run(r.folder, fn) : fn());
        const pj = projects?.job(id);
        if (pj && !pj.pushed && !pj.reverted) { await lockRun(r.folder, () => projects.revert(id, r.assignee)); log(`되돌리기 → 커밋 되돌림: 작업 #${id}`); return { ok: true, restored: -1, conflicts: [] }; }
        if (!d.checkpoints) throw Object.assign(new Error(), { code: 'UNDO_NONE' });
        const u = await lockRun(r.folder, () => d.checkpoints.undo(id));
        log(`되돌리기: 작업 #${id} 파일 ${u.restored.length}개 되돌림${u.conflicts.length ? `, 그 뒤 바뀐 ${u.conflicts.length}개는 그대로` : ''}`);
        return { ok: true, restored: u.restored.length, conflicts: u.conflicts.slice(0, 10) };
      }
      // 검토함: 방장이 확인하고 "완료"로 받기
      case '/api/approve': {
        const r = row(id); if (!r || r.status !== 'review') throw Object.assign(new Error(), { code: 'job' });
        // GitHub 프로젝트 커밋이면 확인 = 올리기. 못 올리면 그대로 '확인 필요'(이유 알림)
        const pj = projects?.job(id);
        if (pj && !pj.pushed && !pj.reverted) { const up = await projects.push(id); log(`GitHub에 올림: 작업 #${id} → ${up?.branch || ''} ${String(pj.sha).slice(0, 7)}`); }
        queue.update(owner(), { id, status: 'completed', report: (r.report || '방장 확인').slice(0, 990), expected_updated: r.updated });
        log(`방장 확인 완료: 작업 #${id}`); return { ok: true };
      }
      // 검토함 한 번에 정리: 쌓인 "확인 필요"를 방장의 클릭 한 번으로 완료 처리.
      // 남기는 것: GitHub에 아직 안 올린 프로젝트 커밋(확인 = 올리기라 하나씩), 시간 제한으로 멈춘 일("이어서 해 줘"로 이을 수 있음).
      case '/api/approve-all': {
        if (j.confirm !== true) throw Object.assign(new Error(), { code: 'CONFIRM' }); // 화면의 두 번째 누름에서만 true를 보냄(교차 검토)
        let done = 0, kept = 0;
        for (const r of queue.list(owner()).filter(r => r.status === 'review')) {
          if (keepInBulk(r, projects?.job(r.id))) { kept++; continue; }
          try { queue.update(owner(), { id: r.id, status: 'completed', report: (r.report || '방장 확인').slice(0, 990), expected_updated: r.updated }); done++; }
          catch { kept++; }
        }
        log(`방장 확인 완료(한 번에): ${done}건, 남김 ${kept}건`); return { ok: true, done, kept };
      }
      case '/api/prefs': return { ok: true, prefs: prefs.save(j) };
      // 대화 버블 번역: 글 하나를 화면 언어로. 키 없으면 TRANSLATE_NO_KEY
      case '/api/translate': if (!translate) throw Object.assign(new Error(), { code: 'TRANSLATE_NO_KEY' }); return { ok: true, ...(await translate({ text: j.text, to: j.to })) };
      // 📊 현황판 폰 달력 주소: 만들기(열쇠는 이 답에서만)·끊기·제목 숨기기. 폰 화면도 이 길(문이 PHONE_POST로 허락)
      case '/api/aegis': if (!aegis) return undefined; if (!aegis.on()) throw Object.assign(new Error(), { code: 'PACK_OFF' }); return aegis.act(j);
      case '/api/board/cal': if (!board) return undefined; if (!board.on()) throw Object.assign(new Error(), { code: 'PACK_OFF' }); return board.cal(j);
      case '/api/sns/studio': case '/api/sns/studio/save': case '/api/sns/studio/make': case '/api/sns/studio/plan': case '/api/sns/studio/analyze': case '/api/sns/studio/ads': case '/api/sns/studio/docs': case '/api/sns/studio/open': case '/api/sns/xdraft': case '/api/sns/xlogin': case '/api/sns/bsky': case '/api/sns/bsky/save': case '/api/sns/bsky/check': case '/api/sns/bsky/remove': case '/api/sns/bsky/prepare': case '/api/sns/bsky/publish': case '/api/sns/xapi': case '/api/sns/xapi/save': case '/api/sns/xapi/check': case '/api/sns/xapi/remove': case '/api/sns/xapi/prepare': case '/api/sns/xapi/publish': case '/api/sns/done': case '/api/sns/folder':
        if (packs && !packs.isOn('sns')) throw Object.assign(new Error(), { code: 'PACK_OFF' });
        break;
      default: break;
    }
    switch (path_) {
      // 선택 플러그인 경로(파일이 있을 때만 동작)
      case '/api/sns/studio': if (!d.studio) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return { ok: true, studio: d.studio.config() };
      case '/api/sns/studio/save': if (!d.studio) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return { ok: true, studio: d.studio.setConfig(j) };
      case '/api/sns/studio/make': if (!d.studio) throw Object.assign(new Error(), { code: 'SNS_NONE' }); { const r = d.studio.make({ topic: j.topic, platforms: j.platforms, category: j.category, slot: j.slot, auto: j.auto === true, recycle: j.recycle === true }); dispatcher.sync?.(); return { ok: true, ...r }; }
      case '/api/sns/studio/open': { if (!d.studio) throw Object.assign(new Error(), { code: 'SNS_NONE' }); if (process.platform !== 'win32') throw Object.assign(new Error(), { code: 'TRASH_UNSUPPORTED' });
        const f = d.studio.subFolder(String(j.sub || '')); spawnBrowser('explorer.exe', [f], { detached: true, stdio: 'ignore' }).unref(); return { ok: true }; }
      case '/api/sns/studio/docs': if (!d.studio) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return { ok: true, ...d.studio.docs() };
      case '/api/sns/studio/plan': case '/api/sns/studio/analyze': case '/api/sns/studio/ads': {
        if (!d.studio) throw Object.assign(new Error(), { code: 'SNS_NONE' });
        const r = d.studio[path_.split('/').pop()]({ month: j.month, note: j.note }); dispatcher.sync?.(); return { ok: true, ...r };
      }
      case '/api/sns/xdraft': if (!xdraft) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return await xdraft.run(String(j.id || ''));
      case '/api/sns/xlogin': if (!xdraft) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return await xdraft.login();
      // Bluesky(0.27): 공식 API + 본인 앱 비밀번호. 게시는 방장이 대기함에서 확인 창을 거친 글만(confirm·지문 대조).
      case '/api/sns/bsky': if (!bsky) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return { ok: true, ...bsky.status() };
      case '/api/sns/bsky/save': if (!bsky) throw Object.assign(new Error(), { code: 'SNS_NONE' }); bsky.save({ handle: j.handle, password: j.password }); log('Bluesky 연결 저장'); return { ok: true, ...bsky.status() };
      case '/api/sns/bsky/check': if (!bsky) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return await bsky.check();
      case '/api/sns/bsky/remove': if (!bsky) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return { ok: true, removed: bsky.removeKey() };
      case '/api/sns/bsky/prepare': if (!bsky) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return bsky.prepare({ id: String(j.id || '') });
      case '/api/sns/bsky/publish': if (!bsky) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return await bsky.publish({ ticket: String(j.ticket || ''), confirm: j.confirm === true });
      // X 공식 API(0.31): 본인 앱 열쇠 4개(BYOK). 게시는 방장이 확인 창에서 승인한 글만(Bluesky와 같은 승인표).
      case '/api/sns/xapi': if (!xsvc) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return { ok: true, ...xsvc.status() };
      case '/api/sns/xapi/save': if (!xsvc) throw Object.assign(new Error(), { code: 'SNS_NONE' }); xsvc.save({ ck: j.ck, cs: j.cs, at: j.at, as: j.as }); log('X 공식 연결 열쇠 저장'); return { ok: true, ...xsvc.status() };
      case '/api/sns/xapi/check': if (!xsvc) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return await xsvc.check();
      case '/api/sns/xapi/remove': if (!xsvc) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return { ok: true, removed: xsvc.removeKeys() };
      case '/api/sns/xapi/prepare': if (!xsvc) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return xsvc.prepare({ id: String(j.id || '') });
      case '/api/sns/xapi/publish': if (!xsvc) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return await xsvc.publish({ ticket: String(j.ticket || ''), confirm: j.confirm === true });
      case '/api/sns/done': if (!sns) throw Object.assign(new Error(), { code: 'SNS_NONE' }); return sns.done(String(j.id || ''));
      case '/api/sns/folder': {   // 탐색기로 그 항목 폴더 열기
        if (!sns) throw Object.assign(new Error(), { code: 'SNS_NONE' });
        const f = sns.folder(String(j.id || '')); spawnBrowser('explorer.exe', [f], { detached: true, stdio: 'ignore' }).unref(); return { ok: true };
      }
      case '/api/rules': return { ok: true, rules: prefs.saveRules(j) };
      case '/api/avatar': prefs.setAvatar(String(j.name || ''), j.data); return { ok: true };
      case '/api/avatar-remove': return { ok: true, removed: prefs.removeAvatar(String(j.name || '')) };
      case '/api/owner/rename': { const was = settings.get().owner; const r = settings.renameOwner(j.name); try { prefs.renameAvatar?.(was, r.owner); } catch { /* 사진은 그대로 */ } log(say('log.ownerRenamed')); setTimeout(() => restart?.(), 300); return { ok: true, settings: r }; }
      case '/api/members/add': { const r = settings.addMember({ name: j.name, kind: j.kind, owner: j.owner, provider: j.provider, model: j.model }); log(say('log.newMember', { name: String(j.name || ''), kind: String(j.kind || '') + (j.kind === 'api' ? ` · ${String(j.provider || '')} ${String(j.model || '')}` : '') })); setTimeout(() => restart?.(), 300); return { ok: true, settings: r }; }
      case '/api/decisions/decide': {
        if (!decisions) throw Object.assign(new Error(), { code: 'GATE_NONE' });
        if (secretKind(String(j.note || ''))) throw Object.assign(new Error(), { code: 'SECRET' });
        const g = decisions.decide(Number(j.id), { choice: String(j.choice || ''), note: String(j.note || ''), ver: String(j.ver || '') });
        // 고른 것을 가족방에 방장 이름으로(그 멤버를 @불러서) — 결정·판 번호를 같이 적어 그때 내용에만 묶이게
        // 웹투게더 단추: 한집이 바로 누르고 결과만 적는다. 이름을 @로 부르지 않음 — 부르면 브라우저 손이 없는 CLI 몸이 깨어나 방장에게 되물었다(12-22)
        const hr = await Promise.resolve(hand?.resume?.(g)).catch(() => null);
        if (hr?.hand) {
          try { await channel.say(`결정 #${g.id}: ${g.decided.choice} → ${hr.text} (${g.by})`); } catch { /* 방에 못 올려도 기록은 남음 */ }
          log(`결정 관문 #${g.id} 정함: ${g.decided.choice} · ${hr.text}`); return { ok: true, decision: g, hand: hr.text };
        }
        try { await channel.say(`@${g.by} 결정 #${g.id}: ${g.decided.choice}${g.decided.note ? ' — ' + g.decided.note : ''} (판 ${g.ver})`); } catch { /* 방에 못 올려도 기록은 남음 */ }
        log(`결정 관문 #${g.id} 정함: ${g.decided.choice}`); return { ok: true, decision: g };
      }
      case '/api/decisions/cancel': { if (!decisions) throw Object.assign(new Error(), { code: 'GATE_NONE' }); const g = decisions.cancel(Number(j.id)); log(`결정 관문 #${g.id} 닫음`); return { ok: true }; }
      case '/api/settings/import-preview': return { ok: true, ...previewImport(j.data, { settings, prefs }) };
      case '/api/settings/import': { const r = importSettings(j.data, { settings, prefs }); log(`설정 가져오기: ${r.done.join(',') || '없음'}${r.skipped.length ? ' · 없는 멤버 ' + r.skipped.join(',') : ''}`); return { ok: true, ...r }; }
      case '/api/settings/save': { const r = settings.save(j); log(say('log.settingsSaved')); return { ok: true, settings: r }; }
      // apiKeyEnv(1.15, 세라 12-18): ANTHROPIC_API_KEY가 있으면 Claude Code는 구독보다 그 키를 먼저 써서 API 요금이 나간다 — 있는지만 알리고 값은 안 보냄
      case '/api/settings/find-cli': { const kind = String(j.kind || ''); return { ok: true, exe: settings.findCli(kind), ...(kind === 'claude-code' && process.env.ANTHROPIC_API_KEY ? { apiKeyEnv: true } : {}) }; }
      // 첫 화면 '설치하기'(리포트 11-17): 한집 폴더에 든 그 회사 공식 설치 파일을 새 창으로 연다. 종류는 정해진 넷뿐, 경로는 한집 폴더 안 고정.
      case '/api/install-cli': {
        const bat = INSTALLERS[String(j.kind || '')]; if (!bat) throw Object.assign(new Error(), { code: 'MEMBER_KIND' });
        if (process.platform !== 'win32') return { ok: false, error: 'INSTALL_MANUAL', url: INSTALL_DOCS[String(j.kind)] };
        const f = path.join(root, bat); if (!io.existsSync(f)) throw Object.assign(new Error(), { code: 'INSTALL_MISSING' });
        (spawnDetached || defaultSpawn)(f); log(say('log.installer', { file: bat }));
        return { ok: true, file: bat };
      }
      case '/api/settings/key': settings.setKey(String(j.provider || ''), j.value); log(`키 저장: ${j.provider}`); return { ok: true };
      case '/api/settings/key-remove': return { ok: true, removed: settings.removeKey(String(j.provider || '')) };
      case '/api/settings/autostart': return { ok: true, autostart: settings.autostart(!!j.on) };
      case '/api/settings/shortcut': return { ok: true, shortcut: settings.shortcut(j.on !== false) };
      // 스킬: 적용(빈 목록=해제)·내 스킬 추가·내 스킬 지우기. 다음 일부터 그 식구 안내 파일에 들어간다.
      case '/api/skills/apply': { const a = skills.apply(String(j.id || ''), j.members); log(`스킬 ${a.length ? '적용' : '해제'}: ${j.id}${a.length ? ' → ' + a.join(',') : ''}`); return { ok: true, applied: a }; }
      case '/api/skills/add': { if (secretKind(String(j.text || ''))) throw Object.assign(new Error(), { code: 'SECRET' }); const sid = skills.add(j.name, j.text); log(`내 스킬 추가: ${sid}`); return { ok: true, id: sid }; }
      case '/api/skills/remove': skills.remove(String(j.id || '')); log(`내 스킬 지움: ${j.id}`); return { ok: true };
      case '/api/memory/add': { if (!memory) throw Object.assign(new Error(), { code: 'MEMORY_OFF' });
        const src = Number(j.source); return { ok: true, item: memory.add({ text: j.text, kind: j.kind === 'decision' ? 'decision' : 'note', room: String(j.roomName || ''), by: owner().name, ...(Number.isSafeInteger(src) ? { source: src } : {}) }) }; }
      case '/api/memory/remove': if (!memory) throw Object.assign(new Error(), { code: 'MEMORY_OFF' }); return memory.remove(String(j.id || ''));
      case '/api/memory/clear': if (!memory) throw Object.assign(new Error(), { code: 'MEMORY_OFF' }); log('기억 모두 지움'); return memory.clear();
      case '/api/memory/enabled': if (!memory) throw Object.assign(new Error(), { code: 'MEMORY_OFF' }); return memory.setEnabled(!!j.on);
      case '/api/council/start': { if (!council) throw Object.assign(new Error(), { code: 'COUNCIL_NONE' });
        const r = rooms.room(String(j.room || '')); if (!r || r.archived || !['chat', 'project', 'thread'].includes(r.kind)) throw Object.assign(new Error(), { code: 'COUNCIL_ROOM' });
        return council.start({ roomId: r.id, roomName: r.name, question: j.question, members: j.members, chair: j.chair, constraints: j.constraints, solo: j.solo === true, readOnly: j.readOnly !== false }); }
      // 끝까지 만들기: 방이 없으면 목표에서 이름을 따서 새 프로젝트를 만든다(가족방 → 프로젝트 다리)
      case '/api/finish/start': { if (!finish) throw Object.assign(new Error(), { code: 'FINISH_ROOM' });
        const goal = String(j.goal || '').trim(); if (!goal || goal.length > 2000) throw Object.assign(new Error(), { code: 'FINISH_GOAL' }); if (secretKind(goal)) throw Object.assign(new Error(), { code: 'SECRET' });
        if (!liveNames().includes(String(j.maker || ''))) throw Object.assign(new Error(), { code: 'FINISH_MEMBER' });
        const talk = String(j.talk || '').trim(); if (talk.length > 200000) throw Object.assign(new Error(), { code: 'FINISH_TALK' });   // 방을 만들기 전에 거른다
        let id = String(j.room || '');
        if (!id) {
          const base = projectNameOf(j.name || goal), used = new Set(rooms.rooms().filter(r => r.kind === 'project' && !r.archived).map(r => r.name));
          let name = base; for (let i = 2; used.has(name); i++) name = `${base} ${i}`;
          id = rooms.create({ kind: 'project', name }).id;
        }
        finish.start({ roomId: id, goal, maker: String(j.maker), checker: String(j.checker || ''), talk }); log('끝까지 만들기 시작'); return { ok: true, room: id }; }
      case '/api/finish/resume': if (!finish) throw Object.assign(new Error(), { code: 'FINISH_NONE' }); return { ok: true, ...finish.resume(String(j.room || '')) };
      case '/api/finish/undo': { if (!finish) throw Object.assign(new Error(), { code: 'FINISH_NONE' }); const r = rooms.room(String(j.room || ''));
        if (r?.folder && queue.list(owner()).some(x => ['waiting', 'running', 'paused'].includes(x.status) && x.folder === r.folder)) throw Object.assign(new Error(), { code: 'ROOM_BUSY' });
        return { ok: true, ...finish.undo(String(j.room || '')) }; }
      case '/api/finish/stop': if (!finish) throw Object.assign(new Error(), { code: 'FINISH_NONE' }); return { ok: true, ...finish.stop(String(j.room || '')) };
      // 만든 것을 내 기본 브라우저로 연다. 프로젝트 폴더 안의 html 하나만(core/page-check.js insideFile)
      case '/api/finish/open': { const id = String(j.room || '') || rooms.rooms().find(r => r.kind === 'project' && !r.archived && r.name === String(j.project || ''))?.id || '', f = finish?.openFile(id); if (!f || process.platform !== 'win32') throw Object.assign(new Error(), { code: 'FINISH_OPEN' });
        require('node:child_process').spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [f], { detached: true, stdio: 'ignore', windowsHide: false, shell: false }).unref(); return { ok: true }; }
      case '/api/autopilot/set': { if (!autopilot) throw Object.assign(new Error(), { code: 'AUTOPILOT_ROOM' });
        const r = rooms.room(String(j.room || '')); if (!r) throw Object.assign(new Error(), { code: 'AUTOPILOT_ROOM' });
        if (j.on === true && finish?.on(r.id)) throw Object.assign(new Error(), { code: 'FINISH_BUSY' });   // 한 방에서 한 가지씩
        log(`자동 진행 ${j.on ? '켬' : '끔'}: ${r.name}`);
        // 켤 때 GitHub에서 먼저 받아 옴: 다른 곳에서 고친 PLAN.md를 옛 판으로 읽고 "다 마쳤어요" 하지 않게. 못 받으면 그대로 진행
        // 받지 못하면 시작하지 않음(교차 검토: 옛 PLAN.md로 '다 마쳤어요'·옛 일을 다시 부르던 것). 상태·공지·호출 없이 오류만
        if (j.on === true && projects && r.kind === 'project' && r.folder && r.link === 'linked') {
          let got = null; try { got = await projects.before(r.folder, true); } catch { got = null; }
          if (!got || got.pulled !== true) throw Object.assign(new Error(), { code: got?.conflict ? 'AUTOPILOT_CONFLICT' : got?.planDrift ? 'AUTOPILOT_PLAN_DIFF' : 'AUTOPILOT_SYNC' });
        }
        return { ok: true, ...autopilot.set(r.id, { on: j.on === true ? true : j.on === false ? false : undefined, reviewers: Array.isArray(j.reviewers) ? j.reviewers : undefined }) }; }
      case '/api/council/stop': if (!council) throw Object.assign(new Error(), { code: 'COUNCIL_NONE' }); return council.stop(String(j.room || ''));
      case '/api/update/check': return await updater.check();
      case '/api/update/apply': {
        if (dispatcher.running !== null) throw Object.assign(new Error(), { code: 'busy' });
        const r = await updater.apply(); log(`업데이트 받음 → 다시 시작 (${r.version}${r.files ? `, 파일 ${r.files}개` : ''})`); setTimeout(() => restart(), 300); return r;
      }
      // 다른 브라우저에서 열기(0.29): 2분 동안 한 번만 쓰는 링크. 입장권은 이 응답에만 있고 기록하지 않음
      case '/api/window-link': { if (!gate) throw Object.assign(new Error(), { code: 'NO_GATE' }); log('다른 브라우저용 일회용 링크 만듦'); return { ok: true, url: `http://127.0.0.1:${server.address().port}/?t=${gate.link()}`, minutes: 2 }; }
      // 다른 브라우저 모두 내보내기: 창 기억을 전부 지움(지금 이 창도 시작 파일로 다시 열어야 함)
      case '/api/window-forget': { if (!gate) throw Object.assign(new Error(), { code: 'NO_GATE' }); gate.forgetAll(); log('창 기억을 모두 지움'); return { ok: true }; }
      // 공동 작업실(1단계, 스위치 workroom.enabled): 만들기는 오래 걸려 바로 돌려주고 진행은 GET /api/workroom의 steps로
      case '/api/workroom/create': { if (!workroom) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' }); workroom.create().then(r => log(`작업실 만들기: ${r.ok ? '준비 끝' : r.error}`)); return { ok: true, started: true }; }
      case '/api/workroom/recheck': { if (!workroom) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' }); return await workroom.recheck(); }
      case '/api/workroom/devtools': { if (!workroom?.devtools) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' }); const r = await workroom.devtools(); log(r.ok ? `작업실 개발 도구: Node ${r.node} · npm ${r.npm} · Python ${r.python}` : '작업실 개발 도구 깔기 실패'); return r; }
      case '/api/workroom/run-stop': case '/api/workroom/run-pause': case '/api/workroom/run-resume': case '/api/workroom/run-bump': {
        if (!workroomExec) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' });
        const id = String(j.id || ''); return await (path_.endsWith('stop') ? workroomExec.stop(id) : path_.endsWith('pause') ? workroomExec.pause(id) : path_.endsWith('bump') ? workroomExec.bump(id) : workroomExec.resume(id));
      }
      case '/api/workroom/cell-changes': case '/api/workroom/cell-merge': {
        if (!workroomCells) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' });
        const args = { member: String(j.member || '').slice(0, 40), project: String(j.project || '').slice(0, 80) };
        return path_.endsWith('merge') ? await workroomCells.apply(args) : await workroomCells.changes({ ...args, lines: j.lines === true });
      }
      // 합치기 되돌리기: 작업 칸 합치기가 남긴 저장점만(작업 번호와 따로)
      case '/api/workroom/cell-undo': {
        if (!workroomCells || !d.checkpoints) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' });
        const uid = Number(j.undoId); const row = workroomCells.list().find(c => c.merged?.undoId === uid);
        if (!row) throw Object.assign(new Error(), { code: 'UNDO_NONE' });
        if (row.merged.undone) throw Object.assign(new Error(), { code: 'UNDO_DONE' });
        const cf = d.checkpoints.folderOf?.(uid);
        const u = await (folderLock && cf ? folderLock.run(cf, async () => d.checkpoints.undo(uid)) : d.checkpoints.undo(uid)); workroomCells.markUndone?.(uid); // 화면에 '되돌림'으로(지니 #6488) log(`작업실 합치기 되돌림: 파일 ${u.restored.length}개${u.conflicts.length ? `, 그 뒤 바뀐 ${u.conflicts.length}개는 그대로` : ''}`);
        return { ok: true, restored: u.restored.length, conflicts: u.conflicts.slice(0, 10) };
      }
      // 되살리기는 몇 GB를 들여서 오래 걸림 → 만들기처럼 뒤에서 하고 화면은 단계를 읽음(지니 #6494)
      case '/api/workroom/restore': { if (!workroom?.restore) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' }); const file = String(j.file || ''); if (!workroom.listBackups().some(b => b.file === file)) throw Object.assign(new Error(), { code: 'WORKROOM_BACKUP_NONE' }); workroom.restore({ file }).then(r => log(`작업실 되살리기: ${r.ok ? '준비 끝' : r.error}`)); return { ok: true, started: true }; }
      case '/api/workroom/backup': { if (!workroom) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' }); return await workroom.backup(); }
      case '/api/workroom/remove': { if (!workroom) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' }); return await workroom.remove({ confirm: j.confirm, id: j.id, quiesce: workroomExec?.quiesce, unlock: workroomExec?.unlock }); }
      case '/api/workroom/enable-wsl': {
        if (!workroom) throw Object.assign(new Error(), { code: 'WORKROOM_OFF' });
        return await workroom.enableWsl();
      }
      case '/api/restart': {
        if (dispatcher.running !== null) throw Object.assign(new Error(), { code: 'busy' }); // 하던 일 끊지 않게
        log('설정 적용: 한집 다시 시작'); setTimeout(() => restart(), 200); return { ok: true };
      }
      default: return undefined;
    }
  }
  // 바깥 문(폰)이 쓰는 길: 화면 서버와 같은 처리, 경로는 문이 따로 좁게 거른다
  return { server, uiVersion, call: (p, j) => handle(p, j), feed, roomList };
}

module.exports = { findBrowser, createWeb };
