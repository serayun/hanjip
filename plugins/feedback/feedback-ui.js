/* ✍ 피드백 보드 화면: 검수 영상 장면에 그림+글을 남겨 한 번에 저장. 한집 본 화면의 api·esc·TOKEN 을 쓴다.
   다른 플러그인의 hjPlugin* 함수는 덮어쓰지 않고 이어 붙인다. */
(function () {
  if (window.openFeedback) return;
  var e = function (s) { return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var tr = function (s) { return typeof window.hjT === 'function' ? window.hjT(s) : s; };
  var css = '\
#ovFb{position:fixed;inset:0;z-index:60;display:none;background:rgba(15,18,15,.5);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}\
#ovFb.on{display:flex}\
.fbx{margin:auto;width:min(1400px,100%);height:min(940px,100%);display:flex;flex-direction:column;background:var(--bg);color:var(--ink);border-radius:22px;overflow:hidden;border:1px solid var(--line)}\
.fbx-top{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--line);background:var(--panel)}\
.fbx-top h2{margin:0;font-size:19px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.fbx-body{flex:1;overflow:auto;padding:16px 18px}\
.fbx-list{list-style:none;margin:0;padding:0;display:grid;gap:6px}\
.fbx-list button{width:100%;text-align:left;display:flex;gap:10px;justify-content:space-between}\
.fbx-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:16px;align-items:start}\
@media (max-width:900px){.fbx-grid{grid-template-columns:1fr}}\
.fbx-frame{position:relative;background:#000;border-radius:10px;overflow:hidden;line-height:0}\
.fbx-frame video{width:100%;height:auto;display:block;max-height:none;margin:0}\
.fbx-frame canvas{position:absolute;inset:0;width:100%;height:100%;cursor:crosshair;touch-action:none}\
.fbx-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0}\
.fbx-bar .t{font-family:monospace;font-variant-numeric:tabular-nums}\
.fbx-bar .sp{flex:1}\
.fbx-bar input[type=color]{width:34px;height:32px;border:none;background:none;padding:0}\
.fbx-strip{display:flex;gap:4px;overflow-x:auto;padding-bottom:4px}\
.fbx-strip button{flex:0 0 auto;padding:0;border:1px solid var(--line);border-radius:4px;background:#000;line-height:0;min-height:0}\
.fbx-strip canvas{width:96px;height:54px}\
.fbx-side h3{font-size:14px;margin:12px 0 6px}\
.fbx-side textarea,.fbx-side select{width:100%;box-sizing:border-box;font:inherit}\
.fbx-side .wide{width:100%;margin-top:6px}\
.fbx-notes{list-style:none;padding:0;margin:0;display:grid;gap:8px;max-height:44vh;overflow:auto}\
.fbx-notes li{display:grid;grid-template-columns:auto 1fr auto;gap:4px 8px;align-items:center;font-size:13px}\
.fbx-notes img{grid-column:1/-1;width:100%;border-radius:6px}\
.fbx-msg{min-height:1.4em;font-size:13px}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var ov = document.createElement('div'); ov.id = 'ovFb'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
  ov.innerHTML = '<div class="fbx"><div class="fbx-top"><button class="ghost" id="fbBack" hidden>←</button><h2 id="fbTitle">✍ 피드백 보드</h2><button class="ghost" id="fbClose">닫기</button></div><div class="fbx-body" id="fbBody"></div></div>';
  document.body.appendChild(ov);
  var body = ov.querySelector('#fbBody'), title = ov.querySelector('#fbTitle'), back = ov.querySelector('#fbBack');
  var cur = null, notes = [], members = [], dirty = false, lastFocus = null, urls = [], rev = 0;
  var stamp = function (t) { var w = Math.floor(t); return String(Math.floor(w / 60)).padStart(2, '0') + ':' + String(w % 60).padStart(2, '0') + '.' + (Math.round((t - w) * 10) % 10); };
  var get = function (p) { return fetch(p, { headers: { 'x-hanjip-token': TOKEN } }); };
  var q = function (o) { return new URLSearchParams(o).toString(); };

  function close() {
    if (dirty && !confirm(tr('저장하지 않은 피드백이 있어요. 닫을까요?'))) return;
    ov.classList.remove('on'); free(); dirty = false; if (lastFocus) lastFocus.focus();
  }
  function free() { urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = []; }
  ov.querySelector('#fbClose').addEventListener('click', close);
  back.addEventListener('click', function () { if (dirty && !confirm(tr('저장하지 않은 피드백이 있어요. 닫을까요?'))) return; dirty = false; showList(); });
  ov.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') close(); });

  async function showList() {
    free(); cur = null; back.hidden = true; title.removeAttribute('translate'); title.textContent = tr('✍ 피드백 보드');
    body.innerHTML = '<p>' + e(tr('불러오는 중…')) + '</p>';
    var r = await api('/api/feedback').catch(function () { return { error: 'network' }; });
    if (r.error) { body.innerHTML = '<p>' + e(tr('불러오지 못했어요.')) + ' (' + e(r.error) + ')</p>'; return; }
    members = r.members || [];
    if (!r.ready) { body.innerHTML = '<p>' + e(tr('작업 루트에 _review 폴더가 없어요. 검수할 영상을 _review 폴더에 넣어 주세요.')) + '</p>'; return; }
    if (!r.videos.length) { body.innerHTML = '<p>' + e(tr('_review 폴더에 mp4 영상이 없어요.')) + '</p>'; return; }
    body.innerHTML = '<p>' + e(tr('영상을 고르면 원하는 장면에 그림과 글을 남길 수 있어요.')) + '</p><ul class="fbx-list">' + r.videos.map(function (v) {
      return '<li><button class="ghost" data-fbv="' + e(v.v) + '"><span translate="no">' + e(v.v) + '</span><span>' + (v.done ? '✍ ' + e(tr('피드백 있음')) : '') + '</span></button></li>';
    }).join('') + '</ul>';
  }
  body.addEventListener('click', function (ev) { var b = ev.target.closest('[data-fbv]'); if (b) openVideo(b.getAttribute('data-fbv')); });

  async function openVideo(v) {
    cur = v; back.hidden = false; title.setAttribute('translate', 'no'); title.textContent = v; notes = []; dirty = false;
    body.innerHTML = '<p>' + e(tr('영상을 여는 중…')) + '</p>';
    var tk = await api('/api/feedback/ticket?' + q({ v: v })).catch(function () { return {}; });
    if (!tk.url) { body.innerHTML = '<p>' + e(tr('영상을 열지 못했어요.')) + '</p>'; return; }
    free(); var videoUrl = tk.url;
    body.innerHTML = '<div class="fbx-grid"><section><div class="fbx-frame"><video playsinline preload="auto"></video><canvas></canvas></div>' +
      '<div class="fbx-bar"><button class="ghost" data-a="play">▶ ' + e(tr('재생')) + '</button><button class="ghost" data-a="back">−1</button><button class="ghost" data-a="fwd">+1</button><span class="t">00:00.0</span><span class="sp"></span>' +
      '<button class="ghost" data-a="pen" aria-pressed="true">✏ ' + e(tr('그리기')) + '</button><input type="color" value="#ff3b30" aria-label="' + e(tr('펜 색')) + '"><button class="ghost" data-a="wipe">' + e(tr('지우기')) + '</button></div>' +
      '<div class="fbx-strip"></div></section><aside class="fbx-side">' +
      '<h3>' + e(tr('이 장면 피드백')) + ' <span class="at"></span></h3><textarea rows="3" class="fbx-text" placeholder="' + e(tr('예: 입 모양이 늦어요 / 이 글자 더 크게')) + '"></textarea>' +
      '<button class="btn wide" data-a="add">＋ ' + e(tr('이 장면에 남기기')) + '</button>' +
      '<h3>' + e(tr('남긴 피드백')) + '</h3><ol class="fbx-notes"></ol>' +
      '<h3>' + e(tr('전체 의견')) + '</h3><textarea rows="3" class="fbx-sum"></textarea>' +
      '<h3>' + e(tr('저장하면 부를 멤버')) + '</h3><select class="fbx-to"><option value="">' + e(tr('부르지 않음')) + '</option>' + members.map(function (m) { return '<option translate="no">' + e(m) + '</option>'; }).join('') + '</select>' +
      '<button class="btn primary wide" data-a="save">💾 ' + e(tr('한 번에 저장')) + '</button><p class="fbx-msg" role="status"></p><p class="fbx-msg">' + e(tr('장면은 60개까지, 한 번에 저장하는 그림은 모두 합쳐 약 45MB까지예요.')) + '</p></aside></div>';
    body.videoUrl = videoUrl; body.ready = false; wire(body);
    // 저장본 읽기: 글·판 번호·그림을 같은 판(rev)으로만 받는다. 읽는 사이 다른 창이 저장하면 처음부터 다시(교차 검토)
    for (var tries = 0; tries < 4; tries++) {
      var d = await api('/api/feedback/data?' + q({ v: v })).catch(function () { return { notes: [] }; });
      var r0 = Number(d.rev) || 0, again = false;
      var got = (d.notes || []).map(function (n) { return { t: n.t, text: n.text || '', keep: n.image || '', drawn: !!n.drawn, url: '' }; });
      for (var i = 0; i < got.length && !again; i++) if (got[i].keep) {
        var ir = await get('/api/feedback/image?' + q({ v: v, f: got[i].keep, rev: r0 })).catch(function () { return null; });
        if (ir && ir.status === 409) { again = true; break; }
        if (!ir || !ir.ok) { got[i].missing = true; continue; }
        var bl = await ir.blob(); got[i].url = URL.createObjectURL(bl); urls.push(got[i].url);
        got[i].orig = await new Promise(function (ok) { var fr = new FileReader(); fr.onload = function () { ok(String(fr.result || '')); }; fr.onerror = function () { ok(''); }; fr.readAsDataURL(bl); });
        if (!got[i].orig) got[i].missing = true;
      }
      if (again) continue;
      body.querySelector('.fbx-sum').value = d.summary || ''; rev = r0; notes = got; body.ready = true; body.render();
      if (got.some(function (n) { return n.missing; })) body.say(tr('저장된 그림 일부를 읽지 못했어요. 그 장면은 글만 보여요.'));
      return;
    }
    body.say(tr('다른 창에서 계속 저장하고 있어서 저장본을 읽지 못했어요. 잠시 뒤 영상을 다시 열어 주세요.'));
  }

  function wire(root) {
    var video = root.querySelector('video'), canvas = root.querySelector('canvas'), ctx = canvas.getContext('2d');
    var strip = root.querySelector('.fbx-strip'), tEl = root.querySelector('.t'), atEl = root.querySelector('.at');
    var text = root.querySelector('.fbx-text'), sum = root.querySelector('.fbx-sum'), list = root.querySelector('.fbx-notes');
    var color = root.querySelector('input[type=color]'), msg = root.querySelector('.fbx-msg'), playBtn = root.querySelector('[data-a="play"]');
    var pen = true, drawing = false, drawn = false, last = null;
    var say = function (s) { msg.textContent = s; }; root.say = say;
    var fit = function () { var r = video.getBoundingClientRect(); if (!r.width) return; canvas.width = Math.round(r.width * (devicePixelRatio || 1)); canvas.height = Math.round(r.height * (devicePixelRatio || 1)); drawn = false; };
    var wipe = function () { ctx.clearRect(0, 0, canvas.width, canvas.height); drawn = false; };
    var pt = function (ev) { var r = canvas.getBoundingClientRect(); return { x: (ev.clientX - r.left) * canvas.width / r.width, y: (ev.clientY - r.top) * canvas.height / r.height }; };
    canvas.addEventListener('pointerdown', function (ev) { if (!pen) return; video.pause(); drawing = true; last = pt(ev); canvas.setPointerCapture(ev.pointerId); ev.preventDefault(); });
    canvas.addEventListener('pointermove', function (ev) { if (!drawing) return; var p = pt(ev); ctx.strokeStyle = color.value; ctx.lineWidth = Math.max(3, canvas.width / 220); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; drawn = true; ev.preventDefault(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (k) { canvas.addEventListener(k, function () { drawing = false; }); });
    var tick = function () { tEl.textContent = stamp(video.currentTime || 0); atEl.textContent = '· ' + stamp(video.currentTime || 0); };
    var shot = function () { var w = video.videoWidth || 1280, h = video.videoHeight || 720, s = Math.min(1, 1280 / w), c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s); var g = c.getContext('2d'); try { g.drawImage(video, 0, 0, c.width, c.height); } catch (x) { /* 아직 */ } if (drawn) g.drawImage(canvas, 0, 0, c.width, c.height); return c.toDataURL('image/png'); };
    root.render = function () {
      list.textContent = ''; notes.sort(function (a, b) { return a.t - b.t; });
      notes.forEach(function (n, i) {
        var li = document.createElement('li');
        var go = document.createElement('button'); go.className = 'ghost'; go.textContent = stamp(n.t); go.addEventListener('click', function () { video.pause(); video.currentTime = n.t; });
        var sp = document.createElement('span'); sp.setAttribute('translate', 'no'); sp.textContent = n.text || '—';
        var del = document.createElement('button'); del.className = 'ghost'; del.textContent = '✕'; del.setAttribute('aria-label', tr('지우기'));
        del.addEventListener('click', function () { notes.splice(i, 1); dirty = true; root.render(); });
        li.append(go, sp, del);
        if (n.png || n.url) { var im = document.createElement('img'); im.alt = stamp(n.t); im.src = n.png || n.url; li.append(im); }
        list.append(li);
      });
    };
    root.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-a]'); if (!b) return;
      var a = b.getAttribute('data-a');
      if ((a === 'add' || a === 'save') && !root.ready) { say(tr('저장본을 읽는 중이에요. 잠시만요.')); return; }
      if (a === 'play') { if (video.paused) { wipe(); video.play(); } else video.pause(); }
      if (a === 'back') { video.pause(); video.currentTime = Math.max(0, video.currentTime - 1 / 30); }
      if (a === 'fwd') { video.pause(); video.currentTime = Math.min(video.duration || 0, video.currentTime + 1 / 30); }
      if (a === 'pen') { pen = !pen; b.setAttribute('aria-pressed', String(pen)); canvas.style.pointerEvents = pen ? 'auto' : 'none'; }
      if (a === 'wipe') wipe();
      if (a === 'add') {
        var tx = text.value.trim(); if (!tx && !drawn) { say(tr('글을 쓰거나 화면에 그려 주세요.')); return; }
        video.pause(); notes.push({ t: video.currentTime || 0, text: tx, png: shot(), drawn: drawn }); text.value = ''; wipe(); dirty = true; root.render(); say(stamp(video.currentTime) + ' ✓');
      }
      if (a === 'save') {
        var payload = JSON.stringify({ v: cur, rev: rev, summary: sum.value, to: root.querySelector('.fbx-to').value,
          notes: notes.map(function (n) { return n.keep ? { t: n.t, text: n.text, keep: n.keep, drawn: n.drawn } : { t: n.t, text: n.text, png: n.png, drawn: n.drawn }; }) });
        if (notes.length > 60 || payload.length > 46 * 1024 * 1024) { say(tr('한 번에 저장할 수 있는 양을 넘었어요. 장면 몇 개를 지우고 다시 저장해 주세요. 남긴 내용은 그대로예요.')); return; }
        var sent = notes.slice(); say(tr('저장하는 중…')); b.disabled = true;
        api('/api/feedback/save', 'POST', payload)
          .then(function (r) { b.disabled = false; if (r.error === 'FEEDBACK_CONFLICT') { saveCopy(); return; }
            if (!r.ok) { say(tr('저장하지 못했어요.') + ' (' + (r.error || '') + ')'); return; } rev = Number(r.rev) || rev; dirty = false; say('✅ ' + tr('저장했어요') + ' · ' + r.saved + (r.called ? ' · @' + r.called : '')); syncFrom(r.notes || [], sent); })
          .catch(function () { b.disabled = false; say(tr('저장하지 못했어요.')); });
      }
    });
    // 다른 창이 먼저 저장했으면 덮어쓰지 않고, 이 화면 초안은 옆 사본 폴더에 따로 남김(둘 다 보존)
    function saveCopy() {
      // 이 창이 처음 읽었거나 새로 만든 그림 데이터를 그대로(keep 이름은 쓰지 않음)
      var lost = notes.filter(function (n) { return n.keep && !n.png && !n.orig; }).length;   // 그림이 있었는데 데이터를 못 가진 장면
      var payload = JSON.stringify({ v: cur, summary: sum.value, notes: notes.map(function (n) { var png = n.png || n.orig || ''; return png ? { t: n.t, text: n.text, png: png, drawn: n.drawn } : { t: n.t, text: n.text, drawn: n.drawn }; }) });
      api('/api/feedback/copy', 'POST', payload).then(function (r) {
        if (!r.ok) { say(tr('다른 창에서 먼저 저장했어요. 이 화면 내용은 그대로 남아 있어요.')); return; }
        if (lost) { say(tr('다른 창에서 먼저 저장했어요. 사본 폴더에 저장했지만 그림 일부는 담지 못했어요(글만 들어감). 이 화면은 그대로 두었어요:') + ' ' + r.copy + ' · ' + lost); return; }
        dirty = false; say(tr('다른 창에서 먼저 저장했어요. 덮어쓰지 않고 이 화면 내용은 사본 폴더에 따로 저장했어요:') + ' ' + r.copy);
      }).catch(function () { say(tr('다른 창에서 먼저 저장했어요. 이 화면 내용은 그대로 남아 있어요.')); });
    }
    // 서버가 저장한 항목·그림 이름 그대로 화면을 다시 맞춤(교차 검토: 클릭 순서로 이름을 다시 만들지 않음)
    function syncFrom(items, sent) {
      var extra = notes.filter(function (n) { return sent.indexOf(n) < 0; });   // 저장하는 사이에 새로 남긴 것은 그대로
      notes = items.map(function (it) { var o = sent[it.from] || {}; return { t: it.t, text: it.text, keep: it.image || '', drawn: !!it.drawn, png: o.png, orig: o.orig, url: o.url }; }).concat(extra);
      if (extra.length) dirty = true;
      root.render();
    }
    video.addEventListener('play', function () { playBtn.textContent = '⏸ ' + tr('멈춤'); });
    video.addEventListener('pause', function () { playBtn.textContent = '▶ ' + tr('재생'); });
    video.addEventListener('timeupdate', tick); video.addEventListener('seeked', tick);
    video.addEventListener('loadedmetadata', function () { fit(); tick(); thumbs(); });
    window.addEventListener('resize', fit);
    function thumbs() {
      var d = video.duration; if (!d || !isFinite(d)) return;
      var n = Math.min(24, Math.max(8, Math.round(d / 2))), probe = document.createElement('video'), i = 0, cells = [];
      probe.muted = true; probe.preload = 'auto'; probe.src = video.currentSrc || video.src;
      for (var k = 0; k < n; k++) (function (t) { var b = document.createElement('button'); b.title = stamp(t); var c = document.createElement('canvas'); c.width = 128; c.height = 72; b.append(c); b.addEventListener('click', function () { video.pause(); wipe(); video.currentTime = t; }); strip.append(b); cells.push({ t: t, c: c }); })(d * (k + 0.5) / n);
      var next = function () { if (i >= cells.length) { probe.removeAttribute('src'); probe.load(); return; } probe.currentTime = cells[i].t; };
      probe.addEventListener('seeked', function () { try { cells[i].c.getContext('2d').drawImage(probe, 0, 0, 128, 72); } catch (x) { /* 건너뜀 */ } i++; next(); });
      probe.addEventListener('loadeddata', next, { once: true });
    }
    video.src = root.videoUrl;
  }

  window.openFeedback = function () { lastFocus = document.activeElement; ov.classList.add('on'); showList(); ov.querySelector('#fbClose').focus(); };
  var pb = window.hjPluginButtons, pn = window.hjPluginBanner, po = window.hjPluginOpen;
  window.hjPluginButtons = function (id) { return id === 'feedback' ? '<button class="btn primary" data-plugopen="feedback">✍ ' + e(tr('피드백 보드 열기')) + '</button> ' : (pb ? pb(id) : ''); };
  // SNS 스튜디오 화면에서도 바로 열기(교차 검토 · 방장 10:28 "스튜디오에서")
  window.hjPluginBanner = function (id) { return (pn ? pn(id) : '') + (id === 'sns' && (typeof S === 'undefined' || !S || (S.packs || []).some(function (p) { return p.id === 'feedback' && p.on; })) ? '<p><button class="btn" data-plugopen="feedback">✍ ' + e(tr('피드백 보드 열기')) + '</button></p>' : ''); };
  window.hjPluginOpen = function (k) { if (k === 'feedback') { window.openFeedback(); return true; } return po ? po(k) : false; };
})();
