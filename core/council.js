'use strict';
// 카운슬:
//   1단계 각자 제안(서로 안 보고) → 2단계 서로 비판 한 바퀴 → 3단계 진행자 정리(이견은 지우지 않음) → 결론을 기억에(📌 카운슬 결론)
// 식구 부름은 보통 글과 같은 길(방장 이름 글 + @이름)이라 하루 상한·권한·폴더 규칙이 그대로 걸린다.
// 부름 수는 시작 전에 화면에 보여 준다: 식구 n명이면 n + n + 1번.
// 카운슬 글은 paced: 부름 수가 정해져 있으므로 10분 창 상한에서 빼고(안 그러면 2·3단계가 건너뛰어짐, 교차 검토), 하루 상한은 그대로 거친다.
// 다수결이 답이 아니다 — 확인할 수 있는 건 확인 방법을, 확인 전 사실은 '미확인'으로.
// 1.1("3번으로" — 공개 카운슬 스킬들을 읽고 스킬 대신 한집 카운슬에 넣기로):
//   · 정직한 표시: 실제로 받은 첫 답 수와 회사 수로만 "독립 검토"라 부른다(부른 수가 아님). 하나뿐이면 독립 검토가 아니라고 적는다.
//   · 각자 답의 약속: 결론 · 이유(확인/미확인) · 내 결론에 대한 가장 강한 반론 · 결론을 바꿀 조건 · 되돌릴 수 있는 첫 걸음.
//   · 꼭 지켜야 할 것(선택): 못 지키는 안은 탈락, 지키는지 모르면 보류 — 다른 장점으로 덮지 않는다.
//   · 혼자 카운슬(15:38): 멤버가 한 명이면 그 멤버를 **새 세션으로 세 번 따로** 부른다(방 대화 세션을 잇지 않음 — say의 fresh).
//     한 대화 안의 역할극이 아니라 서로 못 보는 답 셋. 표시는 "같은 모델"이라고 그대로 적는다. 부름 3 + 3 + 1.
//   · 질문은 방장이 쓴 그대로 간다(진행자의 요약·의견이 끼지 않음). 멤버는 질문의 전제도 의심할 수 있다. 빈 답은 답으로 세지 않는다.
const fail = code => Object.assign(new Error(code), { code });
const { secretKind } = require('../shared/secret-guard');
const { quiet } = require('./reply-kind');
// 인용하는 식구 글 안의 @이름은 부름이 아님 — 보이는 글에서도 ＠로 바꿔 둠
const STEP = { propose: 1, critique: 2, synth: 3 };
const SEATS = Object.freeze(['답 1', '답 2', '답 3']);
// 혼자 카운슬의 초점(등장인물이 아니라 살펴볼 곳) — 같은 모델이라도 같은 답 셋이 되지 않게
const FOCUS = Object.freeze(['이 결정으로 얻는 것', '잃는 것·위험·실패하는 경우', '가장 단순한 길(지금 그대로 두기 포함)과의 비교']);
const COMPANY = Object.freeze({ 'claude-code': 'Anthropic', codex: 'OpenAI', 'gemini-cli': 'Google', agy: 'Google', anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', gemini: 'Google' });
// 멤버 설정({ kind, provider }) → 회사 이름. API 멤버는 provider로. 모르면 빈 값(회사 수를 지어내지 않음).
function companyOf(w) {
  if (!w || typeof w !== 'object') return '';
  const key = String(w.kind === 'api' ? (w.provider || '') : (w.kind || '')).toLowerCase();
  return COMPANY[key] || (w.kind === 'api' ? String(w.provider || '').slice(0, 40) : '');
}

function createCouncil({ say, notice, memory = null, names = () => [], kindOf = () => null, log = () => {}, timeoutMs = 15 * 60e3, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const active = new Map(); // roomId → 진행 상태
  const calls = n => (n === 1 ? SEATS.length * 2 + 1 : n * 2 + 1);

  const cut = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n) + '…(줄임)' : s; };
  // 정직한 표시: 지금까지 실제로 받은 첫 답으로만 만든다
  function label(c) {
    const n = c.proposals.size, m = c.members.length;
    if (c.solo) return n < 2 ? `한 번의 답 · 같은 모델(${c.chair}) 첫 답 ${n}개 — 독립 검토 아님`
      : `같은 모델(${c.chair}) · 새 세션으로 따로 받은 첫 답 ${n}개 — 다른 모델의 검토는 아님`;
    if (n < 2) return `한 멤버의 의견 · 첫 답 ${n}개(부른 ${m}명) — 독립 검토 아님`;
    const cos = [...c.proposals.keys()].map(k => { try { return companyOf(kindOf(k)); } catch { return ''; } });
    if (cos.some(x => !x)) return `독립 검토 · 따로 받은 첫 답 ${n}개(부른 ${m}명)`;
    const set = [...new Set(cos)];
    return `독립 검토 · 따로 받은 첫 답 ${n}개(부른 ${m}명) · 회사 ${set.length}곳(${set.join('·')})` + (set.length === 1 ? ' — 같은 회사 모델이라 완전히 독립은 아님' : '');
  }
  // 답을 다음 단계에 넘길 때 한 답에 줄 글자 수. 예전엔 셋이면 900자 남짓이라 정리하는 쪽이 앞부분만 봤다(12-23 영상 찍다 발견)
  const share = n => Math.min(6000, Math.floor(27000 / Math.max(1, n)));
  const quoteAll = (map, each) => [...map].map(([who, text]) => `[${who}]\n${cut(quiet(text), each)}`).join('\n\n');

  function post(c, step, body) {
    const head = `🏛 카운슬 ${STEP[step]}/3`;
    const who = step === 'synth' ? [c.chair] : c.members;
    // 식구 답을 다음 사람에게 넘기기 전에 비밀값 검사(키처럼 보이는 게 섞였으면 멈춤)
    if (secretKind(body)) return finish(c, null, '열쇠·비밀번호처럼 보이는 내용이 있어 멈췄어요');
    if (c.solo) {
      // 같은 멤버를 자리마다 따로: 글 하나에 답 하나, 새 세션(fresh)으로
      const seats = step === 'synth' ? ['정리'] : SEATS;
      c.step = step; c.msgId = null; c.ids = new Map(); c.waiting = new Set(); c.got = new Map();
      seats.forEach((seat, i) => {
        const focus = step === 'synth' ? '' : `\n이번 답(${seat})의 초점: ${FOCUS[i]} — 역할 연기 말고, 이 초점에서 결론을 바꿀 만한 것만.`;
        const m = say(c.roomId, `@${c.chair} ${head}${body}${focus}`, { call: [c.chair], fresh: true, paced: true, long: true, readOnly: c.readOnly });
        c.ids.set(m.id, seat); c.waiting.add(seat);
      });
    } else {
      const m = say(c.roomId, `${who.map(n => '@' + n).join(' ')} ${head}${body}`, { call: who, paced: true, long: true, readOnly: c.readOnly });
      c.step = step; c.msgId = m.id; c.waiting = new Set(step === 'synth' ? [c.chair] : c.members); c.got = new Map();
    }
    clearTimer(c.timer);
    c.timer = setTimer(() => { try { advance(c, true); } catch (e) { log('카운슬 넘기기 실패 ' + (e?.code || '')); } }, timeoutMs * (c.solo ? c.waiting.size : 1));   // 혼자 카운슬은 같은 멤버가 차례로 답하므로 자리 수만큼
    c.timer?.unref?.();
  }

  function start({ roomId, question, members, chair, constraints, solo, readOnly = true } = {}) {
    question = String(question || '').trim();
    if (!question || question.length > 2000) throw fail('COUNCIL_TEXT');
    if (secretKind(question)) throw fail('SECRET');   // 보통 글 보내기와 같은 검사(교차 검토) — 카운슬엔 '그래도 보내기' 없음
    question = quiet(question);
    constraints = String(constraints || '').trim();
    if (constraints.length > 1000) throw fail('COUNCIL_TEXT');
    if (secretKind(constraints)) throw fail('SECRET');
    constraints = quiet(constraints);
    const all = names();
    const ms = [...new Set((Array.isArray(members) ? members : []).map(String))].filter(n => all.includes(n));
    const alone = solo === true && ms.length === 1;
    if (!alone && (ms.length < 2 || ms.length > 4)) throw fail('COUNCIL_MEMBERS');
    if (active.has(roomId)) throw fail('COUNCIL_BUSY');
    const ch = ms.includes(chair) ? chair : ms[0];
    const c = { roomId, question, constraints, members: ms, chair: ch, solo: alone, readOnly: readOnly !== false, proposals: new Map(), critiques: new Map(), missing: [] };
    active.set(roomId, c);
    try {
      post(c, 'propose', ` · 각자 제안\n질문: ${question}\n${must(c)}\n` +
        `규칙: ${alone ? '이 글만 보고' : '다른 식구 답은 보지도 기다리지도 말고'} 네 판단만 짧게 써. ①결론 한 줄 ②이유 2~3개 — 확인한 것과 '미확인'을 나눠서 ③네 결론에 대한 가장 강한 반론 ④무엇이 확인되면 결론을 바꿀지 ⑤되돌릴 수 있는 첫 걸음 하나 ⑥"확신: 높음/보통/낮음". ` +
        `질문의 전제가 틀렸다고 보면 그것부터 말해. 모르는 건 모른다고.${c.constraints ? " '꼭 지켜야 할 것'을 못 지키는 안은 탈락, 지키는지 모르면 '보류'라고 적어." : ''}${lang(c)}`);
    } catch (e) { active.delete(roomId); throw e; }
    log(`카운슬 시작: ${ms.join('·')} (진행 ${ch}, 부름 ${calls(ms.length)}번)`);
    return { ok: true, members: ms, chair: ch, calls: calls(ms.length), readOnly: c.readOnly, ...(alone ? { solo: true } : {}) };
  }

  // 질문이 한국어가 아니면 표시 말까지 질문의 언어로(영어로 물었는데 답에 '보류'·'확신: 보통'이 섞였다, 12-23)
  const lang = c => /[가-힣]/.test(c.question) ? '' : `\n답은 처음부터 끝까지 질문과 같은 언어로만 써 — 위에 적힌 한국어 표시 말(결론·확신·보류·탈락·유지·수정·철회)과 「」 안 표시, 마지막 결과 줄도 그 언어로 옮겨서. (Write everything, labels included, in the language of the question. No Korean words.)`;
  const must = c => c.constraints ? `꼭 지켜야 할 것: ${cut(c.constraints, 1000)}\n` : '';

  // 혼자 카운슬은 답 번호 순서로(도착 순서가 아니라)
  const ordered = c => (c.solo ? [...c.got].sort((x, y) => x[0].localeCompare(y[0])) : [...c.got]);

  function advance(c, timedOut = false) {
    if (active.get(c.roomId) !== c) return;
    if (timedOut && c.waiting.size) { c.missing.push(...[...c.waiting].map(n => `${n}(${STEP[c.step]}단계)`)); }
    if (c.step === 'propose') {
      for (const [k, v] of ordered(c)) c.proposals.set(k, v);
      if (c.proposals.size === 0) return finish(c, null, '아무도 제안을 못 냈어요');
      const each = share(c.proposals.size);
      return post(c, 'critique', ` · 서로 비판\n질문: ${cut(c.question, 600)}\n${must(c)}\n제안들:\n${quoteAll(c.proposals, each)}\n\n` +
        (c.solo ? `규칙: 위 답들은 같은 모델이 서로 보지 않고 따로 쓴 거야. 각 답의 약점·빠진 점·틀린 사실을 짚어(답 번호 붙여서). 어느 답이 가장 버틸 만한지와 이유, 셋이 똑같이 놓친 게 있는지도. 맞다고`
          : `규칙: 다른 식구 제안의 약점·빠진 점·틀린 사실을 짚어(이름 붙여서). 네 제안도 고칠 게 있으면 고쳐 — 그대로면 "유지", 바꾸면 "수정", 뒤집으면 "철회"라고 적어. 맞다고`) + ` 동의만 하지 말고, 확인할 수 있는 건 어떻게 확인할지.${c.constraints ? " '꼭 지켜야 할 것'을 못 지키는 제안은 탈락, 모르면 보류라고 짚어." : ''}${lang(c)}`);
    }
    if (c.step === 'critique') {
      for (const [k, v] of ordered(c)) c.critiques.set(k, v);
      const each = share(c.proposals.size + c.critiques.size);
      return post(c, 'synth', ` · 정리 (진행: ${c.chair})\n질문: ${cut(c.question, 500)}\n${must(c)}\n제안:\n${quoteAll(c.proposals, each)}\n\n비판:\n${quoteAll(c.critiques, each)}\n\n` +
        `규칙: 첫 줄에 이 표시를 그대로 적어 — 「${label(c)}」. 그 아래 순서대로: ①결론(한두 줄)${c.constraints ? " ②탈락·보류된 안('꼭 지켜야 할 것' 기준 — 다른 장점으로 덮지 마)" : ' ②근거(확인한 것과 미확인을 나눠서)'} ③가장 강한 반론 ④결론을 뒤집을 조건 ⑤다음에 확인할 것 하나 ⑥남은 이견 — 누가 무엇에 반대했는지 지우지 말고 ⑦방장이 정할 것. ` +
        `의견이 같다고 맞는 건 아니야. 네 첫 제안을 편들지 말고, 제안·비판에 없는 근거를 보태지 마.${c.missing.length ? `\n(답 없음: ${c.missing.join(', ')})` : ''}${lang(c)}`);
    }
    if (c.step === 'synth') return finish(c, c.got.get(c.solo ? '정리' : c.chair) || null, c.got.size ? '' : '진행자 정리가 안 왔어요');
  }

  function finish(c, conclusion, why) {
    clearTimer(c.timer); active.delete(c.roomId);
    let saved = false;
    if (conclusion && memory) {
      try { memory.add({ kind: 'council', room: c.roomName || '', by: c.chair, text: `질문: ${cut(c.question, 500)}\n[${label(c)}]\n${cut(conclusion, 5000)}` }); saved = true; }
      catch (e) { log('카운슬 결론 기억 못 함 ' + (e?.code || '')); }
    }
    const tail = c.missing.length ? ` · 답 없음: ${c.missing.join(', ')}` : '';
    try {
      notice(c.roomId, conclusion
        ? `🏛 카운슬 끝 · ${label(c)}${saved ? ' — 결론을 기억에 남겼어요(오른쪽 기억 탭에서 보기·지우기)' : ''}${tail}`
        : `🏛 카운슬을 마치지 못했어요 — ${why}${tail}`);
    } catch { /* 방이 없어짐 */ }
    log(`카운슬 끝: ${conclusion ? '정리됨' : why}`);
  }

  // 식구 답(방 글): 지금 단계 글에 단 답이면 받음. 다 모이면 다음 단계.
  function onReply({ roomId, from, replyTo, text }) {
    const c = active.get(roomId);
    if (!c) return false;
    const key = c.solo ? (from === c.chair ? c.ids.get(replyTo) : undefined) : (replyTo === c.msgId ? from : undefined);
    if (!key || !c.waiting.has(key)) return false;
    // 답 끝의 꼬리표 "(디아 · 바뀐 파일 2 · 작업 #3)"는 빼고 받음
    // 일감 모드(프로젝트 방·혼자 카운슬)의 상태 줄 "이름 · 작업 #3 완료 · 바뀐 파일 0 · …"도 뺌 — 다음 단계에 섞이지 않게
    const body = String(text || '').replace(/\n+\([^\n()]*·[^\n()]*\)\s*$/, '').replace(/(?:^|\n+)(?:🔴 |⚠ )?[^\n·]{1,40} · [^\n]*#\d+[^\n]*$/, '').trim();
    c.waiting.delete(key);
    // 빈 답·멈춘 일·못 부름 알림(⏸ 하루 상한 등)은 답으로 세지 않음
    if (body && !body.startsWith('⏸')) c.got.set(key, body);
    else c.missing.push(`${key}(${STEP[c.step]}단계·${body ? '못 부름' : '빈 답'})`);
    if (!c.waiting.size) advance(c);
    return true;
  }
  function stop(roomId) {
    const c = active.get(roomId); if (!c) throw fail('COUNCIL_NONE');
    clearTimer(c.timer); active.delete(roomId);
    try { notice(roomId, '🏛 카운슬을 멈췄어요'); } catch { /* 없음 */ }
    return { ok: true };
  }
  // 회의 요약표(1.8, mcp-huddle에서 배움): AI 부름 없이 코드로 — 식구별 최신 입장 한 줄 + 아직 안 닫힌 질문
  const firstLine = t => { const l = String(t || '').split('\n').map(x => x.replace(/^[\s#>*\-①②③④⑤⑥0-9.)]+/, '').replace(/\*\*/g, '').trim()).find(x => x.length > 1) || ''; return l.length > 140 ? l.slice(0, 140) + '…' : l; };
  const STANCE = /(유지|수정|철회|keep|revise|withdraw)/i;
  function table(c) {
    const latest = new Map([...c.proposals, ...c.critiques, ...c.got]);
    const rows = [...latest].map(([who, text]) => {
      const crit = c.critiques.get(who) || (c.step === 'critique' ? c.got.get(who) : '');
      const st = crit && STANCE.exec(crit); return { who, line: firstLine(text), stance: st ? st[1] : '' };
    });
    const open = []; const seen = new Set();
    for (const t of latest.values()) for (const q of String(t).split(/\n|(?<=[?？])\s+/)) {
      const x = q.replace(/^[\s#>*\-①②③④⑤⑥0-9.)]+/, '').trim();
      if (/[?？]$/.test(x) && x.length > 6 && x.length < 200 && !seen.has(x)) { seen.add(x); open.push(x); }
      if (open.length >= 6) break;
    }
    return { rows, open };
  }
  const status = roomId => { const c = active.get(roomId); return c ? { step: STEP[c.step], members: c.members, chair: c.chair, waiting: [...c.waiting], readOnly: c.readOnly, ...table(c), ...(c.solo ? { solo: true } : {}) } : null; };
  return Object.freeze({ start: (o = {}) => { const r = start(o); const c = active.get(o.roomId); if (c) c.roomName = String(o.roomName || ''); return r; }, onReply, stop, status, calls });
}

module.exports = { createCouncil, companyOf };
