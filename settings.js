'use strict';
// 한집 설정 화면(⚙)의 뒤쪽. 한집에서 쓰는 설정은 전부 여기서 읽고 고친다(방장 2026-11-08).
// - 키 값은 받아서 바로 DPAPI로 저장할 뿐, 돌려주거나 기록하지 않는다(있음/없음만).
// - 저장은 검사(validateConfig) 통과한 것만, 임시 파일 → 이름 바꾸기.
// 권한 단계: 조심(작업 폴더만·바뀌면 늘 리뷰) · 보통(허용 폴더는 읽기만) · 믿음(허용 폴더 읽고 쓰기). 없으면 예전처럼(설정한 대로).
const LEVELS = ['careful', 'normal', 'trust'];
const fs = require('node:fs');
const path = require('node:path');
const { loadProviders } = require('./core/providers/registry');
const { vertexConfig } = require('./core/vertex-config');
const { createKeyStore } = require('./core/keys');
const { vertexSettings } = require('./core/gemini-auth');
const { API_LIMIT_MAX } = require('./core/api-limits');

// 공개판: 이름과 프로그램을 묶는 잠금 없음(어떤 이름에 어떤 프로그램이든 붙일 수 있음).
const FAMILY_KIND = Object.freeze({});
// 한집이 지금 깨울 수 있는 종류. CLI 종류는 PC에 깔린 실행 파일이 있어야 한다.
const CLI_KINDS = Object.freeze(['claude-code', 'codex', 'gemini-cli', 'agy']);
// 안티그래비티(agy): 11-19부터 한집이 띄우지 않았는데, 구글이 11-30 약관을 고쳐(6조) 다른 하네스에서 공식 CLI를 고치지 않고
// 도구·서브에이전트로 부르기·headless·MCP 서버 붙이기를 허용했다 → "응 풀자": 다른 CLI 식구처럼 깨운다.
//   여전히 금지(약관 6조): Antigravity OAuth 토큰·권한을 꺼내 다른 프로그램에서 쓰기, 런타임 우회(모델 중계기), 구독 나눠 쓰기.
//   한집은 agy.exe를 그대로 실행만 한다 — 토큰을 읽거나 옮기지 않는다.
//   실행 파일이 없으면(앱만 쓰는 사람) 예전처럼 '앱으로만'으로 둔다. 가족방 Gemini API 길(familyChat)은 그대로.
function agyPolicy(w) {
  if (!w || w.kind !== 'agy') return w;
  // 계속 참여(attend)·구독 대체 연결(apiFallback)은 계속 지운다(교차 검토): 그 길은 비상정지·앱 몸 먼저를 거치지 않고 agy를 띄움.
  // 바로 답하게 하려면 '먼저 답하는 몸: 즉시'를 쓴다.
  const o = { ...w }; delete o.attend; delete o.apiFallback;
  if (!o.exe && o.familyChat !== true) { o.appOnly = true; delete o.appFirst; delete o.cliFirst; }
  return o;
}
const KINDS = Object.freeze(['api', ...CLI_KINDS]);
const fail = (code, name) => Object.assign(new Error(code), { code, ...(name ? { name } : {}) });
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// 설정 검사 하나로 통일(시작할 때와 화면에서 저장할 때 같은 규칙)
function validateConfig(c, { providers = null, exists = null } = {}) {
  if (!c || typeof c !== 'object' || typeof c.owner !== 'string' || !c.owner) throw fail('CONFIG_OWNER');
  if (typeof c.workRoot !== 'string' || !path.isAbsolute(c.workRoot)) throw fail('CONFIG_WORKROOT');
  // 식구 0명도 됨(새로 설치한 PC: 첫 화면에서 첫 식구를 고름)
  if (!c.workers || typeof c.workers !== 'object' || Array.isArray(c.workers)) throw fail('CONFIG_WORKERS');
  for (const [k, lo, hi] of [['port', 0, 65535], ['dailyJobs', 0, 100000], ['jobMinutes', 0, 1440], ['maxParallel', 0, 50], ['autopilotPerDay', 0, 100000]]) {
    if (c[k] !== undefined && !int(c[k], lo, hi)) throw fail('CONFIG_' + k.toUpperCase());
  }
  if (c.seratalk !== undefined) {
    const s = c.seratalk;
    if (!s || typeof s !== 'object') throw fail('CONFIG_SERATALK');
    if (s.url !== undefined) {
      let u; try { u = new URL(s.url); } catch { throw fail('CONFIG_SERATALK_URL'); }
      // 세라톡 창구는 이 PC 안에서만(키가 붙어 나가므로)
      if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname) || u.pathname !== '/' || u.search || u.username) throw fail('CONFIG_SERATALK_URL');
    }
    if (s.local !== undefined && (typeof s.local !== 'string' || !path.isAbsolute(s.local))) throw fail('CONFIG_SERATALK_LOCAL');
  }
  // 바깥 문(세라톡 이사 뒤): 켜기 여부·자리(기본 8730 = 터널이 가리키는 곳)
  if (c.door !== undefined) {
    if (!c.door || typeof c.door !== 'object' || typeof c.door.enabled !== 'boolean') throw fail('CONFIG_DOOR');
    if (c.door.port !== undefined && !int(c.door.port, 1024, 65535)) throw fail('CONFIG_DOOR');
    if (c.door.publicUrl !== undefined && !/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(String(c.door.publicUrl))) throw fail('CONFIG_DOOR');
  }
  if (c.keysDir !== undefined && (typeof c.keysDir !== 'string' || !path.isAbsolute(c.keysDir))) throw fail('CONFIG_KEYSDIR');
  for (const [name, w] of Object.entries(c.workers)) {
    if (!/^[\p{L}\p{N}_-]{1,20}$/u.test(name) || !w || typeof w !== 'object') throw fail('CONFIG_WORKER', name);
    if (FAMILY_KIND[name] && !FAMILY_KIND[name].includes(w.kind)) throw fail('CONFIG_FAMILY_NAME', name);
    if (!KINDS.includes(w.kind)) throw fail('CONFIG_KIND', name);
    // 식구별 기본 설정(호칭·언어·말투·답 길이 등) 칸(방장 2026-11-08). 짧게, 나머지는 기본.
    if (w.tone !== undefined && (typeof w.tone !== 'string' || w.tone.length > 1000)) throw fail('CONFIG_TONE', name);
    // 허용 폴더: 모양만 여기서, 실제 폴더 검사는 시작할 때(core/folders). API 일꾼은 없음.
    if (w.folders !== undefined) {
      if (!CLI_KINDS.includes(w.kind) || !Array.isArray(w.folders) || w.folders.length > 10) throw fail('CONFIG_FOLDERS', name);
      for (const f of w.folders) if (!f || typeof f !== 'object' || typeof f.path !== 'string' || !path.isAbsolute(f.path) || f.path.split(/[\\/]/).includes('..') || (f.write !== undefined && typeof f.write !== 'boolean')) throw fail('CONFIG_FOLDERS', name);
    }
    // API 일꾼 한 번 일의 한도(23:13 "제한 걸고 테스트하면 그게 검증이야?"): 기본은 안전하게, 방장이 칸마다 올림. 돈 상한은 회사 콘솔.
    if (w.limits !== undefined) {
      if (CLI_KINDS.includes(w.kind) || !w.limits || typeof w.limits !== 'object' || Array.isArray(w.limits)) throw fail('CONFIG_LIMITS', name);
      for (const [k, v] of Object.entries(w.limits)) if (!(k in API_LIMIT_MAX) || !Number.isSafeInteger(v) || v <= 0 || v > API_LIMIT_MAX[k]) throw fail('CONFIG_LIMITS', name);
    }
    // 가족방 길: agy만 — 가족방 회의는 Gemini CLI + API 키, 작업은 agy 플랜
    if (w.familyChat !== undefined && (w.kind !== 'agy' || typeof w.familyChat !== 'boolean')) throw fail('CONFIG_FAMILYCHAT', name);
    if (w.apiFallback !== undefined && (w.kind !== 'agy' || typeof w.apiFallback !== 'boolean')) throw fail('CONFIG_FAMILYCHAT', name);
    if (w.familyModel !== undefined && (typeof w.familyModel !== 'string' || (w.familyModel && !/^[a-z0-9][a-z0-9.\-]{1,59}$/i.test(w.familyModel)))) throw fail('CONFIG_FAMILYCHAT', name);
    if (w.keepChat !== undefined && (!CLI_KINDS.includes(w.kind) || !Number.isInteger(w.keepChat) || w.keepChat < 0 || w.keepChat > 60)) throw fail('CONFIG_FAMILYCHAT', name);
    if (w.level !== undefined && (!CLI_KINDS.includes(w.kind) || !LEVELS.includes(w.level))) throw fail('CONFIG_LEVEL', name);
    // 앱 몸 먼저: 가족방 @부름을 앱 몸이 먼저 받고, 이 분 동안 답이 없으면 CLI 몸이 대신(0~30, 0=끔). 앱으로만(appOnly)과 같이 쓰지 않음
    if (w.appFirst !== undefined && (!CLI_KINDS.includes(w.kind) || !Number.isInteger(w.appFirst) || w.appFirst < 0 || w.appFirst > 30 || (w.appFirst > 0 && w.appOnly === true))) throw fail('CONFIG_FAMILYCHAT', name);
    // 즉시(CLI 먼저, 18:12): 가족방에서 부르면 앱이 듣는 중이어도 한집이 바로 CLI 몸을 깨움. 앱으로만·앱 몸 먼저와 같이 못 씀
    if (w.cliFirst !== undefined && (!CLI_KINDS.includes(w.kind) || typeof w.cliFirst !== 'boolean' || (w.cliFirst && (w.appOnly === true || Number(w.appFirst) > 0)))) throw fail('CONFIG_FAMILYCHAT', name);
    if (w.attend !== undefined && (w.kind !== 'agy' || !['off', 'meeting', 'always'].includes(w.attend))) throw fail('CONFIG_FAMILYCHAT', name);
    if (w.familyExe !== undefined && (typeof w.familyExe !== 'string' || (w.familyExe && !path.isAbsolute(w.familyExe)))) throw fail('CONFIG_FAMILYCHAT', name);
    // Vertex 크레딧: { credentials: ADC json 절대 경로, project, location? } — 모양만, 파일 있는지는 시작할 때
    if (w.familyVertex !== undefined && w.familyVertex !== null && (w.kind !== 'agy' || !vertexSettings(w.familyVertex))) throw fail('CONFIG_FAMILYCHAT', name);
    if (w.appOnly !== undefined && (!CLI_KINDS.includes(w.kind) || typeof w.appOnly !== 'boolean')) throw fail('CONFIG_FAMILYCHAT', name);
    if (CLI_KINDS.includes(w.kind) && !(w.kind === 'agy' && !w.exe) && exists && w.appOnly !== true) {   // agy는 실행 파일 없이 가족방 API 길만 쓸 수 있음
      if (typeof w.exe !== 'string' || !path.isAbsolute(w.exe) || !exists(w.exe)) throw fail('CONFIG_EXE', name);
    }
    if (w.kind === 'api' && providers) {
      if (!providers.some(p => p.name === w.provider)) throw fail('CONFIG_PROVIDER', name);
      if (typeof w.model !== 'string' || !/^[\w./:@-]{1,100}$/.test(w.model)) throw fail('CONFIG_MODEL', name);
    }
  }
  return c;
}

function createSettings({ local, root, io = fs, platform = process.platform, env = process.env,
  findCli = kind => require('./core/workers/cli-agent').findCli(kind), processTool = (argv, opts) => require('./pc/process.cjs').main(argv, opts),
  keyStore = null, execPath = process.execPath } = {}) {
  const file = path.join(local, 'hanjip.json');
  const read = () => JSON.parse(io.readFileSync(file, 'utf8'));
  const providers = () => { try { return loadProviders(); } catch { return []; } };
  const keys = cfg => keyStore || createKeyStore({ dir: cfg.keysDir || path.join(local, 'keys'), platform, env, io });
  const startup = path.join(env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'hanjip.cmd');
  const bots = cfg => { try { return (JSON.parse(io.readFileSync(path.join(cfg.seratalk.local, 'members.json'), 'utf8')).members || [])
    .filter(m => m.role === 'bot' && !m.disabled).map(m => m.name); } catch { return []; } };

  // 화면에 보여 줄 것: 비밀 없음(키는 있음/없음만, 세라톡 열쇠는 이름만)
  function get() {
    const cfg = read();
    const ks = keys(cfg);
    return {
      owner: cfg.owner, ownerAliases: Array.isArray(cfg.ownerAliases) ? cfg.ownerAliases : [], port: cfg.port || 8740, dailyJobs: Number(cfg.dailyJobs) || 0, autopilotPerDay: cfg.autopilotPerDay || 0, jobMinutes: Number(cfg.jobMinutes) || 0, maxParallel: Number(cfg.maxParallel) || 0, workRoot: cfg.workRoot,
      seratalk: { url: cfg.seratalk?.url || 'http://127.0.0.1:8730', local: cfg.seratalk?.local || '' },
      workers: Object.fromEntries(Object.entries(cfg.workers).map(([n, w0]) => [n, agyPolicy(w0)]).map(([n, w]) => [n, CLI_KINDS.includes(w.kind)
        ? { kind: w.kind, exe: w.exe || '', tone: w.tone || '', keepChat: Number.isInteger(w.keepChat) ? w.keepChat : 5, appOnly: w.appOnly === true, ...(Number.isInteger(w.appFirst) && w.appFirst > 0 ? { appFirst: w.appFirst } : {}), ...(w.cliFirst === true ? { cliFirst: true } : {}), ...(LEVELS.includes(w.level) ? { level: w.level } : {}), ...(Array.isArray(w.folders) && w.folders.length ? { folders: w.folders } : {}),
            ...(w.kind === 'agy' ? { familyChat: w.familyChat === true, apiFallback: w.apiFallback === true, familyModel: w.familyModel || '', attend: w.attend || 'off', familyVertex: vertexSettings(w.familyVertex) } : {}) } : { kind: w.kind, provider: w.provider || '', model: w.model || '', tone: w.tone || '' }])),
      providers: providers().map(p => ({ name: p.name, label: p.label, key: p.name === 'vertex' ? !!vertexConfig(cfg) : (() => { try { return ks.has(p.name); } catch { return false; } })() })),
      family: FAMILY_KIND, bots: bots(cfg),
      autostart: (() => { try { return io.statSync(startup).isFile(); } catch { return false; } })(),
      keysAvailable: platform === 'win32',
    };
  }

  // 화면에서 고친 것만 받아 합친다. 모르는 칸은 버림.
  function save(patch) {
    if (!patch || typeof patch !== 'object') throw fail('CONFIG_BODY');
    const cfg = read();
    const next = { ...cfg };
    for (const k of ['port', 'dailyJobs', 'jobMinutes', 'maxParallel', 'autopilotPerDay']) if (patch[k] !== undefined) next[k] = Number(patch[k]);
    if (patch.workRoot !== undefined) next.workRoot = String(patch.workRoot).trim();
    if (patch.seratalk) next.seratalk = { ...cfg.seratalk,
      ...(patch.seratalk.url !== undefined ? { url: String(patch.seratalk.url).trim().replace(/\/+$/, '') } : {}),
      ...(patch.seratalk.local !== undefined ? { local: String(patch.seratalk.local).trim() } : {}) };
    if (patch.workers) {
      const ws = {};
      for (const [n, w] of Object.entries(patch.workers)) {
        if (!w || typeof w !== 'object') continue;
        ws[n] = CLI_KINDS.includes(w.kind) ? { ...(cfg.workers?.[n] || {}), kind: w.kind, exe: String(w.exe || '').trim() }
          : { ...(cfg.workers?.[n] || {}), kind: String(w.kind || 'api'), provider: String(w.provider || ''), model: String(w.model || '').trim() };
        const tone = String(w.tone || '').replace(/\r\n/g, '\n').trim();
        if (tone) ws[n].tone = tone; else delete ws[n].tone;
        if (CLI_KINDS.includes(ws[n].kind)) { delete ws[n].provider; delete ws[n].model; } else delete ws[n].exe;
        if (Array.isArray(w.folders) && CLI_KINDS.includes(ws[n].kind)) {
          const fl = w.folders.map(f => ({ path: String(f?.path || '').trim(), write: f?.write !== false })).filter(f => f.path);
          if (fl.length) ws[n].folders = fl; else delete ws[n].folders;
        } else if (!CLI_KINDS.includes(ws[n].kind)) delete ws[n].folders;
        if (CLI_KINDS.includes(ws[n].kind) && typeof w.appOnly === 'boolean') { if (w.appOnly) ws[n].appOnly = true; else delete ws[n].appOnly; }
        // 앱 몸 먼저 — 화면에서도 고를 수 있게(12-05): 0=끔, 앱으로만이면 쓰지 않음
        if (CLI_KINDS.includes(ws[n].kind) && Number.isInteger(w.appFirst) && w.appFirst >= 0 && w.appFirst <= 30) { if (w.appFirst > 0) ws[n].appFirst = w.appFirst; else delete ws[n].appFirst; }
        if (CLI_KINDS.includes(ws[n].kind) && typeof w.cliFirst === 'boolean') { if (w.cliFirst) { ws[n].cliFirst = true; delete ws[n].appFirst; } else delete ws[n].cliFirst; }
        if (ws[n].appFirst > 0) delete ws[n].cliFirst;
        if (ws[n].appOnly === true) { delete ws[n].appFirst; delete ws[n].cliFirst; }
        if (CLI_KINDS.includes(ws[n].kind) && Number.isInteger(w.keepChat) && w.keepChat >= 0 && w.keepChat <= 60) ws[n].keepChat = w.keepChat;
        if (CLI_KINDS.includes(ws[n].kind) && LEVELS.includes(w.level)) ws[n].level = w.level;
        if (ws[n].kind === 'agy') {
          if (typeof w.familyChat === 'boolean') ws[n].familyChat = w.familyChat;
          if (typeof w.apiFallback === 'boolean') { if (w.apiFallback) ws[n].apiFallback = true; else delete ws[n].apiFallback; }
          if (typeof w.familyModel === 'string') { if (w.familyModel.trim()) ws[n].familyModel = w.familyModel.trim(); else delete ws[n].familyModel; }
          if (w.attend === 'meeting' || w.attend === 'always') ws[n].attend = w.attend; else if (w.attend === 'off') delete ws[n].attend;
          if (w.familyVertex === null) delete ws[n].familyVertex; else if (w.familyVertex !== undefined) { const v = vertexSettings(w.familyVertex); if (!v) throw fail('CONFIG_FAMILYCHAT', n); ws[n].familyVertex = v; }
        } else { delete ws[n].familyChat; delete ws[n].apiFallback; delete ws[n].familyModel; delete ws[n].familyExe; delete ws[n].attend; delete ws[n].familyVertex; }
        ws[n] = agyPolicy(ws[n]);
      }
      next.workers = ws;
    }
    validateConfig(next, { providers: providers(), exists: p => { try { return io.statSync(p).isFile(); } catch { return false; } } });
    const known = bots(next);
    // 새로 넣는 이름만 가족방 명단과 맞춰 본다. 이미 있던 멤버가 명단에 없다고 저장 전체를 막으면 다른 칸도 못 고친다.
    for (const n of Object.keys(next.workers)) if (known.length && !known.includes(n) && !Object.prototype.hasOwnProperty.call(cfg.workers || {}, n)) throw fail('CONFIG_NOT_MEMBER', n);
    io.mkdirSync(local, { recursive: true });
    const tmp = file + '.tmp';
    io.writeFileSync(tmp, JSON.stringify(next, null, 1)); io.renameSync(tmp, file);
    // 같은 이름의 멤버가 두 곳에서 답하지 않게 한쪽을 끈다. 다른 칸은 그대로.
    let jinnyOnCallOff = false;
    if (next.workers.지니 && next.seratalk?.local) {
      const jf = path.join(next.seratalk.local, 'jinny.json');
      try {
        const j = JSON.parse(io.readFileSync(jf, 'utf8'));
        if (j && typeof j === 'object' && !Array.isArray(j) && j.onCall === true) {
          j.onCall = false; io.writeFileSync(jf + '.tmp', JSON.stringify(j, null, 1)); io.renameSync(jf + '.tmp', jf); jinnyOnCallOff = true;
        }
      } catch { /* 없거나 깨짐 → 건드리지 않음 */ }
    }
    return { ...get(), jinnyOnCallOff };
  }

  // 새 식구 만들기(새로 설치한 PC · 방장 "누구나 쉽게"): 가족방 명단에 열쇠를 만들어 넣고, 그 회사 프로그램을 이 PC에서 찾아 식구로 등록.
  // 열쇠는 화면·기록에 안 나감.
  // owner(선택): 첫 화면에서 내 이름 칸을 바꿔 둔 채 첫 멤버를 부르면, 이름 바꾸기와 멤버 만들기를 한 번에 한다.
  //   (따로 부르면 이름 바꾸기의 다시 켜기에 멤버 만들기가 묻혀 사라졌음 — 영어 화면은 이름 칸이 'Me'라 늘 그랬다.)
  //   프로그램을 못 찾으면 이름도 바꾸지 않는다.
  // API 멤버(0.37.2): 설정 → API 키에 키를 넣은 공급자로, 프로그램 설치 없이 멤버를 더한다(화면 안내는 있었는데 막혀 있었음).
  function addMember({ name, kind, owner, provider, model } = {}) {
    name = String(name || '').trim(); kind = String(kind || '');
    const ownerNew = owner === undefined || owner === null ? '' : String(owner).trim();
    if (!/^[\p{L}\p{N}_-]{1,20}$/u.test(name)) throw fail('MEMBER_NAME');
    if (ownerNew && !/^[\p{L}\p{N}_-]{1,20}$/u.test(ownerNew)) throw fail('MEMBER_NAME');
    const isApi = kind === 'api';
    if (!CLI_KINDS.includes(kind) && !isApi) throw fail('MEMBER_KIND');
    // 잠금 표가 비어 있으면 아무 이름도 막지 않음
    if (FAMILY_KIND[name] && !FAMILY_KIND[name].includes(kind)) throw fail('CONFIG_FAMILY_NAME', name);
    if (isApi) {
      provider = String(provider || ''); model = String(model || '').trim();
      if (!providers().some(p => p.name === provider)) throw fail('CONFIG_PROVIDER', name);
      if (!/^[\w./:@-]{1,100}$/.test(model)) throw fail('CONFIG_MODEL', name);
      let has = false; try { has = provider === 'vertex' ? !!vertexConfig(read()) : keys(read()).has(provider); } catch { has = false; } // Vertex는 키 대신 로그인 파일(ADC)
      if (!has) throw fail('MEMBER_NO_KEY', provider);
    }
    let cfg = read(); const hallDir = cfg.seratalk?.local;
    if (!hallDir) throw fail('MEMBER_NO_HALL');
    const mf = path.join(hallDir, 'members.json');
    const readDoc = () => { try { return JSON.parse(io.readFileSync(mf, 'utf8').replace(/^\uFEFF/, '')); } catch { throw fail('MEMBER_NO_HALL'); } };
    let doc = readDoc();
    let list = Array.isArray(doc.members) ? doc.members : [];
    if (list.some(m => m.name === name) || cfg.workers?.[name] || name === cfg.owner || (ownerNew && name === ownerNew)) throw fail('MEMBER_EXISTS', name);
    // Antigravity: CLI가 이 PC에 있으면 다른 식구처럼, 없으면 '앱으로만'(앱에서 MCP로 들어옴) — 12-05 약관 개정 뒤
    const exe = isApi ? '' : (findCli(kind) || '');
    const appOnly = kind === 'agy' && !exe;
    if (!exe && !appOnly && !isApi) throw fail('MEMBER_NO_CLI', kind);
    if (ownerNew && ownerNew !== cfg.owner) { renameOwner(ownerNew); cfg = read(); doc = readDoc(); list = Array.isArray(doc.members) ? doc.members : []; }
    const crypto = require('node:crypto');
    list.push({ id: 'm-' + crypto.randomBytes(4).toString('hex'), name, role: 'bot', key: crypto.randomBytes(32).toString('hex') });
    io.writeFileSync(mf + '.tmp', JSON.stringify({ ...doc, members: list }, null, 1)); io.renameSync(mf + '.tmp', mf);
    const worker = isApi ? { kind, provider, model } : appOnly ? { kind, exe, appOnly: true } : { kind, exe, level: 'normal' };
    try { return save({ workers: { ...(cfg.workers || {}), [name]: worker } }); }
    catch (e) { // 등록 실패면 명단도 되돌림
      io.writeFileSync(mf + '.tmp', JSON.stringify(doc, null, 1)); io.renameSync(mf + '.tmp', mf); throw e;
    }
  }

  // 방장 이름 바꾸기(0.36: 식구가 생긴 뒤에도). 명단의 방장 줄(열쇠는 그대로)과 설정을 함께 바꾼다.
  // 이미 남은 대화는 옛 이름 그대로 두고(기록은 고치지 않음), 옛 이름은 ownerAliases에 남겨 화면이 방장 글로 알아보게 한다.
  function renameOwner(name) {
    name = String(name || '').trim();
    if (!/^[\p{L}\p{N}_-]{1,20}$/u.test(name)) throw fail('MEMBER_NAME');
    const cfg = read();
    const hallDir = cfg.seratalk?.local; if (!hallDir) throw fail('MEMBER_NO_HALL');
    const mf = path.join(hallDir, 'members.json');
    let doc; try { doc = JSON.parse(io.readFileSync(mf, 'utf8').replace(/^\uFEFF/, '')); } catch { throw fail('MEMBER_NO_HALL'); }
    const list = Array.isArray(doc.members) ? doc.members : [];
    const own = list.find(m => m.role === 'owner'); if (!own) throw fail('MEMBER_NO_HALL');
    if (own.name === name && cfg.owner === name) return get();
    if (list.some(m => m !== own && m.name === name) || Object.keys(cfg.workers || {}).includes(name)) throw fail('MEMBER_EXISTS');
    const old = cfg.owner;
    own.name = name;
    io.writeFileSync(mf + '.tmp', JSON.stringify({ ...doc, members: list }, null, 1)); io.renameSync(mf + '.tmp', mf);
    const had = Object.keys(cfg.workers || {}).length > 0;
    const aliases = had && old && old !== name ? [...new Set([old, ...(Array.isArray(cfg.ownerAliases) ? cfg.ownerAliases : [])])].filter(a => a !== name).slice(0, 8) : (cfg.ownerAliases || []).filter(a => a !== name);
    const next = { ...cfg, owner: name, ...(aliases.length ? { ownerAliases: aliases } : {}) };
    if (!aliases.length) delete next.ownerAliases;
    io.writeFileSync(file + '.tmp', JSON.stringify(next, null, 1)); io.renameSync(file + '.tmp', file);
    return get();
  }

  return {
    get, save, validateConfig, addMember, renameOwner,
    findCli: kind => (CLI_KINDS.includes(kind) && findCli(kind)) || '',
    setKey(provider, value) {
      if (!providers().some(p => p.name === provider)) throw fail('KEY_PROVIDER');
      keys(read()).setValue(provider, value); return true;
    },
    removeKey(provider) {
      if (!providers().some(p => p.name === provider)) throw fail('KEY_PROVIDER');
      return keys(read()).remove(provider);
    },
    shortcut(on) {
      if (platform !== 'win32') throw fail('AUTOSTART_PLATFORM');
      const code = processTool([on ? 'shortcut-on' : 'shortcut-off'], { env, out: () => {}, root, node: execPath });
      if (code) throw fail('SHORTCUT_FAILED'); return on;
    },
    // 예전 시작 프로그램 파일을 새 방식(boot)으로 — 윈도에서만, 파일이 있을 때만
    refreshAutostart() { if (platform !== 'win32') return false; try { processTool(['autostart-refresh'], { env, out: () => {}, root, node: execPath }); return true; } catch { return false; } },
    autostart(on) {
      if (platform !== 'win32') throw fail('AUTOSTART_PLATFORM');
      processTool([on ? 'autostart-on' : 'autostart-off'], { env, out: () => {}, root, node: execPath }); return on;
    },
  };
}

module.exports = { createSettings, validateConfig, agyPolicy, FAMILY_KIND, CLI_KINDS };
