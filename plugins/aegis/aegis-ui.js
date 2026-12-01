/* 🛡 한집 아이기스(0.38): 프로젝트 방의 코드를 보안 점검. 한집 본 화면의 api·esc·errText 를 쓴다.
   보안을 모르는 사람이 단추 하나로 시작하고, 결과는 "무슨 일이 생길 수 있나" 카드로 본다. 전문 내용은 펼치면 보인다.
   다른 플러그인의 hjPlugin* 함수는 덮어쓰지 않고 이어 붙인다. */
(function () {
  if (window.openAegis) return;
  var e = function (s) { return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var dl = function (id, fmt) { return '<a class="btn" download href="/api/aegis/report?id=' + e(id) + '&fmt=' + fmt + '">'; };
  var tr = function (s) { return typeof window.hjT === 'function' ? window.hjT(s) : s; };
  var V = null, cur = null, timer = null, lastFocus = null;
  var GR = { reproduced: ['재현됨', 'ok'], confirmed: ['확인됨', 'ok'], candidate: ['후보', 'warn'], refuted: ['반증됨', 'off'] };
  var SV = { critical: '아주 위험', high: '위험', medium: '주의', low: '낮음' };
  var STEP = { snapshot: '읽기 전용 사본 만드는 중', index: '코드 지도 만드는 중', prescan: '비밀·설정 검사 중', hunt: 'AI가 찾는 중', review: '다른 AI가 뒤집어 보는 중', done: '끝' };
  var ST = { running: '점검 중', done: '끝', failed: '실패', cancelled: '취소됨' };
  var DEP = { quick: '빠르게 (AI 없이, 비밀·설정만)', normal: '보통 (AI 찾기 + 교차 검증)', deep: '꼼꼼하게 (더 많이, 오래)' };

  var css = '\
#ovAegis{position:fixed;inset:0;z-index:60;display:none;background:rgba(15,18,15,.5);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}\
#ovAegis.on{display:flex}\
#ovAegis a.btn{display:inline-flex;align-items:center;justify-content:center;text-decoration:none}\
.ag{margin:auto;width:min(1100px,100%);height:min(900px,100%);display:flex;flex-direction:column;background:var(--bg);color:var(--ink);border-radius:22px;overflow:hidden;border:1px solid var(--line)}\
.ag-top{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid var(--line);background:var(--panel)}\
.ag-top h2{margin:0;font-size:20px;flex:1}\
.ag-body{flex:1;overflow:auto;padding:18px 20px 28px;display:grid;gap:14px;align-content:start}\
.ag-c{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px;min-width:0}\
.ag-c h3{margin:0 0 10px;font-size:15px}\
.ag-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;align-items:end}\
.ag-form label{display:grid;gap:4px;font-size:13px;color:var(--muted)}\
.ag-form select,.ag-form input{min-height:40px}\
.ag-note{font-size:13px;color:var(--muted);margin:8px 0 0}\
.ag-warn{font-size:13px;color:var(--warnInk,#8a5a00);margin:8px 0 0}\
.ag-scans{list-style:none;margin:0;padding:0;display:grid;gap:6px}\
.ag-scans button{width:100%;text-align:left;display:flex;gap:10px;align-items:center;min-height:44px}\
.ag-scans small{color:var(--muted)}\
.ag-sum{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px}\
.ag-pill{border-radius:999px;padding:4px 10px;font-size:12.5px;border:1px solid var(--line);background:var(--soft)}\
.ag-pill.ok{border-color:var(--ok,#2f7d4f);color:var(--ok,#2f7d4f)}.ag-pill.warn{border-color:#b7791f;color:#8a5a00}.ag-pill.off{opacity:.6}\
.ag-card{border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--bg);display:grid;gap:8px}\
.ag-card h4{margin:0;font-size:15.5px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}\
.ag-card p{margin:0;font-size:14px}\
.ag-card details{font-size:13px}\
.ag-card code{font-size:12.5px;word-break:break-all}\
.ag-steps{margin:6px 0 0;padding-left:18px;display:grid;gap:6px}\
.ag-acts{display:flex;gap:8px;flex-wrap:wrap}\
.ag-prog{height:6px;border-radius:6px;background:var(--line);overflow:hidden}.ag-prog i{display:block;height:100%;background:var(--accent);transition:width .4s}\
@media (max-width:720px){#ovAegis .ag{border-radius:0;height:100%}.ag-body{padding:12px}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var ov = document.createElement('div'); ov.id = 'ovAegis'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', '한집 아이기스'); document.body.appendChild(ov);

  function errMsg(r) {
    var M = { AEGIS_BUSY: '이미 다른 점검이 돌고 있어요. 끝나면 다시 해 주세요.', AEGIS_HUNTER: '찾기를 맡을 API 멤버를 골라 주세요. (설정 → 멤버 → API 키로 멤버 더하기)',
      AEGIS_SAME_MEMBER: '찾기와 뒤집기는 다른 멤버여야 해요.', AEGIS_ROOM: '폴더가 연결된 프로젝트 방을 골라 주세요.', AEGIS_SOURCE: '그 폴더를 열 수 없어요.', PACK_OFF: '아이기스가 꺼져 있어요(플러그인 탭).' };
    return (r && M[r.error]) || (typeof errText === 'function' ? errText(r) : (r && r.error) || '못 했어요');
  }
  function memberOpts(sel, allowNone) {
    var h = allowNone ? '<option value="">뒤집기 안 함 (모두 후보로)</option>' : '';
    var opt = function (m) { return '<option value="' + e(m.name) + '"' + (m.name === sel ? ' selected' : '') + '>' + e(m.label) + '</option>'; };
    var ms = V.members || [], plan = ms.filter(function (m) { return m.plan; }), apiM = ms.filter(function (m) { return !m.plan; });
    if (plan.length) h += '<optgroup label="' + e(tr('구독 프로그램 멤버')) + '">' + plan.map(opt).join('') + '</optgroup>';
    if (apiM.length) h += '<optgroup label="' + e(tr('API 멤버 (쓴 만큼 요금)')) + '">' + apiM.map(opt).join('') + '</optgroup>';
    return h;
  }
  function startCard() {
    var ms = V.members || [], rooms = V.rooms || [];
    var hunter = ms[0] ? ms[0].name : '', other = ms.find(function (m) { return ms[0] && m.provider !== ms[0].provider; });
    var h = '<section class="ag-c"><h3>새 점검</h3>';
    if (!rooms.length) h += '<p class="ag-note">먼저 점검할 코드를 프로젝트 방으로 연결해 주세요(왼쪽 방 목록 → 새 프로젝트, 폴더나 GitHub 주소).</p>';
    h += '<div class="ag-form"><label>점검할 프로젝트<select id="agRoom">' + rooms.map(function (r) { return '<option value="' + e(r.id) + '">' + e(r.name) + '</option>'; }).join('') + '</select></label>' +
      '<label>깊이<select id="agDepth">' + (V.depths || []).map(function (d) { return '<option value="' + d + '"' + (d === 'normal' ? ' selected' : '') + '>' + e(DEP[d] || d) + '</option>'; }).join('') + '</select></label>' +
      '<label>찾기 (멤버 A)<select id="agHunter">' + memberOpts(hunter, false) + '</select></label>' +
      '<label>뒤집기 (다른 회사 멤버 B)<select id="agSkeptic">' + memberOpts(other ? other.name : '', true) + '</select></label>' +
      '<label>비용 상한 (달러)<input id="agBudget" type="number" min="0.1" max="50" step="0.1" value="3"></label>' +
      '<button class="btn primary" data-ag="start"' + (rooms.length && !V.busy ? '' : ' disabled') + '>' + '🛡 점검 시작</button></div>';
    if (!ms.length) h += '<p class="ag-warn">AI 점검을 하려면 멤버가 필요해요. Claude Code·Codex·Gemini CLI 같은 구독 프로그램 멤버나 API 키 멤버를 더해 주세요. 지금은 "빠르게"만 돼요.</p>';
    else if (!other) h += '<p class="ag-warn">다른 회사 멤버가 없어서 교차 검증을 못 해요. 결과는 모두 "후보"로 나와요.</p>';
    if (ms.some(function (m) { return m.plan; })) h += '<p class="ag-note">구독 멤버는 그 프로그램의 읽기 전용 모드로, 비밀을 가린 사본 폴더만 봐요. 요금은 그 프로그램의 로그인 방식과 내 요금제에 따라 달라요. Codex는 쓰기·인터넷은 막히지만 사본 밖 읽기까지는 못 막아요.</p>';
    h += '<p class="ag-note">점검하는 코드는 실행하지 않아요. AI에게는 읽기 도구만 주고, 보내기 전에 비밀(열쇠·비밀번호)을 가려요. 코드 조각은 고른 AI 회사로 가요. 자동 점검이며 인증·감사를 대신하지 않아요.</p></section>';
    return h;
  }
  function scanList() {
    var s = V.scans || [];
    if (!s.length) return '';
    return '<section class="ag-c"><h3>지난 점검</h3><ul class="ag-scans">' + s.slice(0, 12).map(function (x) {
      return '<li><button class="btn" data-ag="open" data-id="' + e(x.id) + '"><b translate="no">' + e(x.target.name) + '</b> <span class="ag-pill' + (x.complete === false ? ' warn' : '') + '">' + e(x.complete === false && x.status === 'done' ? '미완료' : (ST[x.status] || x.status)) + '</span>' +
        '<small><span>확인됨</span> ' + x.counts.confirmed + ' · <span>후보</span> ' + x.counts.candidate + ' · ' + new Date(x.startedAt).toLocaleString() + '</small></button></li>';
    }).join('') + '</ul></section>';
  }
  function card(f, i) {
    var g = GR[f.grade] || ['?', ''];
    var steps = (f.steps || []).map(function (s) { return '<li><code translate="no">' + e(s.file) + ':' + s.line + '</code> ' + e(s.why || '') + '<br><code translate="no">' + e(s.quote) + '</code></li>'; }).join('');
    return '<article class="ag-card"><h4><span class="ag-pill ' + g[1] + '">' + g[0] + '</span><span class="ag-pill">' + e(SV[f.severity] || f.severity) + '</span><span translate="no">' + e(f.title) + '</span></h4>' +
      (f.impact ? '<p><b>무슨 일이 생길 수 있나:</b> ' + e(f.impact) + '</p>' : '') +
      (f.attacker ? '<p><b>누가:</b> ' + e(f.attacker) + '</p>' : '') +
      (f.fix ? '<p><b>고치는 방법:</b> ' + e(f.fix) + '</p>' : '') +
      '<details><summary><span>자세히 (경로·근거)</span>' + (f.cwe ? ' · ' + e(f.cwe) : '') + '</summary><ol class="ag-steps">' + steps + '</ol>' +
      (f.skeptic ? '<p class="ag-note"><span>뒤집기 의견:</span> ' + e(f.skeptic.verdict) + ' — ' + e(f.skeptic.reason || '') + '</p>' : '') +
      '<p class="ag-note">등급 이유: ' + e(f.gradeWhy || '') + ' · ID <code>' + e(f.id) + '</code></p></details></article>';
  }
  function scanView(s) {
    var running = s.status === 'running';
    var order = ['snapshot', 'index', 'prescan', 'hunt', 'review', 'done'], pct = Math.round((order.indexOf(s.step) + 1) / order.length * 100);
    var h = '<section class="ag-c"><h3 translate="no">' + e(s.target.name) + '</h3><div class="ag-sum"><span class="ag-pill">' + e(ST[s.status] || s.status) + '</span>' +
      '<span class="ag-pill ok"><span>확인됨</span> ' + s.counts.confirmed + '</span><span class="ag-pill warn"><span>후보</span> ' + s.counts.candidate + '</span><span class="ag-pill off"><span>반증됨</span> ' + s.counts.refuted + '</span>' +
      '<span class="ag-pill"><span>파일</span> ' + ((s.snapshot && s.snapshot.files) || 0) + '</span><span class="ag-pill"><span>쓴 비용(최대 추정)</span> $' + Number(s.cost || 0).toFixed(2) + '</span></div>';
    if (running) h += '<div class="ag-prog" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + pct + '%"></i></div><p class="ag-note">' + e(STEP[s.step] || s.step) + '…</p><div class="ag-acts"><button class="btn" data-ag="cancel" data-id="' + e(s.id) + '">멈추기</button></div>';
    if (s.error) h += '<p class="ag-warn">멈춘 이유: ' + e(s.error) + '</p>';
    if (!running && s.complete === false && !s.error && s.status === 'done') h += '<p class="ag-warn">AI의 답을 읽지 못해서 이 점검은 미완료예요. 찾은 것이 빠졌을 수 있으니 다시 점검해 주세요.</p>';
    if (!s.crossVendor && s.depth !== 'quick') h += '<p class="ag-note">다른 회사 AI의 뒤집기가 없어서 AI가 찾은 것은 "후보"까지만 올라가요.</p>';
    if (!running) h += '<div class="ag-acts">' + dl(s.id, 'md') + '리포트 받기(.md)</a>' + dl(s.id, 'sarif') + '개발 도구용(SARIF)</a><button class="btn" data-ag="back">목록으로</button></div>';
    h += '</section>';
    var shown = (s.findings || []);
    if (shown.length) h += '<section class="ag-c"><h3><span>찾은 것</span> ' + shown.length + '</h3><div style="display:grid;gap:10px">' + shown.map(card).join('') + '</div></section>';
    else if (!running) h += '<section class="ag-c"><p class="ag-note">' + (s.complete === false ? "점검이 끝까지 가지 못했어요. '문제 없음'이라는 뜻이 아니에요." : s.depth === 'quick' ? 'AI 없이 한 빠른 검사(비밀·설정)에서는 발견된 문제가 없어요. 코드 논리 문제는 보지 않았어요.' : '선택한 범위에서 발견된 문제가 없어요. 안전하다는 보장은 아니에요.') + '</p></section>';
    if ((s.dropped || []).length) h += '<section class="ag-c"><details><summary><span>반증된 것</span> ' + s.dropped.length + ' <span>(다른 AI가 막는 코드를 찾음)</span></summary><div style="display:grid;gap:10px;margin-top:10px">' + s.dropped.map(card).join('') + '</div></details></section>';
    return h;
  }
  async function load() {
    var body = ov.querySelector('.ag-body'); if (!body) return;
    var r = await api('/api/aegis').catch(function () { return { error: 'network' }; });
    if (r.error) { body.innerHTML = '<section class="ag-c"><p class="ag-warn">' + e(errMsg(r)) + '</p></section>'; return; }
    V = r;
    if (cur) {
      var s = await api('/api/aegis/scan?id=' + encodeURIComponent(cur)).catch(function () { return null; });
      if (s && !s.error) { body.innerHTML = scanView(s); return; }
      cur = null;
    }
    body.innerHTML = startCard() + scanList();
  }
  ov.addEventListener('click', async function (ev) {
    if (ev.target === ov) return close();
    var b = ev.target.closest('[data-ag]'); if (!b) return;
    var k = b.getAttribute('data-ag');
    if (k === 'close') return close();
    if (k === 'back') { cur = null; return load(); }
    if (k === 'open') { cur = b.getAttribute('data-id'); return load(); }
    if (k === 'cancel') { await api('/api/aegis', 'POST', { action: 'cancel', id: b.getAttribute('data-id') }); return load(); }
    if (k === 'start') {
      var depth = ov.querySelector('#agDepth').value;
      var body = { action: 'start', room: ov.querySelector('#agRoom').value, depth: depth, hunter: ov.querySelector('#agHunter').value, skeptic: ov.querySelector('#agSkeptic').value, budget: Number(ov.querySelector('#agBudget').value) };
      var picked = (V.members || []).filter(function (m) { return m.name === body.hunter || m.name === body.skeptic; });
      var paid = picked.some(function (m) { return !m.plan; });
      if (depth !== 'quick' && !confirm(paid ? `코드 조각(비밀은 가린 것)이 고른 AI 회사로 가고, 최대 $${body.budget}까지 쓸 수 있어요. 시작할까요?` : '비밀을 가린 코드 사본을 고른 구독 프로그램이 읽어요. 요금은 그 프로그램의 로그인 방식과 내 요금제에 따라 달라요. 시작할까요?')) return;
      b.disabled = true;
      var r = await api('/api/aegis', 'POST', body).catch(function () { return { error: 'network' }; });
      b.disabled = false;
      if (!r.ok) return alert(errMsg(r));
      cur = r.scan.id; return load();
    }
  });
  function onKey(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); close(); return; }
    if (ev.key === 'Tab') { var f = Array.prototype.filter.call(ov.querySelectorAll('button,a[href],input,select,summary'), function (x) { return x.offsetParent !== null; }); if (!f.length) return; var i = f.indexOf(document.activeElement);
      if (ev.shiftKey && i <= 0) { ev.preventDefault(); f[f.length - 1].focus(); } else if (!ev.shiftKey && i === f.length - 1) { ev.preventDefault(); f[0].focus(); } }
  }
  function close() { ov.classList.remove('on'); clearInterval(timer); timer = null; document.removeEventListener('keydown', onKey); if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  window.openAegis = function () {
    lastFocus = document.activeElement;
    ov.innerHTML = '<div class="ag"><div class="ag-top"><h2>🛡 한집 아이기스</h2><button class="btn" data-ag="close" aria-label="아이기스 닫기">닫기</button></div><div class="ag-body"><p class="ag-note">불러오는 중…</p></div></div>';
    ov.classList.add('on'); document.addEventListener('keydown', onKey);
    var c = ov.querySelector('[data-ag="close"]'); if (c) c.focus();
    load(); clearInterval(timer);
    timer = setInterval(function () { if (!document.hidden && V && (V.busy || cur) && !ov.querySelector('select:focus,input:focus')) load(); }, 3000);
  };

  var pb = window.hjPluginButtons, pn = window.hjPluginBanner, po = window.hjPluginOpen;
  window.hjPluginButtons = function (id) { return id === 'aegis' ? '<button class="btn primary" data-plugopen="aegis">🛡 아이기스 열기</button> ' : (pb ? pb(id) : ''); };
  window.hjPluginBanner = function (id) { return pn ? pn(id) : ''; };
  window.hjPluginOpen = function (k) { if (k === 'aegis') { window.openAegis(); return true; } return po ? po(k) : false; };
})();
