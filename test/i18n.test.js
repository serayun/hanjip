'use strict';
// 화면 언어: 사전 모양·자리 표시·번역기 동작
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const HAS_SNS = fs.existsSync(path.join(__dirname, '..', 'plugins', 'sns', 'plugin.json'));
const ROOT = path.resolve(__dirname, '..');
const LANGS = ['en', 'ja', 'zh', 'es'];
const read = l => JSON.parse(fs.readFileSync(path.join(ROOT, 'ui', 'lang', l + '.json'), 'utf8'));

test('사전: 네 언어 모두 같은 열쇠, 자리 표시({0}) 개수가 같음, 빈 번역 없음', () => {
  const keys = Object.keys(read('en')).sort();
  assert.ok(keys.length > 700);
  for (const l of LANGS) {
    const d = read(l);
    assert.deepEqual(Object.keys(d).sort(), keys, l);
    for (const [k, v] of Object.entries(d)) {
      assert.ok(typeof v === 'string' && v.trim(), `${l}: ${k}`);
      assert.deepEqual((v.match(/\{\d+\}/g) || []).sort(), (k.match(/\{\d+\}/g) || []).sort(), `${l}: ${k}`);
    }
  }
});

test('화면 문구는 거의 다 사전에 있음(파일 이름·꾸밈 조각 빼고)', () => {
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'ui', 'lang', '_source.json'), 'utf8'));
  const en = read('en');
  const miss = src.filter(k => !(k in en) && !/\.bat$|&#10;|="|^일월화수목금토$|^월 \{0\}|^## |^- |^\(스킬이|^[·—개]|\(오늘$|\(지금$|맡겼어요:$|만든 글$/.test(k));
  assert.deepEqual(miss, []);
});

function load(lang, dict) {
  const listeners = {};
  const doc = {
    documentElement: { lang: 'ko', classList: { add() {}, remove() {} } }, head: { appendChild() {} }, title: '한집', readyState: 'complete',
    createElement: () => ({}), addEventListener: (e, f) => { listeners[e] = f; }, body: {},
  };
  let done;
  const ready = new Promise(r => { done = r; });
  const win = {
    navigator: { languages: [lang] }, localStorage: { getItem: () => null, setItem() {} }, location: { pathname: '/', reload() {} },
    document: doc, setTimeout: () => 0, alert() {}, confirm() {}, prompt() {},
    MutationObserver: function () { this.observe = () => {}; }, NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(dict) }),
  };
  doc.createTreeWalker = () => ({ nextNode: () => null });
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui', 'i18n.js'), 'utf8'), ctx);
  setImmediate(() => setImmediate(() => done(win)));
  return ready;
}

test('번역기: 그대로·자리 표시·" · " 조각·앞 이름·앞 숫자, 여러 줄', async () => {
  const w = await load('en', read('en'));
  assert.equal(w.HJ_LANG, 'en');
  const T = w.hjT;
  assert.equal(T('설정'), 'Settings');
  assert.equal(T('  설정  '), '  Settings');
  assert.equal(T('이 일이 바꾼 파일 3개를 일 전 모습으로 되돌려요. 그 뒤에 사람이나 다른 멤버가 또 고친 파일은 덮어쓰지 않아요.'),
    'Returns the 3 files this task changed to how they were before. Files someone changed again afterwards aren\'t overwritten.');
  assert.equal(T('@부르면 한집이 깨워요 · 저장 후 다시 시작하면 적용'), '@mention to wake it · Applied after saving and restarting');
  assert.equal(T('디아 기본 설정'), '디아 Basic settings');
  assert.equal(T('파일 2개를 되돌렸어요.\n그 뒤에 또 바뀐 1개는 그대로 뒀어요: a.txt'), 'Restored 2 files.\nLeft unchanged after later edits (1): a.txt');
  assert.equal(T('사람이 쓴 아무 말'), '사람이 쓴 아무 말'); // 사전에 없으면 그대로
  // 오래 걸리지 않음(마디 2000개)
  const t0 = Date.now(); for (let i = 0; i < 2000; i++) T('식구가 아무 말이나 했어요 · ' + i); assert.ok(Date.now() - t0 < 3000, 'slow: ' + (Date.now() - t0));
});

test('번역기: 한국어면 아무것도 안 함, 모르는 언어는 영어', async () => {
  const ko = await load('ko', read('en'));
  assert.equal(ko.HJ_LANG, 'ko'); assert.equal(ko.hjT('설정'), '설정');
  const fr = await load('fr-FR', read('en'));
  assert.equal(fr.HJ_LANG, 'en');
});

test('대화 속 한집 안내 줄은 번역하고, 사람이 쓴 글은 그대로', async () => {
  const w = await load('en', read('en'));
  const T = w.hjT;
  assert.equal(T('디아 · 작업 #12 완료 · 바뀐 파일 3 · 보고서는 작업 폴더 report.md'), '디아 · task #12 done · files changed: 3 · report is report.md in the work folder');
  assert.equal(T('⏸ 너무 자주 불러서 이번 글은 건너뛰었어요(10분에 8번까지). 약 4분 뒤에 다시 불러 주세요.'), '⏸ Skipped this one — called too often (up to 8 times per 10 min). Try again in about 4 min.');
});

test('번역 안내에서도 실제 파일명·폴더명·읽기 전용 입력 문법을 보존', () => {
  const pathHint = '비우면 작업 폴더만. 한 줄에 하나 — 예: C:\\Work (읽기만이면 앞에 읽기: )';
  const moveHint = '올린 걸로 표시하고 "올림" 폴더로 옮길까요? (지우지 않아요)';
  for (const lang of LANGS) {
    const dict = read(lang);
    if (HAS_SNS) for (const literal of ['광고/', '성과/', '붙여넣은그림.png']) {   // SNS 스튜디오 말(공개판엔 없음)
      assert.equal(dict[literal], literal, `${lang}: ${literal}`);
    }
    assert.ok(dict[pathHint].includes('C:\\Work'), lang);
    // 1.0: 읽기 전용 표시는 그 언어 말로 안내하되, 화면이 실제로 알아듣는 말이어야 함(ui/index.html의 줄 해석과 같은 목록)
    const word = (/\(읽기\|([^)]+)\)\\s\*:/.exec(fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8')) || [])[1] || '';
    assert.ok(['읽기', ...word.split('|')].some(w => w && dict[pathHint].includes(w + ':')), lang);
    if (HAS_SNS) assert.ok(dict[moveHint].includes('올림'), lang);
  }
});
