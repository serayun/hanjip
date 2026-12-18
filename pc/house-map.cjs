#!/usr/bin/env node
// 집 지도 명령(개발·공부용): 폴더를 지도로 만들고 지도에 묻는다. 모델 호출 없음.
//   node pc/house-map.cjs build <폴더> [--out <폴더>]      지도 만들기 → REPORT.md · map.html · graph.json
//   node pc/house-map.cjs ask <낱말> | affected <파일·이름> | path <a> <b> | def <이름> | callers <이름> | outline <파일> | tests <파일·이름> | cycles   [--out <폴더>]   (callers 는 --root <지도를 만든 폴더>, 없으면 지금 폴더)
const fs = require('node:fs'), path = require('node:path');
const hm = require('../core/house-map');

const argv = process.argv.slice(2);
const flag = name => { const i = argv.indexOf('--' + name); if (i === -1) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const outArg = flag('out'), rootArg = flag('root');
const [cmd, a, b] = argv;
const die = m => { console.error(m); process.exit(1); };
const load = out => { try { return JSON.parse(fs.readFileSync(path.join(out, 'graph.json'), 'utf8')); } catch { die(`no map yet — run: house-map build <folder> --out ${out}`); } };

if (!cmd || cmd === 'help' || cmd === '--help') { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 4).map(l => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(0); }
if (cmd === 'build') {
  if (!a) die('build needs a folder');
  const out = outArg || path.join(a, 'house-map-out'), t = Date.now();
  const g = hm.build(a); if (!hm.write(g, out)) die(`could not write the map into ${out} (it must be a real folder, not a link)`);
  const sure = g.edges.filter(e => e.receipt === 'sure').length;
  console.log(`${g.nodes.length} files, ${g.edges.length} links (${sure} sure, ${g.edges.length - sure} guess), ${g.cycles.length} import loops, ${((Date.now() - t) / 1000).toFixed(1)}s → ${out}/REPORT.md, map.html, graph.json`);
  process.exit(0);
}
const g = load(outArg || 'house-map-out');
const where = n => g.nodes.find(x => x.id === n);
if (cmd === 'ask') {
  const r = hm.ask(g, a || '');
  console.log(`${r.hit.length} files mention '${a}':`); for (const n of r.hit.slice(0, 20)) console.log(`  ${n.id}  [${n.group}]`);
  if (r.near.length) { console.log('around them:'); for (const [k, v] of r.near) console.log(`  ${k} (${v})`); }
} else if (cmd === 'affected') {
  const r = hm.affected(g, a || ''); if (!r.hits.length) die(`nothing called '${a}' in the map`);
  console.log('changing: ' + r.hits.join(', '));
  r.layers.forEach((l, i) => console.log(`  step ${i + 1} (${l.length}): ` + l.slice(0, 20).join(', ') + (l.length > 20 ? ' …' : '')));
  if (!r.layers.length) console.log('  nothing else points at it');
} else if (cmd === 'path') {
  const chain = hm.route(g, a || '', b || ''); if (chain === null) die('one of those files is not in the map'); if (!chain.length) die('no connection found');
  for (const e of chain) console.log(`${e.from}${e.line ? ':' + e.line : ''} —${e.why} (${e.receipt})→ ${e.to}`);
} else if (cmd === 'def') {
  const d = hm.definedIn(g, a || ''); if (!d.length) die(`'${a}' is not defined in any mapped file`);
  for (const x of d) console.log(`${x.file}:${x.line}${x.exported ? '  (exported)' : ''}`);
} else if (cmd === 'callers') {
  // 읽을 폴더는 --root 로(없으면 지금 폴더). 지도 파일에 적힌 경로는 쓰지 않는다.
  const r = hm.callers(g, a || '', { root: path.resolve(rootArg || '.') });
  for (const x of r.defined) console.log(`defined  ${x.file}:${x.line}`);
  if (!r.calls.length) console.log('no call lines found');
  for (const x of r.calls.filter(c => !c.test)) console.log(`${x.receipt.padEnd(5)}  ${x.file}:${x.line}  ${x.text}`);
  const t = r.calls.filter(c => c.test); if (t.length) console.log(`tests (${t.length}): ` + [...new Set(t.map(c => c.file))].slice(0, 12).join(', '));
} else if (cmd === 'outline') {
  const id = hm.find(g, a || '')[0]; if (!id) die('that file is not in the map');
  const n = where(id); console.log(`${id} — ${n.lines} lines` + (n.exports?.length ? `, exports ${n.exports.join(', ')}` : ''));
  for (const [name, line] of n.defs || []) console.log(`  ${String(line).padStart(5)}  ${name}`);
} else if (cmd === 'tests') {
  const r = hm.affected(g, a || ''); if (!r.hits.length) die(`nothing called '${a}' in the map`);
  const t = r.layers.flat().filter(hm.isTest); console.log(t.length ? t.join('\n') : 'no test file leans on it');
} else if (cmd === 'cycles') {
  if (!g.cycles?.length) console.log('no import loops'); for (const c of g.cycles || []) console.log(`${c.length} files: ${c.join(' ↔ ')}`);
} else die('unknown command: ' + cmd);
