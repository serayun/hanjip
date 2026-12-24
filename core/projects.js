'use strict';
// 한집 프로젝트 도우미: GitHub 연결·진행기록·다음 작업자 인계·진행 단계.
// - 연결: 프로젝트 폴더에 git clone(방장 PC의 Git 로그인 그대로). 새 저장소는 방장이 github.com/new 에서 만든다.
// - 일 전: pull --ff-only(실패해도 일은 함, 기록만). 진행 파일 비우기.
// - 일 뒤: 한집이 진행기록.md에 한 줄 → 연결된 프로젝트면 그 일이 바꾼 파일만 골라 로컬 커밋(작성자 "식구 (한집)").
// - 올리기: 방장이 검토함에서 확인할 때만 push(강제 push 없음). 취소하면 그 커밋을 revert(이력은 안 지움).
// - 증거 커밋("hanjip: before/after job")은 진짜 저장소에 섞이지 않게 .hanjip/evidence.git 에 따로 둔다(git-evidence의 gitDirFor).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const fail = code => Object.assign(new Error(code), { code });
const { createTranslator } = require('../shared/i18n');
const LOG = '진행기록.md', LOG_EN = 'HANJIP_LOG.md', LOGS = [LOG, LOG_EN];   // 한국어가 아닌 화면이면 영어 이름(12-23: 영어 쓰는 사람 폴더·GitHub에 한국어 이름 파일이 생겼다). 이미 있는 것은 그대로 이어 쓴다
const GUIDES = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md'];
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, REPO = /^[A-Za-z0-9._-]{1,100}$/;

// "owner/repo", "https://github.com/owner/repo(.git)(/)" 만 받는다(다른 주소·자격 증명 든 주소는 거절)
function parseRepo(input) {
  const s = String(input || '').trim();
  const m = /^(?:https:\/\/github\.com\/)?([^/\s:@]+)\/([^/\s:@]+?)(?:\.git)?\/?$/.exec(s);
  if (!m || !OWNER.test(m[1]) || !REPO.test(m[2]) || m[2] === '.' || m[2] === '..') throw fail('REPO_URL');
  return { owner: m[1], repo: m[2], url: `https://github.com/${m[1]}/${m[2]}.git`, name: `${m[1]}/${m[2]}` };
}

function cleanEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) if (!/^GIT_/i.test(k)) out[k] = v;
  return { ...out, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
}

function createProjects({ io = fs, git = 'git', run = null, env = process.env, now = Date.now, stateFile, lang = () => 'ko', log = () => {}, remoteFor = r => r.url } = {}) {
  // 방장 PC Git 설정(로그인 도우미)은 그대로 쓰되, 훅은 끄고 작성자는 식구 이름으로
  // 저장소(.git/config·전역)가 정한 필터(clean·smudge·process)를 이번 호출에서 끄는 -c 목록 — 작업 폴더를 훑는 명령(status·reset·add)이
  // 일꾼이 심어 둔 필터 명령을 한집 쪽에서 실행하지 않게(Defense Factory 지적)
  const filterOff = cwd => new Promise(resolve => {
    execFile(git, ['config', '--get-regexp', '^filter\\..*\\.(clean|smudge|process)$'], { cwd, encoding: 'utf8', windowsHide: true, timeout: 15000, env: cleanEnv(env) }, (err, out) => {
      const names = new Set(String(out || '').split('\n').map(l => (/^filter\.(.+)\.(clean|smudge|process)\s/.exec(l) || [])[1]).filter(Boolean));
      resolve([...names].flatMap(n => ['-c', `filter.${n}.clean=`, '-c', `filter.${n}.smudge=`, '-c', `filter.${n}.process=`, '-c', `filter.${n}.required=false`]));
    });
  });
  const execNF = async (cwd, args, o = {}) => exec(cwd, [...await filterOff(cwd), ...args], o);
  // 이진 내용을 표준 입력으로(hash-object --stdin) — exec는 문자열 입력이라 따로
  const execBuf = (cwd, args, buf) => new Promise((resolve, reject) => {
    const child = execFile(git, ['-c', 'core.hooksPath=', ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 60000, env: cleanEnv(env), maxBuffer: 1024 * 1024 },
      (err, out) => (err ? reject(Object.assign(err, { gitArgs: args[0] })) : resolve(String(out || '').trim())));
    child.stdin.end(buf);
  });
  const exec = (cwd, args, { timeout = 60000, who, input, allowFail = false, raw = false, index = '' } = {}) => new Promise((resolve, reject) => {
    const pre = ['-c', 'core.hooksPath=', '-c', 'commit.gpgsign=false',
      ...(who ? ['-c', `user.name=${who} (${lang() === 'ko' ? '한집' : 'Hanjip'})`, '-c', 'user.email=hanjip@localhost'] : [])];
    const opts = { cwd, encoding: 'utf8', windowsHide: true, timeout, shell: false, env: { ...cleanEnv(env), ...(index ? { GIT_INDEX_FILE: index } : {}) }, maxBuffer: 4 * 1024 * 1024, input };
    const cb = (err, stdout) => (err && !allowFail ? reject(Object.assign(err, { gitArgs: args[0] })) : resolve(raw ? String(stdout || '') : String(stdout || '').trim()));
    if (run) return run(git, [...pre, ...args], opts, cb);
    const child = execFile(git, [...pre, ...args], opts, cb);
    if (input !== undefined) child.stdin?.end(input);
  });
  let jobs = {}; // 일 번호 → { folder, sha, pushed, reverted, repo }
  try { jobs = JSON.parse(io.readFileSync(stateFile, 'utf8')) || {}; } catch { jobs = {}; }
  const save = () => { if (!stateFile) return; io.mkdirSync(path.dirname(stateFile), { recursive: true }); io.writeFileSync(stateFile + '.tmp', JSON.stringify(jobs, null, 1)); io.renameSync(stateFile + '.tmp', stateFile); };

  // ---------- 연결 ----------
  // 왜 못 받았는지 갈라 말한다(#67): 로그인 · 주소 없음(비공개인데 권한이 없어도 GitHub는 '없음'이라고 답한다) · 인터넷 · 그 밖
  const cloneWhy = e => { if (e?.killed) return 'REPO_NET'; const s = String(e?.stderr || '') + ' ' + String(e?.message || '');
    // '없음'을 먼저 본다: git은 없는 저장소에도 "make sure you have the correct access rights"를 덧붙인다
    return /Repository not found|not found|does not exist|does not appear to be a git repository/i.test(s) ? 'REPO_NOT_FOUND'
      : /could not read Username|Authentication failed|terminal prompts disabled|Permission denied|Invalid username/i.test(s) ? 'REPO_LOGIN'
      : /Could not resolve host|unable to access|timed out|Connection (?:refused|reset)|Failed to connect/i.test(s) ? 'REPO_NET' : 'REPO_CLONE'; };
  async function link(folder, repoInput) {
    const r = parseRepo(repoInput);
    let entries = [];
    try { entries = io.readdirSync(folder); } catch { /* 없음 = 좋음 */ }
    if (entries.length) throw fail('REPO_FOLDER_NOT_EMPTY');
    io.mkdirSync(path.dirname(folder), { recursive: true });
    try { io.rmdirSync(folder); } catch { /* 없음 */ }
    try { await exec(path.dirname(folder), ['clone', '--quiet', '--', remoteFor(r), folder], { timeout: 300000 }); }
    catch (e) { try { io.rmSync(folder, { recursive: true, force: true }); } catch { /* 반쯤 받은 것 정리 */ } throw fail(cloneWhy(e)); }
    // 한집이 넣는 파일이 저장소에 안 섞이게(이 PC에만 적용되는 .git/info/exclude)
    const ex = ['/.hanjip/', '/HANJIP_REQUEST.md', ...GUIDES.filter(g => !io.existsSync(path.join(folder, g))).map(g => '/' + g)];
    try { const f = path.join(folder, '.git', 'info', 'exclude'); io.mkdirSync(path.dirname(f), { recursive: true }); io.appendFileSync(f, '\n# 한집\n' + ex.join('\n') + '\n'); } catch { /* 없어도 동작 */ }
    let branch = ''; try { branch = await exec(folder, ['rev-parse', '--abbrev-ref', 'HEAD']); } catch { /* 빈 저장소 */ }
    return { ...r, branch };
  }

  // 나중에 연결: 빈 폴더면 clone. 파일이 있으면 GitHub 저장소가 비어 있을 때만 —
  // 그 폴더를 새 저장소로 만들고 지금 파일을 첫 커밋으로(올리기는 방장이 누른 이 연결 버튼 = 동의, push까지).
  async function linkExisting(folder, repoInput, { remoteOnly = false } = {}) {
    const r = parseRepo(repoInput);
    let entries = []; try { entries = io.readdirSync(folder).filter(n => n !== '.hanjip'); } catch { /* 없음 */ }
    if (!entries.length && !remoteOnly) { try { io.rmSync(folder, { recursive: true, force: true }); } catch { /* 없음 */ } return link(folder, repoInput); }
    // 지금까지 한집 증거 커밋만 있던 .git이면 .hanjip/evidence.git 으로 옮겨 둔다(증거는 그대로, 새 저장소와 안 섞임)
    const dotGit = path.join(folder, '.git');
    if (io.existsSync(dotGit)) {
      let own = false;
      try {
        const remotes = await exec(folder, ['--git-dir=' + dotGit, 'remote']);
        const subjects = (await exec(folder, ['--git-dir=' + dotGit, 'log', '--format=%s'])).split('\n').filter(Boolean);
        own = !remotes && subjects.every(x => /^hanjip: (before|after) job$/.test(x));
      } catch { own = false; }
      const target = path.join(folder, '.hanjip', 'evidence.git');
      if (!own || io.existsSync(target)) throw fail('REPO_FOLDER_HAS_GIT');
      io.mkdirSync(path.dirname(target), { recursive: true }); io.renameSync(dotGit, target);
    }
    let heads = '';
    try { heads = await exec(folder, ['ls-remote', '--heads', '--', remoteFor(r)], { timeout: 60000 }); } catch (e) { throw fail(cloneWhy(e)); }
    if (heads) throw fail('REPO_REMOTE_NOT_EMPTY');
    try {
      await exec(folder, ['init', '-q', '-b', 'main']);
      try { const f = path.join(folder, '.git', 'info', 'exclude'); io.mkdirSync(path.dirname(f), { recursive: true });
        io.appendFileSync(f, '\n# 한집\n/.hanjip/\n/HANJIP_REQUEST.md\n/report.md\n' + GUIDES.map(g => '/' + g).join('\n') + '\n'); } catch { /* 없어도 */ }
      await exec(folder, ['remote', 'add', 'origin', remoteFor(r)]);
      await execNF(folder, ['add', '-A', '--', '.']);
      await exec(folder, ['commit', '-q', '--allow-empty', '-m', '[한집] 프로젝트 처음 올림'], { who: '한집' });
      await exec(folder, ['push', '--quiet', '-u', 'origin', 'main'], { timeout: 120000 });
    } catch { try { io.rmSync(path.join(folder, '.git'), { recursive: true, force: true }); } catch { /* 정리 */ } throw fail('REPO_PUSH_FIRST'); }
    return { ...r, branch: 'main' };
  }
  // 아직 안 올린 커밋 수(설정 창·삭제 경고)
  async function unpushed(folder) {
    try { return Number(await exec(folder, ['rev-list', '--count', '@{u}..HEAD'])) || 0; } catch { return null; }
  }

  // ---------- 일 앞뒤 ----------
  const progressFile = folder => path.join(folder, '.hanjip', 'progress.json');
  function resetProgress(folder) { try { io.rmSync(progressFile(folder), { force: true }); } catch { /* 없음 */ } }
  // 일 앞(그리고 자동 진행 켤 때): GitHub에서 받아 오기. 실패하면 {pulled:false} — 자동 진행은 이때 시작하지 않음(교차 검토).
  // 순서(Purrlight: PLAN 표시만 남은 채, 이 PC에 안 올린 커밋도 있어서 fast-forward가 안 되던 일):
  //  1) fetch → 받을 게 없으면 끝
  //  2) PLAN.md에 [x]/[!] 표시만 남아 있으면(바뀐 추적 파일이 PLAN.md 하나) 통째로 .hanjip/PLAN.before-pull.md에 보관하고 PLAN.md만 되돌림
  //  3) fast-forward가 되면 ff, 아니면(서로 갈라짐) 병합 커밋(필터·훅 끔). 충돌이면 병합을 취소
  //  4) 성공하면 같은 글 줄에 표시를 다시 적고, 실패하면 보관한 PLAN.md를 그대로 되돌려 놓음(표시 잃지 않음)
  async function before(folder, linked) {
    resetProgress(folder);
    if (!linked) return { pulled: false };
    let branch = '', up = '';
    try {
      branch = await exec(folder, ['rev-parse', '--abbrev-ref', 'HEAD']);
      if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch) || branch === 'HEAD') throw new Error('branch');
      await execNF(folder, ['fetch', '--quiet', 'origin', branch], { timeout: 120000 });
      up = await exec(folder, ['rev-parse', `refs/remotes/origin/${branch}`]);
    } catch { log('프로젝트 받기 못 함(가져오기 실패): ' + path.basename(folder)); return { pulled: false }; }
    const head = await exec(folder, ['rev-parse', 'HEAD']).catch(() => '');
    const isAnc = async (a, b) => { try { await exec(folder, ['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
    const f = path.join(folder, 'PLAN.md');
    // 실행할 PLAN이 GitHub 판과 같은지(교차 검토): 커밋된 PLAN.md(HEAD)는 GitHub 판과 글자까지 같아야 하고,
    // 작업 폴더의 PLAN.md는 그 위에 '- [ ]' → '- [x]'/'- [!]' 진행 표시만 다를 수 있음.
    // 이 PC에만 있는 PLAN 커밋(앞선 경우)이나, 갈라짐 병합으로 옛 완료 표시가 새 할 일과 섞인 경우는 시작하지 않음.
    const blob = async rev => { try { return await exec(folder, ['cat-file', '-p', `${rev}:PLAN.md`], { raw: true }); } catch { return null; } };
    const planSame = async () => {
      const U = await blob(up), H = await blob('HEAD');
      let W = null; try { W = io.readFileSync(f, 'utf8'); } catch { W = null; }
      if (U === null) return H === null && W === null;
      if (H !== U || W === null) return false;
      const u = U.split(/\r?\n/), w = W.split(/\r?\n/);
      if (u.length !== w.length) return false;
      return u.every((l, i) => l === w[i] || (/^- \[ \] /.test(l) && /^- \[(x|!)\] /.test(w[i]) && l.slice(6) === w[i].slice(6)));
    };
    const done = async extra => {
      if (!(await planSame())) { log('자동 진행용 PLAN.md가 GitHub 판과 달라요(이 PC에만 있는 PLAN 커밋이나 병합된 옛 표시) — 확인 필요: ' + path.basename(folder)); return { pulled: false, planDrift: true }; }
      if (extra) log(extra);
      return { pulled: true };
    };
    if (await isAnc(up, head)) return done(); // 받을 게 없음(이미 같거나 앞섬) — 그래도 PLAN은 확인
    let mine = null; const marks = new Map();
    const dirty = (await execNF(folder, ['status', '--porcelain', '--untracked-files=no'], { allowFail: true, raw: true }) || '').split('\n').filter(Boolean);
    if (dirty.length === 1 && /^ M PLAN\.md$/.test(dirty[0])) {
      try {
        mine = io.readFileSync(f, 'utf8');
        for (const l of mine.split(/\r?\n/)) { const m = /^- \[(x|!)\] (.+)$/.exec(l); if (m) marks.set(m[2].trim(), m[1]); }
        io.mkdirSync(path.join(folder, '.hanjip'), { recursive: true }); io.writeFileSync(path.join(folder, '.hanjip', 'PLAN.before-pull.md'), mine);
        await execNF(folder, ['checkout', '--', 'PLAN.md']);
      } catch { log('프로젝트 받기 못 함(PLAN.md 보관 실패): ' + path.basename(folder)); return { pulled: false }; }
    } else if (dirty.length) { log('프로젝트 받기 보류(고친 파일이 있음): ' + path.basename(folder)); return { pulled: false }; }
    const restore = () => { if (mine !== null) { try { io.writeFileSync(f, mine); } catch { /* 보관본은 .hanjip에 */ } } };
    try {
      if (await isAnc(head, up)) await execNF(folder, ['merge', '--ff-only', '--quiet', up], { timeout: 120000 });
      else {
        try { await execNF(folder, ['merge', '--no-ff', '--no-edit', '--quiet', '-m', `[한집] GitHub 받아 합침 (${branch})`, up], { timeout: 120000, who: '한집' }); }
        catch (e) { await exec(folder, ['merge', '--abort'], { allowFail: true }); throw e; }
      }
    } catch { restore(); log('프로젝트 받기 못 함(합치기 충돌 — 그대로 둠, 방장 확인 필요): ' + path.basename(folder)); return { pulled: false, conflict: true }; }
    if (mine !== null) {
      try {
        const fresh = io.readFileSync(f, 'utf8');
        const eol = fresh.includes('\r\n') ? '\r\n' : '\n';
        const out = fresh.split(/\r?\n/).map(l => { const m = /^- \[ \] (.+)$/.exec(l); return m && marks.has(m[1].trim()) ? `- [${marks.get(m[1].trim())}] ${m[1]}` : l; }).join(eol);
        if (out !== fresh) io.writeFileSync(f, out);
      } catch { /* 표시 다시 적기 실패 — 보관본 있음 */ }
    }
    return done('프로젝트 받음' + (mine !== null ? '(PLAN.md 진행 표시는 다시 적음, 받기 전 판은 .hanjip/PLAN.before-pull.md)' : '') + ': ' + path.basename(folder));
  }

  const L = (k, v) => createTranslator(lang())('project.' + k, v);
  const logName = folder => LOGS.find(f => { try { return io.statSync(path.join(folder, f)).isFile(); } catch { return false; } }) || (lang() === 'ko' ? LOG : LOG_EN);
  // 부탁의 첫 줄에서 한집 머리말([자동 진행 …])·@부름·🤖 표시를 뺀 것 — 기록과 커밋 제목이 같이 쓴다(12-23: 기록엔 머리말만 적혀 무슨 일인지 알 수 없었다)
  const askLine = request => (String(request || '').split(/\r?\n/).map(l => l.trim()).find(l => l && !/^\[(자동 진행|방장이 미리 정해 둔 자동화)[^\]]*\]$/.test(l)) || '')
    .replace(/^@\S+\s*/, '').replace(/^🤖\s*자동 진행\s*·\s*(PLAN\.md 할 일:\s*)?/, '');
  // 진행기록: 한집이 쓴다(식구가 잊어도 남게). 요청은 첫 줄만.
  function appendLog(folder, { member, jobId, title, request, status, files = [] }) {
    const at = new Date(now());
    const p = n => String(n).padStart(2, '0');
    const when = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())} ${p(at.getHours())}:${p(at.getMinutes())}`;
    const first = askLine(request);
    const shown = files.filter(f => !LOGS.includes(f)).slice(0, 12);
    const entry = `\n## ${when} · ${member} · ${L('log.job', { n: jobId })} (${title})\n- ${L('log.ask')}: ${first.slice(0, 160)}\n- ${L('log.result')}: ${status}\n` +
      `- ${L('log.files')}: ${shown.length ? shown.join(', ') + (files.length > 13 ? ' ' + L('log.more', { n: files.length - 13 }) : '') : L('log.none')}\n`;
    const f = path.join(folder, logName(folder));
    let head = ''; try { io.statSync(f); } catch { head = `# ${L('log.title')}\n\n${L('log.note')}\n`; }
    io.appendFileSync(f, head + entry);
  }

  // 그 일이 바꾼 파일 + 진행기록만 골라 로컬 커밋(무시 목록에 든 건 뺌). 아무것도 없으면 커밋 안 함.
  async function commitJob(folder, { member, jobId, title, request, files = [] }) {
    const list = [...new Set([...files, logName(folder)])].filter(f => typeof f === 'string' && f && !f.startsWith('.hanjip/') && f !== 'HANJIP_REQUEST.md' && !path.isAbsolute(f) && !f.split('/').includes('..'));
    // 무시 목록(.gitignore)에 든 건 빼기. check-ignore는 하나도 없으면 1로 끝나서 실패를 허용.
    // -z: 한글 파일 이름도 따옴표·이스케이프 없이 그대로
    const out = await exec(folder, ['check-ignore', '-z', '--stdin'], { input: list.join('\0') + '\0', allowFail: true, raw: true });
    const ignored = new Set(out.split('\0').filter(Boolean));
    const add = list.filter(f => !ignored.has(f));
    if (!add.length) return null;
    // 한집이 고른 첫 줄을 제목으로 — 머리말([자동 진행 …]·[방장이 미리 정해 둔 자동화 …])·@부름·🤖 표시는 빼고
    const first = askLine(request).slice(0, 60);
    const made = await commitPaths(folder, add, [`[${member}] ${L('commit', { n: jobId })}${first ? ' — ' + first : ''}`, `${title} · ${L('commitNote')}`], member);
    if (!made) return null;
    const sha = made;
    // 올릴 곳을 지금 기록(Defense Factory 지적: 승인 때 바뀐 origin·브랜치로 올라가지 않게)
    let url = '', branch = '';
    try { url = await exec(folder, ['remote', 'get-url', 'origin']); } catch { /* 없음 */ }
    try { branch = await exec(folder, ['rev-parse', '--abbrev-ref', 'HEAD']); } catch { /* 없음 */ }
    jobs[jobId] = { folder, sha, pushed: false, at: new Date(now()).toISOString(), url, branch }; save();
    return sha;
  }

  // 믿을 수 있는 커밋 만들기(Defense Factory 지적): 진짜 인덱스(일꾼이 미리 스테이징해 둘 수 있음)와 git add(저장소가 정한 필터 실행)를 안 씀.
  // HEAD 트리로 시작한 임시 인덱스에, 고른 파일만 필터 없이(--no-filters) 넣고 write-tree → commit-tree → update-ref(그 사이 HEAD가 바뀌면 실패).
  // 끝나면 진짜 인덱스의 그 파일들만 새 HEAD에 맞춰 둠. 바뀐 게 없으면 null.
  async function commitPaths(folder, paths, messages, who) {
    const idx = path.join(folder, '.hanjip', `index-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    io.mkdirSync(path.join(folder, '.hanjip'), { recursive: true });
    try {
      let head = ''; try { head = await exec(folder, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']); } catch { head = ''; }
      if (head) await exec(folder, ['read-tree', head], { index: idx }); else await exec(folder, ['read-tree', '--empty'], { index: idx });
      // 경계(교차 검토): 상위 경로에 링크·정션이 있거나, 기준 트리에서 하위 모듈(160000) 안쪽이면 그 파일은 담지 않음.
      // 파일 내용은 링크를 따라가지 않고(O_NOFOLLOW) 열어 직접 읽어 --stdin으로 — 검사와 읽기 사이 링크 바꿔치기 막기.
      const gitlinks = new Set();
      if (head) for (const l of (await exec(folder, ['ls-tree', '-r', '-z', '--full-tree', head], { raw: true })).split('\0')) { const m = /^160000 commit [0-9a-f]+\t(.+)$/.exec(l); if (m) gitlinks.add(m[1]); }
      const unsafeParent = f => {
        const parts = f.split('/'); let cur = '';
        for (let i = 0; i < parts.length - 1; i++) {
          cur = cur ? `${cur}/${parts[i]}` : parts[i];
          if (gitlinks.has(cur)) return true;
          let st = null; try { st = io.lstatSync(path.join(folder, cur)); } catch { return false; }
          if (st.isSymbolicLink() || !st.isDirectory()) return true;
        }
        return gitlinks.has(f);
      };
      // 상위 폴더들의 정체(dev·ino). 읽기 앞뒤로 같아야 함 — 읽는 사이 상위 폴더를 정션·링크로 바꿔치기(교차 검토) 잡기.
      const same = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino;
      const parentIds = f => {
        const parts = f.split('/'), out = []; let cur = '';
        for (let i = 0; i < parts.length - 1; i++) {
          cur = cur ? `${cur}/${parts[i]}` : parts[i];
          const st = io.lstatSync(path.join(folder, cur), { bigint: true });
          if (st.isSymbolicLink() || !st.isDirectory()) return null;
          out.push(st);
        }
        return out;
      };
      const realRoot = io.realpathSync.native ? io.realpathSync.native(folder) : io.realpathSync(folder);
      // 실제 위치가 작업 폴더 안이고, 그 실제 경로의 파일이 연 파일과 같은지
      const insideReal = (abs, fst) => { try { const r = io.realpathSync.native ? io.realpathSync.native(abs) : io.realpathSync(abs); return r.startsWith(realRoot + path.sep) && same(io.lstatSync(r, { bigint: true }), fst); } catch { return false; } };
      // 파일을 링크 따라가지 않고 읽되, 앞뒤 검사를 모두 통과해야만 내용을 씀:
      //  앞: 상위 폴더 정체 기록, 파일 lstat(일반 파일·하드링크 아님)
      //  연 뒤: 연 파일(fstat) == 앞의 파일, 하드링크 아님
      //  읽은 뒤: 상위 폴더 정체 그대로, 그 경로의 파일(lstat) == 연 파일, 실제 위치가 작업 폴더 안
      //  (리눅스는 /proc/self/fd 로 연 파일의 실제 경로까지 확인)
      // 상위를 정션으로 바꿨다가 되돌려도, 연 파일은 바깥 파일이라 '그 경로의 파일 == 연 파일'에서 걸림.
      const readInside = (f, abs, st) => {
        const before = parentIds(f); if (!before) return null;
        if (!st.isFile() || st.nlink > 1n) return null;
        const fd = io.openSync(abs, fs.constants.O_RDONLY | NOFOLLOW);
        let buf, fst;
        try {
          fst = io.fstatSync(fd, { bigint: true });
          if (!fst.isFile() || !same(fst, st) || fst.nlink > 1n) return null;
          buf = io.readFileSync(fd);
          if (process.platform === 'linux') { try { const real = io.readlinkSync(`/proc/self/fd/${fd}`); if (!real.startsWith(realRoot + path.sep)) return null; } catch { /* /proc 없음 */ } }
        } finally { io.closeSync(fd); }
        const after = parentIds(f);
        if (!after || after.length !== before.length || after.some((x, i) => !same(x, before[i]))) return null;
        let now2 = null; try { now2 = io.lstatSync(abs, { bigint: true }); } catch { return null; }
        if (now2.isSymbolicLink() || !same(now2, fst) || !insideReal(abs, fst)) return null;
        return buf;
      };
      const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
      const taken = [];
      for (const f of paths) {
        if (!/^[^\0]+$/.test(f) || f.split('/').some(p => p === '' || p === '.' || p === '..' || p === '.git')) continue;
        if (unsafeParent(f)) { log('커밋에서 뺌(링크·하위 모듈 경계): ' + f); continue; }
        const abs = path.join(folder, f);
        let st = null; try { st = io.lstatSync(abs, { bigint: true }); } catch { st = null; }
        if (!st) { await exec(folder, ['update-index', '--force-remove', '--', f], { index: idx }); taken.push(f); continue; }
        if (st.isDirectory()) continue;
        let mode = '100644', sha;
        if (st.isSymbolicLink()) { mode = '120000'; sha = await exec(folder, ['hash-object', '-w', '--stdin'], { input: io.readlinkSync(abs) }); }
        else if (st.isFile()) {
          const buf = readInside(f, abs, st);
          if (!buf) { log('커밋에서 뺌(읽는 사이 경로가 바뀌었거나 하드링크): ' + f); continue; }
          if (process.platform !== 'win32' && (st.mode & 0o111n)) mode = '100755';
          sha = await execBuf(folder, ['hash-object', '-w', '--no-filters', '--stdin'], buf);
        } else continue;
        if (!/^[0-9a-f]{40,64}$/.test(sha)) throw fail('COMMIT_FAILED');
        await exec(folder, ['update-index', '--add', '--cacheinfo', `${mode},${sha},${f}`], { index: idx });
        taken.push(f);
      }
      const tree = await exec(folder, ['write-tree'], { index: idx });
      // 최종 확인: 기준 트리와 다른 경로가 담은 경로뿐인지
      if (head) {
        const changed = (await exec(folder, ['diff-tree', '-r', '-z', '--no-renames', '--name-only', head, tree], { raw: true })).split('\0').filter(Boolean);
        const ok = new Set(taken);
        if (changed.some(c => !ok.has(c))) throw fail('COMMIT_FAILED');
      }
      if (head && tree === await exec(folder, ['rev-parse', `${head}^{tree}`])) return null;
      if (!head && tree === '4b825dc642cb6eb9a060e54bf8d69288fbee4904') return null;
      const args = ['commit-tree', tree, ...(head ? ['-p', head] : [])];
      for (const m of messages) args.push('-m', m);
      const commit = await exec(folder, args, { who });
      await exec(folder, ['update-ref', '-m', 'hanjip commit', 'HEAD', commit, ...(head ? [head] : [])]);
      await execNF(folder, ['reset', '-q', commit, '--', ...paths], { allowFail: true });
      return commit;
    } finally { try { io.rmSync(idx, { force: true }); } catch { /* 임시 */ } }
  }

  // 방장 확인 → 그 커밋까지 올림(지금 브랜치로, 강제 아님). 앞의 아직 안 올린 커밋도 같이 올라감.
  async function push(jobId) {
    const j = jobs[jobId]; if (!j) return null;
    if (j.pushed) return { already: true, sha: j.sha };
    if (j.reverted) throw fail('PUSH_REVERTED');
    let branch, url = '';
    try { branch = await exec(j.folder, ['rev-parse', '--abbrev-ref', 'HEAD']); } catch { throw fail('PUSH_FAILED'); }
    try { url = await exec(j.folder, ['remote', 'get-url', 'origin']); } catch { throw fail('PUSH_FAILED'); }
    // 커밋 때 기록한 올릴 곳과 지금이 다르면(일꾼이 origin·브랜치를 바꿨을 수 있음) 올리지 않음
    if ((j.url && j.url !== url) || (j.branch && j.branch !== branch)) throw fail('PUSH_TARGET_CHANGED');
    if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch) || branch === 'HEAD') throw fail('PUSH_FAILED');
    try { await exec(j.folder, ['push', '--quiet', 'origin', `${j.sha}:refs/heads/${branch}`], { timeout: 120000 }); }
    catch { throw fail('PUSH_FAILED'); }
    for (const v of Object.values(jobs)) if (v.folder === j.folder && !v.pushed && !v.reverted) {
      try { await exec(j.folder, ['merge-base', '--is-ancestor', v.sha, j.sha]); v.pushed = true; } catch { /* 이후 커밋 */ }
    }
    j.pushed = true; save();
    return { sha: j.sha, branch };
  }
  // 자동 진행 올리기: 검토 통과한 뒤 지금 브랜치 끝까지 올림.
  // - 한집이 표시한 PLAN.md 진행([x]/[!])도 같이 커밋. 강제 push 없음.
  // - 올리기 전 새로 더해질 줄 전체에서 비밀값 모양을 찾으면 안 올림(AUTOPUSH_SECRET). 너무 크면 AUTOPUSH_BIG → 방장 확인으로.
  // PLAN.md 진행 표시만 자동으로 커밋(교차 검토): 작업 폴더 PLAN.md를 딱 한 번 읽어(snapshot) 검토 SHA의 PLAN.md와 줄마다 비교,
  // '- [ ] ' → '- [x] '/'- [!] ' 말고는 한 글자도 다르면 안 됨. 통과한 그 내용 그대로 blob → 임시 인덱스(검토 SHA 트리 + PLAN.md만 교체)
  // → write-tree → commit-tree(-p 검토 SHA) → update-ref(이전 값 = 검토 SHA). 작업 폴더를 다시 읽지 않음.
  // 줄 끝: 검토 판이 LF이고 작업 폴더가 모두 CRLF면(윈도 autocrlf 평소 모습) LF로 맞춰 비교·저장. 섞였거나 반대면 AUTOPUSH_PLAN_EOL.
  async function planMarks(folder, target, branch) {
    const f = path.join(folder, 'PLAN.md');
    let st = null; try { st = io.lstatSync(f); } catch { st = null; }
    if (!st || !st.isFile() || st.nlink > 1 || st.size > 1024 * 1024) throw fail('AUTOPUSH_PLAN');
    let buf;
    const fd = io.openSync(f, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try { const fst = io.fstatSync(fd); if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev) throw fail('AUTOPUSH_PLAN'); buf = io.readFileSync(fd); }
    finally { io.closeSync(fd); }
    let base;
    try { base = await exec(folder, ['cat-file', 'blob', `${target}:PLAN.md`], { raw: true }); } catch { throw fail('AUTOPUSH_PLAN'); } // 새로 생긴 PLAN.md
    let mode = '';
    try { mode = (await exec(folder, ['ls-tree', target, '--', 'PLAN.md'])).split(/\s/)[0]; } catch { mode = ''; }
    if (mode !== '100644' && mode !== '100755') throw fail('AUTOPUSH_PLAN');
    let text = buf.toString('utf8');
    if (Buffer.compare(Buffer.from(text, 'utf8'), buf) !== 0) throw fail('AUTOPUSH_PLAN'); // UTF-8 아님
    const crlf = t => (t.match(/\r\n/g) || []).length, lf = t => (t.match(/\n/g) || []).length, lone = t => /\r(?!\n)/.test(t);
    if (lone(text) || lone(base)) throw fail('AUTOPUSH_PLAN_EOL');
    const bCR = crlf(base), wCR = crlf(text);
    if (bCR === 0 && wCR > 0) { if (wCR !== lf(text)) throw fail('AUTOPUSH_PLAN_EOL'); text = text.replace(/\r\n/g, '\n'); }
    else if (bCR > 0 ? !(bCR === lf(base) && wCR === lf(text)) : false) throw fail('AUTOPUSH_PLAN_EOL');
    if (text === base) return null;
    const bl = base.split('\n'), wl = text.split('\n');
    if (bl.length !== wl.length) throw fail('AUTOPUSH_PLAN');
    for (let i = 0; i < bl.length; i++) {
      if (bl[i] === wl[i]) continue;
      if (!(bl[i].startsWith('- [ ] ') && /^- \[(x|!)\] /.test(wl[i]) && bl[i].slice(6) === wl[i].slice(6))) throw fail('AUTOPUSH_PLAN');
    }
    const idx = path.join(folder, '.hanjip', `index-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    io.mkdirSync(path.join(folder, '.hanjip'), { recursive: true });
    try {
      const blob = await execBuf(folder, ['hash-object', '-w', '--no-filters', '--stdin'], Buffer.from(text, 'utf8'));
      await exec(folder, ['read-tree', target], { index: idx });
      await exec(folder, ['update-index', '--cacheinfo', `${mode},${blob},PLAN.md`], { index: idx });
      const tree = await exec(folder, ['write-tree'], { index: idx });
      const changed = (await exec(folder, ['diff-tree', '-r', '-z', '--no-renames', '--name-only', target, tree], { raw: true })).split('\0').filter(Boolean);
      if (changed.length !== 1 || changed[0] !== 'PLAN.md') throw fail('AUTOPUSH_PLAN');
      const commit = await exec(folder, ['commit-tree', tree, '-p', target, '-m', '[한집] PLAN.md 진행 표시'], { who: '한집' });
      try { await exec(folder, ['update-ref', '-m', 'hanjip plan marks', `refs/heads/${branch}`, commit, target]); } catch { throw fail('PUSH_FAILED'); }
      await execNF(folder, ['reset', '-q', commit, '--', 'PLAN.md'], { allowFail: true });
      return commit;
    } finally { try { io.rmSync(idx, { force: true }); } catch { /* 임시 */ } }
  }

  async function autoPush(folder, { scan = () => false, sha: target = '' } = {}) {
    let branch;
    try { branch = await exec(folder, ['rev-parse', '--abbrev-ref', 'HEAD']); } catch { throw fail('PUSH_FAILED'); }
    if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch) || branch === 'HEAD') throw fail('PUSH_FAILED');
    // 검토 대상 SHA로 고정(교차 검토): 검토를 부를 때의 HEAD. 그 뒤 들어온 커밋은 다음 통과 때 올라감
    if (!/^[0-9a-f]{40}$/.test(target)) throw fail('PUSH_FAILED');
    let head = await exec(folder, ['rev-parse', 'HEAD']);
    try { await exec(folder, ['merge-base', '--is-ancestor', target, head]); } catch { throw fail('PUSH_FAILED'); }
    // PLAN.md 진행 표시는 HEAD가 검토 SHA 그대로일 때만 그 위에 커밋(한집이 쓴 줄만이라 검토 범위 밖 내용이 섞이지 않음)
    let sha = target;
    const plan = await execNF(folder, ['status', '--porcelain', '--', 'PLAN.md'], { allowFail: true });
    if (plan && head === target) { const c = await planMarks(folder, target, branch); if (c) sha = head = c; }
    let base = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'; // 빈 트리(처음 올림)
    try { const b = await exec(folder, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}`]); if (b) base = b; } catch { /* 처음 */ }
    if (base === sha) return { sha, branch, jobs: [], nothing: true };
    // 새로 올라갈 커밋 하나하나의 더해진 줄을 검사(중간에 넣었다 지운 비밀값도, 교차 검토). 이진 파일이 끼면 자동으로 안 올림
    const range = base === '4b825dc642cb6eb9a060e54bf8d69288fbee4904' ? [sha] : [`${base}..${sha}`];
    let stat, diff;
    try {
      stat = await exec(folder, ['log', '--no-color', '-m', '--format=@%H', '--numstat', '--no-renames', ...range], { raw: true, timeout: 60000 });
      diff = await exec(folder, ['log', '--no-color', '-m', '--no-ext-diff', '--format=', '-p', '-U0', '--no-renames', ...range], { raw: true, timeout: 60000 });
    } catch { throw fail('AUTOPUSH_BIG'); }
    // -m: 병합 커밋도 부모마다 따로 비교해 충돌 해결 중 들어간 값까지(교차 검토)
    // 이진 파일(교차 검토): 그림·소리·글꼴이라도 이름만 믿지 않고, 커밋마다 그 내용(blob)의 글자 부분까지 검사. 그 밖 이진은 자동으로 안 올림
    const MEDIA = /\.(png|jpe?g|webp|gif|avif|ico|ogg|mp3|wav|flac|m4a|opus|woff2?|ttf|otf)$/i;
    const bins = []; let commit = '';
    for (const l of stat.split('\n')) { if (l.startsWith('@')) commit = l.slice(1).trim(); else if (/^-\t-\t/.test(l)) bins.push([commit, l.slice(4).trim()]); }
    if (bins.some(([, f]) => !MEDIA.test(f))) throw fail('AUTOPUSH_BINARY');
    if (bins.length > 200) throw fail('AUTOPUSH_BIG');
    for (const [c, f] of bins) {
      let blob = '';
      try { blob = await exec(folder, ['cat-file', '-p', `${c}:${f}`], { raw: true, timeout: 30000 }); }
      catch { // 그 커밋에서 지워진 파일이면 넘어가고, 있는데 못 읽으면(너무 큼 등) 안 올림
        let exists = true; try { await exec(folder, ['cat-file', '-e', `${c}:${f}`]); } catch { exists = false; }
        if (exists) throw fail('AUTOPUSH_BIG'); continue;
      }
      if (scan(blob)) throw fail('AUTOPUSH_SECRET');
    }
    // 더해진 줄은 머리줄(+++ b/파일)까지 전부 첫 글자만 떼고 검사(교차 검토: 본문이 '++…'면 diff에선 '+++…'라 빠지던 구멍).
    // 머리줄은 파일 이름이라 잘못 걸려도 안 올리는 쪽으로만 틀림.
    const added = diff.split('\n').filter(l => l.startsWith('+')).map(l => l.slice(1)).join('\n');
    if (scan(added)) throw fail('AUTOPUSH_SECRET');
    // 올릴 작업들이 커밋 때 기록한 곳(origin·브랜치)과 지금이 같아야 함
    let url = ''; try { url = await exec(folder, ['remote', 'get-url', 'origin']); } catch { throw fail('PUSH_FAILED'); }
    for (const v of Object.values(jobs)) if (path.resolve(v.folder) === path.resolve(folder) && !v.pushed && !v.reverted && ((v.url && v.url !== url) || (v.branch && v.branch !== branch))) throw fail('PUSH_TARGET_CHANGED');
    try { await exec(folder, ['push', '--quiet', 'origin', `${sha}:refs/heads/${branch}`], { timeout: 120000 }); }
    catch { throw fail('PUSH_FAILED'); }
    const done = [];
    for (const [id, v] of Object.entries(jobs)) if (path.resolve(v.folder) === path.resolve(folder) && !v.pushed && !v.reverted) {
      try { await exec(folder, ['merge-base', '--is-ancestor', v.sha, sha]); v.pushed = true; done.push(Number(id)); } catch { /* 이후 커밋 */ }
    }
    save();
    return { sha, branch, jobs: done };
  }
  // 방장 취소 → 안 올린 커밋이면 되돌리는 커밋(revert). 충돌이면 그만두고 알림.
  async function revert(jobId, member = '한집') {
    const j = jobs[jobId]; if (!j || j.pushed || j.reverted) return null;
    try { await exec(j.folder, ['revert', '--no-edit', j.sha], { who: member }); }
    catch { try { await exec(j.folder, ['revert', '--abort']); } catch { /* 없음 */ } throw fail('REVERT_FAILED'); }
    j.reverted = true; save();
    return true;
  }

  // ---------- 다음 작업자 인계 ----------
  async function context(folder, linked) {
    let out = '';
    try { const name = logName(folder), t = io.readFileSync(path.join(folder, name), 'utf8'); out += `\n## 이 프로젝트의 지난 작업 (한집이 정리 · ${name} 끝부분)\n${t.length > 4000 ? '…\n' + t.slice(-4000) : t}\n`; } catch { /* 처음 */ }
    if (linked) {
      try { const l = await exec(folder, ['log', '--oneline', '-n', '8']); if (l) out += `\n## 최근 커밋 (GitHub 저장소)\n${l}\n`; } catch { /* 빈 저장소 */ }
      out += '\n- 이 폴더는 GitHub 저장소야. 커밋·push는 한집이 하니까 git 명령은 쓰지 마. 시작 전에 위 기록과 바뀐 파일을 먼저 읽고 이어서 해.\n';
    }
    return out;
  }

  // 진행 단계: 식구가 .hanjip/progress.json 에 { steps: [{ name, done }] } 를 쓴다 → 끝난 수/전체 = 퍼센트
  function progress(folder) {
    try {
      const f = progressFile(folder), st = io.lstatSync(f);
      if (!st.isFile() || st.size > 16384) return null;
      const j = JSON.parse(io.readFileSync(f, 'utf8'));
      const steps = (Array.isArray(j?.steps) ? j.steps : []).slice(0, 12)
        // 못 한 단계: blocked가 있으면 done이어도 끝난 걸로 안 셈.
        // 이유 글은 화면으로 내보내지 않는다(교차 검토: 잘라 낸 뒤의 비밀값 검사는 비켜 갈 수 있음) — 못 했다는 표시만. 이유는 멤버가 답에 적는다(답은 비밀값 검사를 거침).
        .map(s => { const blocked = (typeof s?.blocked === 'string' && s.blocked.trim() !== '') || s?.blocked === true;
          return { name: String(s?.name ?? '').replace(/[\x00-\x1f]/g, ' ').slice(0, 60), done: s?.done === true && !blocked, ...(blocked ? { blocked: true } : {}) }; }).filter(s => s.name);
      if (!steps.length) return null;
      const done = steps.filter(s => s.done).length, blocked = steps.filter(s => s.blocked).length;
      return { steps, done, blocked, total: steps.length, pct: Math.round(done / steps.length * 100) };
    } catch { return null; }
  }

  return Object.freeze({ link, linkExisting, unpushed, before, appendLog, commitJob, push, autoPush, revert, context, progress, resetProgress,
    job: id => (jobs[id] ? { ...jobs[id] } : null) });
}

const PROGRESS_RULE = `- 일을 시작하면 먼저 \`.hanjip/progress.json\` 에 할 단계를 3~8개로 적어: {"steps":[{"name":"코드 읽기","done":false},{"name":"고치기","done":false}]}
  단계 하나를 끝낼 때마다 그 단계의 done 을 true 로 바꿔. 한집 화면의 진행 바가 이걸로 움직여(끝난 단계 수 ÷ 전체).
  **못 한 단계는 done 을 true 로 하지 마.** 대신 그 단계에 "blocked":true 를 적어(예: {"name":"숫자 찾기","done":false,"blocked":true}). 그러면 화면에 못 한 단계로 보이고 방장이 확인해. 왜 못 했는지는 답 맨 위에 한 줄씩 적어.
- **끝나면 답 맨 끝에 이 한 줄을 꼭 적어** (한집이 이걸로 끝남을 확인해. 실패해도 적어):
  결과: 성공|일부|실패 · 한 일: (한 줄) · 남은 것: (없으면 없음) · 바뀐 파일: (숫자)
  답을 한국어가 아닌 말로 쓰면 이 줄도 그 말로. 영어면: Result: success|partial|failed · Did: (one line) · Left: (none if nothing) · Files changed: (number)
  바뀐 파일 숫자는 이 폴더에서 네가 바꾼 파일만 세. \`.hanjip/\` 안(진행 표시 등)과 작업실 내 칸에서 바꾼 것은 세지 마(작업실 칸은 방장이 합치기 전엔 원본에 없어).
  막혀서 못 끝냈으면 "실패"나 "일부"로 정직하게 써. 방장이 할 일은 위 👉 칸에.
`;

module.exports = { createProjects, parseRepo, PROGRESS_RULE, LOG, LOGS };
