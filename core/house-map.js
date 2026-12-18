'use strict';
// 집 지도(house-map): 폴더 하나의 코드와 글을 읽어 "무엇이 무엇에 기대나"를 지도로 만든다. 모델 호출 없음, Node 기본 모듈만.
// graphify(Apache-2.0/MIT)를 뜯어 보고 배운 생각 — 지워지지 않는 지도, 연결마다 확실/추측 영수증, 이웃 묶기, 바꾸면 어디가 깨지나,
// 이름이 정의된 줄·부르는 줄(file:line), 서로 물린 import 찾기 — 을 우리 식으로 다시 썼다(코드 복사 없음, 정규식 + 줄 번호).
// 우리가 더한 것: 주입·동적 로딩처럼 import 문에 안 보이는 쓰임을 "추측"으로 잡기, HTML 안 스크립트 읽기, 글(md)이 코드를 가리키는 선.
const fs = require('node:fs');
const path = require('node:path');

const CODE = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.py']);
const HTML = new Set(['.html', '.htm']);
const DOCS = new Set(['.md', '.mdx']);
const SKIP_DIR = new Set(['.git', 'node_modules', '.local', '.hanjip', '.cache', 'dist', 'build', 'out', 'coverage', '__pycache__', '.venv', 'venv', 'graphify-out', 'house-map-out', '.next', '.turbo']);
const MAX_BYTES = 600 * 1024;
const JS_EXT = ['', '.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.mts', '.cts', '.d.ts', '/index.js', '/index.ts', '/index.tsx', '/index.cjs', '/index.mjs', '/index.jsx'];

// 어디에나 있는 이름은 "이 이름을 쓰니 저 파일에 기댄다"는 추측의 근거가 못 된다: Node 기본 모듈이 내보내는 이름 + 시험 도구의 전역 이름
const COMMON = (() => {
  const s = new Set(['describe', 'beforeEach', 'afterEach', 'beforeAll', 'afterAll', 'expect', 'assert', 'suite', 'setup', 'teardown', 'require', 'module', 'exports',
    'console', 'process', 'Promise', 'Object', 'Array', 'String', 'Number', 'Boolean', 'toString', 'valueOf', 'constructor', 'default', 'render', 'handler', 'useState', 'useEffect',
    'useMemo', 'useRef', 'useCallback', 'createContext', 'useContext', 'forwardRef', 'createElement', 'defineConfig']);
  for (const m of ['fs', 'path', 'os', 'crypto', 'child_process', 'http', 'https', 'url', 'util', 'events', 'stream', 'zlib', 'net', 'readline', 'assert', 'timers', 'buffer',
    'querystring', 'string_decoder', 'worker_threads', 'perf_hooks', 'fs/promises', 'stream/promises', 'timers/promises', 'dns', 'tls']) {
    try { for (const k of Object.keys(require('node:' + m))) s.add(k); } catch { /* 없는 모듈은 넘어감 */ }
  }
  return s;
})();
// 추측에 쓸 만큼 "그 파일만의 이름"인가: 5자 이상이고 camelCase·snake_case처럼 두 낱말 이상
const distinctive = n => n.length >= 5 && /[a-z0-9][A-Z]|[A-Za-z]_[A-Za-z]/.test(n) && !COMMON.has(n);
const isTest = p => /(^|\/)(tests?|__tests__|spec|e2e|fixtures?)\//.test(p) || /\.(test|spec|stories)\.[a-z]+$/.test(p) || /(^|\/)test_[^/]+\.py$/.test(p);
const isDecl = p => p.endsWith('.d.ts');

const RE = {
  jsDef: [
    /^[ \t]*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm,
    /(?:^|[;{,]\s*|^[ \t]*(?:export\s+)?(?:const|let|var)\s+)([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*(?::\s*[^=]+?)?=>|[A-Za-z_$][\w$]*\s*=>)/gm,
    /^[ \t]*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gm,
    /^[ \t]*export\s+(?:declare\s+)?(?:interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/gm,
  ],
  jsExportDecl: /^[ \t]*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?|const|let|var|class|abstract\s+class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)/gm,
  jsExportList: /^[ \t]*export\s+(?:type\s+)?\{([^}]*)\}(\s*from\s*['"][^'"]+['"])?/gm,
  cjsExportObj: /module\.exports\s*=\s*\{([^}]*)\}/g,
  cjsExportOne: /(?:module\.exports|exports)\.([A-Za-z_$][\w$]*)\s*=/g,
  cjsExportName: /module\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/gm,
  // import 문과 require — 이름까지(구조 분해) 같이 잡는다
  esImport: /^[ \t]*import\s+(?:type\s+)?(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\*\s+as\s+([A-Za-z_$][\w$]*)\s*)?(?:\{([^}]*)\}\s*)?from\s*['"]([^'"]+)['"]/gm,
  esBare: /^[ \t]*import\s*['"]([^'"]+)['"]/gm,
  esFrom: /^[ \t]*export\s+(?:type\s+)?(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/gm,
  reqNamed: /(?:const|let|var)\s+(\{[^}]*\}|[A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)/g,
  reqAny: /(?:\brequire|\bimport)\(\s*['"]([^'"]+)['"]\s*\)/g,
  pyDef: /^[ \t]*(?:async\s+)?(?:def|class)\s+([A-Za-z_][\w]*)/gm,
  pyFrom: /^[ \t]*from\s+(\.*[\w.]*)\s+import\s+([^\n#]+)/gm,
  pyImport: /^[ \t]*import\s+([\w.]+)/gm,
  mdHead: /^(#{1,3})\s+(.+)$/gm,
  mdLink: /\]\(([^)\s#]+)(?:#[^)]*)?\)/g,
  mdWiki: /\[\[([^\]|#]+)/g,
  pathLike: /`([\w@.~-]+(?:\/[\w@.~-]+)+\.\w{1,5}|[\w-]+\.(?:js|cjs|mjs|ts|tsx|py|md|json|html))`/g,
  script: /<script\b([^>]*)>([\s\S]*?)<\/script>/gi,
};

function lineIndex(text) { const at = [0]; for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) at.push(i + 1); return at; }
function lineOf(at, pos) { let lo = 0, hi = at.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (at[mid] <= pos) lo = mid; else hi = mid - 1; } return lo + 1; }
const namesIn = braces => [...String(braces).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ').matchAll(/([A-Za-z_$][\w$]*)(?:\s*(?::|\bas\b)\s*([A-Za-z_$][\w$]*))?/g)].map(m => m[1]).filter(n => n !== 'type' && n !== 'as');

// 파이썬 'from x import a, b as c  # 말; 다른_문장()' → a, b 만. 주석·같은 줄의 다른 문장·문자열은 이름이 아니다.
const pyNames = rest => String(rest).split('#')[0].split(';')[0].replace(/[()\\]/g, ' ').split(',').map(x => /^\s*([A-Za-z_]\w*)(?:\s+as\s+[A-Za-z_]\w*)?\s*$/.exec(x)?.[1]).filter(Boolean);

// HTML은 스크립트 블록만 남기고 나머지는 빈 줄로 — 줄 번호가 원본과 그대로 맞는다
function htmlScripts(text) {
  let out = '', last = 0;
  for (const m of text.matchAll(RE.script)) {
    if (/\bsrc\s*=/.test(m[1]) || /type\s*=\s*["'](?!module|text\/javascript|application\/javascript)/i.test(m[1])) continue;
    const start = m.index + m[0].indexOf('>') + 1;
    out += text.slice(last, start).replace(/[^\n]/g, ' ') + m[2]; last = start + m[2].length;
  }
  return out + text.slice(last).replace(/[^\n]/g, ' ');
}

// 금지 폴더 비교는 진짜 경로로, 윈도에서는 대소문자를 가리지 않고(core/folders.js와 같은 기준)
const WIN = process.platform === 'win32';
// 진짜 경로는 한 가지 방법으로만 구한다(윈도의 짧은 이름 RUNNER~1 과 긴 이름이 섞이면 같은 폴더를 다르다고 본다)
const real = (p, io) => { const r = path.resolve(p); try { return io.realpathSync.native ? io.realpathSync.native(r) : io.realpathSync(r); } catch { return r; } };
const canon = (p, io) => { const r = real(p, io); return WIN ? r.toLowerCase() : r; };
const skipSet = (skip, io) => [...new Set((skip || []).filter(x => typeof x === 'string' && x).flatMap(x => [canon(x, io), WIN ? path.resolve(x).toLowerCase() : path.resolve(x)]))];
function* walk(root, io, skip = []) {
  const banned = p => { if (!skip.length) return false; const a = WIN ? p.toLowerCase() : p; return skip.some(s => a === s || a.startsWith(s + path.sep)); };
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop(); let list;
    try { list = io.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    list.sort((a, b) => (a.name < b.name ? 1 : -1));
    for (const d of list) {
      const p = path.join(dir, d.name);
      if (d.isSymbolicLink() || banned(p)) continue;
      if (d.isDirectory()) { if (!SKIP_DIR.has(d.name)) stack.push(p); continue; }
      const ext = path.extname(d.name).toLowerCase();
      if (!CODE.has(ext) && !HTML.has(ext) && !DOCS.has(ext) && d.name !== 'package.json' && !/^(ts|js)config(\.[\w-]+)?\.json$/.test(d.name)) continue;
      if (/\.min\.(js|css)$/.test(d.name)) continue;
      let st; try { st = io.statSync(p); } catch { continue; }
      if (st.size > MAX_BYTES && !HTML.has(ext)) continue;
      if (st.size > MAX_BYTES * 4) continue;
      yield p;
    }
  }
}

// tsconfig의 paths("@/x/*": ["src/x/*"])를 가볍게 읽는다 — 큰 TS 저장소는 이게 없으면 import 절반이 안 이어진다.
// 꾸러미마다 tsconfig가 따로 있으므로 폴더별로 모아, 파일에서 가장 가까운 것부터 쓴다.
// 주석·끝 쉼표가 있는 설정 파일을 JSON으로: 따옴표 안("@/*")은 건드리지 않는다
function plainJson(text) {
  let out = '', i = 0, str = false;
  while (i < text.length) {
    const c = text[i], d = text[i + 1];
    if (str) { out += c; if (c === '\\') { out += d ?? ''; i += 2; continue; } if (c === '"') str = false; i++; continue; }
    if (c === '"') { str = true; out += c; i++; continue; }
    if (c === '/' && d === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const e = text.indexOf('*/', i + 2); i = e === -1 ? text.length : e + 2; continue; }
    out += c; i++;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}
function aliases(root, configs, io) {
  const out = [];
  for (const f of configs) {
    let j; try { j = JSON.parse(plainJson(io.readFileSync(path.join(root, f), 'utf8'))); } catch { continue; }
    const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '', base = path.posix.join(dir, j?.compilerOptions?.baseUrl || '.'), paths = j?.compilerOptions?.paths || {};
    for (const [k, v] of Object.entries(paths)) {
      if (!Array.isArray(v) || !v[0]) continue;
      out.push([k.replace(/\*$/, ''), path.posix.normalize(path.posix.join(base, String(v[0]).replace(/\*$/, ''))).replace(/^\.\//, '') + (String(v[0]).endsWith('/*') ? '/' : ''), k.endsWith('*'), dir ? dir + '/' : '']);
    }
  }
  return out.sort((a, b) => b[3].length - a[3].length || b[0].length - a[0].length);
}

// 한 저장소 안의 꾸러미들(packages/x 의 package.json name) — '@우리/계약/ipc' 같은 import를 그 폴더로 잇는다
function workspaces(root, files, io) {
  const out = [];
  for (const f of files) {
    if (!f.endsWith('/package.json') || f.split('/').length > 4) continue;
    let j; try { j = JSON.parse(io.readFileSync(path.join(root, f), 'utf8')); } catch { continue; }
    if (typeof j?.name !== 'string' || !j.name) continue;
    const ex = {}, pick = v => typeof v === 'string' ? v : v && typeof v === 'object' ? pick(v.import ?? v.default ?? v.require ?? v.types) : null;
    if (typeof j.exports === 'string') ex['.'] = j.exports;
    else if (j.exports && typeof j.exports === 'object') for (const [k, v] of Object.entries(j.exports)) { const t = k.startsWith('.') ? pick(v) : null; if (t) ex[k] = t; }
    out.push([j.name, f.slice(0, -'/package.json'.length), typeof j.main === 'string' ? j.main : typeof j.module === 'string' ? j.module : '', ex]);
  }
  return out.sort((a, b) => b[0].length - a[0].length);
}

function build(root, { io = fs, skip = [] } = {}) {
  root = real(root, io);
  skip = skipSet(skip, io);
  const rel = p => path.relative(root, p).split(path.sep).join('/');
  const walked = [...walk(root, io, skip)].map(rel).sort();
  const pkgs = workspaces(root, walked.filter(f => f.endsWith('/package.json')), io);
  const alias = aliases(root, walked.filter(f => /(^|\/)(ts|js)config(\.[\w-]+)?\.json$/.test(f)), io);
  const files = walked.filter(f => !f.endsWith('.json'));
  const known = new Set(files);
  const byBase = new Map();
  for (const f of files) { const b = f.slice(f.lastIndexOf('/') + 1); if (!byBase.has(b)) byBase.set(b, []); byBase.get(b).push(f); }
  const tryFile = base => {
    for (const ext of JS_EXT) if (known.has(base + ext)) return base + ext;
    const m = /\.(js|mjs|cjs|jsx)$/.exec(base);   // TS는 './x.js'라고 쓰고 실제 파일은 x.ts
    if (m) { const stem = base.slice(0, -m[0].length); for (const ext of ['.ts', '.tsx', '.mts', '.cts']) if (known.has(stem + ext)) return stem + ext; }
    return null;
  };
  const resolveJs = (from, spec) => {
    if (spec.startsWith('.')) return tryFile(path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)));
    for (const [pre, dir, star, scope] of alias) if (from.startsWith(scope) && (star ? spec.startsWith(pre) : spec === pre)) { const hit = tryFile(path.posix.normalize(path.posix.join(dir, spec.slice(pre.length))).replace(/\/$/, '')); if (hit) return hit; }
    for (const [name, dir, main, ex] of pkgs) {
      if (spec !== name && !spec.startsWith(name + '/')) continue;
      const rest = spec.slice(name.length + 1);
      const mapped = ex[rest ? './' + rest : '.'] || Object.entries(ex).map(([k, v]) => k.endsWith('/*') && ('./' + rest).startsWith(k.slice(0, -1)) ? v.replace('*', ('./' + rest).slice(k.length - 1)) : null).find(Boolean);
      if (mapped) { const hit = tryFile(path.posix.normalize(dir + '/' + mapped)) || tryFile(path.posix.normalize(dir + '/' + mapped).replace(/\.(js|cjs|mjs|ts|tsx)$/, '')); if (hit) return hit; }
      const tries = rest ? [dir + '/' + rest, dir + '/src/' + rest] : [main && path.posix.normalize(dir + '/' + main), dir + '/src/index', dir + '/index', dir + '/src/main'].filter(Boolean);
      for (const t of tries) { const hit = tryFile(t.replace(/\.(js|cjs|mjs|ts|tsx)$/, m => m)) || tryFile(t.replace(/\.(js|cjs|mjs)$/, '')); if (hit) return hit; }
      return null;
    }
    return null;
  };
  const resolvePy = (from, mod) => {
    const dots = /^\.*/.exec(mod)[0].length, rest = mod.slice(dots).split('.').filter(Boolean).join('/');
    const bases = [];
    if (dots) { let d = path.posix.dirname(from); for (let i = 1; i < dots; i++) d = path.posix.dirname(d); bases.push(path.posix.join(d, rest)); }
    else { bases.push(rest); let d = path.posix.dirname(from); while (d && d !== '.') { bases.push(path.posix.join(d, rest)); d = path.posix.dirname(d); } }
    for (const b of bases) for (const c of [b + '.py', b + '/__init__.py']) if (known.has(path.posix.normalize(c))) return path.posix.normalize(c);
    return null;
  };
  const byPath = spec => {          // 글 속에 적힌 경로가 정확히 한 파일을 가리킬 때만
    spec = spec.replace(/^\.?\//, '');
    if (known.has(spec)) return spec;
    const cand = (byBase.get(spec.slice(spec.lastIndexOf('/') + 1)) || []).filter(k => k === spec || k.endsWith('/' + spec));
    return cand.length === 1 ? cand[0] : null;
  };

  const nodes = new Map(), edges = [], texts = new Map(), owners = new Map();
  const edge = (from, to, why, receipt, line) => { if (to && to !== from) edges.push({ from, to, why, receipt, ...(line ? { line } : {}) }); };
  for (const f of files) {
    let raw; try { raw = io.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    const ext = path.extname(f).toLowerCase(), doc = DOCS.has(ext);
    const text = HTML.has(ext) ? htmlScripts(raw) : raw;
    const at = lineIndex(text);
    const node = { id: f, kind: doc ? 'doc' : 'code', folder: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.', lines: at.length };
    if (doc) {
      // 글의 제목·본문은 지도에 담지 않는다(교차 검토) — 지도에는 파일 이름·코드 속 이름·줄 번호만
      node.sections = [...text.matchAll(RE.mdHead)].length;
    } else {
      const defs = new Map(), exported = new Set(), py = ext === '.py';
      if (py) for (const m of text.matchAll(RE.pyDef)) { if (!defs.has(m[1])) defs.set(m[1], lineOf(at, m.index + m[0].indexOf(m[1]))); }
      else {
        for (const re of RE.jsDef) for (const m of text.matchAll(re)) {
          if (!m[1] || defs.has(m[1])) continue;
          const pos = m.index + m[0].lastIndexOf(m[1]), ln = lineOf(at, pos);
          // 매개변수 기본값({ secretKind = () => null })은 정의가 아니라 "받는 자리"다 — 주입으로 받은 이름을 추측으로 잡을 수 있게 뺀다
          if (re === RE.jsDef[1] && /\(\s*\{[^}]*$/.test(text.slice(at[ln - 1], pos))) continue;
          defs.set(m[1], ln);
        }
        for (const m of text.matchAll(RE.jsExportDecl)) exported.add(m[1]);
        for (const m of text.matchAll(RE.jsExportList)) if (!m[2]) for (const part of m[1].split(',')) { const n = /([A-Za-z_$][\w$]*)\s*$/.exec(part.trim()); if (n && n[1] !== 'default') exported.add(n[1]); }
        for (const m of text.matchAll(RE.cjsExportObj)) for (const part of m[1].split(',')) { const n = /^\s*(?:\.\.\.)?([A-Za-z_$][\w$]*)/.exec(part); if (n) exported.add(n[1]); }
        for (const m of text.matchAll(RE.cjsExportOne)) exported.add(m[1]);
        for (const m of text.matchAll(RE.cjsExportName)) exported.add(m[1]);
      }
      if (py) for (const n of defs.keys()) if (!n.startsWith('_')) exported.add(n);
      node.defs = [...defs].sort((a, b) => a[1] - b[1]).slice(0, 400);
      node.exports = [...exported].sort().slice(0, 200);
      if (!isTest(f) && !isDecl(f)) for (const n of exported) if (distinctive(n)) { if (!owners.has(n)) owners.set(n, new Set()); owners.get(n).add(f); }
    }
    nodes.set(f, node); texts.set(f, text);
  }

  // 확실한 선: 파일이 스스로 그렇게 적었다
  const imported = new Map();   // 파일 → 직접 import한 파일들
  const reexports = new Map();  // 파일 → [[대상 파일, 이름들|null(전부)]] — 모아서 다시 내보내는 파일(배럴)을 건너 진짜 주인까지 잇기 위해
  const named = [];             // [파일, 대상, 이름들, 줄]
  const outside = new Map();    // 파일 → 밖(npm 꾸러미 등)에서 들여온 이름들: 이 이름은 추측의 근거가 못 된다
  const note = (f, to) => { if (!to) return; if (!imported.has(f)) imported.set(f, new Set()); imported.get(f).add(to); };
  for (const [f, text] of texts) {
    const n = nodes.get(f), at = lineIndex(text);
    if (n.kind === 'doc') {
      for (const m of text.matchAll(RE.mdLink)) { if (/^\w+:/.test(m[1])) continue; edge(f, resolveJs(f, m[1].startsWith('.') ? m[1] : './' + m[1]) || byPath(m[1]), 'links to', 'sure', lineOf(at, m.index)); }
      for (const m of text.matchAll(RE.mdWiki)) { const w = m[1].trim(); const hit = [...(byBase.get(w + '.md') || []), ...(byBase.get(w) || [])]; if (hit.length === 1) edge(f, hit[0], 'links to', 'sure', lineOf(at, m.index)); }
      for (const m of text.matchAll(RE.pathLike)) edge(f, byPath(m[1]), 'names', 'sure', lineOf(at, m.index));
      continue;
    }
    if (f.endsWith('.py')) {
      for (const m of text.matchAll(RE.pyFrom)) { const to = resolvePy(f, m[1]); note(f, to); const ids = pyNames(m[2]).slice(0, 4); edge(f, to, ids.length ? 'imports ' + ids.join(', ') : 'imports', 'sure', lineOf(at, m.index)); }
      for (const m of text.matchAll(RE.pyImport)) { const to = resolvePy(f, m[1]); note(f, to); edge(f, to, 'imports', 'sure', lineOf(at, m.index)); }
      continue;
    }
    const seen = new Set();
    const add = (spec, names, pos) => { const to = resolveJs(f, spec); if (!to) { if (names) { if (!outside.has(f)) outside.set(f, new Set()); for (const x of names.split(', ')) outside.get(f).add(x); } return; } note(f, to); const k = to + '|' + (names || ''); if (seen.has(k) || (!names && seen.has(to + '|*'))) return; seen.add(k); seen.add(to + '|*'); if (names) named.push([f, to, names.split(', '), lineOf(at, pos)]); edge(f, to, names ? 'imports ' + names.split(', ').slice(0, 6).join(', ') : 'imports', 'sure', lineOf(at, pos)); };
    for (const m of text.matchAll(RE.esImport)) add(m[4], [m[1], m[2], ...(m[3] ? namesIn(m[3]) : [])].filter(Boolean).join(', '), m.index);
    for (const m of text.matchAll(RE.reqNamed)) add(m[2], (m[1].startsWith('{') ? namesIn(m[1]) : [m[1]]).join(', '), m.index);
    for (const m of text.matchAll(RE.esFrom)) {
      add(m[1], '', m.index);
      const to = resolveJs(f, m[1]); if (!to) continue;
      const br = /\{([^}]*)\}/.exec(m[0]);
      if (!reexports.has(f)) reexports.set(f, []);
      reexports.get(f).push([to, br ? br[1].split(',').map(x => /([A-Za-z_$][\w$]*)\s*$/.exec(x.trim())?.[1]).filter(Boolean) : null]);
    }
    for (const m of text.matchAll(RE.esBare)) add(m[1], '', m.index);
    for (const m of text.matchAll(RE.reqAny)) add(m[1], '', m.index);
  }

  // 배럴 건너기: './index'에서 이름을 들여왔는데 index는 다시 내보내기만 한다면, 그 이름을 실제로 정의한 파일까지 확실한 선을 긋는다
  const definesName = (file, name) => { const n = nodes.get(file); return !!n && ((n.exports || []).includes(name) || (n.defs || []).some(d => d[0] === name)); };
  const ownerOf = (file, name, depth = 0, seenF = new Set()) => {
    if (depth > 4 || seenF.has(file)) return null; seenF.add(file);
    for (const [to, names] of reexports.get(file) || []) {
      if (names && !names.includes(name)) continue;
      if (definesName(to, name)) return to;
      const deeper = ownerOf(to, name, depth + 1, seenF); if (deeper) return deeper;
    }
    return null;
  };
  for (const [f, to, names, line] of named) {
    if (!reexports.has(to)) continue;
    for (const name of names) { if (definesName(to, name) && !(reexports.get(to) || []).some(r => r[1]?.includes(name))) continue; const real = ownerOf(to, name); if (real && real !== f) { note(f, real); edge(f, real, `imports ${name} (through ${to.slice(to.lastIndexOf('/') + 1)})`, 'sure', line); } }
  }

  // 추측: import 문에는 없지만 다른 파일 하나만 내보내는 이름을 쓴다(주입·동적 로딩·전역). 믿기 전에 확인할 것.
  const single = new Map();
  for (const [name, set] of owners) if (set.size === 1) single.set(name, [...set][0]);
  const pairs = new Set(edges.map(e => e.from + '\u0000' + e.to));
  // 쓰임으로 치는 모양: 부르기 name( · new name · JSX <Name. 값·속성으로만 스치는 이름은 우연히 같을 때가 많아 뺀다.
  const ident = /(?:(?<![\w$.])(?:new\s+)?|<)([A-Za-z_$][\w$]{4,})(?=\s*\(|[\s/>])/g;
  const declares = (text, w) => new RegExp('(?:(?:const|let|var)\\s+' + w.replace(/\$/g, '\\$') + '\\s*[=:;,]|(?:function\\*?|class|interface|type|enum)\\s+' + w.replace(/\$/g, '\\$') + '\\b)').test(text);
  for (const [f, text] of texts) {
    const n = nodes.get(f); if (n.kind !== 'code') continue;
    const mine = new Set(n.defs.map(d => d[0])), found = new Map();
    for (const m of text.matchAll(ident)) {
      const w = m[1], owner = single.get(w);
      if (!owner || owner === f || mine.has(w) || found.has(owner)) continue;
      if (pairs.has(f + '\u0000' + owner) || outside.get(f)?.has(w)) continue;
      const jsx = m[0][0] === '<', call = /^\s*\(/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 3)) || /^new\s/.test(m[0]);
      if (!call && !(jsx && /^[A-Z]/.test(w))) continue;
      if (declares(text, w)) continue;
      found.set(owner, [w, m.index]);
    }
    if (!found.size) continue;
    const at = lineIndex(text);
    for (const [owner, [w, pos]] of found) { edge(f, owner, 'uses ' + w, 'guess', lineOf(at, pos)); pairs.add(f + '\u0000' + owner); }
  }

  // 같은 두 파일 사이 같은 종류의 선은 하나로
  const uniq = new Map();
  for (const e of edges) { const k = e.from + '\u0000' + e.to + '\u0000' + e.receipt; if (!uniq.has(k)) uniq.set(k, e); }
  const g = { version: 2, root: path.basename(root), nodes: [...nodes.values()], edges: [...uniq.values()] };
  const label = groups(g);
  for (const n of g.nodes) n.group = label.get(n.id);
  g.cycles = cycles(g);
  return g;
}

// 이웃 묶기: 폴더에서 시작해 서로 많이 얘기하는 쪽으로 옮겨 간다. 시험 파일은 모든 걸 건드리므로 약하게 센다.
function groups(g, rounds = 20) {
  const nb = new Map(); const push = (a, b, w) => { if (!nb.has(a)) nb.set(a, []); nb.get(a).push([b, w]); };
  for (const e of g.edges) { let w = e.receipt === 'sure' ? 1 : 0.5; if (isTest(e.from) || isTest(e.to)) w *= 0.15; push(e.from, e.to, w); push(e.to, e.from, w); }
  const label = new Map(g.nodes.map(n => [n.id, n.folder === '.' ? '(top)' : n.folder.split('/').slice(0, 2).join('/')]));
  const order = [...label.keys()].sort();
  for (let r = 0; r < rounds; r++) {
    let changed = 0;
    for (const id of order) {
      const list = nb.get(id); if (!list) continue;
      const score = new Map(); for (const [m, w] of list) score.set(label.get(m), (score.get(label.get(m)) || 0) + w);
      score.set(label.get(id), (score.get(label.get(id)) || 0) + 1.2);
      let best = label.get(id), top = -1;
      for (const k of [...score.keys()].sort()) if (score.get(k) > top) { top = score.get(k); best = k; }
      if (best !== label.get(id)) { label.set(id, best); changed++; }
    }
    if (!changed) break;
  }
  return label;
}

// 서로 물린 import(확실한 선만): 강하게 이어진 묶음 중 파일이 둘 이상인 것
function cycles(g) {
  const out = new Map(); for (const e of g.edges) if (e.receipt === 'sure' && e.why.startsWith('imports')) { if (!out.has(e.from)) out.set(e.from, []); out.get(e.from).push(e.to); }
  const index = new Map(), low = new Map(), on = new Set(), stack = [], res = []; let i = 0;
  for (const start of out.keys()) {
    if (index.has(start)) continue;
    const work = [[start, 0]]; index.set(start, i); low.set(start, i++); stack.push(start); on.add(start);
    while (work.length) {
      const top = work[work.length - 1], v = top[0], next = (out.get(v) || [])[top[1]++];
      if (next === undefined) {
        work.pop();
        if (work.length) { const p = work[work.length - 1][0]; low.set(p, Math.min(low.get(p), low.get(v))); }
        if (low.get(v) === index.get(v)) { const comp = []; let w; do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v); if (comp.length > 1) res.push(comp.sort()); }
      } else if (!index.has(next)) { index.set(next, i); low.set(next, i++); stack.push(next); on.add(next); work.push([next, 0]); }
      else if (on.has(next)) low.set(v, Math.min(low.get(v), index.get(next)));
    }
  }
  return res.sort((a, b) => b.length - a.length).slice(0, 30);
}

const find = (g, s) => { s = String(s).replace(/\\/g, '/').replace(/^\.\//, ''); const ids = g.nodes.map(n => n.id); return ids.includes(s) ? [s] : ids.filter(i => i.endsWith('/' + s)); };
const definedIn = (g, name) => g.nodes.filter(n => n.kind === 'code' && (n.defs || []).some(d => d[0] === name)).map(n => ({ file: n.id, line: n.defs.find(d => d[0] === name)[1], exported: (n.exports || []).includes(name) }));

function affected(g, target) {
  const back = new Map(); for (const e of g.edges) { if (!back.has(e.to)) back.set(e.to, new Set()); back.get(e.to).add(e.from); }
  let hits = find(g, target);
  if (!hits.length) hits = definedIn(g, target).filter(d => d.exported).map(d => d.file);
  if (!hits.length) return { hits: [], layers: [] };
  const seen = new Set(hits), layers = []; let frontier = hits;
  while (frontier.length) {
    const next = [...new Set(frontier.flatMap(f => [...(back.get(f) || [])]))].filter(m => !seen.has(m)).sort();
    if (!next.length) break; layers.push(next); next.forEach(m => seen.add(m)); frontier = next;
  }
  return { hits, layers };
}

function route(g, a, b) {
  const s = find(g, a)[0], t = find(g, b)[0]; if (!s || !t) return null;
  const nb = new Map(); const push = (x, y, e) => { if (!nb.has(x)) nb.set(x, []); nb.get(x).push([y, e]); };
  for (const e of g.edges) { push(e.from, e.to, e); push(e.to, e.from, e); }
  const prev = new Map([[s, null]]), q = [s];
  for (let i = 0; i < q.length && !prev.has(t); i++) for (const [m, e] of nb.get(q[i]) || []) if (!prev.has(m)) { prev.set(m, [q[i], e]); q.push(m); }
  if (!prev.has(t)) return [];
  const chain = []; for (let cur = t; prev.get(cur); cur = prev.get(cur)[0]) chain.push(prev.get(cur)[1]);
  return chain.reverse();
}

// 이름을 부르는 줄: 지도에 든 파일을 지금 다시 읽어 찾는다(늘 최신). 그 파일이 주인 파일을 import하면 확실, 아니면 추측.
// root: 부르는 쪽이 확인한 작업 폴더(필수). 지도 파일 안의 경로는 읽을 자리로 쓰지 않는다(교차 검토).
function callers(g, name, { io = fs, root } = {}) {
  const owns = definedIn(g, name), ownerFiles = new Set(owns.map(o => o.file));
  const imports = new Map(); for (const e of g.edges) if (e.receipt === 'sure') { if (!imports.has(e.from)) imports.set(e.from, new Set()); imports.get(e.from).add(e.to); }
  if (!/^[A-Za-z_$][\w$]*$/.test(String(name))) return { defined: [], calls: [] };
  if (typeof root !== 'string' || !root) return { defined: owns, calls: [] };
  const base = real(root, io), realBase = base; try { if (!io.statSync(base).isDirectory()) return { defined: owns, calls: [] }; } catch { return { defined: owns, calls: [] }; }
  const re = new RegExp('(?<![\\w$])' + name.replace(/[$]/g, '\\$') + '\\s*\\(', 'g'), out = [];
  for (const n of g.nodes) {
    if (n.kind !== 'code') continue;
    // 지도 파일에 적힌 경로를 그대로 믿지 않는다: 지도 폴더 안의 진짜 파일만(링크·바깥 경로는 건너뜀)
    const full = path.resolve(base, n.id);
    if (full !== base && !full.startsWith(base + path.sep)) continue;
    let text; try { if (io.lstatSync(full).isSymbolicLink() || !canon(full, io).startsWith(canon(realBase, io) + path.sep)) continue; text = io.readFileSync(full, 'utf8'); } catch { continue; }
    if (!text.includes(name)) continue;
    const lines = text.split('\n');
    lines.forEach((ln, i) => {
      re.lastIndex = 0; if (!re.test(ln)) return;
      if (new RegExp('(?:function\\*?|def|class)\\s+' + name.replace(/[$]/g, '\\$') + '\\s*\\(').test(ln)) return;   // 정의하는 줄은 뺀다
      const sure = ownerFiles.has(n.id) || [...ownerFiles].some(o => imports.get(n.id)?.has(o));
      out.push({ file: n.id, line: i + 1, text: ln.trim().slice(0, 140), receipt: sure ? 'sure' : 'guess', test: isTest(n.id) });
    });
  }
  return { defined: owns, calls: out };
}

function ask(g, word) {
  const w = String(word).toLowerCase();
  const hit = g.nodes.filter(n => n.id.toLowerCase().includes(w) || [...(n.exports || []), ...(n.defs || []).map(d => d[0])].some(s => String(s).toLowerCase().includes(w)));
  const ids = new Set(hit.map(n => n.id)), near = new Map();
  for (const e of g.edges) { if (ids.has(e.from) && !ids.has(e.to)) near.set(e.to, (near.get(e.to) || 0) + 1); if (ids.has(e.to) && !ids.has(e.from)) near.set(e.from, (near.get(e.from) || 0) + 1); }
  return { hit, near: [...near].sort((a, b) => b[1] - a[1]).slice(0, 10) };
}

function degree(g, receipt) { const din = new Map(), dout = new Map(); for (const e of g.edges) { if (receipt && e.receipt !== receipt) continue; dout.set(e.from, (dout.get(e.from) || 0) + 1); din.set(e.to, (din.get(e.to) || 0) + 1); } return { din, dout }; }

function report(g) {
  const all = degree(g), sure = degree(g, 'sure'), by = new Map(g.nodes.map(n => [n.id, n]));
  const code = g.nodes.filter(n => n.kind === 'code'), docs = g.nodes.filter(n => n.kind === 'doc');
  const nSure = g.edges.filter(e => e.receipt === 'sure').length, L = [];
  const d = (m, k) => m.get(k) || 0;
  L.push(`# House map — ${g.root}`, '', `${code.length} code files · ${docs.length} notes · ${g.edges.length} links (${nSure} sure, ${g.edges.length - nSure} guess). Built with no model calls.`, '',
    'Receipts: **sure** = the file says it (import, link, path written out). **guess** = it uses a name that only one other file exports, with no import to show for it (injected or loaded at run time). Check a guess before trusting it.', '');
  L.push('## Busiest files (most other files import them)', '');
  for (const [id, c] of [...sure.din].filter(([id]) => by.get(id).kind === 'code').sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    const ex = (by.get(id).exports || []).slice(0, 6), gs = d(all.din, id) - c;
    L.push(`- \`${id}\` — ${c} files${gs ? ` (+${gs} guessed)` : ''}${ex.length ? '; exports ' + ex.join(', ') : ''}`);
  }
  const grp = new Map(); for (const n of g.nodes) { if (!grp.has(n.group)) grp.set(n.group, []); grp.get(n.group).push(n.id); }
  L.push('', '## Neighbourhoods (files that talk to each other most)', '');
  for (const [l, members] of [...grp].sort((a, b) => b[1].length - a[1].length).slice(0, 14)) {
    if (members.length < 2) continue;
    L.push(`- **${l}** (${members.length}): ` + members.sort((a, b) => (d(all.din, b) + d(all.dout, b)) - (d(all.din, a) + d(all.dout, a))).slice(0, 6).map(m => '`' + m + '`').join(', '));
  }
  const pair = new Map();
  for (const e of g.edges) { const a = by.get(e.from), b = by.get(e.to); if (a.group === b.group || a.folder === b.folder) continue; const k = a.group + ' → ' + b.group; if (!pair.has(k)) pair.set(k, [0, e]); pair.get(k)[0]++; }
  L.push('', '## Bridges between neighbourhoods', '');
  for (const [k, [c, e]] of [...pair].sort((a, b) => b[1][0] - a[1][0]).slice(0, 10)) L.push(`- ${k}: ${c} links (e.g. \`${e.from}\`${e.line ? ':' + e.line : ''} ${e.why} \`${e.to}\`, ${e.receipt})`);
  if (g.cycles?.length) { L.push('', '## Import loops (files that import each other, directly or in a ring)', ''); for (const c of g.cycles.slice(0, 10)) L.push(`- ${c.length} files: ` + c.slice(0, 8).map(x => '`' + x + '`').join(', ') + (c.length > 8 ? ' …' : '')); }
  const big = [...code].sort((a, b) => b.lines - a.lines).slice(0, 8);
  L.push('', '## Biggest files (a change here touches a lot of text)', '', ...big.map(n => `- \`${n.id}\` — ${n.lines} lines, ${(n.defs || []).length} names defined`));
  const lonely = code.filter(n => !all.din.has(n.id) && !all.dout.has(n.id)).map(n => n.id).sort();
  if (lonely.length) L.push('', '## Code nobody links to (entry points, scripts, or forgotten)', '', ...lonely.slice(0, 25).map(x => '- `' + x + '`'), ...(lonely.length > 25 ? [`- … ${lonely.length - 25} more`] : []));
  const d2c = g.edges.filter(e => by.get(e.from).kind === 'doc' && by.get(e.to).kind === 'code');
  if (d2c.length) L.push('', '## Notes that point into code', '', ...d2c.slice(0, 15).map(e => `- \`${e.from}\`${e.line ? ':' + e.line : ''} → \`${e.to}\``));
  L.push('', '## Ask the map', '',
    '- `ask <word>` — files and notes around a word', '- `affected <file or name>` — what may break if it changes, step by step',
    '- `path <a> <b>` — how two files connect', '- `def <name>` — where a name is defined (file:line)',
    '- `callers <name>` — every line that calls it, read fresh from the files', '- `outline <file>` — the names a file defines, with line numbers',
    '- `tests <file or name>` — test files that lean on it', '- `cycles` — import loops', '', 'Rebuild after big changes; it takes seconds.');
  return L.join('\n') + '\n';
}

const PAGE = `<!doctype html><meta charset=utf-8><title>House map</title>
<style>:root{--bg:#0f1720;--fg:#e8eef5;--mut:#8aa0b4}body{margin:0;background:var(--bg);color:var(--fg);font:13px system-ui}
#info{position:fixed;left:12px;top:10px;max-width:44ch;background:#0b1118d0;padding:8px 10px;border-radius:8px}
input{width:100%;box-sizing:border-box;padding:6px;border-radius:6px;border:1px solid #2a3a4a;background:#111c27;color:var(--fg)}
canvas{display:block}small{color:var(--mut)}</style>
<div id=info><b>__TITLE__</b><br><small>__NOTE__drag to move · wheel to zoom · click a dot · dashed = guess</small><input id=q placeholder="find a file…"><div id=sel></div></div>
<canvas id=c></canvas><script>
const G=__DATA__;const c=document.getElementById('c'),x=c.getContext('2d');let W,H;function rs(){W=c.width=innerWidth;H=c.height=innerHeight}rs();onresize=rs;
const idx={};G.nodes.forEach((n,i)=>{idx[n.id]=i;n.x=Math.cos(i)*300*Math.random();n.y=Math.sin(i)*300*Math.random();n.vx=0;n.vy=0});
const groups=[...new Set(G.nodes.map(n=>n.group))];const col=g=>'hsl('+((groups.indexOf(g)*137)%360)+' 65% 60%)';
const E=G.edges.map(e=>[idx[e.from],idx[e.to],e.receipt]);const deg=new Array(G.nodes.length).fill(0);E.forEach(([a,b])=>{deg[a]++;deg[b]++});
let sc=1,ox=0,oy=0,cur=-1,hl=new Set();
function step(){const N=G.nodes;for(let i=0;i<N.length;i++){const a=N[i];for(let j=i+1;j<N.length;j++){const b=N[j];let dx=a.x-b.x,dy=a.y-b.y,d=dx*dx+dy*dy+.01;if(d>90000)continue;let f=900/d;a.vx+=dx*f;a.vy+=dy*f;b.vx-=dx*f;b.vy-=dy*f}}
E.forEach(([i,j])=>{const a=N[i],b=N[j];let dx=b.x-a.x,dy=b.y-a.y;a.vx+=dx*.004;a.vy+=dy*.004;b.vx-=dx*.004;b.vy-=dy*.004});
N.forEach(n=>{n.vx-=n.x*.0008;n.vy-=n.y*.0008;n.x+=n.vx*=.82;n.y+=n.vy*=.82})}
function draw(){x.clearRect(0,0,W,H);x.save();x.translate(W/2+ox,H/2+oy);x.scale(sc,sc);
E.forEach(([i,j,r])=>{const a=G.nodes[i],b=G.nodes[j];const on=i===cur||j===cur;x.strokeStyle=on?'#ffd27a':'#ffffff22';x.setLineDash(r==='guess'?[4,4]:[]);x.beginPath();x.moveTo(a.x,a.y);x.lineTo(b.x,b.y);x.stroke()});x.setLineDash([]);
G.nodes.forEach((n,i)=>{const r=3+Math.sqrt(deg[i])*1.6;x.fillStyle=n.kind==='doc'?'#cfd8e3':col(n.group);x.beginPath();n.kind==='doc'?x.rect(n.x-r,n.y-r,2*r,2*r):x.arc(n.x,n.y,r,0,7);x.fill();if(hl.has(i)||deg[i]>8||sc>1.6){x.fillStyle='#e8eef5';x.fillText(n.id.split('/').pop(),n.x+r+2,n.y+3)}});x.restore()}
let t=0;(function loop(){if(t++<400)step();draw();requestAnimationFrame(loop)})();
function at(px,py){const X=(px-W/2-ox)/sc,Y=(py-H/2-oy)/sc;let b=-1,bd=1e9;G.nodes.forEach((n,i)=>{const d=(n.x-X)**2+(n.y-Y)**2;if(d<bd){bd=d;b=i}});return bd<400/sc?b:-1}
function esc(s){return String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}
function select(i){cur=i;hl=new Set([i]);const n=G.nodes[i];const ins=[],outs=[];E.forEach(([a,b,r])=>{if(a===i){hl.add(b);outs.push(esc(G.nodes[b].id)+(r==='guess'?' (guess)':''))}if(b===i){hl.add(a);ins.push(esc(G.nodes[a].id)+(r==='guess'?' (guess)':''))}});
document.getElementById('sel').innerHTML='<p><b>'+esc(n.id)+'</b><br><small>'+n.kind+' · '+esc(n.group)+'</small></p><small>uses:</small><br>'+outs.slice(0,15).join('<br>')+'<br><small>used by:</small><br>'+ins.slice(0,15).join('<br>')}
let drag=null;c.onmousedown=e=>{drag=[e.clientX,e.clientY,ox,oy,false]};onmousemove=e=>{if(drag){ox=drag[2]+e.clientX-drag[0];oy=drag[3]+e.clientY-drag[1];drag[4]=true}};
onmouseup=e=>{if(drag&&!drag[4]){const i=at(e.clientX,e.clientY);if(i>=0)select(i)}drag=null};c.onwheel=e=>{e.preventDefault();sc*=e.deltaY<0?1.1:.9};
document.getElementById('q').oninput=e=>{const v=e.target.value.toLowerCase();if(!v){hl=new Set();cur=-1;return}const i=G.nodes.findIndex(n=>n.id.toLowerCase().includes(v));if(i>=0)select(i)};
</script>`;

// 그림은 가장 바쁜 파일 1,200개까지만(더 많으면 브라우저가 못 연다). 전체는 graph.json에 그대로.
function page(g, cap = 1200) {
  const { din, dout } = degree(g), score = id => (din.get(id) || 0) + (dout.get(id) || 0);
  const keep = new Set([...g.nodes].sort((a, b) => score(b.id) - score(a.id)).slice(0, cap).map(n => n.id));
  const data = { nodes: g.nodes.filter(n => keep.has(n.id)).map(n => ({ id: n.id, kind: n.kind, group: n.group })), edges: g.edges.filter(e => keep.has(e.from) && keep.has(e.to)).map(e => ({ from: e.from, to: e.to, receipt: e.receipt })) };
  const note = g.nodes.length > cap ? `showing the ${cap} busiest of ${g.nodes.length} files · ` : '';
  const safe = s => String(s).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  return PAGE.replace('__DATA__', () => JSON.stringify(data).replace(/</g, '\\u003c')).replace('__TITLE__', () => safe(g.root)).replace('__NOTE__', () => note);
}

// 쓰기는 한 길로: 출력 폴더가 진짜 폴더(링크·정션 아님)일 때만, 새 임시 파일을 다 쓴 뒤 이름을 바꿔 끼운다.
// 이미 있는 파일에 덮어쓰지 않으므로 링크(심볼릭·하드)를 타고 다른 파일을 바꾸는 일이 없다(교차 검토).
function safePut(out, files, { io = fs } = {}) {
  const dirOk = p => { try { const st = io.lstatSync(p); return !st.isSymbolicLink() && st.isDirectory(); } catch { return false; } };
  if (!dirOk(out)) return false;
  for (const [name, data] of files) {
    const tmp = path.join(out, `.${name}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`);
    try { io.writeFileSync(tmp, data, { flag: 'wx' }); io.renameSync(tmp, path.join(out, name)); }
    catch { try { io.unlinkSync(tmp); } catch { /* 없음 */ } return false; }
  }
  return true;
}
function write(g, out, { io = fs } = {}) {
  out = path.resolve(out);
  // 출력 길 위에 링크·정션이 하나라도 있으면 안 쓴다: 이미 있는 가장 가까운 윗폴더의 진짜 경로가 적힌 경로와 같아야 한다(교차 검토)
  let anc = out; while (true) { try { io.lstatSync(anc); break; } catch { const up = path.dirname(anc); if (up === anc) return false; anc = up; } }
  for (let p = anc; ; p = path.dirname(p)) { try { if (io.lstatSync(p).isSymbolicLink()) return false; } catch { return false; } if (path.dirname(p) === p) break; }
  try { if (io.lstatSync(out).isSymbolicLink()) return false; } catch { try { io.mkdirSync(out, { recursive: true }); } catch { return false; } }
  return safePut(out, [['graph.json', JSON.stringify(g)], ['REPORT.md', report(g)], ['map.html', page(g)]], { io });
}

// 한 줄에 선 하나 — 명령을 못 돌리는 식구도 파일 이름으로 찾아 읽을 수 있게("→ shared/guard.js"를 찾으면 그 파일에 기대는 곳들)
const links = g => [...g.edges].sort((x, y) => (x.to + x.from < y.to + y.from ? -1 : 1)).map(e => `${e.from}${e.line ? ':' + e.line : ''} → ${e.to}  (${e.why}, ${e.receipt})`).join('\n') + '\n';

// 한집이 일을 시작하기 전에 부른다: 코드가 어느 정도 있는 폴더면 <폴더>/.hanjip/map 에 지도를 새로 만든다.
// 너무 작거나(코드 8개 미만) 너무 큰(2만 개 초과) 폴더, 방금(5분 안) 만든 지도는 건너뛴다. 실패해도 일은 그대로 간다.
// 쓰는 자리는 작업 폴더 안의 진짜 폴더·파일만: .hanjip 이나 map 이 링크·정션이면, 이미 있는 출력 파일이 링크면 아무것도 쓰지 않는다(교차 검토).
function refresh(folder, { io = fs, now = Date.now, maxAgeMs = 5 * 60 * 1000, minCode = 8, maxFiles = 20000, skip = [] } = {}) {
  folder = real(folder, io); try { if (!io.statSync(folder).isDirectory()) return null; } catch { return null; }
  const hidden = path.join(folder, '.hanjip'), out = path.join(hidden, 'map'), stamp = path.join(out, 'REPORT.md');
  const isDir = p => { let st; try { st = io.lstatSync(p); } catch (e) { return e?.code === 'ENOENT' ? null : false; } return !st.isSymbolicLink() && st.isDirectory(); };
  if (isDir(hidden) === false || isDir(out) === false) return null;
  const ban = skipSet(skip, io), key = require('node:crypto').createHash('sha256').update(JSON.stringify(ban)).digest('hex').slice(0, 16);
  // 방금 만든 지도라도 금지 목록이 그때와 같을 때만 다시 쓴다(목록이 바뀌었으면 새로 만든다)
  // 세 파일이 모두 이 폴더 안의 보통 파일(링크 아님, 다른 이름으로 묶이지 않음)일 때만 "방금 만든 지도"로 친다.
  // graph.json은 맨 마지막에 쓰므로, 그 안의 금지 목록 표시가 지금과 같으면 나머지 둘도 같은 판이다.
  const plainFile = f => { try { const st = io.lstatSync(path.join(out, f)); return !st.isSymbolicLink() && st.isFile() && st.nlink === 1 ? st : null; } catch { return null; } };
  try {
    const sts = ['LINKS.txt', 'REPORT.md', 'graph.json'].map(plainFile);
    if (sts.every(Boolean) && now() - sts[2].mtimeMs < maxAgeMs && sts[0].mtimeMs <= sts[2].mtimeMs + 2000 && sts[1].mtimeMs <= sts[2].mtimeMs + 2000
      && JSON.parse(io.readFileSync(path.join(out, 'graph.json'), 'utf8')).skipKey === key) return { fresh: true, dir: out };
  } catch { /* 없거나 못 읽으면 새로 */ }
  let code = 0, all = 0;
  for (const p of walk(folder, io, ban)) { all++; if (all > maxFiles) return null; const ext = path.extname(p).toLowerCase(); if (CODE.has(ext) || HTML.has(ext)) code++; }
  if (code < minCode) return null;
  const g = build(folder, { io, skip });
  g.skipKey = key;
  try { io.mkdirSync(out, { recursive: true }); } catch { return null; }
  if (isDir(hidden) !== true || isDir(out) !== true) return null;
  const text = report(g).replace(/## Ask the map[\s\S]*$/, '## Read next\n\n`LINKS.txt` beside this file has one line per link, sorted by the file being leaned on. Search it for `→ <file>` to see what breaks if that file changes.\n');
  if (!safePut(out, [['LINKS.txt', links(g)], ['REPORT.md', text], ['graph.json', JSON.stringify(g)]], { io })) return null;   // graph.json이 마지막: 이게 있어야 유효
  return { fresh: false, dir: out, files: g.nodes.length, links: g.edges.length };
}

module.exports = { build, report, page, write, safePut, links, refresh, affected, route, callers, ask, cycles, definedIn, find, isTest, distinctive };
