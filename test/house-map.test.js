'use strict';
const test = require('node:test'), assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const hm = require('../core/house-map');

function folder(t, files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-map-')));
  for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), body); }
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}
// 윈도 CI는 권한이 없으면 심볼릭 링크를 못 만든다 — 그럴 땐 그 확인만 건너뜀
const link = (target, at, kind) => { try { fs.symlinkSync(target, at, kind); return true; } catch (e) { if (e.code === 'EPERM' || e.code === 'EACCES') return false; throw e; } };
const has = (g, from, to, receipt) => g.edges.some(e => e.from === from && e.to === to && (!receipt || e.receipt === receipt));

test('확실한 선: require·import·다시 내보내기·글 속 링크와 경로, 줄 번호까지', t => {
  const g = hm.build(folder(t, {
    'app.js': "const fs = require('node:fs');\nconst { makeGuard, other } = require('./shared/guard');\nconst lazy = () => require('./core/late.js');\nmakeGuard();\n",
    'shared/guard.js': "function makeGuard() { return 1; }\nconst other = 2;\nmodule.exports = { makeGuard, other };\n",
    'core/late.js': "exports.lateThing = () => 1;\n",
    'web/view.ts': "import { helperOne } from './util.js';\nexport * from './util';\nexport function drawView() { return helperOne(); }\n",
    'web/util.ts': "export const helperOne = () => 1;\n",
    'docs/guide.md': "# Guide\n\nSee [guard](../shared/guard.js) and `core/late.js`.\n",
    'node_modules/x/index.js': "module.exports = 1;\n",
  }));
  assert.ok(has(g, 'app.js', 'shared/guard.js', 'sure'));
  assert.equal(g.edges.find(e => e.from === 'app.js' && e.to === 'shared/guard.js').line, 2);
  assert.match(g.edges.find(e => e.from === 'app.js' && e.to === 'shared/guard.js').why, /makeGuard/);
  assert.ok(has(g, 'app.js', 'core/late.js', 'sure'), '함수 안에서 부르는 require도');
  assert.ok(has(g, 'web/view.ts', 'web/util.ts', 'sure'), "TS의 './util.js'는 util.ts");
  assert.ok(has(g, 'docs/guide.md', 'shared/guard.js', 'sure') && has(g, 'docs/guide.md', 'core/late.js', 'sure'));
  assert.equal(g.nodes.some(n => n.id.startsWith('node_modules/')), false);
  assert.deepEqual(hm.definedIn(g, 'makeGuard'), [{ file: 'shared/guard.js', line: 1, exported: true }]);
});

test('추측: import 없이 받은 이름(주입·동적 로딩)만. 밖에서 들여온 이름·스스로 정한 이름·흔한 이름·값으로만 스친 이름은 아님', t => {
  const g = hm.build(folder(t, {
    'plugins/xapi.js': "function createXApi() {}\nconst LIMIT_SIZE = 3;\nmodule.exports = { createXApi, LIMIT_SIZE };\n",
    'app.js': "const load = n => { try { return require('./plugins/' + n); } catch { return {}; } };\nconst { createXApi = null } = load('xapi');\nif (createXApi) createXApi();\n",
    'engine.js': "function makeEngine({ secretKind = () => null } = {}) { return secretKind('x'); }\nmodule.exports = { makeEngine };\n",
    'guard.js': "const secretKind = t => null;\nmodule.exports = { secretKind };\n",
    'own.js': "const createXApi = () => 1;\ncreateXApi();\n",
    'ext.js': "const { createXApi } = require('some-package');\ncreateXApi();\n",
    'value.js': "const size = LIMIT_SIZE || 1;\n",
    'spec.test.js': "describe('x', () => { beforeEach(() => {}); });\n",
    'helpers.js': "const describe = () => {}; const beforeEach = () => {};\nmodule.exports = { describe, beforeEach };\n",
  }));
  assert.ok(has(g, 'app.js', 'plugins/xapi.js', 'guess'), '동적 로딩으로 받은 이름');
  assert.ok(has(g, 'engine.js', 'guard.js', 'guess'), '주입으로 받은 이름');
  for (const f of ['own.js', 'ext.js', 'value.js']) assert.equal(has(g, f, 'plugins/xapi.js'), false, f);
  assert.equal(has(g, 'spec.test.js', 'helpers.js'), false, '시험 전역 이름은 근거가 못 됨');
});

test('HTML 안 스크립트는 줄 번호 그대로, 물린 import를 찾고, 바꾸면 깨질 곳을 단계로', t => {
  const dir = folder(t, {
    'ui/index.html': "<html>\n<body>\n<script>\nfunction drawBoard() { return 1; }\n</script>\n<script src=\"x.js\"></script>\n</body>\n",
    'a.js': "const b = require('./b');\nmodule.exports = { aThing: 1 };\n",
    'b.js': "const c = require('./c');\n",
    'c.js': "const a = require('./a');\nconst { leafWork } = require('./leaf');\nleafWork();\n",
    'leaf.js': "function leafWork() {}\nmodule.exports = { leafWork };\n",
    'test/c.test.js': "const c = require('../c');\n",
    'pkg/mod.py': "from .util import helper_fn\n\ndef run_mod():\n    return helper_fn()\n",
    'pkg/util.py': "def helper_fn():\n    return 1\n",
  });
  const g = hm.build(dir);
  assert.deepEqual(g.nodes.find(n => n.id === 'ui/index.html').defs, [['drawBoard', 4]]);
  assert.deepEqual(g.cycles, [['a.js', 'b.js', 'c.js']]);
  assert.ok(has(g, 'pkg/mod.py', 'pkg/util.py', 'sure'));
  const r = hm.affected(g, 'leafWork');
  assert.deepEqual(r.hits, ['leaf.js']); assert.deepEqual(r.layers[0], ['c.js']); assert.ok(r.layers.flat().includes('test/c.test.js'));
  const c = hm.callers(g, 'leafWork', { root: dir });
  assert.deepEqual(hm.callers(g, 'leafWork').calls, [], '읽을 폴더를 안 주면 아무것도 안 읽음');
  assert.deepEqual(c.defined, [{ file: 'leaf.js', line: 1, exported: true }]);
  assert.deepEqual(c.calls.map(x => [x.file, x.line, x.receipt]), [['c.js', 3, 'sure']]);
  assert.deepEqual(hm.route(g, 'a.js', 'leaf.js').map(e => e.to).pop(), 'leaf.js');
  // 쓰기: 지도 세 파일, 그림은 꼬리표가 닫히지 않게
  const out = path.join(dir, 'out'); hm.write(g, out);
  for (const f of ['graph.json', 'REPORT.md', 'map.html']) assert.ok(fs.statSync(path.join(out, f)).size > 0, f);
  assert.match(fs.readFileSync(path.join(out, 'REPORT.md'), 'utf8'), /Import loops/);
  assert.equal(/<\/script>[\s\S]*<\/script>/.test(fs.readFileSync(path.join(out, 'map.html'), 'utf8')), false, '자료 안의 글이 스크립트를 닫지 못함');
});

test('큰 폴더: 그림은 바쁜 파일까지만 담고 전체는 graph.json에', t => {
  const files = { 'hub.js': 'module.exports = { hubThing: 1 };\n' };
  for (let i = 0; i < 40; i++) files[`m/f${i}.js`] = "require('../hub');\n";
  const g = hm.build(folder(t, files));
  const html = hm.page(g, 10);
  assert.match(html, /showing the 10 busiest of 41 files/);
  assert.equal(g.nodes.length, 41);
});

test('한집이 일 전에 부르는 새로 만들기: 코드가 있는 폴더만, 방금 만든 건 건너뜀, 선은 한 줄에 하나', t => {
  const files = { 'README.md': '# x\n' };
  assert.equal(hm.refresh(folder(t, files)), null, '코드가 거의 없으면 안 만듦');
  for (let i = 0; i < 9; i++) files[`src/f${i}.js`] = i ? "const { baseThing } = require('./f0');\n" : 'module.exports = { baseThing: 1 };\n';
  const dir = folder(t, files);
  const r = hm.refresh(dir);
  assert.equal(r.fresh, false); assert.equal(r.files, 10);
  const links = fs.readFileSync(path.join(dir, '.hanjip', 'map', 'LINKS.txt'), 'utf8');
  assert.match(links, /^src\/f3\.js:1 → src\/f0\.js {2}\(imports baseThing, sure\)$/m);
  assert.match(fs.readFileSync(path.join(dir, '.hanjip', 'map', 'REPORT.md'), 'utf8'), /LINKS\.txt/);
  assert.equal(hm.refresh(dir).fresh, true, '5분 안에는 다시 안 만듦');
  assert.equal(hm.build(dir).nodes.some(n => n.id.startsWith('.hanjip/')), false, '지도 폴더는 지도에 안 들어감');
});

test('큰 TS 저장소의 길: 꾸러미별 tsconfig paths("@/*"), 꾸러미 이름과 exports 지도, 다시 내보내는 파일을 건너 진짜 주인까지', t => {
  const g = hm.build(folder(t, {
    'apps/mobile/tsconfig.json': '{\n  // 주석\n  "compilerOptions": { "paths": { "@/*": ["./src/*"], } },\n}\n',
    'apps/mobile/src/screen.tsx': 'import { useThing } from "@/lib/use-thing";\nimport { sourceText } from "@our/i18n/source";\nimport { deepValue } from "@our/i18n";\n',
    'apps/mobile/src/lib/use-thing.ts': 'export const useThing = () => 1;\n',
    'packages/i18n/package.json': '{ "name": "@our/i18n", "exports": { ".": "./src/index.ts", "./source": "./src/source-text.ts" } }',
    'packages/i18n/src/index.ts': 'export * from "./deep";\n',
    'packages/i18n/src/deep.ts': 'export const deepValue = 1;\n',
    'packages/i18n/src/source-text.ts': 'export const sourceText = 1;\n',
  }));
  assert.ok(has(g, 'apps/mobile/src/screen.tsx', 'apps/mobile/src/lib/use-thing.ts', 'sure'), '@/ 길');
  assert.ok(has(g, 'apps/mobile/src/screen.tsx', 'packages/i18n/src/source-text.ts', 'sure'), 'exports 지도');
  assert.ok(has(g, 'apps/mobile/src/screen.tsx', 'packages/i18n/src/index.ts', 'sure'));
  assert.ok(has(g, 'apps/mobile/src/screen.tsx', 'packages/i18n/src/deep.ts', 'sure'), '다시 내보내기를 건너 주인까지');
});

test('안전(교차 검토): 지도에 글 원문이 안 남고, 금지 폴더는 안 읽고, 링크로 폴더 밖에 쓰지 않고, 지도에 적힌 바깥 경로는 안 읽음', t => {
  const files = { 'docs/plan.md': '# 비밀 계획 제목 금고번호칠칠\n\n## 둘째 제목\n\nSee `src/f0.js`.\n', 'pkg/m.py': 'from .u import one_fn, two_fn  # 뒤에 붙은 말 금고번호칠칠\n', 'pkg/u.py': 'def one_fn():\n    pass\n', 'secret/deep.js': 'module.exports = { hiddenThing: 1 };\n' };
  for (let i = 0; i < 9; i++) files[`src/f${i}.js`] = i ? "const { baseThing } = require('./f0');\n" : 'module.exports = { baseThing: 1 };\n';
  const dir = folder(t, files);
  const r = hm.refresh(dir, { skip: [path.join(dir, 'secret')] });
  assert.equal(r.fresh, false);
  const all = ['graph.json', 'LINKS.txt', 'REPORT.md'].map(f => fs.readFileSync(path.join(dir, '.hanjip', 'map', f), 'utf8')).join('\n');
  assert.equal(all.includes('금고번호칠칠'), false, '제목·주석 원문 없음');
  assert.equal(all.includes('둘째 제목'), false);
  assert.match(all, /pkg\/m\.py:1 → pkg\/u\.py {2}\(imports one_fn, two_fn, sure\)/);
  assert.equal(all.includes('secret/deep.js') || all.includes('hiddenThing'), false, '금지 폴더 안은 안 읽음');
  assert.equal(all.includes(dir), false, 'PC 경로 없음');
  // 출력 폴더가 링크면 쓰지 않는다
  const d2 = folder(t, files), outside = folder(t, { 'keep.txt': 'x' });
  fs.mkdirSync(path.join(d2, '.hanjip'));
  if (link(outside, path.join(d2, '.hanjip', 'map'), 'junction')) { assert.equal(hm.refresh(d2), null); assert.deepEqual(fs.readdirSync(outside), ['keep.txt']); }
  // 이미 있는 출력 파일이 링크면 쓰지 않는다
  const d3 = folder(t, files), victim = path.join(outside, 'keep.txt');
  fs.mkdirSync(path.join(d3, '.hanjip', 'map'), { recursive: true }); link(victim, path.join(d3, '.hanjip', 'map', 'LINKS.txt'), 'file');
  fs.linkSync(victim, path.join(d3, '.hanjip', 'map', 'REPORT.md'));   // 하드 링크도
  assert.equal(hm.refresh(d3).fresh, false);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'x', '링크를 타고 바깥 파일을 바꾸지 않음(새 파일로 갈아 끼움)');
  assert.equal(fs.lstatSync(path.join(d3, '.hanjip', 'map', 'LINKS.txt')).isSymbolicLink(), false);
  assert.equal(fs.statSync(victim).nlink, 1, '하드 링크는 끊기고 원본은 그대로');
  // 개발용 build의 쓰기도 같은 길: 출력 폴더가 링크면 안 씀
  const ln = path.join(d3, 'outlink');
  if (link(outside, ln, 'junction')) { assert.equal(hm.write(hm.build(d3), ln), false); assert.deepEqual(fs.readdirSync(outside), ['keep.txt']); }
  // 지도 파일이 바깥을 가리켜도 callers는 그 폴더 안의 진짜 파일만 읽는다
  const g = hm.build(dir); g.nodes.push({ id: '../' + path.basename(outside) + '/keep.txt', kind: 'code', defs: [], exports: [] });
  fs.writeFileSync(victim, 'baseThing(1)\n');
  assert.equal(hm.callers(g, 'baseThing', { root: dir }).calls.some(c => c.file.includes('keep.txt')), false);
  assert.deepEqual(hm.callers(g, 'x); process.exit(', { root: dir }).calls, [], '이름이 아닌 글은 안 받음');
});

test('안전 2(교차 검토): import 이름만 남김(주석·같은 줄의 다른 문장 아님), 금지 목록이 바뀌면 5분 안이어도 새로 만듦', t => {
  const files = { 'pkg/m.py': 'from .u import one_fn, two_fn as tf; print("금고번호 secretWord")\n', 'pkg/u.py': 'def one_fn():\n    pass\n', 'vault/k.js': 'module.exports = { vaultThing: 1 };\n' };
  for (let i = 0; i < 9; i++) files[`src/f${i}.js`] = i ? "const { baseThing /* hushWord */, // lineWord\n  other } = require('./f0');\n" : 'module.exports = { baseThing: 1, other: 2 };\n';
  const dir = folder(t, files), read = () => ['graph.json', 'LINKS.txt'].map(f => fs.readFileSync(path.join(dir, '.hanjip', 'map', f), 'utf8')).join('\n');
  assert.equal(hm.refresh(dir).fresh, false);
  let all = read();
  for (const w of ['hushWord', 'lineWord', 'secretWord', 'print']) assert.equal(all.includes(w), false, w);
  assert.match(all, /\(imports baseThing, other, sure\)/); assert.match(all, /\(imports one_fn, two_fn, sure\)/);
  assert.ok(all.includes('vault/k.js'));
  assert.equal(hm.refresh(dir).fresh, true);
  const r = hm.refresh(dir, { skip: [path.join(dir, 'vault')] });
  assert.equal(r.fresh, false, '금지 목록이 달라졌으면 방금 만든 지도도 다시'); all = read();
  assert.equal(all.includes('vault/k.js'), false);
  assert.equal(hm.refresh(dir, { skip: [path.join(dir, 'vault')] }).fresh, true);
});

test('안전 3(교차 검토): 세 파일이 다 온전할 때만 방금 만든 지도로 치고, 출력 길 위에 링크가 있으면 개발용 쓰기도 안 함', t => {
  const files = {}; for (let i = 0; i < 9; i++) files[`src/f${i}.js`] = i ? "const { baseThing } = require('./f0');\n" : 'module.exports = { baseThing: 1 };\n';
  const dir = folder(t, files), map = path.join(dir, '.hanjip', 'map'), outside = folder(t, { 'keep.txt': '바깥 글' });
  assert.equal(hm.refresh(dir).fresh, false); assert.equal(hm.refresh(dir).fresh, true);
  fs.rmSync(path.join(map, 'LINKS.txt'));
  assert.equal(hm.refresh(dir).fresh, false, 'LINKS.txt가 없으면 새로');
  fs.rmSync(path.join(map, 'REPORT.md')); fs.linkSync(path.join(outside, 'keep.txt'), path.join(map, 'REPORT.md'));
  assert.equal(hm.refresh(dir).fresh, false, '보고서가 바깥 파일과 묶여 있으면 새로');
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), '바깥 글');
  assert.match(fs.readFileSync(path.join(map, 'REPORT.md'), 'utf8'), /House map/);
  const g = hm.build(dir);
  if (link(outside, path.join(dir, 'jump'), 'junction')) { assert.equal(hm.write(g, path.join(dir, 'jump', 'deep', 'out')), false); assert.deepEqual(fs.readdirSync(outside), ['keep.txt']); }
  assert.equal(hm.write(g, path.join(dir, 'plain', 'out')), true);
});
