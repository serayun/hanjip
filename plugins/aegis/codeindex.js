'use strict';
// 한집 아이기스: 코드 색인(Node 기본 모듈만).
// 주석을 지운 줄에서 정의(함수·클래스)·불러오기(import/require)·입구(외부 입력이 들어오는 곳)·위험한 곳(명령 실행·파일 쓰기·HTML·SQL·바깥 요청)을 찾는다.
// 이것만으로는 결과를 내지 않는다 — AI 탐색(hunt)이 어디를 볼지 알려 주는 지도이자, 탐색 도구가 읽는 자료.
const fs = require('node:fs');
const path = require('node:path');
const { inside } = require('./snapshot');

const JS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.vue', '.svelte']);
const HASH = new Set(['.py', '.rb', '.sh', '.bash', '.yml', '.yaml', '.toml', '.ps1', '.gd', '.conf', '.ini', '.cfg']);
const C_LIKE = new Set([...JS, '.java', '.kt', '.cs', '.go', '.rs', '.php', '.c', '.h', '.cpp', '.hpp', '.swift', '.dart', '.css', '.gradle']);

// 주석만 지운다(문자열은 남김: 경로·SQL·주소가 문자열 안에 있다). 줄 수는 그대로.
function stripComments(text, ext) {
  const src = String(text), out = []; let i = 0, mode = null, quote = '';
  const cLike = C_LIKE.has(ext), hash = HASH.has(ext), html = ext === '.html' || ext === '.htm' || ext === '.md' || ext === '.xml';
  if (!cLike && !hash && !html) return src;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (mode === 'line') { if (c === '\n') { mode = null; out.push(c); } i++; continue; }
    if (mode === 'block') { if (c === '*' && n === '/') { mode = null; i += 2; continue; } out.push(c === '\n' ? '\n' : ' '); i++; continue; }
    if (mode === 'html') { if (src.startsWith('-->', i)) { mode = null; i += 3; continue; } out.push(c === '\n' ? '\n' : ' '); i++; continue; }
    if (mode === 'str') { out.push(c); if (c === '\\') { out.push(n ?? ''); i += 2; continue; } if (c === quote) mode = null; i++; continue; }
    if (html && src.startsWith('<!--', i)) { mode = 'html'; i += 4; continue; }
    if (cLike && c === '/' && n === '/') { mode = 'line'; i += 2; continue; }
    if (cLike && c === '/' && n === '*') { mode = 'block'; i += 2; continue; }
    if (hash && c === '#' && (i === 0 || /\s/.test(src[i - 1]))) { mode = 'line'; i++; continue; }
    if (c === '"' || c === "'" || (c === '`' && cLike)) { mode = 'str'; quote = c; out.push(c); i++; continue; }
    out.push(c); i++;
  }
  return out.join('');
}

const DEFS = [
  /\b(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g,
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g,
  /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*\{/gm,
  /\bclass\s+([A-Za-z_$][\w$]*)/g,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/gm,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/gm
];
const NOT_DEF = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with', 'else']);
const IMPORTS = [/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g, /\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g, /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  /^\s*from\s+([\w.]+)\s+import\b/gm, /^\s*import\s+([\w.]+)/gm];

// 입구(바깥 입력이 들어오는 곳)
const ENTRIES = [
  ['http-server', /\bcreateServer\s*\(|\bexpress\s*\(\s*\)|\bnew\s+Koa\b|\bfastify\s*\(|\bhttp\.server|\bHTTPServer\b/],
  ['http-route', /\b(?:app|router|server|api|route)\.(?:get|post|put|patch|delete|all|use|route)\s*\(\s*['"`]|@(?:app|router|bp|api)\.(?:route|get|post|put|patch|delete)\s*\(|\bcase\s+['"`]\/[^'"`]*['"`]\s*:|\bif\s*\(\s*(?:p|path|pathname|url)\s*===?\s*['"`]\//],
  ['websocket', /\bWebSocketServer\b|\bnew\s+WebSocket\b|\bon\(\s*['"]connection['"]/],
  ['ipc-message', /\bipcMain\.(?:on|handle)\b|addEventListener\(\s*['"]message['"]|\bonmessage\s*=|\bpostMessage\(/],
  ['cli-args', /\bprocess\.argv\b|\bsys\.argv\b|\bargparse\b/],
  ['env', /\bprocess\.env\b|\bos\.environ\b|\bgetenv\(/],
  ['file-input', /\breadFileSync?\(|\bopen\([^)]*['"]r/],
  ['model-output', /\bchoices\b|\btool_calls\b|\bcompletion\b|\bmessages\.create\b/]
];
// 위험한 곳
const SINKS = [
  ['exec', /\b(?:exec|execSync|spawn|spawnSync|execFile|execFileSync|fork)\s*\(|\bsubprocess\.|\bos\.system\(|\bRuntime\.getRuntime\(\)\.exec|\bProcess\.Start\(/],
  ['eval', /\beval\s*\(|\bnew\s+Function\s*\(|\bvm\.run|\bexec\s*\(\s*compile\(/],
  ['fs-write', /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|rmSync|rm|unlink|unlinkSync|rename|renameSync|copyFile|copyFileSync|chmod|chmodSync)\s*\(/],
  ['fs-path', /\bpath\.(?:join|resolve)\s*\([^)]*(?:req\.|params|query|body|args|input|name)\b/],
  ['html', /\.innerHTML\s*[+]?=|\.outerHTML\s*=|insertAdjacentHTML|document\.write\(|dangerouslySetInnerHTML|v-html|\bhref\s*=\s*\$\{|\|\s*safe\b/],
  ['sql', /\b(?:query|exec|execute|prepare|run|all|raw)\s*\(\s*`[^`]*\$\{|\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^;'"`]*['"`]\s*\+\s*[A-Za-z_]/i],
  ['net-out', /\bfetch\s*\(|\bhttps?\.request\s*\(|\baxios\b|\brequests\.(?:get|post|put)\(|\burllib\b|\bHttpClient\b/],
  ['git', /['"]push['"]|\bgit\s+push\b|['"]clone['"]|\bgit\s+clone\b/],
  ['weak-crypto', /createHash\(\s*['"](?:md5|sha1)['"]|\bMath\.random\(\)|hashlib\.(?:md5|sha1)\(/],
  ['deserialize', /\bpickle\.loads?\(|\byaml\.load\((?![^)]*SafeLoader)|\bunserialize\(|\bBinaryFormatter\b/],
  ['secret-compare', /\b(?:token|secret|password|key|sig|signature|hmac)\w*\s*[!=]==?\s*\w/i],
  ['redirect', /\bres\.redirect\(|\bLocation['"]?\s*[:,]|window\.location\s*=/]
];

function buildIndex(snap, { io = fs } = {}) {
  const files = new Map();
  for (const f of snap.files) {
    const abs = inside(snap.root, f.path); if (!abs) continue;
    const ext = path.extname(f.path).toLowerCase();
    const raw = io.readFileSync(abs, 'utf8');
    const code = stripComments(raw, ext);
    files.set(f.path, { path: f.path, ext, raw: raw.split(/\r?\n/), code: code.split(/\r?\n/) });
  }
  const defs = [], imports = [], entries = [], sinks = [];
  for (const f of files.values()) {
    const text = f.code.join('\n');
    const starts = [0]; for (let k = 0; k < text.length; k++) if (text.charCodeAt(k) === 10) starts.push(k + 1);
    const lineAt = idx => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; } return lo + 1; };
    for (const re of DEFS) { re.lastIndex = 0; let m; while ((m = re.exec(text))) { if (!NOT_DEF.has(m[1])) defs.push({ name: m[1], file: f.path, line: lineAt(m.index + m[0].indexOf(m[1])) }); if (m[0] === '') re.lastIndex++; } }
    for (const re of IMPORTS) { re.lastIndex = 0; let m; while ((m = re.exec(text))) imports.push({ from: f.path, to: m[1], line: lineAt(m.index) }); }
    f.code.forEach((l, i) => {
      if (!l.trim()) return;
      for (const [kind, re] of ENTRIES) if (re.test(l)) entries.push({ kind, file: f.path, line: i + 1 });
      for (const [kind, re] of SINKS) if (re.test(l)) sinks.push({ kind, file: f.path, line: i + 1 });
    });
  }
  // 상대 경로 import를 실제 파일로
  const resolveImport = (from, to) => {
    if (!to.startsWith('.')) return null;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), to));
    for (const c of [base, base + '.js', base + '.ts', base + '.mjs', base + '.cjs', base + '.jsx', base + '.tsx', base + '/index.js', base + '/index.ts']) if (files.has(c)) return c;
    return null;
  };
  for (const im of imports) im.file = resolveImport(im.from, im.to);
  return { files, defs, imports, entries, sinks };
}

// 한눈 지도(탐색 AI에게 처음 주는 것) — 개수 상한
function overview(ix, { max = 160 } = {}) {
  const count = (arr, key) => arr.reduce((m, x) => (m[x[key]] = (m[x[key]] || 0) + 1, m), {});
  const sample = (arr) => arr.slice(0, max).map(x => `${x.kind} ${x.file}:${x.line}`);
  return {
    files: ix.files.size, defs: ix.defs.length,
    entryKinds: count(ix.entries, 'kind'), sinkKinds: count(ix.sinks, 'kind'),
    entries: sample(ix.entries), sinks: sample(ix.sinks),
    localImports: ix.imports.filter(x => x.file).slice(0, max).map(x => `${x.from} -> ${x.file}`)
  };
}

module.exports = { buildIndex, overview, stripComments, ENTRIES, SINKS };
