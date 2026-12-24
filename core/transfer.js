'use strict';
// 설정 옮기기(1.6, VS Code Settings Sync에서 배움): 새 PC로 갈 때나 다시 설치할 때 "내 한집의 결"을 파일 하나로.
// - 담는 것: 화면(테마·글자·언어·알림·색), 켠 플러그인, 업데이트 길, 내 규칙, 일 상한, 멤버별 말투·권한 단계·대화 유지.
// - 담지 않는 것: 열쇠·API 키·비밀번호(키 창고에만), 폴더 경로·실행 파일 경로(이 PC 것이라 다른 PC에선 틀림), 대화·기억.
//   그래서 파일을 남에게 줘도 비밀이 새지 않는다. 멤버 자체는 새 PC에서 먼저 연결해 두고, 가져오기는 이미 있는 멤버에만 입힌다.
const FORMAT = 'hanjip-settings';
const LIMITS = ['dailyJobs', 'autopilotPerDay', 'jobMinutes', 'maxParallel'];
const fail = code => Object.assign(new Error(code), { code });

function exportSettings({ settings, prefs, version = '' }) {
  const s = settings.get(), p = prefs.get(), r = prefs.rules();
  const workers = {};
  for (const [n, w] of Object.entries(s.workers || {})) {
    const o = {};
    if (w.tone) o.tone = w.tone;
    if (w.level) o.level = w.level;
    if (Number.isInteger(w.keepChat)) o.keepChat = w.keepChat;
    if (Object.keys(o).length) workers[n] = o;
  }
  return {
    format: FORMAT, v: 1, from: String(version), at: new Date().toISOString(),
    prefs: { theme: p.theme, fontSize: p.fontSize, lang: p.lang || undefined, notify: p.notify, sound: p.sound, colors: p.colors, packs: p.packs, updateChannel: p.updateChannel },
    rules: { ask: r.ask, allow: r.allow },
    limits: Object.fromEntries(LIMITS.map(k => [k, s[k]]).filter(([, v]) => Number.isFinite(v))),
    workers,
  };
}

// 받은 파일을 이 한집에 입힌다. 모르는 칸은 버리고, 값 검사는 각 저장 함수(prefs.save·saveRules·settings.save)가 한다.
// 돌려주는 것: 무엇을 입혔고 무엇을 건너뛰었는지(없는 멤버 이름).
function importSettings(data, { settings, prefs }) {
  if (!data || typeof data !== 'object' || data.format !== FORMAT || data.v !== 1) throw fail('IMPORT_FORMAT');
  const done = [], skipped = [];
  if (data.prefs && typeof data.prefs === 'object') {
    const pp = {};
    for (const k of ['theme', 'fontSize', 'lang', 'notify', 'sound', 'colors', 'packs', 'updateChannel']) if (data.prefs[k] !== undefined && data.prefs[k] !== null) pp[k] = data.prefs[k];
    if (Object.keys(pp).length) { prefs.save(pp); done.push('prefs'); }
  }
  if (data.rules && typeof data.rules === 'object') {
    const list = v => (Array.isArray(v) ? v : []).filter(x => typeof x === 'string').slice(0, 20);
    prefs.saveRules({ ask: list(data.rules.ask), allow: list(data.rules.allow) }); done.push('rules');
  }
  const patch = {};
  if (data.limits && typeof data.limits === 'object') for (const k of LIMITS) if (Number.isFinite(data.limits[k])) patch[k] = data.limits[k];
  if (data.workers && typeof data.workers === 'object') {
    const cur = settings.get().workers || {}, ws = {};
    for (const [n, w] of Object.entries(data.workers)) {
      if (!cur[n]) { skipped.push(n); continue; }
      if (!w || typeof w !== 'object') continue;
      ws[n] = { ...cur[n] };
      if (typeof w.tone === 'string') ws[n].tone = w.tone.slice(0, 4000);
      if (typeof w.level === 'string') ws[n].level = w.level;
      if (Number.isInteger(w.keepChat)) ws[n].keepChat = w.keepChat;
    }
    if (Object.keys(ws).length) patch.workers = { ...cur, ...ws };
  }
  if (Object.keys(patch).length) { settings.save(patch); done.push('settings'); }
  return { done, skipped };
}

// 가져오기 미리 보기(1.16, 세라 점심 카운슬 #6349-1): 입히기 전에 '넓어지는' 것만 골라 전후를 보여 준다.
// 넓어짐 = 멤버 권한 단계가 올라감 · 상한이 커지거나 0(상한 없음)이 됨 · 묻지 않고 해도 되는 규칙(allow)이 새로 생김 · 꺼져 있던 플러그인이 켜짐.
// 아무것도 바꾸지 않는다. 화면은 이 목록이 비어 있지 않으면 한 번 더 따로 확인받는다.
const LEVEL = { careful: 0, normal: 1, trust: 2 };
function previewImport(data, { settings, prefs }) {
  if (!data || typeof data !== 'object' || data.format !== FORMAT || data.v !== 1) throw fail('IMPORT_FORMAT');
  const s = settings.get(), cur = s.workers || {}, wider = [], other = [];
  if (data.workers && typeof data.workers === 'object') for (const [n, w] of Object.entries(data.workers)) {
    if (!cur[n] || !w || typeof w !== 'object' || typeof w.level !== 'string') continue;
    const a = cur[n].level || 'normal', b = w.level;
    if (a !== b) (LEVEL[b] > LEVEL[a] ? wider : other).push({ kind: 'level', name: n, from: a, to: b });
  }
  if (data.limits && typeof data.limits === 'object') for (const k of LIMITS) {
    if (!Number.isFinite(data.limits[k]) || data.limits[k] === s[k]) continue;
    const a = Number(s[k]) || 0, b = Number(data.limits[k]);
    const unlimited = v => k === 'autopilotPerDay' && v === 0;
    const up = unlimited(b) ? !unlimited(a) : unlimited(a) ? false : b > a;
    (up ? wider : other).push({ kind: 'limit', name: k, from: a, to: b });
  }
  if (data.rules && typeof data.rules === 'object' && Array.isArray(data.rules.allow)) {
    const have = new Set((prefs.rules().allow || []).map(String));
    const add = data.rules.allow.filter(x => typeof x === 'string' && !have.has(x)).slice(0, 20);
    if (add.length) wider.push({ kind: 'allow', name: '', from: '', to: add.join(' · ').slice(0, 300) });
  }
  if (data.prefs && data.prefs.packs && typeof data.prefs.packs === 'object') {
    const on = prefs.get().packs || {};
    const add = Object.entries(data.prefs.packs).filter(([k, v]) => v === true && on[k] !== true).map(([k]) => k);
    if (add.length) wider.push({ kind: 'packs', name: '', from: '', to: add.join(' · ').slice(0, 200) });
  }
  return { wider, other };
}

module.exports = { exportSettings, importSettings, previewImport, FORMAT };
