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
