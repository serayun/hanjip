'use strict';
// 한집 설치 점검(1.0) — 사람 대신 설치하는 AI가 "지금 어디까지 됐는지"를 글자가 아니라 값으로 읽게 한다.
//   node pc/doctor.cjs                 → 점검 결과(JSON 한 덩어리). ok 가 true 면 다음 단계로.
//   node pc/doctor.cjs first --owner <이름> --member <claude-code|codex|gemini-cli> [--name <멤버 이름>]
//                                      → 첫 멤버를 더한다(멤버가 하나도 없을 때만). 한집이 켜져 있으면 스스로 다시 켜진다.
// 비밀(열쇠·입장권·멤버 키)은 읽지도 찍지도 않는다. 이 PC 밖으로 아무것도 보내지 않는다(127.0.0.1만 물어봄).
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { localDir } = require('../core/localdir');
const ROOT = path.resolve(__dirname, '..');
const KINDS = ['claude-code', 'codex', 'gemini-cli'];
const DEFAULT_NAME = { 'claude-code': 'Claude', codex: 'ChatGPT', 'gemini-cli': 'Gemini' };
const INSTALL = { 'claude-code': 'Windows PowerShell: irm https://claude.ai/install.ps1 | iex   ·   macOS/Linux: curl -fsSL https://claude.ai/install.sh | bash', codex: 'npm install -g @openai/codex', 'gemini-cli': 'npm install -g @google/gemini-cli' };

const ask = (port, p, ms = 1500) => new Promise(resolve => {
  const req = http.get({ host: '127.0.0.1', port, path: p, headers: { host: `127.0.0.1:${port}` }, timeout: ms }, res => {
    let b = ''; res.on('data', c => { if (b.length < 4096) b += c; }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } });
  });
  req.on('error', () => resolve(null)); req.on('timeout', () => { req.destroy(); resolve(null); });
});

async function check({ root = ROOT, env = process.env, io = fs, findCli = kind => require('../core/workers/cli-agent').findCli(kind), get = ask, nodeVersion = process.versions.node, platform = process.platform } = {}) {
  const local = localDir(root, { env });
  const major = Number(String(nodeVersion).split('.')[0]);
  let version = ''; try { version = JSON.parse(io.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch { version = ''; }
  let cfg = null; try { cfg = JSON.parse(io.readFileSync(path.join(local, 'hanjip.json'), 'utf8').replace(/^﻿/, '')); } catch { cfg = null; }
  const port = Number(cfg?.port) || 8740;
  const doorPort = (() => { try { return Number(new URL(cfg?.seratalk?.url || 'http://127.0.0.1:8730').port) || 8730; } catch { return 8730; } })();
  const seen = await get(port, '/api/window-seen');
  const door = await get(doorPort, '/health');
  const programs = {};
  for (const k of KINDS) { let exe = ''; try { exe = findCli(k) || ''; } catch { exe = ''; } programs[k] = { found: !!exe, install: INSTALL[k] }; }
  const members = Object.entries(cfg?.workers || {}).map(([name, w]) => ({ name, kind: w?.kind || '' }));
  const running = !!seen && typeof seen.seen === 'boolean';
  // 설정 파일이 아니라 '지금 켜진 한집'이 아는 멤버 수로 판단한다(교차 검토 P1: 설정만 바뀌고 켜진 한집은 그대로일 수 있음)
  const live = running && Number.isSafeInteger(seen.members) ? seen.members : null;
  // 멤버 수를 못 받으면(예전 판이 켜져 있음) 확인된 게 아니다 → 다시 켜라고 한다
  const needsRestart = running && (live === null || live !== members.length);
  const steps = {
    node: major >= 22,                       // Node.js 22 이상
    files: !!version,                        // 한집 파일이 이 폴더에 있음
    started: running,                        // 한집이 켜져 있음(창이 열렸는지는 windowOpen)
    member: members.length > 0 && running && !needsRestart && live > 0,   // 켜진 한집에 멤버가 한 명 이상
  };
  const next = !steps.node ? 'Install Node.js 22 or newer, then run this again.'
    : !steps.files ? 'Hanjip files are missing here. Download them again.'
    : !steps.started ? 'Start Hanjip: node pc/process.cjs start   (then open its window: node pc/process.cjs window)'
    : needsRestart ? 'Hanjip is running with old settings. Restart it: node pc/process.cjs stop   then: node pc/process.cjs start   then run this again.'
    : !steps.member ? 'Add the first member: node pc/doctor.cjs first --owner <the person\'s name> --member <claude-code|codex|gemini-cli>'
    : 'Done. Ask the person to say hello in the family room: type "@' + members[0].name + ' hello" in the Hanjip window.';
  return { ok: Object.values(steps).every(Boolean), version, platform, node: nodeVersion, steps, next,
    port, running, needsRestart, liveMembers: live, windowOpen: !!seen?.seen, door: !!door?.ok, owner: typeof cfg?.owner === 'string' ? cfg.owner : '', members, programs,
    dataFolder: path.basename(local) };   // 폴더 이름만(전체 경로는 안 찍음)
}

async function first(argv, { root = ROOT, env = process.env, io = fs, createSettings = o => require('../settings').createSettings(o), get = ask,
  processTool = a => require('./process.cjs').main(a, { env, out: () => {}, root, posix: process.platform !== 'win32' }), sleep = ms => new Promise(r => setTimeout(r, ms)), waitMs = 20000 } = {}) {
  const arg = k => { const i = argv.indexOf('--' + k); return i >= 0 ? String(argv[i + 1] || '') : ''; };
  const kind = arg('member'), owner = arg('owner'), name = arg('name') || DEFAULT_NAME[kind] || '';
  if (!KINDS.includes(kind)) return { ok: false, error: 'MEMBER_KIND', hint: '--member must be one of: ' + KINDS.join(', ') };
  const local = localDir(root, { env });
  let cfg; try { cfg = JSON.parse(io.readFileSync(path.join(local, 'hanjip.json'), 'utf8').replace(/^﻿/, '')); } catch { return { ok: false, error: 'NOT_STARTED_YET', hint: 'Start Hanjip once first so it can create its settings, then run this again.' }; }
  if (Object.keys(cfg.workers || {}).length) return { ok: false, error: 'ALREADY_HAS_MEMBERS', hint: 'This command only adds the very first member. Add more members in the Hanjip window.' };
  try {
    createSettings({ local, root, io, env }).addMember({ name, kind, ...(owner ? { owner } : {}) });
    // 설정을 바꿨으니 켜져 있던 한집을 다시 켠다(설정은 켤 때 읽음) → 새 한집이 멤버를 알고 있는지 실제로 물어본다
    const port = Number(cfg.port) || 8740;
    // 그 자리(포트)에 있는 게 정말 한집일 때만 끈다 — 다른 프로그램의 JSON 답(오류 등)을 한집으로 착각하면 엉뚱한 프로그램을 끄게 된다(교차 검토 P1)
    const isHanjip = r => !!r && typeof r.seen === 'boolean';
    const wasRunning = isHanjip(await get(port, '/api/window-seen'));
    if (!wasRunning) return { ok: true, member: name, kind, owner: owner || cfg.owner || '', restarted: false, hint: 'Saved. Hanjip is not running: start it (node pc/process.cjs start), then run: node pc/doctor.cjs' };
    if (await processTool(['stop'])) return { ok: false, error: 'STOP_FAILED', member: name, hint: 'The member was saved, but the running Hanjip could not be stopped, so it still runs with old settings. Ask the person to close Hanjip (Hanjip-Stop.bat, or end Node.js in Task Manager), then run: node pc/process.cjs start   and: node pc/doctor.cjs' };
    for (const end = Date.now() + 8000; Date.now() < end && isHanjip(await get(port, '/api/window-seen', 600));) await sleep(300);
    await processTool(['start']);
    let live = null;
    for (const end = Date.now() + waitMs; Date.now() < end;) { const r = await get(port, '/api/window-seen', 800); if (isHanjip(r) && Number.isSafeInteger(r.members)) { live = r.members; if (live > 0) break; } await sleep(400); }
    if (!(live > 0)) return { ok: false, error: 'RESTART_NOT_CONFIRMED', member: name, hint: 'The member was saved, but the restarted Hanjip did not confirm it. Run: node pc/process.cjs stop   then: node pc/process.cjs start   then: node pc/doctor.cjs' };
    return { ok: true, member: name, kind, owner: owner || cfg.owner || '', restarted: true, liveMembers: live, hint: 'Hanjip was restarted and now knows the member. Open its window: node pc/process.cjs window   then run: node pc/doctor.cjs' };
  } catch (e) {
    const code = String(e?.code || 'ERROR');
    const hint = code === 'MEMBER_NO_CLI' ? `The program for ${kind} was not found on this PC. Install it (${INSTALL[kind]}), make sure the person has signed in to it, then run this again.`
      : code === 'MEMBER_NAME' ? 'Names can use letters, numbers, _ and -, up to 20 characters, no spaces.'
      : code === 'MEMBER_EXISTS' ? 'That name is already taken (it may be the same as the owner name). Pick a different --name.' : 'See the code above.';
    return { ok: false, error: code, hint };
  }
}

async function main(argv = process.argv.slice(2), opts = {}) {
  const out = opts.out || (s => console.log(s));
  const r = argv[0] === 'first' ? await first(argv.slice(1), opts) : await check(opts);
  out(JSON.stringify(r, null, 2));
  return r.ok ? 0 : 1;
}

if (require.main === module) main().then(c => { process.exitCode = c; });
module.exports = { main, check, first, KINDS, DEFAULT_NAME };
