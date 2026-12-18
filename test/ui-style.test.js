'use strict';
// 화면 한 벌(12-12 G2): 글자 크기·모서리·색은 :root의 토큰에서만 고른다. 새 값이 슬쩍 늘지 않게 센다.
const test = require('node:test'), assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'ui', 'index.html'), 'utf8');

test('글자 크기는 토큰만: var(--fs) · --t-lg/md/sm/xs · --t-title · --t-hero (상대 크기 em·inherit는 허용)', () => {
  const bad = [...html.matchAll(/font-size:\s*([^;}"'`]+)/g)].map(m => m[1].trim()).filter(v => !/^(var\(--(fs|t-(lg|md|sm|xs|title|hero))\)|inherit|\.\d+em|\d(\.\d+)?em)$/.test(v));
  assert.deepEqual([...new Set(bad)], [], '토큰 밖 글자 크기');
});

test('모서리는 토큰만: --r-sm/md/lg/pill, 동그라미 50%, 0', () => {
  const ok = /^(var\(--r-(sm|md|lg|pill)\)|50%|0)$/;
  const bad = [...html.matchAll(/border-radius:\s*([^;}"'`]+)/g)].map(m => m[1].trim()).filter(v => !v.split(/\s+/).every(x => ok.test(x)));
  assert.deepEqual([...new Set(bad)], [], '토큰 밖 모서리');
});

test('색은 토큰 정의 줄과 아바타 색 표(BASE_COLOR·KIND_HUE·FIRST_HUE), theme-color에서만 직접 적는다', () => {
  const bad = [];
  for (const m of html.matchAll(/#[0-9A-Fa-f]{6}\b|#[0-9A-Fa-f]{3}\b(?![0-9A-Za-z_-])/g)) {
    const lineStart = html.lastIndexOf('\n', m.index) + 1, line = html.slice(lineStart, html.indexOf('\n', m.index));
    const before = html.slice(Math.max(0, m.index - 60), m.index);
    if (/--[\w-]+:\s*[^;]*$/.test(before)) continue;                         // 토큰 정의
    if (/const (BASE_COLOR|KIND_HUE|FIRST_HUE) = /.test(line) || /KIND_HUE\[.*\] \|\| '#/.test(line)) continue;   // 아바타 색 표
    if (/name="theme-color"/.test(line)) continue;
    if (/&#[0-9A-Fa-f]+;?$/.test(html.slice(m.index - 1, m.index + m[0].length + 1)) || html[m.index - 1] === '&') continue;   // &#123; 같은 글자 표기
    if (/#\d{3,6}\b/.test(m[0]) && /[가-힣A-Za-z(]\s*$|세라 $|PR $/.test(before.slice(-8))) continue;   // 주석 속 글 번호(#5566)
    bad.push(m[0] + ' @' + (html.slice(0, m.index).split('\n').length));
  }
  assert.deepEqual(bad, [], '토큰 밖 색');
});

test('토큰이 한 곳에 정의돼 있고 어두운 화면에도 필요한 값이 있음', () => {
  for (const t of ['--t-lg', '--t-md', '--t-sm', '--t-xs', '--t-title', '--t-hero', '--r-sm', '--r-md', '--r-lg', '--r-pill', '--badBg']) assert.match(html, new RegExp(t + ':\\s*[^;]+;'), t);
  assert.equal((html.match(/--badBg:/g) || []).length, 3, '밝은 화면 1 + 어두운 화면 2(고름·시스템)');
});

// 색 대비(교차 검토): 경고·상태 글자가 제 배경 위에서 읽히는가 — 밝은 화면과 어두운 화면(고름·시스템) 모두 4.5:1 이상
test('상태 글자와 배경의 대비는 세 테마 모두 4.5:1 이상', () => {
  const block = re => { const m = re.exec(html); assert.ok(m, String(re)); return Object.fromEntries([...m[1].matchAll(/(--[\w-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map(x => [x[1], x[2]])); };
  const light = block(/:root \{([^}]*)\}/), dark = { ...light, ...block(/:root\[data-theme="dark"\] \{([^}]*)\}/) }, sys = { ...light, ...block(/:root\[data-theme="system"\] \{([^}]*)\}/) };
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const pairs = [['--stopInk', '--badBg'], ['--stopInk', '--stopBg'], ['--ok', '--okBg'], ['--busy', '--busyBg'], ['--todo', '--panel'], ['--ok', '--panel'], ['--muted', '--panel'], ['--ink', '--bg'], ['--accentInk', '--accentSoft']];
  for (const [name, t] of [['밝은', light], ['어두운', dark], ['시스템 어두운', sys]]) for (const [fg, bg] of pairs) {
    assert.ok(t[fg] && t[bg], `${name}: ${fg}/${bg} 값이 있어야 함`);
    const r = ratio(t[fg], t[bg]); assert.ok(r >= 4.5, `${name} 화면 ${fg} on ${bg} = ${r.toFixed(2)}:1`);
  }
  assert.deepEqual(dark, sys, '어두운 화면 두 벌은 같은 값');
});

test('흐리게 만들기로 글자 대비를 깎지 않는다(교차 검토): 꺼 둔 자동화 카드 전체에 opacity를 걸지 않음', () => {
  assert.equal(/\.au\.off\s*\{[^}]*opacity/.test(html), false);
  // 상태 칩(실패·성공)이 들어가는 카드에는 1보다 작은 opacity를 통째로 걸지 않는다
  for (const m of html.matchAll(/(\.(?:au|gh|todo|needbar)[\w.\- ]*)\{([^}]*)\}/g)) assert.equal(/opacity:\s*(0?\.\d+)/.test(m[2]) && !/\.mact|transition/.test(m[1] + m[2]), false, m[1]);
});

test('확인 띠: 같은 글이면 다시 그리지 않고(키보드 초점 유지), 제목은 진짜 버튼', () => {
  const fn = html.slice(html.indexOf('function drawNeed('), html.indexOf('function drawNeed(') + 4000);
  assert.match(fn, /class="ntitle"/);
  assert.match(fn, /el\._needHtml !== html \|\| el\.hidden/);
  assert.match(fn, /setAttribute\('aria-expanded'/);
});
