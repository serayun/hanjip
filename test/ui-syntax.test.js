'use strict';
// 화면 스크립트 문법 검사(11-13 0.17.0 사고: 글자 속 따옴표 하나로 화면 전체가 멈춤). 시험이 화면을 실제로 열지 않아도 이건 꼭 잡는다.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
for (const f of ['index.html', 'm.html']) {
  test(`화면 스크립트 문법: ui/${f}`, () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
    const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).filter(s => s.trim() && !/^\/\*HANJIP_MD\*\/$/.test(s.trim()));
    assert.ok(scripts.length > 0);
    for (const s of scripts) assert.doesNotThrow(() => new Function(s), `ui/${f} 스크립트 문법 오류`);
  });
}

// 플러그인 화면 스크립트(0.37): 한집 화면에 끼워 넣는 파일도 같은 검사
for (const d of fs.readdirSync(path.join(__dirname, '..', 'plugins'))) for (const f of fs.readdirSync(path.join(__dirname, '..', 'plugins', d)).filter(n => /-ui\.js$/.test(n))) {
  test(`플러그인 화면 스크립트 문법: plugins/${d}/${f}`, () => {
    assert.doesNotThrow(() => new Function(fs.readFileSync(path.join(__dirname, '..', 'plugins', d, f), 'utf8')), `plugins/${d}/${f}`);
  });
}

// 줄 끝 주석이 뒤따르는 코드를 삼키지 않게(12-18 점심 카운슬: nrHint 줄에서 '//' 뒤 코드가 주석이 돼 GitHub 칸이 안 보임 — 리나가 잡음)
test('줄 끝 // 주석 뒤에 코드가 붙어 있지 않다: ui/index.html', () => {
  const lines = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8').split('\n'), bad = [];
  lines.forEach((l, i) => { const m = l.match(/\s\/\/\s(.*)$/); if (m && !/https?:/.test(l) && /\$\('|;\s*(const|let|if|return|\$)\b/.test(m[1])) bad.push(i + 1); });
  assert.deepEqual(bad, [], '주석 뒤에 코드가 붙은 줄');
});

// 폰 화면은 5초마다 다시 그린다. 그때 scrollIntoView를 부르면 페이지까지 맨 위로 끌려 올라간다
test('폰 화면: 다시 그릴 때 페이지를 끌어올리는 scrollIntoView를 쓰지 않는다', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'ui', 'm.html'), 'utf8').split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  assert.doesNotMatch(code, /scrollIntoView/);
});
