'use strict';
// 검토함용: 한 일의 보고서·폴더 안 파일·바뀐 내용(diff)을 한집 화면에서 보기. 읽기만.
// - 경로는 그 일의 작업 폴더 안만(링크·.git·.hanjip 제외), 파일은 256KB까지, 글자 파일만 내용 보여 줌.
// - diff는 보고서의 시작·끝 SHA(호스트가 만든 증거 커밋)로만, 전역 Git 설정 없이.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const fail = code => Object.assign(new Error(code), { code });
const SHA = /시작·끝 SHA: ([0-9a-f]{40}) → ([0-9a-f]{40})/;

// 보고서는 한집이 가진 폴더(.local/data/reports)에서만 읽는다 — 식구가 작업 폴더에 가짜 보고서를 미리 써 둬도 속지 않게(검토 P2)
function createJobView({ io = fs, run = execFileSync, git = 'git', env = process.env, reportDir, gitDirFor = () => false, commitFor = () => null } = {}) {
  const reportPath = row => path.join(reportDir, `job-${row.id}.md`);
  function report(row) {
    try { const s = io.readFileSync(reportPath(row), 'utf8'); return s.length > 65536 ? s.slice(0, 65536) : s; } catch { return ''; }
  }
  function changedFiles(md) {
    const m = /^- 파일: (\[.*\])$/m.exec(md || '');
    try { const v = JSON.parse(m?.[1] || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 300) : []; } catch { return []; }
  }
  function files(row) {
    const out = [];
    const walk = rel => {
      let entries; try { entries = io.readdirSync(rel ? path.join(row.folder, rel) : row.folder, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (out.length >= 300) return;
        if (!rel && (e.name === '.git' || e.name === '.hanjip')) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) { walk(r); continue; }
        if (e.isFile()) { let size = 0; try { size = io.statSync(path.join(row.folder, r)).size; } catch { /* 없음 */ } out.push({ path: r, size }); }
      }
    };
    walk('');
    return out;
  }
  function read(row, rel) {
    rel = String(rel || '');
    if (!rel || rel.includes('\0') || path.isAbsolute(rel) || rel.split(/[\\/]/).some(p => p === '..' || p === '.git' || p === '.hanjip')) throw fail('FILE_PATH');
    const full = path.resolve(row.folder, rel);
    if (!full.startsWith(path.resolve(row.folder) + path.sep)) throw fail('FILE_PATH');
    const st = io.lstatSync(full);
    if (!st.isFile() || st.isSymbolicLink()) throw fail('FILE_PATH');
    // 중간 폴더가 링크·정션이면 밖으로 샐 수 있으니 실제 경로로 다시 확인(검토 P2)
    const realRoot = io.realpathSync(row.folder), real = io.realpathSync(full);
    if (!real.startsWith(realRoot + path.sep)) throw fail('FILE_PATH');
    if (st.size > 262144) return { path: rel, size: st.size, tooBig: true };
    const b = io.readFileSync(full);
    if (b.includes(0)) return { path: rel, size: st.size, binary: true };
    return { path: rel, size: st.size, text: b.toString('utf8') };
  }
  // 바뀐 내용: GitHub에 연결된 프로젝트면 ① 실제로 올라갈 커밋(부모와의 차이)을 진짜 .git에서, 없으면 ② 증거 커밋을 .hanjip/evidence.git에서
  // (Defense Factory: 연결된 프로젝트인데 진짜 .git에서 증거 SHA를 찾다 실패하던 것). 전역 Git 설정·외부 diff·textconv 없이.
  function gitDiff(gitDir, a, b) {
    const clean = {};
    for (const [k, v] of Object.entries(env)) if (!/^GIT_/i.test(k)) clean[k] = v;
    let out = String(run(git, ['-c', 'core.attributesFile=', '-c', 'diff.external=', '-c', 'core.pager=cat', '--git-dir=' + gitDir,
      'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--stat', '--patch', a, b],
    { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, maxBuffer: 4 * 1024 * 1024,
      env: { ...clean, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } }));
    const cut = out.length > 200000;
    if (cut) out = out.slice(0, 200000);
    return { out, cut };
  }
  function diff(row) {
    let linked = false; try { linked = gitDirFor(row.folder) === true; } catch { linked = false; }
    if (linked) {
      let c = null; try { c = commitFor(row); } catch { c = null; }
      if (c && /^[0-9a-f]{40,64}$/.test(c.sha)) {
        try { const { out, cut } = gitDiff(path.join(c.folder || row.folder, '.git'), c.sha + '^', c.sha); return { available: true, start: c.sha + '^', end: c.sha, text: out, cut, commit: true }; }
        catch { /* 첫 커밋 등 → 아래 증거로 */ }
      }
    }
    const m = SHA.exec(report(row));
    if (!m) return { available: false };
    try {
      const { out, cut } = gitDiff(path.join(row.folder, linked ? path.join('.hanjip', 'evidence.git') : '.git'), m[1], m[2]);
      return { available: true, start: m[1], end: m[2], text: out, cut };
    } catch { return { available: false }; }
  }
  return Object.freeze({ report, reportPath, changedFiles, files, read, diff });
}

module.exports = { createJobView };
