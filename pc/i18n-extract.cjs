'use strict';
// 화면 문구 뽑기. node pc/i18n-extract.cjs → ui/lang/_source.json
// ui/index.html·ui/m.html 의 HTML 글자와 JS 문자열에서 한글이 든 조각을 뽑는다.
// - 태그(<...>)와 줄바꿈에서 자르고, ${...} 자리는 {0},{1}… 로 바꾼다(화면에서 숫자·이름이 들어가는 자리).
// - 화면의 ui/i18n.js 가 같은 규칙으로 글자 마디를 잘라 이 조각과 맞춰 본다.
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const HANGUL = /[가-힣]/;
const PH = '\u0000';

// JS 소스에서 문자열·템플릿 리터럴을 뽑는다(주석 무시, ${} 안은 다시 훑음)
function jsLiterals(src) {
  const out = [];
  let i = 0, prev = '';
  const isRegexStart = () => !prev || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /\b(return|typeof|case)$/.test(src.slice(Math.max(0, i - 7), i));
  function readTemplate() { // i at '`'
    i++; let text = '';
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { text += unesc(src[i + 1]); i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') { i += 2; text += PH; scan('}'); i++; continue; }
      text += src[i++];
    }
    i++; out.push(text); prev = '`';
  }
  function unesc(c) { return c === 'n' ? '\n' : c === 't' ? '\t' : c; }
  function readQuote(q) {
    i++; let text = '';
    while (i < src.length && src[i] !== q) { if (src[i] === '\\') { text += unesc(src[i + 1]); i += 2; continue; } if (src[i] === '\n') break; text += src[i++]; }
    i++; out.push(text); prev = q;
  }
  function scan(end) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (end && c === '}' && depth === 0) return;
      if (c === '{') depth++; else if (c === '}') depth--;
      if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
      if (c === '`') { readTemplate(); continue; }
      if (c === '"' || c === "'") { readQuote(c); continue; }
      if (c === '/' && isRegexStart()) { // regex literal
        i++; let cls = false;
        while (i < src.length && (src[i] !== '/' || cls)) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; else if (src[i] === '\n') break; i++; }
        i++; while (/[a-z]/i.test(src[i] || '')) i++; prev = '/re'; continue;
      }
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  scan(null);
  return out;
}

// 한 덩어리 글을 화면 마디로: 태그·줄바꿈에서 자르고, 태그 속 title/placeholder/aria-label 값도 따로
function segments(text) {
  const segs = [];
  const attrs = /\b(?:title|placeholder|aria-label|alt|data-tip)=(["'])(.*?)\1/g;
  let m; while ((m = attrs.exec(text))) segs.push(m[2]);
  for (const part of text.split(/<[^>]*>|\n/)) segs.push(part.replace(/^[^<>]*?">/, ''));
  return segs.map(norm).filter(s => HANGUL.test(s));
}
const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function norm(s) {
  let n = 0;
  return decode(s).replace(/\s+/g, ' ').trim().replace(new RegExp(PH, 'g'), () => `{${n++}}`)
    // 앞뒤의 빈 자리 표시는 떼어 냄(화면 마디에선 보통 다른 글과 붙지 않음)
    .replace(/^(\{\d+\}\s*)+/, '').replace(/(\s*\{\d+\})+$/, '').trim();
}
const renum = s => { let n = 0; return s.replace(/\{\d+\}/g, () => `{${n++}}`); };

function extract(files) {
  const set = new Set();
  for (const f of files) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const scripts = [];
    const outside = html.replace(/<script[^>]*>([\s\S]*?)<\/script>/g, (_, js) => { scripts.push(js); return '\n'; })
      .replace(/<style[^>]*>[\s\S]*?<\/style>/g, '\n').replace(/<!--[\s\S]*?-->/g, '\n');
    for (const s of segments(outside)) set.add(renum(s));
    for (const js of scripts) for (const lit of jsLiterals(js)) if (HANGUL.test(lit)) for (const s of segments(lit)) set.add(renum(s));
  }
  return [...set].filter(s => HANGUL.test(s.replace(/\{\d+\}/g, ''))).sort();
}

if (require.main === module) {
  const list = extract(['ui/index.html', 'ui/m.html']);
  // 기억 화면 스크립트(ui/memory.js)와 플러그인 화면 스크립트(plugins/*/*-ui.js)
  for (const f of ['memory.js', 'finish-ui.js']) for (const lit of jsLiterals(fs.readFileSync(path.join(ROOT, 'ui', f), 'utf8'))) if (HANGUL.test(lit)) for (const sg of segments(lit)) list.push(renum(sg));
  for (const d of fs.readdirSync(path.join(ROOT, 'plugins'))) for (const f of fs.readdirSync(path.join(ROOT, 'plugins', d)).filter(n => /-ui\.js$/.test(n)))
    for (const lit of jsLiterals(fs.readFileSync(path.join(ROOT, 'plugins', d, f), 'utf8'))) if (HANGUL.test(lit)) for (const sg of segments(lit)) list.push(renum(sg));
  const extra = JSON.parse(fs.readFileSync(path.join(ROOT, 'ui', 'lang', '_extra.json'), 'utf8'));
  // 서버가 화면에 보내는 문구: 스킬 이름·설명, 확장 목록, 늘 묻기 목록, 플러그인 설명
  const data = [];
  const pickJson = (v) => { if (typeof v === 'string') { if (HANGUL.test(v)) data.push(v); } else if (v && typeof v === 'object') for (const k of Object.keys(v)) if (['name', 'description', 'desc', 'title', 'uses', 'short'].includes(k) || typeof v[k] === 'object') pickJson(v[k]); };
  for (const f of ['skills/index.json', ...fs.readdirSync(path.join(ROOT, 'plugins')).map(d => `plugins/${d}/plugin.json`)]) { try { pickJson(JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'))); } catch { /* 없음 */ } }
  for (const f of ['core/skills.js', 'core/prefs.js']) for (const lit of jsLiterals(fs.readFileSync(path.join(ROOT, f), 'utf8'))) if (HANGUL.test(lit) && !/[{}<>]|\$\{/.test(lit) && lit.length < 200) data.push(lit);
  // 자동화 기본 세트의 이름·부탁 글(고르면 그 언어로 칸이 채워진다)
  for (const t of require('../core/automations').TEMPLATES) extra.push(t.name, t.prompt);
  for (const d of data) for (const s of segments(d)) extra.push(renum(s));
  const all = [...new Set([...list, ...extra])].sort();
  fs.writeFileSync(path.join(ROOT, 'ui', 'lang', '_source.json'), JSON.stringify(all, null, 1) + '\n');
  console.log(`문구 ${all.length}개`);
}
// 비공개 플러그인 화면에서만 나오는 문구(공개판 사전에서 뺄 것)
function onlyIn(uiFile, baseFiles = ['ui/index.html', 'ui/m.html']) {
  const base = new Set(extract(baseFiles));
  const out = new Set();
  for (const lit of jsLiterals(fs.readFileSync(path.join(ROOT, uiFile), 'utf8'))) if (HANGUL.test(lit)) for (const sg of segments(lit)) { const k = renum(sg); if (!base.has(k)) out.add(k); }
  return out;
}
module.exports = { extract, jsLiterals, segments, renum, onlyIn };
