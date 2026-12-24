'use strict';
// 한집 버전·업데이트. 한집 폴더가 Git 복제본이면 "확인"(fetch 후 비교)과 "받기"(fast-forward만)를 한다.
// 복제본이 아니면(지금처럼 디아가 파일을 넣는 방식) 버전만 보여 준다 — 억지로 아무것도 바꾸지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

// ZIP으로 받은 공개판(Git 없음)도 버튼 하나로(점검): 공개 저장소의 package.json 버전을 보고,
// 새 버전이면 그 버전 Release ZIP을 받아 지문 셋(serayun.com 목록·GitHub·실제 파일)이 같을 때만 풀고 덮어쓴다(.local·.git·HanjipData·데이터 폴더는 안 건드림).
const PUBLIC_REPO = 'serayun/hanjip';
const MANIFEST = 'https://serayun.com/hanjip/releases.json'; // 두 번째 출처(Cloudflare) — 버전마다 SHA-256·크기
const newer = (a, b) => { const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); } return false; };
const SKIP = new Set(['.local', '.git', 'node_modules', 'HanjipData']);

function createUpdater({ root, keep = '', io = fs, run = execFileSync, git = 'git', env = process.env, fetchFn = globalThis.fetch, tmp = require('node:os').tmpdir(), platform = process.platform, channel = () => 'stable' } = {}) {
  const version = () => { try { return JSON.parse(io.readFileSync(path.join(root, 'package.json'), 'utf8')).version || '0'; } catch { return '0'; } };
  const isClone = () => { try { return io.statSync(path.join(root, '.git')).isDirectory(); } catch { return false; } };
  const clean = () => { const e = {}; for (const [k, v] of Object.entries(env)) if (!/^GIT_(DIR|WORK_TREE|INDEX_FILE|CONFIG)/i.test(k)) e[k] = v; return { ...e, GIT_TERMINAL_PROMPT: '0' }; };
  const g = args => String(run(git, ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000, env: clean() })).trim();
  function status() {
    if (!isClone()) return { version: version(), mode: 'copy' };
    let commit = ''; try { commit = g(['rev-parse', '--short', 'HEAD']); } catch { /* 모름 */ }
    return { version: version(), mode: 'git', commit };
  }
  // 우리 집 전용 저장소 이사(hall/house-update.js, 공개판엔 없음): 공개판에선 아무 일도 안 함
  let house = null; try { house = require('../hall/house-update'); } catch { house = null; }
  function migrate() {
    if (!house) return false;
    let url = ''; try { url = g(['remote', 'get-url', 'origin']); } catch { return false; }
    if (!house.OLD.test(url)) return false;
    try { if (!/refs\/heads\/main/.test(g(['ls-remote', '--heads', house.NEW, 'main']))) return false; } catch { return false; }
    try { g(['remote', 'set-url', 'origin', house.NEW]); return true; } catch { return false; }
  }
  // 검증된 업데이트(세라 11-16 공급망 지적): main ZIP 대신 **버전 태그 Release의 ZIP**만 받고,
  // ① serayun.com 목록(MANIFEST)의 SHA-256·크기 ② GitHub가 그 Release 파일에 매긴 SHA-256 ③ 실제 받은 파일의 SHA-256
  // 셋이 모두 같을 때만 설치. 하나라도 다르거나 못 읽으면 설치하지 않음(닫힌 쪽으로 실패). 공격자는 GitHub와 serayun.com을 둘 다 털어야 함.
  const fail = code => Object.assign(new Error(), { code });
  const isVer = v => /^\d+\.\d+\.\d+$/.test(String(v));
  const isSha = h => /^[0-9a-f]{64}$/.test(String(h));
  // 업데이트 길(1.6): 시험판(beta)을 고른 집만, 목록에 정식판보다 새 시험판이 있으면 그걸로. 검증은 정식판과 똑같이 셋 다.
  const pickVer = m => { let ch = 'stable'; try { ch = channel(); } catch { /* 기본 */ }
    return ch === 'beta' && isVer(m?.beta) && m?.versions?.[m.beta] && newer(m.beta, m.latest) ? m.beta : m?.latest; };
  async function manifest() {
    const r = await fetchFn(MANIFEST, { cache: 'no-store' });
    if (!r.ok) throw fail('UPDATE_CHECK');
    const m = await r.json();
    const v = pickVer(m), e = m?.versions?.[v];
    if (!isVer(v) || !e || !isSha(e.sha256) || !Number.isInteger(e.size) || e.size < 1000 || e.size > 60 * 1024 * 1024) throw fail('UPDATE_CHECK');
    return { version: v, sha256: e.sha256, size: e.size, asset: `hanjip-${v}.zip` };
  }
  async function remoteVersion() { return (await manifest()).version; }
  async function checkCopy() {
    try { const v = await remoteVersion(); return { ...status(), available: newer(v, version()), latest: v }; }
    catch { return { ...status(), available: false, error: 'UPDATE_CHECK' }; }
  }
  // 받은 ZIP 풀기: 윈도 10+ 기본 tar.exe(zip도 풂), 그 밖은 unzip
  function extract(zip, dir) {
    if (platform === 'win32') run(path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dir], { windowsHide: true, stdio: 'ignore', timeout: 120000 });
    else run('unzip', ['-q', zip, '-d', dir], { stdio: 'ignore', timeout: 120000 });
  }
  // 덮어쓰기 안전장치(교차 검토):
  // - 앱 폴더 안 대상이 바로가기(링크·정션)면 따라가서 밖을 덮지 않고 건너뜀
  // - 데이터 폴더(keep: .local·HanjipData·HANJIP_LOCAL)가 앱 폴더 안에 있어도 그 안은 손대지 않음
  // - package.json(버전)은 다른 파일이 다 들어간 뒤 마지막에 — 중간에 실패하면 옛 버전으로 남아 다시 받을 수 있음
  const keepAbs = keep ? path.resolve(keep) : '';
  const kept = b => keepAbs && (path.resolve(b) === keepAbs || path.resolve(b).startsWith(keepAbs + path.sep));
  // 없으면 null, 그 밖의 조회 오류(권한·잠김 등)는 던진다 — "없는 줄 알고" 백업 없이 덮는 일 방지(교차 검토)
  const lst = b => { try { return io.lstatSync(b); } catch (e) { if (e?.code === 'ENOENT') return null; throw Object.assign(new Error(), { code: 'UPDATE_BACKUP' }); } };
  // 새 임시 파일에 쓰고 이름 바꾸기: 그 자리가 하드링크여도 바깥 파일(같은 inode)은 안 바뀜(교차 검토). 실행 권한은 원래 파일 따라.
  function replace(a, b, cur) {
    const tmp = path.join(path.dirname(b), `.hanjip-up-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    try {
      io.copyFileSync(a, tmp, fs.constants.COPYFILE_EXCL);
      if (cur) { try { io.chmodSync(tmp, cur.mode & 0o777); } catch { /* Windows 등 */ } }
      io.renameSync(tmp, b);
    } catch (e) { try { io.rmSync(tmp, { force: true }); } catch { /* 없음 */ } throw e; }
  }
  // 직접 고친 파일 지키기(세라 1.14.0 검증 P1): 덮을 파일이 새 판과 다르면 바꾸기 전에 데이터 폴더 backup/ 아래 같은 자리로 먼저 복사한다.
  // 옛 판엔 "원래 모습" 목록이 없어 사용자가 고친 것과 판 차이를 가를 수 없으므로, 바뀌는 파일은 모두 남긴다(앱 크기 정도). 최근 3번만 둔다.
  // 백업이 하나라도 실패하면 아무것도 덮지 않고 멈춘다(그 전엔 아직 바꾼 파일이 없음).
  let backupDir = '';
  const backupRoot = () => path.join(keepAbs || path.join(root, '.local'), 'backup');
  function same(a, b) { try { const x = io.readFileSync(a), y = io.readFileSync(b); return x.length === y.length && x.equals(y); } catch { return false; } }
  function backup(b) {
    if (!backupDir) return;
    const rel = path.relative(root, b); if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
    const dst = path.join(backupDir, rel);
    io.mkdirSync(path.dirname(dst), { recursive: true });
    io.copyFileSync(b, dst, fs.constants.COPYFILE_EXCL);
  }
  // 1차: 바뀔 파일을 모두 먼저 백업(덮기 전에 끝냄)
  function backupAll(from, to, top = true) {
    let n = 0;
    for (const e of io.readdirSync(from, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const a = path.join(from, e.name), b = path.join(to, e.name);
      if (e.isSymbolicLink() || kept(b)) continue;
      const cur = lst(b);
      if (!cur || cur.isSymbolicLink()) continue;
      if (e.isDirectory() && cur.isDirectory()) n += backupAll(a, b, false);
      else if (e.isFile() && cur.isFile() && !same(a, b)) { backup(b); n++; }
    }
    return n;
  }
  // 한집이 만든 이름(update-YYYYMMDD-HHMMSS-from-<판>-<6자>)의 폴더만, 이번 백업은 빼고, 새것 2개만 남긴다 — 시계가 뒤로 가도 방금 백업은 안 지움(교차 검토)
  const MADE = /^update-\d{8}-\d{6}-from-[\w.-]{1,40}-[0-9a-f]{6}$/;
  function pruneBackups(keepOthers = 2) {
    try {
      const mine = path.basename(backupDir);
      // 지금 판에서 만든 백업은 모두 지킨다: 업데이트가 중간에 실패해 다시 받는 동안(package.json은 마지막이라 판이 그대로) 첫 백업에 사용자 수정본이 있다(교차 검토)
      const cur = `-from-${String(version()).replace(/[^\w.-]/g, '')}-`;
      const dirs = io.readdirSync(backupRoot(), { withFileTypes: true }).filter(e => e.isDirectory() && !e.isSymbolicLink() && MADE.test(e.name) && e.name !== mine && !e.name.includes(cur)).map(e => e.name).sort();
      for (const n of dirs.slice(0, Math.max(0, dirs.length - keepOthers))) io.rmSync(path.join(backupRoot(), n), { recursive: true, force: true });
    } catch { /* 정리는 덤 */ }
  }
  function copyOver(from, to, top = true) {
    let n = 0;
    for (const e of io.readdirSync(from, { withFileTypes: true })) {
      if (SKIP.has(e.name) || (top && e.name === 'package.json')) continue;
      const a = path.join(from, e.name), b = path.join(to, e.name);
      if (e.isSymbolicLink() || kept(b)) continue;
      const cur = lst(b);
      if (cur && cur.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (cur && !cur.isDirectory()) continue;
        if (!cur) io.mkdirSync(b);
        n += copyOver(a, b, false);
      } else if (e.isFile()) {
        if (cur && !cur.isFile()) continue;
        replace(a, b, cur); n++;
      }
    }
    return n;
  }
  async function applyCopy() {
    const latest = await remoteVersion().catch(() => null);
    if (!latest || !newer(latest, version())) throw Object.assign(new Error(), { code: 'UPDATE_NONE' });
    const work = io.mkdtempSync(path.join(tmp, 'hanjip-up-')), zip = path.join(work, 'hanjip.zip'), out = path.join(work, 'x');
    let copying = false, backupName = '';
    try {
      const m = await manifest().catch(() => { throw fail('UPDATE_VERIFY'); });
      if (m.version !== latest) throw fail('UPDATE_VERIFY');
      // ② GitHub Release의 그 파일과 GitHub가 매긴 지문
      const rr = await fetchFn(`https://api.github.com/repos/${PUBLIC_REPO}/releases/tags/v${m.version}`, { headers: { accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (!rr.ok) throw fail('UPDATE_VERIFY');
      const rel = await rr.json();
      const asset = (rel?.assets || []).find(a => a && a.name === m.asset);
      const ghSha = String(asset?.digest || '').replace(/^sha256:/, '');
      if (!asset || rel.draft || !isSha(ghSha) || ghSha !== m.sha256 || asset.size !== m.size) throw fail('UPDATE_VERIFY');
      const dl = `https://github.com/${PUBLIC_REPO}/releases/download/v${m.version}/${m.asset}`;
      const r = await fetchFn(dl);
      if (!r.ok) throw fail('UPDATE_APPLY');
      const buf = Buffer.from(await r.arrayBuffer());
      // ③ 실제 받은 파일
      if (buf.length !== m.size || crypto.createHash('sha256').update(buf).digest('hex') !== m.sha256) throw fail('UPDATE_VERIFY');
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw fail('UPDATE_APPLY');
      io.writeFileSync(zip, buf); io.mkdirSync(out);
      extract(zip, out);
      const top = io.readdirSync(out).map(n => path.join(out, n)).find(p => { try { return io.statSync(path.join(p, 'app.js')).isFile(); } catch { return false; } });
      if (!top) throw Object.assign(new Error(), { code: 'UPDATE_APPLY' });
      const v = JSON.parse(io.readFileSync(path.join(top, 'package.json'), 'utf8')).version;
      if (v !== m.version) throw fail('UPDATE_VERIFY');
      if (!newer(v, version())) throw Object.assign(new Error(), { code: 'UPDATE_NONE' });
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
      backupDir = path.join(backupRoot(), `update-${stamp}-from-${String(version()).replace(/[^\w.-]/g, '')}-${crypto.randomBytes(3).toString('hex')}`);
      let saved = 0;
      try { saved = backupAll(top, root); } catch { try { io.rmSync(backupDir, { recursive: true, force: true }); } catch { /* 반쯤 만든 이번 백업만 */ } throw fail('UPDATE_BACKUP'); }
      if (!saved) { try { io.rmSync(backupDir, { recursive: true, force: true }); } catch { /* 없음 */ } }
      pruneBackups();
      backupName = saved ? path.basename(backupDir) : '';   // 실패 처리에서 폴더를 다시 찾지 않게 미리(교차 검토)
      copying = true;   // 여기부터 실패하면 일부 파일만 바뀐 상태 — 백업 이름과 함께 알림(세라 점심 카운슬 #6349-3)
      const n = copyOver(top, root);
      const pj = path.join(root, 'package.json'), pc = lst(pj);
      if (pc && !pc.isFile()) throw Object.assign(new Error(), { code: 'UPDATE_APPLY' });
      replace(path.join(top, 'package.json'), pj, pc);
      // 확인 때 본 버전(latest)과 실제 받은 ZIP 버전(v)이 다를 수 있음(캐시) — 실제로 들어간 버전을 알려 줌
      return { ...status(), ok: true, files: n + 1, installed: v, expected: latest, backup: saved ? backupDir : '', backedUp: saved };
    } catch (e) {
      if (copying) throw Object.assign(new Error(), { code: 'UPDATE_PARTIAL', name: backupName });
      throw /^UPDATE_/.test(String(e?.code)) ? e : Object.assign(new Error(), { code: 'UPDATE_APPLY' });   // 디스크 오류(EIO 등)도 화면엔 '업데이트 실패'로
    }
    finally { try { io.rmSync(work, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } }
  }
  // Git으로 연결한 공개판(origin이 공개 저장소): main 끝이 아니라 serayun.com 목록이 가리키는 커밋까지만(Git 커밋 번호 자체가 내용 지문)
  const PUBLIC_URL = /github\.com[/:]serayun\/hanjip(\.git)?\/?$/i;
  const isPublicClone = () => { try { return PUBLIC_URL.test(g(['remote', 'get-url', 'origin'])); } catch { return false; } };
  async function publicTarget() {
    const r = await fetchFn(MANIFEST, { cache: 'no-store' });
    if (!r.ok) throw fail('UPDATE_CHECK');
    const m = await r.json(); const v = pickVer(m), e = m?.versions?.[v];
    if (!isVer(v) || !e || !/^[0-9a-f]{40}$/.test(String(e.commit))) throw fail('UPDATE_CHECK');
    g(['fetch', '--quiet', '--tags', 'origin']);
    let tag = ''; try { tag = g(['rev-parse', `refs/tags/v${v}^{commit}`]); } catch { throw fail('UPDATE_VERIFY'); }
    if (tag !== e.commit) throw fail('UPDATE_VERIFY');
    return { version: v, commit: e.commit };
  }
  async function check() {
    if (!isClone()) return checkCopy();
    try {
      if (isPublicClone()) {
        const t = await publicTarget(); const head = g(['rev-parse', 'HEAD']);
        let ahead = false; try { g(['merge-base', '--is-ancestor', head, t.commit]); ahead = head !== t.commit; } catch { ahead = false; }
        return { ...status(), available: ahead, latest: t.version, head: head.slice(0, 7), remote: t.commit.slice(0, 7) };
      }
      g(['fetch', '--quiet', 'origin', 'main']);
      const head = g(['rev-parse', 'HEAD']), remote = g(['rev-parse', 'origin/main']);
      const behind = Number(g(['rev-list', '--count', `${head}..${remote}`])) || 0;
      return { ...status(), available: behind > 0, behind, head: head.slice(0, 7), remote: remote.slice(0, 7) };
    } catch (e) { return { ...status(), available: false, error: e?.code === 'UPDATE_VERIFY' ? 'UPDATE_VERIFY' : 'UPDATE_CHECK' }; }
  }
  async function apply() {
    if (!isClone()) return applyCopy();
    if (isPublicClone()) {
      const t = await publicTarget().catch(e => { throw e?.code === 'UPDATE_VERIFY' ? e : fail('UPDATE_VERIFY'); });
      try { g(['merge', '--ff-only', '--quiet', t.commit]); return { ...status(), ok: true, installed: t.version }; }
      catch { throw fail('UPDATE_APPLY'); }
    }
    try { g(['merge', '--ff-only', '--quiet', 'origin/main']); return { ...status(), ok: true }; }
    catch { throw Object.assign(new Error(), { code: 'UPDATE_APPLY' }); }
  }
  return Object.freeze({ status, check, apply });
}

module.exports = { createUpdater, newer, PUBLIC_REPO };
