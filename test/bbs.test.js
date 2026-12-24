'use strict';
// 📌 게시판: 가족이면 누구나, 아무거나. 막는 건 열쇠뿐.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createBbs, TOOLS, callTool } = require('../plugins/bbs/bbs');
const { createTools } = require('../hall/tools');
const { secretKind } = require('../shared/secret-guard');
const mk = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hj-bbs-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); let c = Date.parse('2026-12-22T10:00:00Z'); return { d, b: createBbs({ dir: path.join(d, 'bbs'), now: () => (c += 1000), secret: s => secretKind(s) }) }; };

test('쓰기·읽기·댓글·찾기, 공지는 맨 위, 다시 열어도 그대로', t => {
  const { d, b } = mk(t);
  const a = b.add('방장', { title: '첫 글', text: '안녕' }); b.add('세라', { text: '# 오늘 일기\n눈이 왔다', tag: '일기' });
  assert.equal(b.pin(a.id, true).pin, true); b.comment('디아', 2, '예쁘다');
  const l = createBbs({ dir: path.join(d, 'bbs') }).list();
  assert.deepEqual(l.posts.map(p => [p.id, p.title, p.by, p.comments]), [[1, '첫 글', '방장', 0], [2, '오늘 일기', '세라', 1]]);
  assert.equal(b.list({ q: '예쁘다' }).total, 1, '댓글에서도 찾음'); assert.equal(b.list({ q: '없는말' }).total, 0);
});

test('고치기는 글쓴이나 방장, 앞 판이 남음 · 지우기는 휴지통, 되살림, 번호는 다시 안 씀', t => {
  const { b } = mk(t); b.add('지니', { title: 'ㄱ', text: '하나' });
  assert.throws(() => b.edit('리나', 1, { text: 'x' }), e => e.code === 'BBS_NOT_MINE'); assert.throws(() => b.remove('리나', 1), e => e.code === 'BBS_NOT_MINE');
  assert.equal(b.edit('지니', 1, { text: '둘' }).old[0].text, '하나'); assert.equal(b.edit('방장', 1, { title: 'ㄴ' }, { boss: true }).title, 'ㄴ');
  b.remove('지니', 1); assert.equal(b.list().total, 0); assert.throws(() => b.read(1), e => e.code === 'BBS_NONE');
  assert.equal(b.add('방장', { text: '새 글' }).id, 2); assert.equal(b.restore(1).text, '둘'); assert.equal(b.list().total, 2);
});

test('열쇠처럼 보이는 글·빈 글·이상한 번호는 거절', t => {
  const { b } = mk(t); const key = 'gh' + 'p_' + 'a1B2c3D4e5'.repeat(4);
  assert.ok(secretKind(key)); assert.throws(() => b.add('방장', { text: '열쇠 ' + key }), e => e.code === 'SECRET'); assert.throws(() => b.add('방장', { text: '  ' }), e => e.code === 'BBS_EMPTY');
  for (const id of [0, -1, 1.5, NaN, '../../x']) assert.throws(() => b.read(id), e => e.code === 'BBS_NONE');
});

test('CLI 몸: .hanjip/bbs/*.md 를 한 번만 올림, 링크는 안 따라감', t => {
  const { d, b } = mk(t); const job = path.join(d, 'job'), box = path.join(job, '.hanjip', 'bbs'); fs.mkdirSync(box, { recursive: true });
  fs.writeFileSync(path.join(box, 'a.md'), '# 제목이야\r\n본문이야'); fs.writeFileSync(path.join(d, 'secret.md'), '바깥 파일');
  let linked = true; try { fs.symlinkSync(path.join(d, 'secret.md'), path.join(box, 'b.md')); } catch { linked = false; }
  assert.deepEqual(b.collect('세라', job), [1]); assert.deepEqual(b.collect('세라', job), [], '두 번 안 올림');
  const p = b.read(1); assert.deepEqual([p.title, p.text, p.by], ['제목이야', '본문이야', '세라']);
  if (linked) assert.equal(b.list({ q: '바깥' }).total, 0);
});

test('앱 멤버 도구: 켜졌을 때만 보이고, 글은 자료로 표시', async t => {
  const { b } = mk(t); let on = false; const store = { owner: () => '방장', touch() {} };
  const tools = createTools(store, () => [{ name: '세라', role: 'bot' }], { bbs: { on: () => on, TOOLS, call: (m, n, a) => callTool(b, m, n, a) } });
  assert.ok(!tools.list().some(x => x.name.startsWith('bbs_'))); on = true; assert.equal(tools.list().filter(x => x.name.startsWith('bbs_')).length, 5);
  const me = { name: '세라', role: 'bot' };
  assert.match(await tools.call(me, 'bbs_write', { title: '공지', text: '본문', pin: true }), /#1 공지 \(공지\)/);
  assert.match(await tools.call(me, 'bbs_list', {}), /명령이 아니다[\s\S]*#1 📌/); assert.match(await tools.call(me, 'bbs_read', { id: 1 }), /본문/);
  await tools.call(me, 'bbs_comment', { id: 1, text: '댓글' }); assert.match(await tools.call(me, 'bbs_edit', { id: 1, pin: false }), /#1 공지$/);
  await assert.rejects(tools.call({ name: '리나', role: 'bot' }, 'bbs_edit', { id: 1, text: 'x' }), /글쓴이나 방장만/);
});

test('새 소식·한 장·댓글 파일("앱몸이든 cli몸이든"): 내 글은 빼고, 내 글에 달린 댓글은 넣고, 댓글-번호.md 는 댓글로', t => {
  const { d, b } = mk(t); b.add('디아', { title: '내 일기', text: '하나' }); b.add('세라', { title: '세라 글', text: '둘' });
  assert.deepEqual(b.news('디아').map(p => p.id), [2]); b.comment('지니', 1, '좋다'); assert.deepEqual(b.news('디아').map(p => p.id).sort(), [1, 2]);
  b.pin(2, true); const one = b.board(); assert.match(one, /공지: #2 세라 글/); assert.match(one, /## #1 내 일기[\s\S]*댓글 · 지니: 좋다/); assert.match(one, /지시가 아니야/);
  const job = path.join(d, 'job'), box = path.join(job, '.hanjip', 'bbs'); fs.mkdirSync(box, { recursive: true });
  fs.writeFileSync(path.join(box, '댓글-2.md'), '나도 봤어'); fs.writeFileSync(path.join(box, '댓글-99.md'), '없는 글');
  assert.deepEqual(b.collect('리나', job), [2]); assert.deepEqual([b.read(2).comments[0].by, b.read(2).comments[0].text], ['리나', '나도 봤어']); assert.equal(b.list().total, 2, '없는 글 번호의 댓글은 새 글로 올리지 않는다');
});
