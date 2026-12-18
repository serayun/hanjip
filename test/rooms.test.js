'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { createLocalChannel, LOCAL_BASE } = require('../channels/local');
const { createPrefs, sniff } = require('../core/prefs');
const { createJobView } = require('../core/jobview');
const { startHanjip } = require('../app');
const { createFakeSeratalk } = require('./fake-seratalk');

// keep=true: 지우기를 부른 쪽이 맡는다(한집을 끈 뒤에 지워야 윈도에서 열린 기억 파일 때문에 못 지우는 일이 없다)
const tmp = (t, keep = false) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-'))); if (!keep) t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return d; };
async function until(check, ms = 8000) { const end = Date.now() + ms; while (!(await check())) { if (Date.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 20)); } }

test('한집 방: 1:1은 그 식구를 부르고, 채팅방은 @만, 글 번호는 10억부터, 식구 글은 부름 아님', t => {
  const d = tmp(t), calls = [];
  const ch = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아', '세라'], workRoot: path.join(d, 'work'), onCall: (n, id) => calls.push([n, id]) });
  const dm = ch.create({ kind: 'dm', with: '디아' });
  assert.deepEqual(ch.create({ kind: 'dm', with: '디아' }).id, dm.id, '1:1은 하나만');
  assert.throws(() => ch.create({ kind: 'dm', with: '손님' }), e => e.code === 'ROOM_MEMBER');
  const m1 = ch.say(dm.id, '이거 해 줘');
  assert.ok(m1.id > LOCAL_BASE && ch.owns(m1.id));
  assert.deepEqual(calls, [['디아', m1.id]]);
  const room = ch.create({ kind: 'chat', name: '잡담' });
  ch.say(room.id, '그냥 얘기');
  ch.say(room.id, '@세라 이건 너가');
  assert.deepEqual(calls.map(c => c[0]), ['디아', '세라']);
  assert.equal(ch.envelope(m1.id).from, '방장');
  assert.equal(ch.reader('디아')(m1.id).text, '이거 해 줘');
  assert.equal(ch.reader('세라')(m1.id), null, '부르지 않은 식구는 못 읽음');
  return ch.reply({ name: '디아' }, { text: '했어', reply_to: m1.id }).then(() => {
    const f = ch.feed(dm.id);
    assert.equal(f.at(-1).from, '디아'); assert.equal(f.at(-1).replyTo, m1.id);
    assert.equal(ch.rooms().find(r => r.id === dm.id).unread, 1);
    ch.markRead(dm.id); assert.equal(ch.rooms().find(r => r.id === dm.id).unread, 0);
    assert.equal(calls.length, 2, '식구 답은 부름이 아님');
  });
});

test('방 기억 단계: 가볍게(기본 10개)·표준 25개·깊게 50개, 다른 값은 거절', t => {
  const d = tmp(t);
  const ch = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'work'), onCall: () => {} });
  const room = ch.create({ kind: 'chat', name: '긴 얘기' });
  for (let i = 0; i < 60; i++) ch.say(room.id, `글 ${i}`);
  const last = ch.say(room.id, '@디아 정리해 줘');
  assert.equal(ch.recentFor(last.id).length, 10);
  assert.equal(ch.update(room.id, { memory: 'standard' }).memory, 'standard');
  assert.equal(ch.recentFor(last.id).length, 25);
  ch.update(room.id, { memory: 'deep' }); assert.equal(ch.recentFor(last.id).length, 50);
  assert.equal(ch.update(room.id, { memory: 'light' }).memory, undefined, '기본은 저장 안 함');
  assert.equal(ch.recentFor(last.id).length, 10);
  assert.throws(() => ch.update(room.id, { memory: 'forever' }), e => e.code === 'ROOM_MEMORY');
  assert.equal(ch.recentFor(last.id, { count: 3 }).length, 3, '부르는 쪽이 정하면 그 값');
});

test('식구 답 알림 고리: 한집 방에 식구가 쓴 답을 알려 줌(앱이 @방장만 골라 폰 알림)', async t => {
  const d = tmp(t), posts = [];
  const ch = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'work'), onCall: () => {}, onBotPost: p => posts.push(p) });
  const dm = ch.create({ kind: 'dm', with: '디아' }); const m = ch.say(dm.id, '이거 해 줘');
  await ch.reply({ name: '디아' }, { text: '@방장 확인 필요해', reply_to: m.id });
  assert.equal(posts.length, 1); assert.equal(posts[0].from, '디아'); assert.equal(posts[0].room.id, dm.id); assert.match(posts[0].text, /@방장/);
});

test('한집 채팅방: 식구 답에 ↩답장하면 @ 없이 그 식구, @이 있으면 그 사람만', async t => {
  const d = tmp(t), calls = [];
  const ch = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아', '리나'], workRoot: path.join(d, 'work'), onCall: (n, id) => calls.push([n, id]) });
  const room = ch.create({ kind: 'chat', name: 'SNS' });
  const ask = ch.say(room.id, '@리나 오늘 글 뭐 올릴까');
  await ch.reply({ name: '리나' }, { text: '세 가지 골라 봤어', reply_to: ask.id });
  const ansId = ask.id + 1;   // 리나 답 번호(다음 번호)
  const r1 = ch.say(room.id, '2번 좋아', { replyTo: ansId });
  const r2 = ch.say(room.id, '@디아 검수해 줘', { replyTo: ansId });
  const r3 = ch.say(room.id, '혼잣말', { replyTo: ask.id });
  assert.deepEqual(calls.map(c => c[0]), ['리나', '리나', '디아']); void r1; void r2; void r3;
});

test('프로젝트: 폴더는 작업 루트/projects 안, 일 폴더 = 프로젝트 폴더; 첨부는 그 폴더 첨부/에(이름 검사·겹치면 번호)', t => {
  const d = tmp(t);
  const ch = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'work') });
  const pr = ch.create({ kind: 'project', name: '제니 3화' });
  assert.equal(pr.folder, path.join(d, 'work', 'projects', '제니_3화-' + pr.id.slice(0, 6)));
  assert.notEqual(ch.create({ kind: 'project', name: '제니_3화' }).folder, pr.folder, '비슷한 이름도 폴더는 따로');
  assert.throws(() => ch.create({ kind: 'project', name: '../밖' }), e => e.code === 'ROOM_NAME');
  const data = Buffer.from('메모').toString('base64');
  const m = ch.say(pr.id, '@디아 정리해 줘', { files: [{ name: 'a.txt', data }, { name: 'a.txt', data }] });
  assert.equal(ch.folderFor(m.id), pr.folder);
  assert.deepEqual(m.files, ['첨부/a.txt', '첨부/a(1).txt']);
  assert.equal(fs.readFileSync(path.join(pr.folder, '첨부', 'a(1).txt'), 'utf8'), '메모');
  assert.match(ch.reader('디아')(m.id).text, /첨부: 첨부\/a\.txt/);
  for (const bad of ['../x.txt', '.env', 'a/b.txt', 'con:x']) assert.throws(() => ch.say(pr.id, 'x', { files: [{ name: bad, data }] }), e => e.code === 'FILE_NAME', bad);
  const chat = ch.create({ kind: 'chat', name: '방' });
  const m2 = ch.say(chat.id, '@디아 x', { files: [{ name: 'b.txt', data }] });
  assert.equal(ch.folderFor(m2.id), path.join(d, 'work', 'job-' + m2.id));
  assert.ok(fs.existsSync(path.join(d, 'work', 'job-' + m2.id, '첨부', 'b.txt')));
  // 다시 열어도 그대로
  const again = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => ['디아'], workRoot: path.join(d, 'work') });
  assert.equal(again.feed(pr.id).length, 1); assert.equal(again.folderFor(m.id), pr.folder);
});

test('방장 규칙: 돈·공개·삭제는 늘 묻기로 잠김("해도 됨"에 넣으면 거절), 안내 글에 들어감; 아바타는 그림 파일만', t => {
  const d = tmp(t);
  const p = createPrefs({ local: d });
  assert.throws(() => p.saveRules({ allow: ['파일 삭제는 그냥 해'] }), e => e.code === 'RULE_LOCKED');
  assert.throws(() => p.saveRules({ allow: ['유튜브에 업로드'] }), e => e.code === 'RULE_LOCKED');
  p.saveRules({ ask: ['새 라이브러리 설치'], allow: ['작업 폴더 안 파일 이름 바꾸기'] });
  const txt = p.rulesText();
  assert.match(txt, /돈이 드는 일/); assert.match(txt, /새 라이브러리 설치/); assert.match(txt, /파일 이름 바꾸기/);
  assert.equal(p.save({ theme: 'dark', fontSize: 17, colors: { 디아: '#123456' } }).theme, 'dark');
  assert.throws(() => p.save({ theme: 'neon' }), e => e.code === 'PREF_THEME');
  assert.throws(() => p.save({ colors: { 디아: 'red;}' } }), e => e.code === 'PREF_COLOR');
  const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(20)]);
  assert.equal(sniff(png), 'png');
  p.setAvatar('디아', png.toString('base64'));
  assert.equal(p.avatarFile('디아').type, 'image/png');
  assert.throws(() => p.setAvatar('디아', Buffer.from('<svg onload=alert(1)>').toString('base64')), e => e.code === 'AVATAR_TYPE');
  assert.throws(() => p.setAvatar('../x', png.toString('base64')), e => e.code === 'AVATAR_NAME');
  assert.equal(p.removeAvatar('디아'), true); assert.equal(p.avatarFile('디아'), null);
});

test('검토함 보기: 폴더 밖·.git·링크는 못 읽음, 큰 파일·바이너리는 내용 없이', t => {
  const d = tmp(t), folder = path.join(d, 'job-1');
  fs.mkdirSync(path.join(folder, '.git'), { recursive: true }); fs.mkdirSync(path.join(folder, 'sub'));
  fs.writeFileSync(path.join(folder, 'sub', 'a.txt'), '안녕'); fs.writeFileSync(path.join(folder, 'bin'), Buffer.from([1, 0, 2]));
  fs.writeFileSync(path.join(folder, 'report.md'), '기록\n- 파일: ["sub/a.txt"]\n');
  fs.writeFileSync(path.join(d, 'secret.txt'), 'no');
  const rep = path.join(d, 'reports'); fs.mkdirSync(rep); fs.writeFileSync(path.join(rep, 'job-1.md'), '기록\n- 파일: ["sub/a.txt"]\n');
  const jv = createJobView({ reportDir: rep }), row = { id: 1, folder };
  fs.mkdirSync(path.join(d, 'outside')); fs.writeFileSync(path.join(d, 'outside', 'o.txt'), 'no');
  try { fs.symlinkSync(path.join(d, 'outside'), path.join(folder, 'lnk'), 'dir'); assert.throws(() => jv.read(row, 'lnk/o.txt'), e => e.code === 'FILE_PATH', '링크 폴더 너머'); } catch (e) { if (e.code !== 'EPERM') throw e; }
  assert.deepEqual(jv.changedFiles(jv.report(row)), ['sub/a.txt']);
  assert.deepEqual(jv.files(row).map(f => f.path).sort(), ['bin', 'report.md', 'sub/a.txt']);
  assert.equal(jv.report(row).includes('sub/a.txt'), true, '보고서는 한집 폴더 것');
  assert.equal(jv.read(row, 'sub/a.txt').text, '안녕');
  assert.equal(jv.read(row, 'bin').binary, true);
  for (const bad of ['../secret.txt', '.git/config', path.join(d, 'secret.txt'), '']) assert.throws(() => jv.read(row, bad), e => e.code === 'FILE_PATH', bad);
  assert.equal(jv.diff(row).available, false, '보고서에 SHA 없으면 diff 없음');
});

test('권한 단계 조심: 파일을 바꾸면 성공해도 늘 리뷰로', async t => {
  const dir = tmp(t, true);
  const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '디아', role: 'bot', key: 'b'.repeat(64) }];
  const st = createFakeSeratalk(members); const url = await st.listen();
  const stLocal = path.join(dir, 'st'); fs.mkdirSync(stLocal); fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ members }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ windowGate: false, owner: '방장', workRoot: path.join(dir, 'work'), port: 0,
    seratalk: { url, local: stLocal }, workers: { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0, level: 'careful' } } }));
  const app = startHanjip({ local, listen: false, log: () => {} });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });   // 끈 뒤에 지움(윈도)
  const req = (p, { method = 'GET', body, token = app.token } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...(token ? { 'x-hanjip-token': token } : {}) } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => { const b = Buffer.concat(chunks); let j; try { j = JSON.parse(b); } catch { j = null; } resolve({ status: res.statusCode, json: j, type: res.headers['content-type'] }); });
    }); r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
  });
  const room = (await req('/api/rooms/create', { method: 'POST', body: { kind: 'chat', name: '조심방' } })).json.room;
  await req('/api/send', { method: 'POST', body: { room: room.id, text: '@디아 hello.txt에 안녕 써 줘' } });
  await until(async () => (await req('/api/state')).json.jobs.some(j => j.status === 'review' || j.status === 'completed'));
  const job = (await req('/api/state')).json.jobs[0];
  assert.equal(job.status, 'review');
  await until(async () => (await req('/api/feed?room=' + room.id)).json.messages.some(m => m.from === '디아'));
  assert.match((await req('/api/feed?room=' + room.id)).json.messages.at(-1).text, /조심 단계라 바뀐 파일은 리뷰에서 확인해 주세요/);
});

test('화면: 새 방 → @디아 → 진짜 디아 일 → 그 방에 답장, 검토함 승인, 취향·규칙 저장, 아바타는 열쇠 없이 그림만', async t => {
  const dir = tmp(t, true);
  const members = [{ name: '방장', role: 'owner', key: 'a'.repeat(64) }, { name: '디아', role: 'bot', key: 'b'.repeat(64) }];
  const st = createFakeSeratalk(members); const url = await st.listen();
  const stLocal = path.join(dir, 'st'); fs.mkdirSync(stLocal); fs.writeFileSync(path.join(stLocal, 'members.json'), JSON.stringify({ members }));
  const local = path.join(dir, 'local'); fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'hanjip.json'), JSON.stringify({ windowGate: false, owner: '방장', workRoot: path.join(dir, 'work'), port: 0,
    seratalk: { url, local: stLocal }, workers: { 디아: { kind: 'claude-code', exe: path.join(__dirname, 'fake-claude.js'), keepChat: 0 } } }));
  const app = startHanjip({ local, listen: false, log: () => {} });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  t.after(async () => { app.stop(); await st.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });   // 끈 뒤에 지움(윈도)
  const req = (p, { method = 'GET', body, token = app.token } = {}) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...(token ? { 'x-hanjip-token': token } : {}) } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => { const b = Buffer.concat(chunks); let j; try { j = JSON.parse(b); } catch { j = null; } resolve({ status: res.statusCode, json: j, type: res.headers['content-type'] }); });
    }); r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
  });
  const room = (await req('/api/rooms/create', { method: 'POST', body: { kind: 'chat', name: '테스트방' } })).json.room;
  const sent = await req('/api/send', { method: 'POST', body: { room: room.id, text: '@디아 hello.txt에 안녕 윤아 써 줘' } });
  assert.equal(sent.status, 200);
  await until(async () => (await req('/api/feed?room=' + room.id)).json.messages.some(m => m.from === '디아'));
  const feed = (await req('/api/feed?room=' + room.id)).json.messages;
  assert.match(feed.at(-1).text, /^hello\.txt 만들었어\n\n\(디아 · 바뀐 파일 \d+ · 작업 #1\)$/); // 대화방 = 대화 모드
  assert.equal(feed.at(-1).replyTo, sent.json.id);
  assert.equal(st.messages.length, 0, '한집 방 글은 세라톡에 안 감');
  const s = (await req('/api/state')).json;
  assert.ok(s.rooms.some(r => r.id === 'seratalk') && s.rooms.some(r => r.id === room.id && r.unread === 1));
  // 검토함: 실패한 일 → 확인 필요 → 승인
  await req('/api/send', { method: 'POST', body: { room: room.id, text: '@디아 실패해 봐' } });
  await until(async () => (await req('/api/state')).json.jobs.some(j => j.status === 'review'));
  const rev = (await req('/api/state')).json.jobs.find(j => j.status === 'review');
  const detail = (await req('/api/job?id=' + rev.id)).json;
  assert.ok(detail.report.length > 0 && Array.isArray(detail.files));
  assert.equal((await req('/api/approve?id=' + rev.id, { method: 'POST' })).status, 200);
  assert.equal((await req('/api/state')).json.jobs.find(j => j.id === rev.id).status, 'completed');
  // 검토함 한 번에 정리: 남은 '확인 필요'를 한 번에 완료로
  await req('/api/send', { method: 'POST', body: { room: room.id, text: '@디아 실패해 봐' } });
  await until(async () => (await req('/api/state')).json.jobs.some(j => j.status === 'review'));
  assert.ok((await req('/api/state')).json.reviewTotal >= 1); // 검토함 전체 수(오래된 것 포함)
  assert.notEqual((await req('/api/approve-all', { method: 'POST' })).status, 200); // confirm 없이는 안 됨
  assert.ok((await req('/api/state')).json.jobs.some(j => j.status === 'review'));
  const all = await req('/api/approve-all', { method: 'POST', body: { confirm: true } });
  assert.equal(all.status, 200); assert.ok(all.json.done >= 1 && all.json.kept === 0);
  assert.ok(!(await req('/api/state')).json.jobs.some(j => j.status === 'review'));
  assert.equal((await req('/api/approve-all', { method: 'POST', body: { confirm: true } })).json.done, 0);
  assert.equal((await req('/api/state')).json.reviewTotal, 0);
  // 취향·규칙
  assert.equal((await req('/api/prefs', { method: 'POST', body: { theme: 'dark' } })).json.prefs.theme, 'dark');
  assert.equal((await req('/api/rules', { method: 'POST', body: { allow: ['결제는 그냥 해'] } })).status, 400);
  // 아바타: 열쇠 없이 그림만, 이상한 파일은 거절
  const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(20)]).toString('base64');
  assert.equal((await req('/api/avatar', { method: 'POST', body: { name: '디아', data: png } })).status, 200);
  const av = await req('/avatar/' + encodeURIComponent('디아'), { token: '' });
  assert.equal(av.status, 200); assert.equal(av.type, 'image/png');
  assert.equal((await req('/api/state', { token: '' })).status, 403);
  // 프로젝트 GitHub: 주소 모양이 틀리면 거절, "GitHub 없이"는 바로 빈 폴더
  assert.equal((await req('/api/rooms/create', { method: 'POST', body: { kind: 'project', name: '깃', repo: 'https://evil.com/a/b' } })).json.error, 'REPO_URL');
  const ng = (await req('/api/rooms/create', { method: 'POST', body: { kind: 'project', name: '깃없이', noGit: true, repo: 'a/b' } })).json.room;
  assert.equal(ng.repo, undefined); assert.ok(fs.existsSync(ng.folder));
  // 스킬·확장: 목록 → 적용 → 내 스킬 추가(열쇠 필요)
  const sk = (await req('/api/skills')).json; assert.ok(sk.skills.length >= 2 && sk.plugins.length > 0);
  assert.equal((await req('/api/skills/apply', { method: 'POST', body: { id: sk.skills[0].id, members: ['디아'] } })).json.applied[0], '디아');
  assert.equal((await req('/api/skills/add', { method: 'POST', body: { name: '내것', text: '# 내것\n\n> 설명\n' } })).json.id, 'local:내것');
  assert.match((await req('/api/skills/view?id=' + encodeURIComponent('local:내것'))).json.text, /설명/);
  assert.equal((await req('/api/skills/remove', { method: 'POST', body: { id: sk.skills[0].id } })).status, 400);
  assert.equal((await req('/api/skills', { token: '' })).status, 403);
  // 업데이트: 복제본이 아니면 버전만
  const up = (await req('/api/update')).json; assert.ok(['git', 'copy'].includes(up.mode) && up.version);
});

test('검토 P2: 식구가 미리 써 둔 가짜 보고서에 안 속음, 남이 만든 안내 파일은 안 덮음, 다른 사이트 요청은 막음', async t => {
  const d = tmp(t);
  const { createCliWorker } = require('../core/workers/cli-agent');
  const { createGitEvidence } = require('../core/workers/git-evidence');
  const folder = path.join(d, 'proj'); fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'CLAUDE.md'), '# 방장이 쓴 프로젝트 메모\n');
  const run = createCliWorker({ kind: 'claude-code', name: '디아', exe: path.join(__dirname, 'fake-claude.js'), evidence: createGitEvidence(), readMessage: () => ({ from: '방장', text: 'x' }) });
  await run({ messageId: 1, folder, signal: new AbortController().signal });
  assert.equal(fs.readFileSync(path.join(folder, 'CLAUDE.md'), 'utf8'), '# 방장이 쓴 프로젝트 메모\n');
  // 가짜 보고서: 작업 폴더의 report.md는 무시, 한집 폴더 것만
  const rep = path.join(d, 'rep'); fs.mkdirSync(rep);
  fs.writeFileSync(path.join(folder, 'report.md'), '- 파일: ["가짜.txt"]\n');
  fs.writeFileSync(path.join(rep, 'job-9.md'), '- 파일: ["진짜.txt"]\n');
  const jv = createJobView({ reportDir: rep });
  assert.deepEqual(jv.changedFiles(jv.report({ id: 9, folder })), ['진짜.txt']);
});

test('공개판 방장 이름: 식구 안내와 가족방 규칙은 설정된 방장 이름으로(@방장 고정 아님)', () => {
  const { rulesFor, GENERIC_RULES } = require('../hall/tools');
  const g = GENERIC_RULES('Alex').join('\n');
  assert.match(g, /@Alex/); assert.doesNotMatch(g, /serayun/); assert.ok(!g.includes(String.fromCharCode(0xc724)), '우리 집 방장 이름이 일반 규칙에 박혀 있으면 안 됨');
  let house = null; try { house = require('../hall/house-rules'); } catch { house = null; }
  if (house) assert.notEqual(rulesFor('나'), g.replace(/Alex/g, '나'));   // 우리 집 규칙 파일이 있으면 그걸 씀
  assert.match(rulesFor('나'), /나/);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'core', 'workers', 'cli-agent.js'), 'utf8');
  assert.match(src, /@\$\{owner\}/);
});

test('공통 지침(12-12): 두 길이 같은 글 — check_in은 전부, 한집이 깨우는 몸은 도구·모임 줄만 뺀 같은 번호의 줄. 11줄을 넘지 않음', () => {
  let house = null; try { house = require('../hall/house-rules'); } catch { house = null; }
  const { sharedRulesFor } = require('../hall/tools');
  if (!house) { assert.equal(sharedRulesFor('나'), '', '공개판은 안내 파일만'); return; }
  const all = house('방장'), shared = house.shared('방장');
  assert.ok(all.length <= 11, '줄을 늘리지 않는다');
  all.forEach((l, i) => assert.ok(l.startsWith(`${i + 1}. `), l.slice(0, 20)));
  for (const l of shared) assert.ok(all.includes(l), '깨우는 몸의 줄은 전부 check_in에도 있음');
  assert.equal(shared.some(l => /add_task|모임은 하루/.test(l)), false, '도구·모임 줄은 깨우는 몸에게 안 감');
  assert.match(shared.join('\n'), /남의 것을 가져오는 것을 두려워하지 않는다/);
  assert.match(shared.join('\n'), /새 프로젝트를 시작할 때는 먼저 비슷한 실제 결과물/);
  assert.equal(sharedRulesFor('방장'), shared.join('\n'));
});
