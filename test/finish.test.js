'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createLocalChannel } = require('../channels/local');
const { createFinish, guessOpen } = require('../core/finish');

function world(t, { names = ['디아', '세라'], pages = [], ...opts } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-fin-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  let clock = Date.parse('2026-12-22T01:00:00Z'), stop = false; const seen = [];
  const rooms = createLocalChannel({ dir: path.join(d, 'data'), owner: '방장', workers: () => names, workRoot: path.join(d, 'w') });
  const r = rooms.create({ kind: 'project', name: '장보기' });
  const page = { run: async (f, o) => { seen.push({ f, checks: o.checks }); const p = pages.shift() || {}; const res = { opened: 'ok', why: '', errors: [], outline: { title: '장보기', text: '무엇을 살까요', controls: [{ tag: 'button', type: '', name: '추가', id: '' }] }, shot: '', checks: o.checks.map(c => ({ what: c.what, result: 'ok', note: '' })), ...p };
    if (p.bad) res.checks = o.checks.map((c, i) => ({ what: c.what, result: i < p.bad ? 'fail' : 'ok', note: i < p.bad ? '"우유"이(가) 화면에 안 보임' : '' })); return res; } };
  const make = () => createFinish({ file: path.join(d, 'data', 'finish.json'), shotDir: path.join(d, 'shots'), rooms, names: () => names, page, now: () => clock, setTimer: null, stopped: () => stop, ...opts });
  const fin = make(), asks = () => rooms.feed(r.id, 200).filter(m => m.role === 'owner'), last = () => asks().at(-1);
  const put = (n, v) => { fs.mkdirSync(path.join(r.folder, path.dirname(n)), { recursive: true }); fs.writeFileSync(path.join(r.folder, n), typeof v === 'string' ? v : JSON.stringify(v)); };
  const reply = async (from, text, f = fin) => { const ok = f.onReply({ roomId: r.id, from, replyTo: last().id, text }); await f.idle(r.id); return ok; };
  return { d, r, rooms, fin, make, asks, last, put, reply, seen, st: () => fin.status(r.id), tick: m => { clock += m * 60e3; fin.tick(); }, setStop: v => { stop = v; }, notes: () => rooms.feed(r.id, 200).filter(m => m.role === 'system').map(m => m.text) };
}
const CK = { checks: [{ what: '우유를 넣으면 보인다', steps: [{ do: 'type', target: '무엇을 살까요', value: '우유' }, { do: 'click', target: '추가' }, { do: 'see', value: '우유' }] }, { what: '다시 열어도 남는다', steps: [{ do: 'reopen' }, { do: 'see', value: '우유' }] }] };

test('끝까지: 만들기 → 한집이 열어 봄 → 다른 멤버가 확인을 정함 → 안 되면 고치기 → 되면 다 됨', async t => {
  const w = world(t, { pages: [{}, { bad: 1 }, {}] });
  w.fin.start({ roomId: w.r.id, goal: '장보기 목록', maker: '디아', checker: '세라' });
  assert.match(w.last().text, /^@디아 만들기 · 장보기 목록/); assert.deepEqual(w.last().mentions, ['디아']); assert.equal(w.last().auto.id, 'finish');
  w.put('index.html', '<h1>장보기</h1>'); w.put('.hanjip/finish.json', { open: 'index.html', how: '적고 추가를 눌러요' });
  assert.equal(await w.reply('디아', '다 됐어!\n\n(디아 · 작업 #3)'), true);
  assert.match(w.last().text, /^@세라 확인할 것 정하기/); assert.match(w.last().text, /button "추가"/); assert.equal(w.st().step, 'check');
  w.put('.hanjip/check.json', CK); await w.reply('세라', '두 가지 적었어');
  assert.match(w.last().text, /^@디아 고치기 1\/4 · 1가지가 안 돼요/); assert.match(w.last().text, /우유를 넣으면 보인다 → "우유"/);
  assert.ok(!fs.existsSync(path.join(w.r.folder, '.hanjip', 'finish.json')), '옛 보고는 지우고 다시 받음');
  await w.reply('디아', '고쳤어');   // 보고 파일을 안 써도 index.html을 찾아 연다
  const s = w.st(); assert.equal(s.step, 'done'); assert.equal(s.on, false); assert.deepEqual(s.checks.map(c => c.result), ['ok', 'ok']);
  assert.equal(w.asks().length, 3, '확인 목록은 다시 안 물음'); assert.equal(w.seen.at(-1).checks.length, 2);
  assert.match(w.notes().at(-1), /한집이 직접 열어서 2가지를/); assert.equal(w.fin.openFile(w.r.id), fs.realpathSync(path.join(w.r.folder, 'index.html')));
});
test('끝까지: 본 것이 없으면 "다 됐어요"라고 하지 않는다', async t => {
  const a = world(t, { pages: [{ opened: 'unknown', why: 'no-browser' }] });
  a.fin.start({ roomId: a.r.id, goal: 'g', maker: '디아' }); a.put('index.html', 'x'); await a.reply('디아', '완벽하게 됐어'); assert.equal(a.st().step, 'unseen'); assert.match(a.notes().at(-1), /직접 확인하지는 못했어요/);
  const b = world(t); b.fin.start({ roomId: b.r.id, goal: 'g', maker: '디아' }); b.put('.hanjip/finish.json', { open: '', how: 'node a.js' }); await b.reply('디아', '됐어'); assert.equal(b.st().step, 'unseen'); assert.equal(b.st().unseen, 'no-page'); assert.equal(b.st().how, 'node a.js');
  const c = world(t); c.fin.start({ roomId: c.r.id, goal: 'g', maker: '디아' }); c.put('index.html', 'x'); await c.reply('디아', '됐어'); await c.reply('세라', '잘 되는 것 같아'); assert.match(c.last().text, /확인 목록을 찾지 못했어/); await c.reply('세라', '진짜 잘 돼'); assert.equal(c.st().step, 'unseen');
  const e = world(t); e.fin.start({ roomId: e.r.id, goal: 'g', maker: '디아' }); e.put('index.html', 'x'); await e.reply('디아', '됐어'); await e.reply('세라', '적었어\n```json\n' + JSON.stringify(CK) + '\n```'); assert.equal(e.st().step, 'done', '답에 적은 목록도 받음');
});
test('끝까지: 파일 없음·빈 화면·오류는 확인할 멤버를 부르기 전에 만든 멤버에게 바로 돌아간다', async t => {
  const w = world(t, { pages: [{ opened: 'fail', why: 'blank' }, { opened: 'fail', why: 'errors', errors: ['ReferenceError: foo'] }] });
  w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아', checker: '세라' }); await w.reply('디아', '됐어'); assert.match(w.last().text, /고치기 1\/4 · 열 파일이 없어요/);
  w.put('index.html', ''); await w.reply('디아', '됐어'); assert.match(w.last().text, /2\/4 · 열었더니 빈 화면/); await w.reply('디아', '됐어'); assert.match(w.last().text, /3\/4 · 열자마자 오류[\s\S]*foo/);
  assert.ok(w.asks().every(m => m.mentions[0] === '디아')); assert.equal(w.st().step, 'make');
});
test('끝까지: 같은 곳에서 두 번 막히면 확인 방법을 한 번 다시 묻고, 그래도 같으면 사람에게', async t => {
  const w = world(t, { pages: [{}, { bad: 1 }, { bad: 1 }, { bad: 1 }, { bad: 1 }] });
  w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아', checker: '세라' }); w.put('index.html', 'x'); await w.reply('디아', '됐어');
  w.put('.hanjip/check.json', CK); await w.reply('세라', 'ㅇ'); w.put('index.html', 'y'); await w.reply('디아', '단추 이름이 "넣기"야');
  assert.match(w.last().text, /^@세라 확인할 것 정하기[\s\S]*두 번 똑같이 막혔어[\s\S]*단추 이름이 "넣기"야/);
  w.put('.hanjip/check.json', CK); await w.reply('세라', '정말 안 돼'); await w.reply('디아', '몰라'); const s = w.st(); assert.equal(s.step, 'stuck'); assert.equal(s.why, 'same'); assert.equal(s.checks[0].result, 'fail');
  w.fin.resume(w.r.id); assert.match(w.last().text, /^@디아 고치기 1\/4/); assert.equal(w.st().on, true);
});
test('끝까지: 로그인·한도로 멈추면 [이어서]가 같은 자리에서, 껐다 켜도 이어진다', async t => {
  const w = world(t); w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아', checker: '세라' }); const first = w.last().text;
  await w.reply('디아', '(디아: 이 PC에서 아직 로그인이 안 돼 있어요. [로그인 창 열기]를 눌러 주세요.)'); assert.equal(w.st().why, 'login'); assert.equal(w.st().on, false); assert.match(w.notes().at(-1), /로그인 전이라/);
  const again = w.make(); again.resume(w.r.id); assert.equal(w.last().text, first); assert.equal(again.status(w.r.id).step, 'make');
  w.put('index.html', 'x'); await w.reply('디아', '됐어', again); assert.equal(again.status(w.r.id).step, 'check');
  await w.reply('세라', '⏸ 너무 자주 불러서 약 5분 뒤에'); assert.equal(again.status(w.r.id).on, true);
});
test('끝까지: 비상정지면 쉬고 풀리면 이어서 · 답 없으면 멈춤 · 두 번 못 켬 · 열쇠 든 목표 거절 · 멤버 하나면 새 대화로 확인', async t => {
  const w = world(t, { names: ['디아'] }); w.setStop(true);
  assert.throws(() => w.fin.start({ roomId: w.r.id, goal: 'sk-ant-api03-' + 'a'.repeat(90), maker: '디아' }), /SECRET/); assert.throws(() => w.fin.start({ roomId: w.r.id, goal: 'g', maker: '없음' }), /FINISH_MEMBER/);
  w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아', checker: '세라' }); assert.equal(w.asks().length, 0); assert.throws(() => w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아' }), /FINISH_BUSY/);
  w.setStop(false); w.tick(1); assert.equal(w.asks().length, 1); w.put('index.html', 'x'); await w.reply('디아', '됐어'); assert.equal(w.last().fresh, true); assert.equal(w.st().checker, '디아');
  w.tick(61); assert.equal(w.st().why, 'silent'); w.fin.resume(w.r.id); w.fin.stop(w.r.id); assert.equal(w.st().step, 'stopped'); assert.equal(await w.reply('디아', '늦은 답'), false);
});
test('끝까지: 한 번 만든 것에 더하기 — 전에 만든 것을 알려 주고 이어서', async t => {
  const w = world(t); w.fin.start({ roomId: w.r.id, goal: '장보기 목록', maker: '디아', checker: '세라' }); w.put('index.html', 'x'); await w.reply('디아', 'ㅇ'); w.put('.hanjip/check.json', CK); await w.reply('세라', 'ㅇ'); assert.equal(w.st().step, 'done');
  w.fin.start({ roomId: w.r.id, goal: '지우기 단추 더하기', maker: '디아', checker: '세라' }); assert.match(w.last().text, /더 고치기 · 지우기 단추 더하기[\s\S]*전에 만든 것\]\n- 장보기 목록/);
});
test('끝까지: 여는 파일은 프로젝트 폴더 안만', async t => {
  const w = world(t); fs.writeFileSync(path.join(w.d, 'out.html'), 'x'); w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아' });
  w.put('.hanjip/finish.json', { open: '../../out.html' }); await w.reply('디아', 'ㅇ'); assert.match(w.last().text, /열 파일이 없어요/); assert.equal(w.fin.openFile(w.r.id), null); assert.equal(guessOpen(fs, w.r.folder), '');
});
test('끝까지: 다른 앱에서 하던 대화는 폴더에 자료로 두고 먼저 읽게 한다 — 섞인 열쇠는 가리고 너무 길면 거절', t => {
  const w = world(t); assert.throws(() => w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아', talk: 'x'.repeat(200001) }), /FINISH_TALK/);
  w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아', talk: '나: 파란색이 좋아\nAI: 알겠어요\n키 ghp_' + 'a1B2'.repeat(9) });
  assert.match(fs.readFileSync(path.join(w.r.folder, '가져온_대화.md'), 'utf8'), /파란색이 좋아[\s\S]*\[가림:github\]/); assert.match(w.last().text, /가져온_대화\.md 를 먼저 읽어/); assert.doesNotMatch(w.last().text, /파란색/);
});
test('끝까지: 눌러서 알 수 없는 것이 남으면 "다 됐어요"라고 하지 않고 직접 해 볼 것을 적는다(12-22 진짜 시험: 사진 이름 바꾸기)', async t => {
  const w = world(t); w.fin.start({ roomId: w.r.id, goal: '사진 이름을 날짜로', maker: '디아', checker: '세라' }); w.put('index.html', 'x'); await w.reply('디아', 'ㅇ');
  assert.match(w.last().text, /"cannot"/); w.put('.hanjip/check.json', { ...CK, cannot: ['진짜 사진 폴더를 골라 이름이 바뀌는지', 7, ''] }); await w.reply('세라', 'ㅇ');
  assert.equal(w.st().step, 'done'); assert.deepEqual(w.st().byHand, ['진짜 사진 폴더를 골라 이름이 바뀌는지']); assert.doesNotMatch(w.notes().at(-1), /다 됐어요 — 한집이/); assert.match(w.notes().at(-1), /직접 해 봐야 아는 것이 1가지/);
});
test('끝까지: 만든 멤버가 파일을 안 고치고 "확인이 틀렸다"고 하면 바로 확인을 다시 정한다 · 못 읽은 확인은 빼지 않고 못 봄으로', async t => {
  const w = world(t, { pages: [{}, { bad: 1 }, { bad: 2 }] }); w.fin.start({ roomId: w.r.id, goal: 'g', maker: '디아', checker: '세라' }); w.put('index.html', 'x'); await w.reply('디아', 'ㅇ');
  w.put('.hanjip/check.json', { checks: [...CK.checks, { what: '소리가 난다', steps: [{ do: 'listen' }] }] }); await w.reply('세라', 'ㅇ'); assert.match(w.last().text, /^@디아 고치기 1/); assert.equal(w.seen.at(-1).checks.length, 3); assert.equal(w.seen.at(-1).checks[2].steps.length, 0);
  await w.reply('디아', '순서가 반대인 게 맞아'); assert.match(w.last().text, /^@세라 확인할 것 정하기[\s\S]*순서가 반대인 게 맞아/);
});
test('끝까지: 다음 한마디(루나 #6935)와 고치기 전으로 — 새로 생긴 파일까지 되돌리고, 한 번 더 누르면 다시 고친 모습으로', async t => {
  const w = world(t); w.fin.start({ roomId: w.r.id, goal: '투표판', maker: '디아', checker: '세라' }); w.put('index.html', '처음'); w.put('진행기록.md', '기록1'); await w.reply('디아', 'ㅇ');
  assert.match(w.last().text, /"next"/); w.put('.hanjip/check.json', { ...CK, next: ['마감 시간도 넣어 줘', 3, '  색을  바꿔 줘 ', 'a', 'b'] }); await w.reply('세라', 'ㅇ');
  assert.deepEqual(w.st().next, ['마감 시간도 넣어 줘', '색을 바꿔 줘', 'a']); assert.equal(w.st().canUndo, false); assert.throws(() => w.fin.undo(w.r.id), /FINISH_NONE/);
  w.fin.start({ roomId: w.r.id, goal: '마감 시간도 넣어 줘', maker: '디아', checker: '세라' }); assert.equal(w.st().canUndo, false, '일하는 중엔 안 됨'); assert.throws(() => w.fin.undo(w.r.id), /FINISH_NONE/);
  w.put('index.html', '고침'); w.put('img/new.svg', '<svg/>'); w.put('진행기록.md', '기록2'); await w.reply('디아', 'ㅇ'); w.put('.hanjip/check.json', CK); await w.reply('세라', 'ㅇ'); assert.equal(w.st().canUndo, true);
  const rd = f => { try { return fs.readFileSync(path.join(w.r.folder, f), 'utf8'); } catch { return null; } };
  w.fin.undo(w.r.id); assert.equal(rd('index.html'), '처음'); assert.equal(rd('img/new.svg'), null); assert.equal(rd('진행기록.md'), '기록2', '기록은 그대로'); assert.equal(w.st().goal, '투표판'); assert.equal(w.st().step, 'done');
  w.fin.undo(w.r.id); assert.equal(rd('index.html'), '고침'); assert.equal(rd('img/new.svg'), '<svg/>'); assert.equal(w.st().goal, '마감 시간도 넣어 줘');
  w.fin.undo(w.r.id); w.fin.start({ roomId: w.r.id, goal: '색을 바꿔 줘', maker: '디아', checker: '세라' }); assert.deepEqual(w.last().text.match(/- 투표판[\s\S]*?\n\n/)[0].includes('마감'), false, '되돌린 것은 만든 것에 안 들어감');
});
test('대화로 만든 화면도 열 수 있다: 끝까지 만들기를 안 쓴 프로젝트에 index.html이 있으면 상태가 알려 준다', t => {
  const w = world(t); assert.deepEqual(w.st(), { on: false, step: '', open: '' });
  w.put('index.html', '<h1>당번표</h1>'); assert.deepEqual(w.st(), { on: false, step: '', open: 'index.html' });
  assert.equal(w.fin.openFile(w.r.id), fs.realpathSync(path.join(w.r.folder, 'index.html')));
});
