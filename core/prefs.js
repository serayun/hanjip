'use strict';
// 한집 화면 취향·프로필·방장 규칙 (모두 .local 안, Git 제외).
// - prefs.json: 테마·글자 크기·알림·소리·식구 색
// - rules.json: 방장이 정하는 "항상 묻기 / 묻지 않고 해도 됨" (식구 안내 파일에 들어가는 지시. 울타리는 따로 고정)
//   돈·공개·삭제는 언제나 "항상 묻기"로 잠겨 있고, "해도 됨"에 넣으면 거절한다.
// - avatars/: 식구·방장 프로필 이미지(png/jpg/webp/gif, 2MB까지, 파일 머리로 종류 확인)
const fs = require('node:fs');
const path = require('node:path');

const fail = code => Object.assign(new Error(code), { code });
const NAME = /^[\p{L}\p{N}_-]{1,20}$/u;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const DEFAULTS = Object.freeze({ theme: 'system', fontSize: 15, notify: true, sound: false, colors: {}, browser: 'default', windowBrowser: 'default', openOnBoot: true, xAutoDraft: false, updateChannel: 'stable', heartbeatMin: 5 });
// 대화 속 링크를 열 브라우저: 정해진 이름만 — 실행 파일 경로는 한집이 정해진 설치 위치에서만 찾음
const BROWSERS = ['default', 'whale', 'chrome', 'edge'];
// 언제나 묻는 것(방장 규칙: 돈·공개·되돌릴 수 없는 삭제는 방장만)
const LOCKED_ASK = Object.freeze(['돈이 드는 일(결제·구매·유료 요청)', '밖으로 공개하는 일(게시·업로드·공유·메일 보내기)', '지우면 되돌릴 수 없는 삭제']);
const LOCKED_WORDS = /돈|결제|구매|유료|과금|공개|게시|업로드|공유|발행|메일|이메일|송금|삭제|지우|지워|폐기|delete|publish|pay|purchase/i;

function sniff(b) {
  if (b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b.length > 6 && /^GIF8[79]a$/.test(b.toString('ascii', 0, 6))) return 'gif';
  return null;
}
const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

// 화면 언어(0.36): 한집이 쓰는 보고서·작업 알림·기록 줄을 이 언어로. 비어 있으면 한국어.
const LANGS = ['ko', 'en', 'ja', 'zh', 'es'];

function createPrefs({ local, io = fs } = {}) {
  if (typeof local !== 'string' || !path.isAbsolute(local)) throw fail('PREFS_CONFIG');
  const prefFile = path.join(local, 'prefs.json'), ruleFile = path.join(local, 'rules.json'), avDir = path.join(local, 'avatars');
  const readJson = (f, d) => { try { const v = JSON.parse(io.readFileSync(f, 'utf8')); return v && typeof v === 'object' ? v : d; } catch { return d; } };
  const writeJson = (f, v) => { io.mkdirSync(path.dirname(f), { recursive: true }); io.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); io.renameSync(f + '.tmp', f); };

  function get() {
    const p = { ...DEFAULTS, ...readJson(prefFile, {}) };
    return { theme: ['system', 'light', 'dark'].includes(p.theme) ? p.theme : 'system',
      fontSize: Number.isInteger(p.fontSize) && p.fontSize >= 12 && p.fontSize <= 22 ? p.fontSize : 15,
      lang: LANGS.includes(p.lang) ? p.lang : '',
      notify: p.notify !== false, sound: p.sound === true, browser: BROWSERS.includes(p.browser) ? p.browser : 'default', xAutoDraft: p.xAutoDraft === true,
      // 한집 창을 띄울 브라우저(default = 엣지 앱 창, 없으면 기본 브라우저)와 윈도를 켤 때 창도 열지
      windowBrowser: BROWSERS.includes(p.windowBrowser) ? p.windowBrowser : 'default', openOnBoot: p.openOnBoot !== false,
      // 업데이트 길(1.6, VS Code의 Stable/Insiders에서 배움): stable = 정식판만, beta = 시험판이 있으면 먼저
      updateChannel: p.updateChannel === 'beta' ? 'beta' : 'stable',
      // 신호 끊김(1.7, 범고래 하트비트): 일하는 멤버의 '지금 하는 일' 줄이 이 분 동안 안 바뀌면 문제 목록에. 0 = 끔
      heartbeatMin: Number.isInteger(p.heartbeatMin) && p.heartbeatMin >= 0 && p.heartbeatMin <= 60 ? p.heartbeatMin : 5,
      packs: Object.fromEntries(Object.entries(p.packs && typeof p.packs === 'object' ? p.packs : {}).filter(([k, v]) => /^[a-z][a-z0-9-]{1,30}$/.test(k) && typeof v === 'boolean')),
      colors: Object.fromEntries(Object.entries(p.colors || {}).filter(([n, c]) => NAME.test(n) && COLOR.test(c))) };
  }
  function save(patch = {}) {
    const cur = get(), next = { ...cur };
    if (patch.theme !== undefined) { if (!['system', 'light', 'dark'].includes(patch.theme)) throw fail('PREF_THEME'); next.theme = patch.theme; }
    if (patch.fontSize !== undefined) { const n = Number(patch.fontSize); if (!Number.isInteger(n) || n < 12 || n > 22) throw fail('PREF_FONT'); next.fontSize = n; }
    if (patch.lang !== undefined) { if (!LANGS.includes(patch.lang)) throw fail('PREF_LANG'); next.lang = patch.lang; }
    if (patch.notify !== undefined) next.notify = !!patch.notify;
    if (patch.sound !== undefined) next.sound = !!patch.sound;
    if (patch.xAutoDraft !== undefined) next.xAutoDraft = !!patch.xAutoDraft;
    if (patch.packs !== undefined) { if (!patch.packs || typeof patch.packs !== 'object') throw fail('PREF_PACKS'); for (const [k, v] of Object.entries(patch.packs)) { if (!/^[a-z][a-z0-9-]{1,30}$/.test(k) || typeof v !== 'boolean') throw fail('PREF_PACKS'); } next.packs = { ...(cur.packs || {}), ...patch.packs }; }
    if (patch.windowBrowser !== undefined) { if (!BROWSERS.includes(patch.windowBrowser)) throw fail('PREF_BROWSER'); next.windowBrowser = patch.windowBrowser; }
    if (patch.openOnBoot !== undefined) next.openOnBoot = !!patch.openOnBoot;
    if (patch.heartbeatMin !== undefined) { const n = Number(patch.heartbeatMin); if (!Number.isInteger(n) || n < 0 || n > 60) throw fail('PREF_HEARTBEAT'); next.heartbeatMin = n; }
    if (patch.updateChannel !== undefined) { if (!['stable', 'beta'].includes(patch.updateChannel)) throw fail('PREF_CHANNEL'); next.updateChannel = patch.updateChannel; }
    if (patch.browser !== undefined) { if (!BROWSERS.includes(patch.browser)) throw fail('PREF_BROWSER'); next.browser = patch.browser; }
    if (patch.colors !== undefined) {
      if (!patch.colors || typeof patch.colors !== 'object') throw fail('PREF_COLOR');
      for (const [n, c] of Object.entries(patch.colors)) if (!NAME.test(n) || !COLOR.test(String(c))) throw fail('PREF_COLOR');
      next.colors = { ...cur.colors, ...patch.colors };
    }
    writeJson(prefFile, next); return get();
  }

  function rules() {
    const r = readJson(ruleFile, {});
    const list = v => (Array.isArray(v) ? v : []).filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()).slice(0, 20);
    return { locked: LOCKED_ASK, ask: list(r.ask), allow: list(r.allow) };
  }
  function saveRules({ ask = [], allow = [] } = {}) {
    const clean = (v, kind) => {
      if (!Array.isArray(v) || v.length > 20) throw fail('RULE_COUNT');
      return v.map(s => String(s || '').replace(/[\r\n\t]+/g, ' ').trim()).filter(Boolean).map(s => {
        if (s.length > 200) throw fail('RULE_LONG');
        if (kind === 'allow' && LOCKED_WORDS.test(s)) throw Object.assign(fail('RULE_LOCKED'), { name: s.slice(0, 40) });
        return s;
      });
    };
    writeJson(ruleFile, { ask: clean(ask, 'ask'), allow: clean(allow, 'allow') });
    return rules();
  }
  // 식구 안내 파일에 들어갈 글
  function rulesText() {
    const r = rules();
    return `## 방장 규칙 (위 규칙이 먼저)\n- 하기 전에 멈추고 답에 "방장 확인 필요"라고 적을 것: ${[...r.locked, ...r.ask].join(' / ')}\n` +
      (r.allow.length ? `- 묻지 않고 해도 되는 것(이 작업 폴더 안에서만): ${r.allow.join(' / ')}\n` : '');
  }

  function avatarFile(name) {
    if (!NAME.test(String(name))) return null;
    for (const ext of Object.keys(TYPES)) { const f = path.join(avDir, name + '.' + ext); try { if (io.statSync(f).isFile()) return { file: f, type: TYPES[ext] }; } catch { /* 없음 */ } }
    return null;
  }
  function setAvatar(name, base64) {
    if (!NAME.test(String(name))) throw fail('AVATAR_NAME');
    const b = Buffer.from(String(base64 || ''), 'base64');
    if (!b.length || b.length > 2 * 1024 * 1024) throw fail('AVATAR_SIZE');
    const ext = sniff(b); if (!ext) throw fail('AVATAR_TYPE');
    io.mkdirSync(avDir, { recursive: true });
    for (const e of Object.keys(TYPES)) { try { io.unlinkSync(path.join(avDir, name + '.' + e)); } catch { /* 없음 */ } }
    io.writeFileSync(path.join(avDir, name + '.' + ext), b);
    return true;
  }
  function removeAvatar(name) {
    if (!NAME.test(String(name))) throw fail('AVATAR_NAME');
    let removed = false;
    for (const e of Object.keys(TYPES)) { try { io.unlinkSync(path.join(avDir, name + '.' + e)); removed = true; } catch { /* 없음 */ } }
    return removed;
  }
  // 방장 이름을 바꾸면 사진도 새 이름으로 옮김(새 이름에 이미 사진이 있으면 그대로 둠)
  function renameAvatar(from, to) {
    if (!NAME.test(String(from)) || !NAME.test(String(to)) || avatarFile(to)) return false;
    const a = avatarFile(from); if (!a) return false;
    io.renameSync(a.file, path.join(avDir, to + path.extname(a.file))); return true;
  }
  const avatars = names => names.filter(n => avatarFile(n)).map(n => n);

  return Object.freeze({ get, save, rules, saveRules, rulesText, avatarFile, setAvatar, removeAvatar, renameAvatar, avatars });
}

module.exports = { createPrefs, LOCKED_ASK, sniff };
