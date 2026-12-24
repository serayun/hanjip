'use strict';
// 한 PC에 윈도 계정이 둘(12-22): 먼저 켜진 집이 화면·문 자리를 쓰고 있어도 새 집은 첫 번에 열린다. 두 집은 섞이지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { printUrl } = require('../pc/process.cjs');
const ROOT = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('until'); await sleep(200); } };
const free = n => new Promise((res, rej) => { const base = 21000 + Math.floor(Math.random() * 20000); let left = n; const all = []; for (let i = 0; i < n; i++) { const s = net.createServer(); all.push(s); s.on('error', rej); s.listen(base + i, '127.0.0.1', () => { if (!--left) Promise.all(all.map(x => new Promise(r => x.close(r)))).then(() => res(base)); }); } });
const freePort = async n => { for (;;) { try { return await free(n); } catch { /* 다시 */ } } };

function house(t, screen, door, fresh) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-two-')), local = path.join(h, 'HanjipData'), hall = path.join(local, 'hall');
  fs.mkdirSync(path.join(hall, 'data'), { recursive: true }); fs.mkdirSync(path.join(local, 'data'), { recursive: true });
  fs.writeFileSync(path.join(hall, 'members.json'), JSON.stringify({ members: [{ id: 'o-1', name: '나', role: 'owner', key: require('node:crypto').randomBytes(32).toString('hex') }] }));
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ owner: '나', workRoot: path.join(h, 'work'), port: screen, workers: {}, seratalk: { url: 'http://127.0.0.1:' + door, local: hall }, door: { enabled: true, port: door } }));
  if (fresh) fs.writeFileSync(path.join(local, 'data', 'door-fresh'), '');
  const env = { ...process.env, HOME: h, USERPROFILE: h, HANJIP_LOCAL: local };
  const child = spawn(process.execPath, [path.join(ROOT, 'app.js')], { cwd: ROOT, env, stdio: 'ignore', windowsHide: true });
  t.after(async () => { child.kill(); await sleep(400); fs.rmSync(h, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); });
  return { local, env, cfg: () => JSON.parse(fs.readFileSync(path.join(local, 'hanjip.json'), 'utf8')) };
}
const url = async h => { let line = ''; const code = await printUrl({ env: h.env, root: ROOT, out: s => { line = s; }, waitMs: 60000 }); assert.equal(code, 0, line); return Number(new URL(line).port); };
const health = async p => { try { return await (await fetch(`http://127.0.0.1:${p}/health`)).json(); } catch { return null; } };

test('계정 둘: 새 집은 화면과 문을 옆자리로 옮겨 첫 번에 열리고, 쓰던 집은 문을 절대 옮기지 않는다', { timeout: 280000 }, async t => {
  const S = await freePort(12), D = S + 6;
  const a = house(t, S, D, true); assert.equal(await url(a), S); await until(() => health(D));
  assert.ok(!fs.existsSync(path.join(a.local, 'data', 'door-fresh')), '한 번 열린 문은 표식이 없어진다');
  const b = house(t, S, D, true), got = await url(b);   // 켜지기 전부터 주소를 기다린다 = 창이 하는 일 그대로
  assert.equal(got, S + 1); await until(() => b.cfg().door.port === D + 1); const [ha, hb] = [await health(D), await until(() => health(D + 1))];
  assert.equal(hb.door, 'hanjip'); assert.notEqual(ha.home, hb.home); assert.equal(a.cfg().door.port, D);
  const c = house(t, S, D, false); assert.equal(await url(c), S + 2); await sleep(2500); assert.equal(c.cfg().door.port, D, '쓰던 집은 그대로'); assert.equal(await health(D + 2), null);
});
