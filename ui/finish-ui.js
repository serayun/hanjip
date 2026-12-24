/* 🏁 끝까지 만들기 화면: 시작 창("무엇을 만들까요?") · 방 위쪽 진행 띠 · 다 된 뒤 [바로 열기].
   한집 본 화면의 api·esc·open·close·switchRoom 을 쓴다. 되는지는 한집이 직접 열어 본 것만 적는다(core/finish.js). */
(function () {
  if (window.openFinish) return;
  var css = '\
#finBar{border-left:4px solid var(--accent);padding:12px 14px;display:block}#finBar[hidden]{display:none}\
.fin-t{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap}.fin-t b{flex:1 1 90px;min-width:0;font-size:var(--t-lg);color:var(--ink);overflow-wrap:anywhere}\
.fin-steps{display:flex;gap:4px;margin:10px 0 0;padding:0;list-style:none}.fin-steps li{flex:1;font-size:12px;color:var(--muted);border-top:3px solid var(--line);padding-top:4px;min-width:0}\
.fin-steps li.on{border-color:var(--accent);color:var(--ink);font-weight:600}.fin-steps li.ok{border-color:var(--accent)}\
.fin-in{display:flex;gap:14px;margin-top:10px;flex-wrap:wrap}.fin-in img{width:260px;max-width:100%;height:auto;align-self:flex-start;border:1px solid var(--line);border-radius:var(--r-md);cursor:pointer;background:#fff}\
.fin-ck{flex:1 1 260px;min-width:0;margin:0;padding:0;list-style:none;display:grid;gap:6px;align-content:start}.fin-ck li{display:grid;grid-template-columns:max-content 1fr;gap:0 10px;overflow-wrap:anywhere;line-height:1.45}.fin-ck small{grid-column:2;color:var(--muted)}\
.fin-ck b{min-width:4.6em}.fin-ck .ok b{color:var(--done,var(--accentInk))}.fin-ck .fail b{color:var(--todo)}.fin-ck .hand b{color:var(--busy)}.fin-ck .unknown b{color:var(--muted)}\
#finBar p{margin:8px 0 0}.fin-next{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}.fin-next span:first-child{color:var(--ink2);font-weight:600}.fin-ba{display:flex;gap:8px;flex-wrap:wrap}.fin-ba figure{margin:0;width:200px;max-width:100%}.fin-ba img{width:100%}.fin-ba figcaption{font-size:12px;color:var(--muted);text-align:center;margin-top:2px}#finBar{max-height:60vh;overflow:auto}.fin-now b{color:var(--ink)}#finBar.fold>*:not(.fin-t){display:none}@media (max-height:760px){.fin-in img{width:170px}.fin-ba figure{width:150px}}\
#finBar details summary{cursor:pointer;margin-top:8px;color:var(--ink2)}\
#fnTalk{width:100%;box-sizing:border-box;min-height:90px;font:inherit;resize:vertical}#fnTalkBox{margin:12px 0}#fnTalkBox summary{cursor:pointer}\
#fnGoal{width:100%;box-sizing:border-box;min-height:104px;font:inherit;resize:vertical}.fn-ex{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 14px}\
.fin-msg summary{cursor:pointer;color:var(--ink2);font-size:.92em;margin-top:4px}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var ov = document.createElement('div'); ov.className = 'ov'; ov.id = 'ovFinish'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'fnTitle');
  ov.innerHTML = '<div class="sheet small"><div class="top"><h2 id="fnTitle">무엇을 만들까요?</h2><button class="ghost" data-close>닫기</button></div><div class="spane">'
    + '<label for="fnGoal" class="sr">만들 것</label><textarea id="fnGoal" maxlength="2000" placeholder="예: 장 볼 것을 적고, 산 것은 줄이 그어지는 목록"></textarea>'
    + '<div class="fn-ex" id="fnEx"><button type="button" class="ghost" data-fnex="0">🛒 장보기 목록</button><button type="button" class="ghost" data-fnex="1">💰 용돈 기록장</button><button type="button" class="ghost" data-fnex="2">⏱ 공부 타이머</button></div>'
    + '<div class="f"><label for="fnMaker">만드는 멤버</label><select id="fnMaker"></select><label for="fnChecker">확인할 것을 정하는 멤버</label><select id="fnChecker"></select></div>'
    + '<details id="fnTalkBox"><summary>다른 앱에서 하던 대화가 있어요</summary><p class="hint">ChatGPT·Claude·Gemini에서 하던 대화를 복사해 붙이면, 멤버가 먼저 읽고 이어서 만들어요. 이 프로젝트 폴더에만 저장돼요.</p><textarea id="fnTalk" maxlength="200000" aria-label="다른 앱에서 하던 대화" placeholder="여기에 붙여 넣기"></textarea></details>'
    + '<p class="hint" id="fnNote"></p><div class="err" id="fnErr" role="alert"></div></div>'
    + '<div class="foot"><button class="ghost" data-close>취소</button><button class="btn primary" id="fnGo">만들기 시작</button></div></div>';
  document.body.appendChild(ov);
  var q = function (id) { return document.getElementById(id); }, T = function (s) { return window.hjT ? window.hjT(s) : s; };
  var EXN = ['장보기 목록', '용돈 기록장', '공부 타이머'], pick = '';
  var EX = ['장 볼 것을 적고, 산 것은 눌러서 줄을 긋고, 지울 수 있는 목록', '날짜·쓴 곳·금액을 적으면 이번 달에 쓴 돈을 더해서 보여 주는 용돈 기록장', '25분 공부하고 5분 쉬는 타이머. 오늘 몇 번 했는지도 보여 줘'];
  var target = '';   // 비면 새 프로젝트를 만든다
  var FIN = {};
  window.hjFinishOf = function (room) { return FIN[room] || null; };
  function mem() { return S.family.filter(function (f) { return f.hanjip; }).map(function (f) { return f.name; }); }
  function note() { var one = q('fnMaker').value === q('fnChecker').value; q('fnNote').textContent = one ? '만든 멤버가 새 대화로 확인할 것을 정해요. 다른 AI를 하나 더 부르면 더 꼼꼼해져요.' : '다 만들면 한집이 그 화면을 직접 열어서 눌러 봐요. 안 되는 게 있으면 고쳐 달라고 알아서 돌려보내요.'; }
  window.openFinish = function (room, goal) {
    var m = mem(), s = room ? FIN[room] : null; if (!m.length) { alert('먼저 멤버를 한 명 불러 주세요'); return; }
    target = room || ''; q('fnTitle').textContent = s && s.goal ? '무엇을 더하거나 고칠까요?' : '무엇을 만들까요?'; q('fnEx').hidden = !!(s && s.goal);
    var opt = function (cur) { return m.map(function (n) { return '<option' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join(''); };
    var mk = s && m.includes(s.maker) ? s.maker : m[0], ck = s && m.includes(s.checker) ? s.checker : (m.find(function (n) { return n !== mk; }) || mk);
    q('fnMaker').innerHTML = opt(mk); q('fnChecker').innerHTML = opt(ck); q('fnMaker').setAttribute('translate', 'no'); q('fnChecker').setAttribute('translate', 'no');
    if (goal) q('fnGoal').value = goal; q('fnErr').textContent = ''; note(); open('ovFinish'); q('fnGoal').focus();
  };
  ov.addEventListener('change', note);
  ov.addEventListener('click', async function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.fnex) { pick = T(EXN[Number(b.dataset.fnex)]); q('fnGoal').value = T(EX[Number(b.dataset.fnex)]); q('fnGoal').focus(); return; }
    if (b.id !== 'fnGo' || b.disabled) return;
    b.disabled = true;
    try {
      var r = await api('/api/finish/start', 'POST', { room: target, name: EX.some(function (x) { return T(x) === q('fnGoal').value.trim(); }) ? pick : '', goal: q('fnGoal').value.trim(), maker: q('fnMaker').value, checker: q('fnChecker').value, talk: q('fnTalk').value.trim() });
      if (!r.ok) { q('fnErr').textContent = errText(r); return; }
      q('fnGoal').value = ''; q('fnTalk').value = ''; q('fnTalkBox').open = false; close('ovFinish'); await refresh(); if (ROOM !== r.room) await switchRoom(r.room); else { lastFeedKey = ''; await loadFeed(); }
    } finally { b.disabled = false; }
  });

  var STEPS = [['make', '만들기'], ['look', '한집이 열어 보기'], ['check', '확인할 것 정하기'], ['done', '눌러 보고 끝']];
  var UNSEEN = { 'no-browser': '이 PC에서 엣지·크롬·웨일을 찾지 못해 열어 보지 못했어요.', 'no-page': '화면이 있는 물건이 아니라서 한집이 눌러 볼 수 없어요.', 'no-checks': '무엇을 눌러 볼지 정하지 못해서, 열리는 것까지만 봤어요.' };
  var STUCK = { login: '아직 로그인 전이에요. 로그인한 뒤 [이어서]를 눌러 주세요.', limited: '오늘 할 수 있는 일을 다 썼어요. 한도가 풀리면 [이어서]를 눌러 주세요.', incomplete: '한도에 걸려 끝까지 못 했어요. 한도가 풀리면 [이어서]를 눌러 주세요.', stopped: '하던 일이 멈췄어요. [이어서]를 누르면 여기서부터 다시 해요.', silent: '답이 오래 없어요. [이어서]를 누르면 다시 불러요.', secret: '열쇠·비밀번호처럼 보이는 내용이 섞여서 멈췄어요.', max: '여러 번 고쳤는데 아직 안 되는 게 있어요.', same: '같은 곳에서 계속 막혀요.', error: '확인하다가 멈췄어요.' };
  // 부른 멤버가 다른 일을 하는 중이면 '만들고 있어요'가 아니라 기다린다고 말한다(12-22 우리 집 시험: Codex가 한 번에 한 가지씩이라 10분 넘게 기다림)
  function waits(s) { return !!s.msg && (S.jobs || []).some(function (j) { return j.status === 'waiting' && Number(String(j.title).replace(/\D/g, '')) === s.msg; }); }
  function who(s) { return waits(s) ? jo(s.who, JO_IGA) + ' 앞의 일을 마치면 시작해요' : s.step === 'look' ? '한집이 직접 열어서 눌러 보고 있어요' : s.step === 'check' ? jo(s.who || s.checker, JO_IGA) + ' 무엇을 눌러 볼지 정하고 있어요' : jo(s.who || s.maker, JO_IGA) + (s.fix ? ' 안 되는 곳을 고치고 있어요' : ' 만들고 있어요'); }
  // 멤버가 적은 단계를 이 띠에 한 줄로 — 따로 있던 작업 카드를 만드는 동안 숨기는 대신
  function now(s) { var j = (S.jobs || []).find(function (x) { return x.status === 'running' && Number(String(x.title).replace(/\D/g, '')) === s.msg; }), p = j && j.progress; if (!j) return '';
    var n = p && p.steps.find(function (x) { return !x.done && !x.blocked; }), m = j.since ? Math.max(0, Math.floor((Date.now() - Date.parse(j.since)) / 60000)) : 0;
    return '<p class="fin-now">' + (p ? (n ? '<span>지금</span> <b translate="no">' + esc(n.name) + '</b>' : '<b>마무리 중</b>') + ' · ' + p.done + '/' + p.total + ' · ' : '') + '<span>' + (m < 1 ? '방금 시작' : m + '분째') + '</span></p>'; }
  var KEPT = '전에 넣어 둔 내용이 고친 뒤에도 남아 있다';
  function list(s) { return s.checks.length ? '<ul class="fin-ck">' + s.checks.filter(function (c) { return !(s.step === 'done' && c.what === KEPT); }).map(function (c) { return '<li class="' + esc(c.result) + '"><b>' + (c.result === 'ok' ? '✅ 됨' : c.result === 'fail' ? '❌ 안 됨' : '❔ 못 봄') + '</b> <span translate="no">' + esc(c.what) + '</span>' + (c.result === 'fail' && c.note ? '<small>' + esc(c.note) + '</small>' : '') + '</li>'; }).join('') + (s.step === 'done' ? (s.byHand || []).map(function (x) { return '<li class="hand"><b>🙋 직접</b> <span translate="no">' + esc(x) + '</span></li>'; }).join('') : '') + '</ul>' : ''; }
  // 완성 카드 한 장(12-22 카운슬): 바뀐 것·남은 것·전후 사진·다음 한마디·되돌리기
  var NEXT = ['글씨를 더 크게 해 줘', '색을 바꿔 줘', '단추를 더 누르기 쉽게 해 줘'];
  function after(s) {
    var kept = s.checks.find(function (c) { return c.what === KEPT && c.result === 'ok'; }), chips = s.next && s.next.length ? s.next.map(function (x) { return [x, 1]; }) : NEXT.map(function (x) { return [x, 0]; });
    return (s.changed ? '<p><b>이번에 바뀐 것</b> <span translate="no">' + esc(s.changed) + '</span></p>' : '') + (kept ? '<p><b>그대로 남은 것</b> <span>전에 넣어 둔 내용이 그대로 보여요. 한집이 직접 넣어 보고 확인했어요.</span></p>' : '')
      + '<div class="fin-next"><span>다음 한마디</span>' + chips.map(function (x) { return '<button class="ghost" data-fin="say"' + (x[1] ? ' translate="no"' : '') + '>' + esc(x[0]) + '</button>'; }).join('') + '</div>'
      + '<p class="hint">' + (s.canUndo ? '<button class="linkbtn" data-fin="undo">' + (s.undone ? '↪ 다시 고친 모습으로' : '↩ 고치기 전으로') + '</button> · ' + (s.undoLoses ? '되돌리면 고친 뒤에 새로 넣은 내용은 안 보일 수 있어요. 다시 고친 모습으로 오면 보여요.' : s.undone ? '지금은 고치기 전 모습이에요. 고친 것은 그대로 남아 있어요.' : '마음에 안 들면 한 번에 되돌릴 수 있어요.') : '고쳐 보고 마음에 안 들면 한 번에 되돌릴 수 있어요.') + '</p>'; }
  // 대화를 읽고 싶을 때 결과 카드를 제목 줄만 남긴다(작은 창에서 대화 칸이 안 보이던 것)
  // 접어 둔 것은 다시 켜도 접힌 채로. 새로 만들기 시작하면 펼친다
  var FOLD = {}; try { FOLD = JSON.parse(localStorage.getItem('hj-finfold') || '{}') || {}; } catch (e) { FOLD = {}; }
  function setFold(id, v) { if (!!FOLD[id] === v) return; if (v) FOLD[id] = true; else delete FOLD[id]; try { localStorage.setItem('hj-finfold', JSON.stringify(FOLD)); } catch (e) { /* 이번에만 */ } }
  function fold(id) { return '<button class="ghost" data-fin="fold" aria-expanded="' + !FOLD[id] + '">' + (FOLD[id] ? '펼치기' : '접기') + '</button>'; }
  function html(s, id) {
    var old = s.before ? '<figure><img data-shot="' + esc(id) + '|' + s.before + '|1" alt="고치기 전 화면"><figcaption>' + (s.undone ? '고친 모습' : '고치기 전') + '</figcaption></figure>' : '';
    var pic = s.shot ? '<img data-fin="open" data-shot="' + esc(id) + '|' + s.shot + '" alt="한집이 열어 본 화면">' : '';
    var openB = s.open ? '<button class="btn primary" data-fin="open">▶ 바로 열기</button>' : '', more = '<button class="ghost" data-fin="more">더하거나 고치기</button>', go = '<button class="btn primary" data-fin="resume">이어서</button>', dir = '<button class="ghost" data-fin="folder">폴더 보기</button>';
    var how = s.how ? '<p translate="no">' + esc(s.how) + '</p>' : '';
    if (s.on) { var at = s.step === 'look' && (s.checks.length || s.fix) ? 3 : STEPS.findIndex(function (x) { return x[0] === s.step; });
      return '<div class="fin-t"><b>🏁 <span>' + esc(who(s)) + '</span></b>' + (s.fix ? '<span class="hint">고치기 ' + s.fix + '/' + s.maxFix + '</span>' : '') + '<button class="ghost" data-fin="stop">멈추기</button></div><ol class="fin-steps">' + STEPS.map(function (x, i) { return '<li class="' + (i < at ? 'ok' : i === at ? 'on' : '') + '"' + (i === at ? ' aria-current="step"' : '') + '>' + x[1] + '</li>'; }).join('') + '</ol>' + now(s) + '<p class="hint">보통 2분에서 20분쯤 걸려요. 다른 방에 가 있어도 돼요. 다 되면 이 방에 알려 드려요.</p>'; }
    if (s.step === 'done') return '<div class="fin-t"><b>' + (s.byHand && s.byHand.length ? '🏁 한집이 눌러 본 것은 다 됐어요 · 직접 볼 것이 남았어요' : '🏁 다 됐어요') + '</b>' + openB + more + dir + fold(id) + '</div>' + how + '<p class="hint">한집이 이 화면을 직접 열어서 눌러 본 결과예요.</p><div class="fin-in">' + (old ? '<div class="fin-ba">' + old + '<figure>' + pic + '<figcaption>지금</figcaption></figure></div>' : pic) + list(s) + '</div>' + after(s);
    if (s.step === 'unseen') return '<div class="fin-t"><b>🏁 멤버는 다 됐다고 해요 · 한집은 확인하지 못했어요</b>' + openB + '<button class="ghost" data-fin="resume">다시 확인</button>' + more + dir + fold(id) + '</div>' + how + '<p class="hint">' + (UNSEEN[s.unseen] || '브라우저를 열지 못해서 확인하지 못했어요. 직접 한번 써 보세요.') + '</p><div class="fin-in">' + pic + '</div>';
    if (s.step === 'stuck') { var k = s.why === 'login' ? (S.family.find(function (f) { return f.name === s.who; }) || {}).kind : '';
      return '<div class="fin-t"><b>🙋 <span>' + (STUCK[s.why] || STUCK.error) + '</span></b>' + (k && CLI[k] ? '<button class="btn" data-relogin="' + esc(k) + '">🔑 로그인 창 열기</button>' : '') + go + (s.open ? '<button class="ghost" data-fin="open">지금 것 열어 보기</button>' : '') + more + '</div>' + (s.checks.length || s.errors.length ? '<div class="fin-in">' + pic + (s.checks.length ? list(s) : '<ul class="fin-ck">' + s.errors.map(function (x) { return '<li class="fail"><b>❌ 오류</b> <span translate="no">' + esc(x) + '</span></li>'; }).join('') + '</ul>') + '</div>' : ''); }
    if (s.step === 'stopped') return '<div class="fin-t"><b>⏸ 만들던 것을 멈췄어요</b>' + go + (s.open ? '<button class="ghost" data-fin="open">지금 것 열어 보기</button>' : '') + more + '</div>';
    if (!s.step && s.open) return '<div class="fin-t"><b>이 프로젝트에 만든 화면이 있어요</b>' + openB + dir + '<button class="ghost" data-fin="more">🏁 끝까지 만들기</button></div>';
    return '<div class="fin-t"><b>만들고 싶은 것을 한 줄로 적으면, 멤버가 만들고 한집이 직접 눌러 봐요</b><button class="btn primary" data-fin="more">🏁 끝까지 만들기</button></div>';
  }
  var bar = document.createElement('div'); bar.className = 'mem'; bar.id = 'finBar'; bar.hidden = true; bar.setAttribute('role', 'status'); q('apBar').before(bar);
  var lastHtml = '', PIC = {};
  // 사진도 화면 열쇠가 있어야 받는다 → img 주소로는 못 받으니 받아서 그려 준다
  function pics() { bar.querySelectorAll('img[data-shot]').forEach(async function (im) {
    var k = im.dataset.shot, p = k.split('|');
    if (!PIC[k]) { try { var r = await fetch('/api/finish/shot?room=' + encodeURIComponent(p[0]) + (p[2] ? '&before=1' : ''), { headers: { 'x-hanjip-token': TOKEN } }); if (!r.ok) throw 0; PIC[k] = URL.createObjectURL(await r.blob()); } catch (e) { im.remove(); return; } }
    im.src = PIC[k]; }); }
  var run = function (on) { document.querySelector('main').classList.toggle('finrun', !!on); };
  window.loadFinishBar = async function (room) {
    var r0 = roomOf(room), pr = r0 && r0.kind === 'project' ? r0 : r0 && r0.kind === 'thread' ? roomOf(r0.parent) : null;
    if (!pr || pr.archived) { bar.hidden = true; run(false); return; }
    var s = null; try { s = await api('/api/finish?room=' + encodeURIComponent(pr.id)); } catch (e) { s = null; }
    if (room !== ROOM || !s || s.off) { if (room === ROOM) { bar.hidden = true; run(false); } return; }
    FIN[pr.id] = s; run(s.on); if (s.on) setFold(pr.id, false); bar.classList.toggle('fold', !!FOLD[pr.id] && !s.on); var h = html(s, pr.id); bar.dataset.room = pr.id; bar.hidden = false; if (h !== lastHtml || !bar.firstChild) { bar.innerHTML = h; lastHtml = h; pics(); }
  };
  bar.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-fin]'); if (!b) return; var id = bar.dataset.room, d = b.dataset.fin, r;
    if (d === 'more') return window.openFinish(id);
    if (d === 'fold') { setFold(id, !FOLD[id]); return window.loadFinishBar(ROOM); }
    if (d === 'say') return window.openFinish(id, b.textContent);   // 채우기만 — 시작은 사람이(교차 검토)
    if (d === 'undo' && !(await ask((FIN[id] || {}).undone ? '다시 고친 모습으로 바꿀까요?\n고치기 전 모습도 간직해 두니, 한 번 더 누르면 돌아가요.' : '고치기 전 모습으로 되돌릴까요?\n고친 모습도 간직해 두니, 한 번 더 누르면 돌아와요.', { ok: '바꾸기', cancel: '그만두기' }))) return;
    if (d === 'folder') r = await api('/api/rooms/open-folder', 'POST', { room: id });
    else r = await api('/api/finish/' + (d === 'open' ? 'open' : d), 'POST', { room: id });
    if (!r.ok) alert(errText(r)); else if (d !== 'open' && d !== 'folder') { lastFeedKey = ''; loadFeed(); }
  });
})();
