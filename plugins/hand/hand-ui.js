/* 🍨 웹투게더(1.8, 우리 멤버 전용) 화면: 멤버 브라우저 상태·로그인용 창 열기·방장 브라우저 확장 연결 열쇠.
   한집 본 화면의 api·esc 를 쓴다. 다른 플러그인의 hjPlugin* 함수는 덮어쓰지 않고 이어 붙인다. */
(function () {
  if (window.openHand) return;
  var e = function (s) { return typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var css = '\
#ovHand{position:fixed;inset:0;z-index:60;display:none;background:rgba(15,18,15,.5)}#ovHand.on{display:flex}\
.hd{margin:auto;width:min(760px,100%);max-height:100%;overflow:auto;background:var(--bg);color:var(--ink);border-radius:18px;border:1px solid var(--line);padding:18px 20px}\
.hd h2{margin:0 0 4px;font-size:20px}.hd h3{margin:18px 0 8px;font-size:15px}.hd p,.hd li{font-size:14px;line-height:1.55}\
.hd .mu{color:var(--muted);font-size:13px}.hd .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}\
.hd input{flex:1;min-width:200px;min-height:38px}.hd code{background:var(--soft);padding:2px 6px;border-radius:6px;word-break:break-all}\
.hd ul.lg{list-style:none;padding:0;margin:0;display:grid;gap:4px}.hd ul.lg li{font-size:13px;padding:6px 8px;border-radius:8px;background:var(--soft)}\
.hd .key{display:grid;gap:6px;padding:10px;border:1px dashed var(--line);border-radius:10px;margin-top:8px}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var ov = document.createElement('div'); ov.id = 'ovHand'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', '웹투게더');
  ov.innerHTML = '<div class="hd" id="hdBody"></div>'; document.body.appendChild(ov);
  var lastKey = null;
  function hm(iso) { var d = new Date(iso); return isNaN(d) ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  var WHAT = { open: '열기', read: '읽기', click: '누름', type: '입력', shot: '화면 찍기', close: '닫기', ask: '방장에게 물음', 'login-window': '로그인 창', 'ask-login': '사람 차례 부름', 'login-done': '로그인 받음' };
  async function draw() {
    var x = await api('/api/hand').catch(function () { return null; });
    var b = document.getElementById('hdBody');
    if (!x || x.error) { b.innerHTML = '<h2>🍨 웹투게더</h2><p>상태를 못 읽었어요.</p><button class="btn" data-hd="close">닫기</button>'; return; }
    var tabs = (x.tabs || []).map(function (t) { return '<li>' + e(t.who || '—') + ' · ' + e(t.title || t.url) + '<br><span class="mu">' + e(t.url) + '</span></li>'; }).join('') || '<li>열린 탭 없음</li>';
    var log = (x.log || []).slice(0, 15).map(function (l) { return '<li>' + e(hm(l.at)) + ' · ' + e(l.who) + ' · ' + e(WHAT[l.tool] || l.tool) + (l.origin ? ' · ' + e(l.origin) : '') + (l.ok === false ? ' · ⚠ 실패(' + e(l.err || '') + ')' : '') + (l.label ? ' · "' + e(l.label) + '"' : '') + '</li>'; }).join('') || '<li>아직 기록 없음</li>';
    b.innerHTML = '<div class="row" style="justify-content:space-between"><h2>🍨 웹투게더</h2><button class="ghost" data-hd="close">닫기</button></div>' +
      '<p class="mu">멤버들이 방장 PC의 <b>멤버 전용 브라우저</b>로 찾고·읽고·누르고·입력해요. 방장이 평소 쓰는 브라우저와 따로예요. 결제·삭제·탈퇴 같은 버튼만 누르기 전에 방장에게 물어요. 비밀번호·카드 칸엔 멤버가 입력하지 않아요.</p>' +
      '<h3>1. 로그인해 두기 (한 번만)</h3><p>멤버가 볼 사이트(스레드·인스타·유튜브 스튜디오 등)에 이 창에서 직접 로그인해 두면 멤버가 그 로그인을 써요.</p>' +
      '<div class="row"><label class="sr" for="hdUrl">열 주소</label><input id="hdUrl" placeholder="https://www.threads.com" autocomplete="off"><button class="btn primary" data-hd="login">멤버 브라우저 창 열기</button></div><p class="mu" id="hdNote" role="status">' + (x.running ? '지금 켜져 있어요.' : '지금 꺼져 있어요(멤버가 쓰면 저절로 켜져요).') + '</p>' +
      '<h3>2. 방장 브라우저에 "한집으로 보내기" 확장 연결</h3>' +
      '<ol><li>웨일·크롬·엣지 주소창에 <code>whale://extensions</code> · <code>chrome://extensions</code> · <code>edge://extensions</code> → <b>개발자 모드</b> 켜기</li>' +
      '<li><b>압축 해제된 확장 프로그램 로드</b> → 아래 폴더 고르기. 고르는 창의 주소칸에 붙여 넣고 엔터를 누르면 빨라요.<div class="key"><code id="hdExt" translate="no">' + e(x.extDir || '') + '</code><div class="row"><button class="ghost" data-hd="extcopy">폴더 주소 복사</button><button class="ghost" data-hd="extopen">폴더 열기</button></div></div></li>' +
      '<li>아래 <b>확장 연결 열쇠 만들기</b> → 확장 아이콘 → ⚙에 붙여 넣기</li></ol>' +
      '<div class="row"><button class="btn primary" data-hd="key">확장 연결 열쇠 만들기</button>' + (x.ext ? '<button class="ghost danger" data-hd="revoke">확장 연결 끊기 (' + x.ext + ')</button>' : '') + '</div>' +
      (lastKey ? '<div class="key"><span class="mu">이 열쇠는 지금 한 번만 보여요. 확장 ⚙에 붙여 넣고 나면 이 창을 닫아요. 남에게 보내지 마세요.</span><div class="row"><code id="hdKey">' + e(lastKey.key) + '</code><button class="ghost" data-hd="copy">복사</button></div><span class="mu">문 주소: <code>' + e(lastKey.door) + '</code></span></div>' : '') +
      '<h3>지금 쓰는 사이트·탭</h3><ul class="lg">' + ((x.sites || []).map(function (s) { return '<li>' + e(s.origin) + ' · ' + e(s.who) + '</li>'; }).join('')) + tabs + '</ul>' +
      '<h3>최근 기록</h3><ul class="lg">' + log + '</ul>';
  }
  ov.addEventListener('click', async function (ev) {
    if (ev.target === ov) return close();
    var t = ev.target.closest('[data-hd]'); if (!t) return;
    var k = t.dataset.hd;
    if (k === 'close') return close();
    if (k === 'login') { t.disabled = true; var r = await api('/api/hand/login', 'POST', { url: document.getElementById('hdUrl').value.trim() }).catch(function () { return {}; }); t.disabled = false;
      document.getElementById('hdNote').textContent = r.ok ? '창을 열었어요. 그 창에서 로그인하고 닫지 않아도 돼요.' : '못 열었어요(플러그인이 켜져 있는지, 주소가 https://… 인지 확인)'; return; }
    if (k === 'key') { var r2 = await api('/api/hand/ext-key', 'POST', {}).catch(function () { return {}; }); lastKey = r2.ok ? { key: r2.key, door: r2.door } : null; if (!r2.ok) alert('열쇠를 못 만들었어요(가족방 문이 켜져 있어야 해요)'); return draw(); }
    if (k === 'revoke') { await api('/api/hand/ext-revoke', 'POST', {}).catch(function () {}); lastKey = null; return draw(); }
    if (k === 'extopen') { var r3 = await api('/api/hand/ext-folder', 'POST', {}).catch(function () { return {}; }); if (!r3.ok) t.textContent = '못 열었어요'; return; }
    if (k === 'extcopy') { try { await navigator.clipboard.writeText(document.getElementById('hdExt').textContent); t.textContent = '복사했어요'; } catch (_) { t.textContent = '복사 못 했어요'; } return; }
    if (k === 'copy') { try { await navigator.clipboard.writeText(lastKey.door + ' ' + lastKey.key); t.textContent = '복사했어요'; } catch (_) { t.textContent = '복사 못 했어요'; } }
  });
  function close() { ov.classList.remove('on'); lastKey = null; }
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && ov.classList.contains('on')) close(); });
  window.openHand = function () { ov.classList.add('on'); draw(); };
  var pb = window.hjPluginButtons, po = window.hjPluginOpen;
  window.hjPluginButtons = function (id) { return id === 'hand' ? '<button class="btn primary" data-plugopen="hand">🍨 웹투게더 열기</button> ' : (pb ? pb(id) : ''); };
  window.hjPluginOpen = function (k) { if (k === 'hand') { window.openHand(); return true; } return po ? po(k) : false; };
})();
