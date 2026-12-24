/* 📊 현황판(0.37, ): 식구들이 하는 일·할 일·프로젝트 진행을 그림으로 한 장에 + 폰 달력 구독.
   읽기만 한다. 한집 본 화면의 api·esc 를 쓴다. 그림은 손으로 그린 SVG(외부 라이브러리 없음).
   다른 플러그인(SNS)의 hjPlugin* 함수는 덮어쓰지 않고 이어 붙인다. */
(function () {
  if (window.openBoard) return;
  var e = function (s) { return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var B = null, timer = null, lastFocus = null, fresh = null, busy = false;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var lang = function () { return window.HJ_LANG || document.documentElement.lang || 'ko'; };
  var hm = function (iso) { if (!iso) return ''; var d = new Date(iso); return d.toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' }); };
  var dayName = function (ymd) { var p = ymd.split('-'); var d = new Date(+p[0], +p[1] - 1, +p[2]); return d.toLocaleDateString(lang(), { weekday: 'short' }); };
  var ago = function (iso) { if (!iso) return '아직 없음'; var m = Math.round((Date.now() - Date.parse(iso)) / 60000); if (m < 1) return '방금'; if (m < 60) return `${m}분 전`; var h = Math.round(m / 60); if (h < 48) return `${h}시간 전`; return `${Math.round(h / 24)}일 전`; };
  var jt = function (j) { var T = window.hjT || function (x) { return x; }; return /^한집 #\d+$/.test(j.title) ? T('대화') : /^가족방 #\d+$/.test(j.title) ? T(j.title) : j.title; };   // 번호로 된 자동 제목은 화면 언어로
  var ST = { completed: ['완료', 'ok'], review: ['확인 필요', 'warn'], running: ['진행', 'run'], waiting: ['대기', ''], paused: ['일시정지', ''], cancelled: ['취소', 'off'] };

  var css = '\
#ovBoard{position:fixed;inset:0;z-index:60;display:none;background:rgba(15,18,15,.5);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}\
#ovBoard.on{display:flex}\
#ovBoard a.btn{display:inline-flex;align-items:center;justify-content:center;text-decoration:none}\
.bd{margin:auto;width:min(1200px,100%);height:min(900px,100%);display:flex;flex-direction:column;background:var(--bg);color:var(--ink);border-radius:22px;overflow:hidden;border:1px solid var(--line);box-shadow:0 30px 80px -30px rgba(0,0,0,.4)}\
.bd-top{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid var(--line);background:var(--panel)}\
.bd-top h2{margin:0;font-size:20px;flex:1}\
.bd-top .mu{font-size:13px;color:var(--muted)}\
.bd-top button{min-height:40px}\
.bd-body{flex:1;overflow:auto;padding:18px 20px 28px;display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:14px;align-content:start}\
.bd-c{grid-column:span 4;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px;min-width:0;animation:bdIn .5s cubic-bezier(.2,.8,.2,1) both}\
.bd-c.w6{grid-column:span 6}.bd-c.w8{grid-column:span 8}.bd-c.w12{grid-column:1/-1}\
.bd-c h3{margin:0 0 12px;font-size:14px;color:var(--muted);font-weight:600;display:flex;justify-content:space-between;gap:8px;align-items:center}\
.bd-c h3 b{color:var(--ink);font-size:22px}\
@keyframes bdIn{from{opacity:0;transform:translateY(10px)}}\
@media (max-width:980px){.bd-c,.bd-c.w6,.bd-c.w8{grid-column:1/-1}}\
@media (max-width:720px){#ovBoard .bd{border-radius:0;height:100%}.bd-body{padding:12px;gap:10px}}\
.bd-own{list-style:none;margin:0;padding:0;display:grid;gap:6px}\
.bd-own li{display:flex;gap:10px;align-items:baseline;padding:8px 10px;border-radius:10px;background:var(--busyBg);font-size:14px}\
.bd-own li span{flex:1;min-width:0}.bd-own li small{color:var(--muted);white-space:nowrap}\
.bd-empty{color:var(--muted);font-size:14px;margin:0}\
.bd-donut{display:flex;gap:16px;align-items:center}\
.bd-legend{display:grid;gap:6px;font-size:13.5px}\
.bd-legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}\
.bd-chips{display:flex;flex-wrap:wrap;gap:8px}\
.bd-chip{flex:1 1 90px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--soft)}\
.bd-chip b{display:block;font-size:24px;line-height:1.1}.bd-chip small{color:var(--muted);font-size:12.5px}\
.bd-orbit{display:flex;gap:16px;align-items:center;flex-wrap:wrap}\
.bd-orbit svg{flex:0 0 auto}\
.bd-fam{flex:1 1 200px;list-style:none;margin:0;padding:0;display:grid;gap:6px;font-size:14px}\
.bd-fam li{display:flex;gap:8px;align-items:baseline}\
.bd-fam i{width:8px;height:8px;border-radius:50%;background:var(--line2);flex:none;transform:translateY(-1px)}\
.bd-fam li.on i{background:var(--okDot);box-shadow:0 0 0 4px var(--okBg)}\
.bd-fam small{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}\
.bd-spin{transform-origin:110px 110px;animation:bdSpin 60s linear infinite}\
.bd-unspin{animation:bdSpin 60s linear infinite reverse}\
@keyframes bdSpin{to{transform:rotate(360deg)}}\
.bd-glow{animation:bdGlow 2.2s ease-in-out infinite}\
@keyframes bdGlow{50%{opacity:.35}}\
.bd-dash{stroke-dasharray:3 5;animation:bdDash 1.4s linear infinite}\
@keyframes bdDash{to{stroke-dashoffset:-16}}\
.bd-proj{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}\
.bd-p{display:flex;gap:12px;align-items:center;border:1px solid var(--line);border-radius:14px;padding:12px;background:var(--soft)}\
.bd-p div{min-width:0}.bd-p b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.bd-p small{display:block;color:var(--muted);font-size:12.5px}\
.bd-tl{list-style:none;margin:0;padding:0;display:grid;gap:2px}\
.bd-tl li{display:grid;grid-template-columns:56px 1fr auto;gap:10px;align-items:center;padding:8px 6px;border-bottom:1px solid var(--line);font-size:14px}\
.bd-tl time{color:var(--muted);font-variant-numeric:tabular-nums;font-size:13px}\
.bd-tl .t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.bd-tl .bar{height:4px;border-radius:2px;background:var(--line);margin-top:5px;overflow:hidden}.bd-tl .bar i{display:block;height:100%;background:var(--accent)}\
.bd-st{font-size:12px;border-radius:999px;padding:2px 9px;background:var(--chip);color:var(--ink2);white-space:nowrap}\
.bd-st.ok{background:var(--okBg);color:var(--ok)}.bd-st.warn{background:var(--busyBg);color:var(--busy)}.bd-st.run{background:var(--accentSoft);color:var(--accentInk)}.bd-st.off{color:var(--muted)}\
.bd-cal{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:18px}\
@media (max-width:820px){.bd-cal{grid-template-columns:1fr}}\
.bd-cal p{margin:0 0 10px;font-size:14px;color:var(--ink2)}\
.bd-acts{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}\
.bd-url{display:flex;gap:8px;margin:10px 0}\
.bd-url input{flex:1;min-width:0;font:12.5px ui-monospace,Menlo,Consolas,monospace;padding:10px;border:1px solid var(--line2);border-radius:10px;background:var(--soft);color:var(--ink)}\
.bd-how{margin:0;padding-left:18px;font-size:13.5px;color:var(--ink2);display:grid;gap:6px}\
.bd-how b{color:var(--ink)}\
.bd-warn{font-size:13px;color:var(--busy);background:var(--busyBg);border-radius:10px;padding:8px 10px;margin:8px 0 0}\
@media (prefers-reduced-motion: reduce){#ovBoard *{animation:none!important}}\
';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var ov = document.createElement('div'); ov.id = 'ovBoard'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', '현황판');
  document.body.appendChild(ov);

  // ---------- 그림(SVG) ----------
  function ring(pct, size, color) {
    var r = size / 2 - 5, c = 2 * Math.PI * r, v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + (pct == null ? '진행률 없음' : `진행률 ${v}%`) + '">' +
      '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="6"/>' +
      (v > 0 ? '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + (color || 'var(--accent)') + '" stroke-width="6" stroke-linecap="round" stroke-dasharray="' + (c * v / 100).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/>' : '') +
      '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" font-size="' + Math.round(size / 4.2) + '" font-weight="700" fill="var(--ink)">' + (pct == null ? '–' : v + '%') + '</text></svg>';
  }
  function donut(parts, size) {
    var total = parts.reduce(function (s, p) { return s + p.v; }, 0), r = size / 2 - 10, c = 2 * Math.PI * r, off = 0, out = '';
    out += '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--line)" stroke-width="16"/>';
    if (total) parts.forEach(function (p) { if (!p.v) return; var len = c * p.v / total; out += '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + p.c + '" stroke-width="16" stroke-dasharray="' + len.toFixed(1) + ' ' + (c - len).toFixed(1) + '" stroke-dashoffset="' + (-off).toFixed(1) + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/>'; off += len; });
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + `할 일 ${total}개` + '">' + out +
      '<text x="50%" y="46%" text-anchor="middle" font-size="26" font-weight="700" fill="var(--ink)">' + total + '</text><text x="50%" y="62%" text-anchor="middle" font-size="12" fill="var(--muted)">할 일</text></svg>';
  }
  function bars(week) {
    var W = 420, H = 150, pad = 26, bw = (W - pad * 2) / 7, max = Math.max(1, Math.max.apply(null, week.map(function (d) { return d.tasks + d.jobs; })));
    var g = '';
    week.forEach(function (d, i) {
      var x = pad + i * bw + bw * 0.18, w = bw * 0.64, ht = (H - 44) * d.tasks / max, hj = (H - 44) * d.jobs / max, y0 = H - 24;
      g += '<rect x="' + x.toFixed(1) + '" y="' + (y0 - hj).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + hj.toFixed(1) + '" rx="3" fill="var(--accent)" opacity=".55"/>' +
        '<rect x="' + x.toFixed(1) + '" y="' + (y0 - hj - ht).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + ht.toFixed(1) + '" rx="3" fill="var(--okDot)"/>' +
        ((d.tasks + d.jobs) ? '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (y0 - hj - ht - 6).toFixed(1) + '" text-anchor="middle" font-size="11" fill="var(--ink2)">' + (d.tasks + d.jobs) + '</text>' : '') +
        '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11.5" fill="' + (i === 6 ? 'var(--ink)' : 'var(--muted)') + '"' + (i === 6 ? ' font-weight="700"' : '') + '>' + e(dayName(d.day)) + '</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + `이번 주 끝낸 일 ${week.reduce(function (s, d) { return s + d.tasks + d.jobs; }, 0)}개` + '"><line x1="' + pad + '" x2="' + (W - pad) + '" y1="' + (H - 24) + '" y2="' + (H - 24) + '" stroke="var(--line2)"/>' + g + '</svg>';
  }
  function orbit(fam) {
    var S = 220, c = 110, R = 78, n = Math.max(fam.length, 1), g = '';
    g += '<circle cx="' + c + '" cy="' + c + '" r="' + R + '" fill="none" stroke="var(--line2)" stroke-dasharray="2 5"/>';
    var nodes = '';
    fam.forEach(function (f, i) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / n, x = c + R * Math.cos(a), y = c + R * Math.sin(a);
      g += '<line x1="' + c + '" y1="' + c + '" x2="' + x.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="' + (f.busy ? 'var(--accent)' : 'var(--line)') + '" stroke-width="' + (f.busy ? 2 : 1) + '"' + (f.busy ? ' class="bd-dash"' : '') + '/>';
      nodes += '<g transform="translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ')"><g class="bd-unspin">' +
        (f.busy ? '<circle r="22" fill="var(--accent)" opacity=".25" class="bd-glow"/>' : '') +
        '<circle r="17" fill="var(--panel)" stroke="' + (f.busy ? 'var(--accent)' : f.listening ? 'var(--okDot)' : 'var(--line2)') + '" stroke-width="2"/>' +
        '<text text-anchor="middle" dominant-baseline="central" font-size="13" font-weight="700" fill="var(--ink)">' + e(String(f.name).slice(0, 1)) + '</text></g></g>';
    });
    return '<svg width="' + S + '" height="' + S + '" viewBox="0 0 ' + S + ' ' + S + '" role="img" aria-label="' + `식구 ${fam.length}명, 일하는 중 ${fam.filter(function (f) { return f.busy; }).length}명` + '">' +
      '<g class="' + (reduce ? '' : 'bd-spin') + '">' + g + nodes + '</g>' +
      '<circle cx="' + c + '" cy="' + c + '" r="30" fill="var(--accentSoft)" stroke="var(--accent)" stroke-width="2"/>' +
      '<text x="' + c + '" y="' + c + '" text-anchor="middle" dominant-baseline="central" font-size="15" font-weight="800" fill="var(--accentInk)">한집</text></svg>';
  }

  // ---------- 그리기 ----------
  function render() {
    if (!B) return;
    var b = B, own = b.ownerTodo || [], h = '';
    h += '<section class="bd-c"><h3><span>결정 기다리는 일</span><b>' + own.length + '</b></h3>' + (own.length ? '<ul class="bd-own">' + own.slice(0, 8).map(function (t) { return '<li><span translate="no">#' + t.id + ' ' + e(t.title) + '</span><small>' + (t.age ? `${t.age}일째` : '오늘') + '</small></li>'; }).join('') + '</ul>' + (own.length > 8 ? `<p class="bd-empty">그 밖에 ${own.length - 8}개 더</p>` : '') : '<p class="bd-empty">지금은 기다리는 결정이 없어요 ✨</p>') + '</section>';
    var cn = b.count || {};
    h += '<section class="bd-c"><h3><span>할 일</span></h3><div class="bd-donut">' + donut([{ v: cn.open || 0, c: 'var(--line2)' }, { v: cn.taken || 0, c: 'var(--accent)' }, { v: cn.stuck || 0, c: 'var(--todo)' }, { v: cn.done || 0, c: 'var(--okDot)' }], 140) +
      '<div class="bd-legend"><span><i style="background:var(--line2)"></i>' + `대기 ${cn.open || 0}` + '</span><span><i style="background:var(--accent)"></i>' + `진행 ${cn.taken || 0}` + '</span><span><i style="background:var(--todo)"></i>' + `막힘 ${cn.stuck || 0}` + '</span><span><i style="background:var(--okDot)"></i>' + `완료 ${cn.done || 0}` + '</span>' +
      (b.reviewDue ? '<span style="color:var(--busy)">' + `14일 넘은 일 ${b.reviewDue}` + '</span>' : '') + '</div></div></section>';
    var jb = b.jobs || {};
    h += '<section class="bd-c"><h3><span>지금 작업</span></h3><div class="bd-chips"><div class="bd-chip"><b>' + (jb.running || 0) + '</b><small>진행 중</small></div><div class="bd-chip"><b>' + (jb.waiting || 0) + '</b><small>대기</small></div><div class="bd-chip"><b>' + (jb.review || 0) + '</b><small>확인 필요</small></div><div class="bd-chip"><b>' + (b.doneWeek || 0) + '</b><small>이번 주 끝냄</small></div></div>' +
      (b.next && b.next.length ? '<p class="bd-empty" style="margin-top:12px">' + `다음 자동화: ${e(b.next[0].name)} · ${hm(b.next[0].next)}` + '</p>' : '') + '</section>';
    var fam = b.family || [];
    h += '<section class="bd-c w6"><h3><span>식구</span><span>' + `일하는 중 ${fam.filter(function (f) { return f.busy; }).length}명` + '</span></h3><div class="bd-orbit">' + orbit(fam) + '<ul class="bd-fam">' +
      (fam.map(function (f) { return '<li class="' + (f.busy ? 'on' : '') + '"><i></i><b translate="no">' + e(f.name) + '</b><small' + (f.busy ? ' translate="no">' + e(f.job) : '>' + (f.listening ? '앱으로 듣는 중' : `오늘 ${f.today}번`)) + '</small></li>'; }).join('') || '<li class="bd-empty">아직 식구가 없어요</li>') + '</ul></div></section>';
    h += '<section class="bd-c w6"><h3><span>이번 주 끝낸 일</span><span><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:var(--okDot)"></i> 할 일 · <i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:var(--accent);opacity:.55"></i> 작업</span></h3>' + bars(b.week || []) + '</section>';
    var pj = b.projects || [];
    h += '<section class="bd-c w12"><h3><span>프로젝트</span><b>' + pj.length + '</b></h3>' + (pj.length ? '<div class="bd-proj">' + pj.map(function (p) {
      return '<div class="bd-p">' + ring(p.pct, 58, p.running ? 'var(--accent)' : 'var(--okDot)') + '<div><b translate="no">' + e(p.name) + '</b><small>' + (p.total ? `PLAN ${p.done}/${p.total}` : 'PLAN 없음') + (p.running ? ' · ' + `진행 ${p.running}` : '') + (p.review ? ' · ' + `확인 ${p.review}` : '') + '</small><small>' + `이번 주 ${p.week} · 마지막 ${ago(p.last)}` + '</small></div></div>';
    }).join('') + '</div>' : '<p class="bd-empty">프로젝트 방이 아직 없어요. 왼쪽 프로젝트 옆 "추가"로 만들면 여기에 진행률이 떠요.</p>') + '</section>';
    var td = b.today || [];
    h += '<section class="bd-c w8"><h3><span>오늘 흐름</span><b>' + td.length + '</b></h3>' + (td.length ? '<ul class="bd-tl">' + td.map(function (j) {
      var s = ST[j.status] || [j.status, ''];
      return '<li><time>' + hm(j.start) + '</time><div class="t" translate="no"><b>' + e(j.who) + '</b> · ' + e(jt(j)) + (j.project ? ' <small style="color:var(--muted)">📁 ' + e(j.project) + '</small>' : '') + (j.pct != null && j.status === 'running' ? '<div class="bar"><i style="width:' + j.pct + '%"></i></div>' : '') + '</div><span class="bd-st ' + s[1] + '">' + e(s[0]) + '</span></li>';
    }).join('') + '</ul>' : '<p class="bd-empty">오늘은 아직 맡긴 일이 없어요.</p>') + '</section>';
    h += '<section class="bd-c"><h3><span>다음 자동화</span></h3>' + ((b.next || []).length ? '<ul class="bd-tl">' + b.next.map(function (a) { return '<li><time>' + hm(a.next) + '</time><div class="t">' + e(a.icon || '⏰') + ' ' + e(a.name) + '</div><span class="bd-st">' + e(new Date(a.next).toLocaleDateString(lang(), { month: 'numeric', day: 'numeric' })) + '</span></li>'; }).join('') + '</ul>' : '<p class="bd-empty">켜진 자동화가 없어요.</p>') + '</section>';
    h += calHtml(b.cal || {});
    ov.querySelector('.bd-body').innerHTML = h;
    ov.querySelector('#bdAt').textContent = `${hm(b.at)} 기준 · 20초마다 새로`;
  }
  function calHtml(c) {
    var s = '<section class="bd-c w12" id="bdCal"><h3><span>📅 폰 달력</span><span class="bd-st ' + (c.on ? 'ok' : 'off') + '">' + (c.on ? '구독 주소 켜짐' : '꺼짐') + '</span></h3><div class="bd-cal"><div>';
    s += '<p>끝낸 일·결정 기다리는 일·작업 시간·다음 자동화가 폰 달력에 떠요. 달력 앱이 1시간쯤마다 새로 읽어요. 읽기만 하는 주소라 달력에서 바꿔도 한집은 안 바뀌어요.</p>';
    if (!c.ready) return s + '<p class="bd-warn">폰 달력은 가족방 바깥 문(폰 연결)이 켜져 있을 때 쓸 수 있어요.</p></div></div></section>';
    if (c.on) s += '<p class="mu" style="font-size:13px;color:var(--muted)">' + `만든 때 ${e(new Date(c.made).toLocaleString(lang()))} · 마지막으로 읽은 때 ${e(ago(c.last))}` + '</p>';
    if (fresh) s += '<div class="bd-url"><input id="bdUrl" readonly value="' + e(fresh.url) + '" aria-label="달력 구독 주소"><button class="btn" data-bd="copy">복사</button></div><div class="bd-acts"><a class="btn primary" href="' + e(fresh.webcal) + '">이 기기 달력에 추가</a><a class="btn" target="_blank" rel="noopener noreferrer" href="' + e('https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(fresh.webcal)) + '">구글 캘린더에 추가</a></div><p class="bd-warn">이 주소는 지금 한 번만 보여요. 아는 사람은 누구나 달력을 볼 수 있으니 남에게 보내지 마세요.</p>';
    s += '<div class="bd-acts">' + (c.on ? '<button class="btn" data-bd="issue">새 주소로 바꾸기</button><button class="btn" data-bd="revoke">주소 끊기</button>' : '<button class="btn primary" data-bd="issue">구독 주소 만들기</button>') + '</div>';
    s += '<label style="display:flex;gap:8px;align-items:center;font-size:14px"><input type="checkbox" id="bdShow"' + (c.hide ? '' : ' checked') + '>' + '일 제목 보이기</label>' +
      '<p class="mu" style="font-size:13px;color:var(--muted);margin:4px 0 0">' + (c.hide ? '지금은 달력에 "한집 할 일 #번호"만 떠요.' : '제목이 구글·애플 달력 서버에도 복사돼요. 비밀스러운 일은 제목에 쓰지 마세요.') + '</p>';
    s += '</div><div><ol class="bd-how"><li><b>아이폰</b>: 폰 한집(📱)의 현황 탭에서 "이 기기 달력에 추가"를 누르거나, 주소를 복사해 설정 → 캘린더 → 계정 → 계정 추가 → 기타 → 구독한 캘린더 추가에 붙여 넣기</li>' +
      '<li><b>안드로이드(구글 캘린더)</b>: "구글 캘린더에 추가"를 누르거나, PC 브라우저에서 구글 캘린더 → 다른 캘린더 + → URL로 추가에 주소 붙여 넣기 → 폰 구글 캘린더에 저절로 떠요. 구글은 하루 몇 번만 새로 읽어서 늦게 보일 수 있어요.</li>' +
      '<li><b>아웃룩</b>: 캘린더 추가 → 웹에서 구독 → 주소 붙여 넣기</li>' +
      '<li>주소가 새면 "새 주소로 바꾸기"를 누르면 예전 주소는 바로 끊겨요. 방장 열쇠를 바꿔도 끊겨요.</li></ol></div></div></section>';
    return s;
  }

  // ---------- 불러오기·열기 ----------
  async function load() {
    if (busy) return; busy = true;
    try { var r = await api('/api/board'); if (r && !r.error) { B = r; render(); } else if (r && r.error === 'PACK_OFF') { close(); } } catch (x) { /* 다음 차례 */ }
    busy = false;
  }
  ov.addEventListener('click', async function (ev) {
    if (ev.target === ov) return close();
    var b = ev.target.closest('[data-bd]'); if (!b) return;
    var k = b.dataset.bd;
    if (k === 'close') return close();
    if (k === 'reload') return load();
    if (k === 'copy') { var i = ov.querySelector('#bdUrl'); try { await navigator.clipboard.writeText(i.value); b.textContent = '복사됨 ✓'; } catch (x) { i.select(); } return; }
    if (k === 'issue') {
      if (B && B.cal && B.cal.on && !confirm('새 주소를 만들면 지금 쓰는 달력 주소는 바로 끊겨요. 바꿀까요?')) return;
      b.disabled = true; var r = await api('/api/board/cal', 'POST', { action: 'issue' }).catch(function () { return { error: 'network' }; }); b.disabled = false;
      if (!r.ok) return alert(typeof errText === 'function' ? errText(r) : r.error);
      fresh = { url: r.url, webcal: r.webcal }; return load();
    }
    if (k === 'revoke') {
      if (!confirm('달력 구독 주소를 끊을까요? 폰 달력에선 더 이상 새로 읽지 못해요.')) return;
      var r2 = await api('/api/board/cal', 'POST', { action: 'revoke' }); fresh = null; if (!r2.ok) alert(r2.error); return load();
    }
  });
  ov.addEventListener('change', async function (ev) { if (ev.target.id === 'bdShow') { if (ev.target.checked && !confirm('일 제목이 폰 달력(구글·애플 서버)에도 복사돼요. 보이게 할까요?')) { ev.target.checked = false; return; } await api('/api/board/cal', 'POST', { action: 'hide', hide: !ev.target.checked }); load(); } });
  function onKey(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); close(); return; }
    if (ev.key === 'Tab') { var f = Array.prototype.filter.call(ov.querySelectorAll('button,a[href],input'), function (x) { return x.offsetParent !== null; }); if (!f.length) return; var i = f.indexOf(document.activeElement);
      if (ev.shiftKey && i <= 0) { ev.preventDefault(); f[f.length - 1].focus(); } else if (!ev.shiftKey && i === f.length - 1) { ev.preventDefault(); f[0].focus(); } }
  }
  function close() { ov.classList.remove('on'); clearInterval(timer); timer = null; fresh = null; document.removeEventListener('keydown', onKey); if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  window.openBoard = function () {
    lastFocus = document.activeElement;
    ov.innerHTML = '<div class="bd"><div class="bd-top"><h2>📊 한집 현황판</h2><span class="mu">집 전체를 한 장에 — 프로젝트 진행·이번 주·누가 무엇을</span><span class="mu" id="bdAt">불러오는 중…</span><button class="btn" data-bd="reload">새로 고침</button><button class="btn" data-bd="close" aria-label="현황판 닫기">닫기</button></div><div class="bd-body"><p class="bd-empty">불러오는 중…</p></div></div>';
    ov.classList.add('on'); document.addEventListener('keydown', onKey);
    var c = ov.querySelector('[data-bd="close"]'); if (c) c.focus();
    load(); clearInterval(timer); timer = setInterval(function () { if (!document.hidden && !ov.querySelector('#bdUrl:focus')) load(); }, 20000);
  };

  // 한집 본 화면에 끼우는 자리 — SNS 플러그인 것과 이어 붙임(덮어쓰지 않음)
  var pb = window.hjPluginButtons, pn = window.hjPluginBanner, po = window.hjPluginOpen;
  window.hjPluginButtons = function (id) { return id === 'board' ? '<button class="btn primary" data-plugopen="board">📊 현황판 열기</button> ' : (pb ? pb(id) : ''); };
  window.hjPluginBanner = function (id) { return pn ? pn(id) : ''; };
  window.hjPluginOpen = function (k) { if (k === 'board') { window.openBoard(); return true; } return po ? po(k) : false; };
})();
