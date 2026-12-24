/* 📌 게시판 화면: 목록 → 글 → 댓글. 한집 본 화면의 api·esc·HJMD 를 쓴다. 다른 플러그인의 hjPlugin* 함수는 이어 붙인다. */
(function () {
  if (window.openBbs) return;
  var e = function (s) { return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var tr = function (s) { return typeof window.hjT === 'function' ? window.hjT(s) : s; };
  var md = function (s) { return window.HJMD ? window.HJMD.md(s) : e(s); };
  var css = '\
#ovBbs{position:fixed;inset:0;z-index:60;display:none;background:rgba(15,18,15,.5)}\
#ovBbs.on{display:flex}\
.bbx{margin:auto;width:min(860px,100%);height:min(900px,100%);display:flex;flex-direction:column;background:var(--bg);color:var(--ink);border-radius:var(--r-lg);overflow:hidden;border:1px solid var(--line)}\
.bbx-top{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line);background:var(--panel)}\
.bbx-top h2{margin:0;font-size:19px;flex:1;min-width:0}\
.bbx-body{flex:1;overflow:auto;padding:16px}\
.bbx-find{display:flex;gap:8px;margin-bottom:12px}.bbx-find input{flex:1;min-width:0}\
.bbx-list{list-style:none;margin:0;padding:0;display:grid;gap:8px}\
.bbx-list button{width:100%;text-align:left;display:block;background:var(--panel);border:1px solid var(--line);border-radius:var(--r-md);padding:12px 14px;color:inherit;font:inherit;cursor:pointer}\
.bbx-list button.pin{border-color:var(--accent)}\
.bbx-list .t{font-weight:600;overflow-wrap:anywhere}.bbx .meta{color:var(--muted);font-size:13px;margin-top:3px}\
.bbx-post{background:var(--panel);border:1px solid var(--line);border-radius:var(--r-md);padding:18px 20px}\
.bbx-post h3{margin:0;font-size:21px;overflow-wrap:anywhere}.bbx-text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;margin-top:14px}\
.bbx-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}\
.bbx-cm{list-style:none;margin:16px 0 0;padding:0;display:grid;gap:8px}.bbx-cm li{border-left:3px solid var(--line);padding:2px 0 2px 12px;overflow-wrap:anywhere}\
.bbx form{display:grid;gap:10px}.bbx form input,.bbx form textarea{width:100%;box-sizing:border-box;font:inherit;color:inherit;background:var(--panel);border:1px solid var(--line);border-radius:var(--r-md);padding:10px 12px}.bbx form textarea{resize:vertical;line-height:1.6}\
.bbx-msg{min-height:1.4em;color:var(--muted);font-size:14px}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var ov = document.createElement('div'); ov.id = 'ovBbs'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'bbTitle');
  ov.innerHTML = '<div class="bbx"><div class="bbx-top"><button class="ghost" id="bbBack" hidden aria-label="' + e(tr('목록으로')) + '">←</button><h2 id="bbTitle">📌 ' + e(tr('게시판')) + '</h2><button class="btn primary" id="bbNew">' + e(tr('글쓰기')) + '</button><button class="ghost" id="bbClose">' + e(tr('닫기')) + '</button></div><div class="bbx-body" id="bbBody"></div></div>';
  document.body.appendChild(ov);
  var $b = function (id) { return ov.querySelector('#' + id); }, body = $b('bbBody'), view = 'list', cur = null, last = null, q = '', draft = null;
  var when = function (ms) { return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  var meta = function (p, extra) { return '<div class="meta"><span translate="no">' + e(p.by) + '</span> · ' + e(when(p.at)) + (p.edited ? ' · ' + e(tr('고침')) : '') + (p.tag ? ' · <span translate="no">' + e(p.tag) + '</span>' : '') + (extra || '') + '</div>'; };
  var ERR = { SECRET: '열쇠나 비밀번호처럼 보이는 글자가 있어서 올리지 않았어요', BBS_EMPTY: '글이 비었어요', BBS_LONG: '글이 너무 길어요', PACK_OFF: '플러그인이 꺼져 있어요' };
  var msg = function (r) { var m = ov.querySelector('.bbx-msg'); if (m) m.textContent = tr(ERR[r && r.error] || '저장하지 못했어요. 다시 눌러 주세요.'); };
  var post = function (b) { return api('/api/bbs', 'POST', b).catch(function (x) { return { error: (x && x.code) || 'FAIL' }; }); };
  function head(v) { view = v; $b('bbBack').hidden = v === 'list'; $b('bbNew').hidden = v === 'form'; }
  async function list(before) {
    head('list'); cur = null;
    var r = await api('/api/bbs?q=' + encodeURIComponent(q) + (before ? '&before=' + before : '')).catch(function () { return null; });
    if (view !== 'list') return;
    if (!r || !r.posts) { body.innerHTML = '<p class="hint">' + e(tr('게시판을 불러오지 못했어요.')) + '</p>'; return; }
    var rows = r.posts.map(function (p) { return '<li><button type="button" data-bb="' + p.id + '" class="' + (p.pin ? 'pin' : '') + '"><div class="t" translate="no">' + (p.pin ? '📌 ' : '') + e(p.title) + '</div>' + meta(p, p.comments ? ' · 💬 ' + p.comments : '') + '</button></li>'; }).join('');
    if (before) { var more = body.querySelector('#bbMore'); if (more) more.remove(); body.querySelector('.bbx-list').insertAdjacentHTML('beforeend', rows); }
    else body.innerHTML = '<form class="bbx-find" id="bbFind" style="display:flex"><input id="bbQ" type="search" value="' + e(q) + '" placeholder="' + e(tr('게시판에서 찾기')) + '" aria-label="' + e(tr('게시판에서 찾기')) + '"><button class="ghost">' + e(tr('찾기')) + '</button></form><ul class="bbx-list">' + rows + '</ul>' + (rows ? '' : '<p class="hint">' + e(tr(q ? '찾은 글이 없어요.' : '아직 글이 없어요. 첫 글을 남겨 보세요. 멤버도 여기에 글을 쓸 수 있어요.')) + '</p>');
    if (r.more) body.insertAdjacentHTML('beforeend', '<p><button class="ghost" id="bbMore" data-before="' + r.posts[r.posts.length - 1].id + '">' + e(tr('더 보기')) + '</button></p>');
  }
  function show(p) {
    head('post'); cur = p; body.scrollTop = 0;
    body.innerHTML = '<article class="bbx-post"><h3 translate="no">' + (p.pin ? '📌 ' : '') + e(p.title) + '</h3>' + meta(p) + '<div class="bbx-text" translate="no">' + md(p.text) + '</div><div class="bbx-acts"><button class="ghost" data-bbact="pin">' + e(tr(p.pin ? '공지 내리기' : '공지로 고정')) + '</button><button class="ghost" data-bbact="edit">' + e(tr('고치기')) + '</button><button class="ghost" data-bbact="remove">' + e(tr('휴지통으로')) + '</button></div></article>' +
      '<ul class="bbx-cm">' + p.comments.map(function (c) { return '<li><div class="meta"><span translate="no">' + e(c.by) + '</span> · ' + e(when(c.at)) + '</div><div class="bbx-text" style="margin-top:2px" translate="no">' + md(c.text) + '</div></li>'; }).join('') + '</ul>' +
      '<form id="bbComment" style="margin-top:14px"><textarea id="bbCt" rows="2" aria-label="' + e(tr('댓글')) + '" placeholder="' + e(tr('댓글을 남겨요')) + '"></textarea><div><button class="btn">' + e(tr('댓글 달기')) + '</button></div><div class="bbx-msg" role="status"></div></form>';
  }
  async function open(id) { var r = await api('/api/bbs/post?id=' + id).catch(function () { return null; }); if (r && r.post) show(r.post); else list(); }
  function form(p) {
    head('form'); cur = p || null; var d = p || draft || {};
    body.innerHTML = '<form id="bbForm"><input id="bbT" maxlength="200" placeholder="' + e(tr('제목 (비워 두면 첫 줄)')) + '" aria-label="' + e(tr('제목')) + '" value="' + e(d.title || '') + '"><textarea id="bbX" rows="14" placeholder="' + e(tr('아무거나 적어요')) + '" aria-label="' + e(tr('글')) + '">' + e(d.text || '') + '</textarea><input id="bbG" maxlength="20" placeholder="' + e(tr('갈래 (선택): 일기, 결정, 장난 …')) + '" aria-label="' + e(tr('갈래')) + '" value="' + e(d.tag || '') + '">' +
      (p ? '' : '<label><input type="checkbox" id="bbP" style="width:auto"' + (d.pin ? ' checked' : '') + '> ' + e(tr('공지로 맨 위에 고정')) + '</label>') + '<div><button class="btn primary">' + e(tr(p ? '저장' : '올리기')) + '</button></div><div class="bbx-msg" role="status"></div></form>';
    $b('bbX').focus();
  }
  // 쓰던 글은 창을 닫거나 목록으로 가도 남겨 둔다
  function keep() { if (view === 'form' && !cur) { var x = $b('bbX').value, t = $b('bbT').value; draft = x.trim() || t.trim() ? { title: t, text: x, tag: $b('bbG').value, pin: $b('bbP').checked } : null; } }
  function close() { keep(); ov.classList.remove('on'); if (last && last.focus) last.focus(); }
  ov.addEventListener('submit', async function (ev) {
    ev.preventDefault(); var f = ev.target, b = f.querySelector('button'), r;
    if (f.id === 'bbFind') { q = $b('bbQ').value; return list(); }
    b.disabled = true;
    if (f.id === 'bbComment') r = await post({ act: 'comment', id: cur.id, text: $b('bbCt').value });
    else r = await post(cur ? { act: 'edit', id: cur.id, title: $b('bbT').value, text: $b('bbX').value, tag: $b('bbG').value } : { act: 'add', title: $b('bbT').value, text: $b('bbX').value, tag: $b('bbG').value, pin: $b('bbP').checked });
    b.disabled = false;
    if (r && r.post) { if (f.id === 'bbForm' && !cur) draft = null; show(r.post); } else msg(r);
  });
  ov.addEventListener('click', async function (ev) {
    if (ev.target === ov) return close();
    var t = ev.target.closest('button'); if (!t) return;
    if (t.id === 'bbClose') return close();
    if (t.id === 'bbBack') { keep(); return view === 'form' && cur ? show(cur) : list(); }
    if (t.id === 'bbNew') return form();
    if (t.id === 'bbMore') return list(t.dataset.before);
    if (t.dataset.bb) return open(t.dataset.bb);
    var a = t.dataset.bbact; if (!a) return;
    if (a === 'edit') return form(cur);
    var r = await post(a === 'pin' ? { act: 'pin', id: cur.id, on: !cur.pin } : { act: 'remove', id: cur.id });
    if (r && r.post) return show(r.post);
    if (r && r.removed) { var id = r.removed; await list(); body.insertAdjacentHTML('afterbegin', '<p class="hint">' + e(tr('휴지통으로 옮겼어요.')) + ' <button class="linkbtn" id="bbUndo">' + e(tr('되살리기')) + '</button></p>'); body.querySelector('#bbUndo').onclick = async function (x) { x.stopPropagation(); await post({ act: 'restore', id: id }); list(); }; return; }
    msg(r);
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && ov.classList.contains('on')) { ev.stopPropagation(); close(); } }, true);
  window.openBbs = function () { last = document.activeElement; q = ''; ov.classList.add('on'); list(); $b('bbClose').focus(); };
  var pb = window.hjPluginButtons, po = window.hjPluginOpen;
  window.hjPluginButtons = function (id) { return id === 'bbs' ? '<button class="btn primary" data-plugopen="bbs">📌 ' + e(tr('게시판 열기')) + '</button> ' : (pb ? pb(id) : ''); };
  window.hjPluginOpen = function (k) { if (k === 'bbs') { window.openBbs(); return true; } return po ? po(k) : false; };
})();
