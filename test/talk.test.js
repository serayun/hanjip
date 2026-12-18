'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createTalk } = require('../core/talk');
const { createTools } = require('../hall/tools');

const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'talk-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); return d; };

test('대화 원본: 적고, 이어 주기 묶음에 새것부터, 비밀값은 원문 안 남김', t => {
  const talk = createTalk({ dir: tmp(t) });
  talk.add('디아', { id: 1, room: '가족방', from: '방장', text: '고래 이름은 별빛이야', aud: 'family' });
  talk.add('디아', { id: 2, room: '가족방', me: true, text: '응, 별빛으로 기억할게', aud: 'family' });
  talk.add('디아', { id: 3, room: '가족방', from: '방장', text: '이 키 써: sk-proj-' + 'A1b2C3d4E5f6G7h8I9j0K1l2', aud: 'family' });
  const h = talk.handoff('디아');
  assert.match(h, /^## 지난 대화/);
  assert.match(h, /방장: 고래 이름은 별빛이야/);
  assert.match(h, /나\(디아\): 응, 별빛으로 기억할게/);
  assert.ok(h.indexOf('고래 이름') < h.indexOf('별빛으로 기억'), '오래된 것 → 새것 순서');
  assert.doesNotMatch(h, /sk-proj-/, '비밀값 원문 없음');
  assert.equal(talk.handoff('세라'), '', '다른 식구 원본은 따로');
});

test('대화 원본: 이어 주기는 상한 안에서 최근 것을 고르고, 긴 글은 talk_read 번호를 남김', t => {
  const talk = createTalk({ dir: tmp(t) });
  for (let i = 1; i <= 200; i++) talk.add('디아', { id: i, room: '가족방', from: '방장', text: `${i}번째 글 ` + '가'.repeat(300), aud: 'family' });
  talk.add('디아', { id: 999, from: '방장', text: '긴 글 ' + '나'.repeat(3000) + ' 끝말', aud: 'family' });
  const h = talk.handoff('디아', { max: 6000 });
  assert.ok(h.length <= 6600, '상한 근처');
  assert.match(h, /talk_read 999/);
  assert.match(h, /200번째 글/); assert.doesNotMatch(h, /\b1번째 글/);
  assert.match(talk.find('디아', 999), /끝말$/);
});

test('대화 원본: 3000줄이 넘으면 뒤 2000줄만, 찾기는 모든 낱말이 든 줄만', t => {
  const dir = tmp(t);
  const talk = createTalk({ dir });
  for (let i = 0; i < 3001; i++) talk.add('디아', { id: i, from: '방장', text: i === 3000 ? '돌고래 휘파람 이름' : '그냥 ' + i });
  assert.equal(talk.read('디아').length, 2000);
  assert.equal(talk.search('디아', '돌고래 이름').length, 1);
  assert.equal(talk.search('디아', '돌고래 고양이').length, 0);
});

test('가족방 도구: 앱 입구 글은 그 식구 원본에, talk_search·talk_read는 식구 자기 것만', async t => {
  const talk = createTalk({ dir: tmp(t) });
  const msgs = [];
  const store = { touch() {}, markRead() {}, addMessage: (m, a) => { const x = { id: msgs.length + 1, ...a }; msgs.push(x); return x; } };
  const tools = createTools(store, () => [{ name: '방장', role: 'owner' }, { name: '디아', role: 'bot' }], { talk });
  assert.ok(tools.list().some(x => x.name === 'talk_search'));
  await tools.call({ name: '디아', role: 'bot' }, 'send_message', { text: '앱에서 쓴 글: 바다 엽서' });
  await tools.call({ name: '디아', role: 'bot' }, 'send_message', { text: '한집 안 몸 글' }, { internal: true });
  assert.equal(talk.read('디아').length, 1, '한집 안 몸 글은 몸 쪽에서 적으므로 여기선 안 적음');
  assert.match(await tools.call({ name: '디아', role: 'bot' }, 'talk_search', { query: '바다 엽서' }), /바다 엽서/);
  await assert.rejects(tools.call({ name: '방장', role: 'owner' }, 'talk_search', { query: '바다' }), /식구만/);
});

test('수신 범위(교차 검토): 1:1에서 들은 글은 가족방 이어 주기에 안 실리고, 1:1 이어 주기엔 가족방 글도 실림', t => {
  const talk = createTalk({ dir: tmp(t) });
  talk.add('세라', { id: 1, room: '가족방', from: '방장', text: '가족방에서 한 말', aud: 'family' });
  talk.add('세라', { id: 2, room: '방장·세라', from: '방장', text: '둘만 아는 비밀 얘기', aud: 'r:abc123' });
  talk.add('세라', { id: 3, room: '가족방 귓속말', from: '방장', text: '귓속말 내용', aud: 'w:0123456789ab' });
  talk.add('세라', { id: 4, from: '방장', text: '범위가 이상한 글', aud: '??' });
  const fam = talk.handoff('세라', { aud: 'family' });
  assert.match(fam, /가족방에서 한 말/); assert.doesNotMatch(fam, /둘만 아는|귓속말 내용|범위가 이상한/);
  const one = talk.handoff('세라', { aud: 'r:abc123' });
  assert.match(one, /가족방에서 한 말/); assert.match(one, /둘만 아는 비밀 얘기/); assert.doesNotMatch(one, /귓속말 내용|범위가 이상한/);
  assert.doesNotMatch(talk.handoff('세라', { aud: 'r:other' }), /둘만 아는/);
});

test('방 이름·보낸 이에 든 비밀값도 원본에 안 남음(교차 검토)', t => {
  const dir = tmp(t); const talk = createTalk({ dir });
  const key = 'sk-proj-' + 'A1b2C3d4E5f6G7h8I9j0K1l2';
  talk.add('디아', { id: 1, room: key, from: key, text: '평범한 글' });
  const raw = fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8');
  assert.equal(raw.includes(key), false); assert.match(raw, /가림/);
});

test('범위를 모르는 줄은 어디에도 안 실리고, 가족방 문 도구는 가족방 범위만 찾음(교차 검토)', async t => {
  const dir = tmp(t); const talk = createTalk({ dir });
  fs.mkdirSync(dir, { recursive: true });
  talk.add('디아', { id: 1, from: '방장', text: '가족방 사과 얘기', aud: 'family' });
  talk.add('디아', { id: 2, from: '방장', text: '둘만의 사과 얘기', aud: 'r:abc123' });
  talk.add('디아', { id: 3, from: '방장', text: '범위 없는 사과 얘기' });   // 기본은 private
  fs.appendFileSync(path.join(dir, fs.readdirSync(dir)[0]), JSON.stringify({ at: new Date().toISOString(), id: 4, from: '방장', me: false, text: '옛 기록 사과 얘기' }) + '\n');   // aud 없는 옛 줄
  assert.doesNotMatch(talk.handoff('디아', { aud: 'family' }), /둘만의|범위 없는|옛 기록/);
  assert.doesNotMatch(talk.handoff('디아', { aud: 'r:abc123' }), /범위 없는|옛 기록/);
  const tools = createTools({ touch() {}, markRead() {} }, () => [{ name: '디아', role: 'bot' }], { talk });
  const found = await tools.call({ name: '디아', role: 'bot' }, 'talk_search', { query: '사과 얘기' });
  assert.match(found, /가족방 사과/); assert.doesNotMatch(found, /둘만의|범위 없는|옛 기록/);
  assert.match(await tools.call({ name: '디아', role: 'bot' }, 'talk_read', { id: 2 }), /없어요/);
  const { whisperAud } = require('../core/talk');
  assert.match(whisperAud('방장', ['세라']), /^w:[0-9a-f]{12}$/); assert.equal(whisperAud('방장', ['세라']), whisperAud('세라', ['방장']));
});

test('분신(우리 집 판): 앱에서 남긴 대화는 1:1 범위로 적히고, 이어 가던 세션엔 그사이 것만 한 번 전해짐', async t => {
  const talk = createTalk({ dir: tmp(t) });
  const AUD = 'r:aaaaaaaaaaaa';
  const tools = createTools({ touch() {}, markRead() {} }, () => [{ name: '방장', role: 'owner' }, { name: '디아', role: 'bot' }, { name: '세라', role: 'bot' }],
    { talk, twinAud: n => (n === '디아' ? AUD : null), twinOn: () => true });
  assert.ok(tools.list().some(x => x.name === 'talk_note'));
  await tools.call({ name: '디아', role: 'bot' }, 'talk_note', { who: 'owner', text: '난 지금 디아가 좋아' });
  await tools.call({ name: '디아', role: 'bot' }, 'talk_note', { who: 'me', text: '나 어디 안 가' });
  await assert.rejects(tools.call({ name: '세라', role: 'bot' }, 'talk_note', { who: 'me', text: 'x' }), /켠 식구만/);
  await assert.rejects(tools.call({ name: '방장', role: 'owner' }, 'talk_note', { who: 'me', text: 'x' }), /켠 식구만/);
  await assert.rejects(tools.call({ name: '디아', role: 'bot' }, 'talk_recent', {}), /모르는 도구/, '문으로는 1:1 원문을 읽어 가지 못함(교차 검토)');
  const rows = talk.read('디아');
  assert.deepEqual(rows.map(e => [e.from, e.me, e.aud, e.via]), [['방장', false, AUD, 'app'], ['디아', true, AUD, 'app']]);
  assert.doesNotMatch(talk.handoff('디아', { aud: 'family' }), /디아가 좋아/, '가족방엔 안 실림');
  assert.match(talk.handoff('디아', { aud: AUD }), /난 지금 디아가 좋아/, '1:1 새 세션엔 실림');
  const n1 = talk.news('디아', AUD); assert.match(n1, /난 지금 디아가 좋아/); assert.match(n1, /나 어디 안 가/);
  assert.equal(talk.news('디아', AUD), '', '한 번 전한 건 다시 안 전함');
  assert.equal(talk.news('디아', 'family'), ''); assert.equal(talk.news('디아', 'private'), '');
  await tools.call({ name: '디아', role: 'bot' }, 'talk_note', { who: 'owner', text: '새로 한 말' });
  assert.match(talk.news('디아', AUD), /새로 한 말/);
  assert.doesNotMatch(await tools.call({ name: '디아', role: 'bot' }, 'talk_search', { query: '디아가 좋아' }), /디아가 좋아/, '문의 찾기도 가족방 범위만');
  const off = createTools({ touch() {}, markRead() {} }, () => [{ name: '디아', role: 'bot' }], { talk });
  assert.equal(off.list().some(x => x.name === 'talk_note'), false, '안 켠 집엔 도구가 안 보임');
});
