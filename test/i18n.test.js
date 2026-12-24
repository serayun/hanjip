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

test('번역기: 앞에 시각이 붙거나 사전 말 안에 " · "가 있어도 통째로, 방 목록 미리보기의 한집 안내도 번역(12-23 영어 화면 전체 눌러 보기)', async () => {
  const w = await load('en', read('en')), T = w.hjT, H = /[가-힣]/;
  for (const s of ['07:48 AM 기준 · 20초마다 새로', '이번 주 3 · 마지막 just now', '🖥 내 PC에서 일해요 · Claude Code', '더 열어 줄 폴더는 읽기만 · 명령은 공동 작업실에서 · 저장 후 다시 시작하면 적용', '1가지가 안 돼요', '오늘 5번'])
    assert.doesNotMatch(T(s), H, s + ' → ' + T(s));
  assert.doesNotMatch(w.hjHost('🏁 다 됐어요 — 한집이 직접 열어서 2가지를 눌러 봤고 다 됐어요. 위쪽 띠의 [바로 열기]를 눌러 써 보세요.'), H);
  assert.equal(w.hjHost('안녕하세요!'), '안녕하세요!', '사람·AI가 쓴 글은 그대로');
});

test('한집이 올리는 알림(자동 진행·카운슬·비상정지)은 다섯 언어 모두 한국어가 남지 않는다', async () => {
  for (const lang of ['en', 'ja', 'zh', 'es']) { const w = await load(lang, read(lang));
    for (const s of ['🏛 카운슬 끝 · 같은 모델(Claude) · 새 세션으로 따로 받은 첫 답 3개 — 다른 모델의 검토는 아님 — 결론을 기억에 남겼어요(오른쪽 기억 탭에서 보기·지우기)', '🏛 카운슬 끝 · 독립 검토 · 따로 받은 첫 답 3개(부른 3명) · 회사 3곳(Anthropic·OpenAI·Google) — 결론을 기억에 남겼어요(오른쪽 기억 탭에서 보기·지우기) · 답 없음: Bob',
      '🏛 카운슬을 마치지 못했어요 — 진행자 정리가 안 왔어요', '▶ 자동 진행을 켰어요 — PLAN.md를 위에서부터 한 줄씩, 검토 Claude', '🎉 자동 진행: PLAN.md의 할 일을 다 마쳤어요', '⏸ 자동 진행을 껐어요', '⏹ 비상정지 중이라 Claude가 이 글을 받지 못했어요. 화면 위 비상정지를 풀고 다시 불러 주세요.',
      // 값이 끝에 붙는 상태 줄(12-23 영상 찍다 발견: 뒤에 이름·숫자가 오면 조각조각 옮겨져 한국어가 섞였다)
      '🏛 카운슬 1/3 진행 중 · 읽기 전용 · 기다리는 멤버: Claude, Codex', '🏛 카운슬 2/3 진행 중 · 기다리는 멤버: Claude', '요약표 · 식구 3 · 열린 질문 2', '오늘 부름 4', '답 1', '🧰 작업실 1 · 줄 2', '되돌렸어요 · 파일 2개 · 그 뒤 바뀌어서 그대로 둔 파일 1개',
      '🤖 자동 진행 꺼짐 — 프로젝트 폴더의 PLAN.md("- [ ] @이름 할 일")를 위에서부터 한 줄씩, 다른 멤버 검토까지 이어서 해요 · 4/5 · 막힘 1', '연결됐어요: @name', '사람 차례 #3: Sign in', "photo.png: 10MB까지만 돼요",
      'Daily 08:00 · Claude · 🌐 인터넷 읽기 · # Automation']) assert.doesNotMatch(w.hjT(s), /[가-힣]/, lang + ': ' + w.hjT(s)); }
});
