/* 한집 화면 언어.
   화면 코드는 한국어 그대로 두고, 그려진 글자 마디를 사전(ui/lang/<언어>.json)으로 바꾼다.
   - 사전 열쇠는 pc/i18n-extract.cjs 가 같은 규칙(공백 하나로·앞뒤 자르기·${…} → {0})으로 뽑은 한국어 조각.
   - translate="no" 안(대화 글·작업 제목·보고서·파일 보기·이름)은 건드리지 않는다.
   - alert/confirm/prompt 글도 줄마다 바꾼다. 언어는 브라우저 언어로 정하고, 설정에서 바꾸면 이 브라우저에 기억. */
(function () {
  var LANGS = ['ko', 'en', 'ja', 'zh', 'es'];
  var NAMES = { ko: '한국어', en: 'English', ja: '日本語', zh: '中文', es: 'Español' };
  var HANGUL = /[가-힣]/;
  function pick() {
    try { var s = localStorage.getItem('hanjip.lang'); if (LANGS.indexOf(s) >= 0) return s; } catch (e) { /* 저장소 없음 */ }
    var list = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'ko']);
    for (var i = 0; i < list.length; i++) { var b = String(list[i] || '').toLowerCase().slice(0, 2); if (LANGS.indexOf(b) >= 0) return b; }
    return 'en';
  }
  var lang = pick();
  window.HJ_LANG = lang; window.HJ_LANGS = LANGS; window.HJ_LANG_NAMES = NAMES;
  window.hjSetLang = function (l) { if (LANGS.indexOf(l) < 0) return; try { localStorage.setItem('hanjip.lang', l); } catch (e) { /* 이번만 */ } location.reload(); };
  window.hjT = function (s) { return s; }; window.hjHost = window.hjT;
  // 끝까지 만들기·자동 진행·카운슬이 방장 이름으로 보내는 긴 부탁 글: 첫 줄만 보이고 나머지는 접는다(PC·폰 화면이 같이 씀)
  const AUTOSAY = { finish: 1, autopilot: 1 };   // 한집이 내 이름으로 보낸 긴 부탁 글: 첫 줄만 보이고 나머지는 접는다
  const COSAY = /^((?:@\S+ )+)🏛 카운슬 (\d\/3)(?: · (.*))?$/, longSay = m => !!AUTOSAY[m?.auto?.id] || COSAY.test(String(m?.text || '').split('\n')[0]);
  const finLine = t => { const l = String(t).split('\n')[0], T = window.hjT || (x => x), c = COSAY.exec(l), a = /^(@\S+) 🤖 자동 진행 · (PLAN\.md 할 일|검토|검토에서 돌아왔어)(\(\d+\/\d+\))?: (.*)$/.exec(l); if (a) return `${a[1]} 🤖 ${T('자동 진행')} · ${T(a[2])}${a[3] || ''}${a[2] === 'PLAN.md 할 일' ? ': ' + a[4] : ''}`;
    if (c) { const q = /^질문: (.+)$/m.exec(String(t)); return `${c[1]}🏛 ${T('카운슬')} ${c[2]}${c[3] ? ' · ' + T(c[3]) : ''}${q ? '\n' + q[1].slice(0, 300) : ''}`; }
    const k = /^(@\S+) (만들기|더 고치기|확인할 것 정하기|고치기)( \d\/\d)? · (.*)$/.exec(l); return k ? `${k[1]} ${(window.hjT || (x => x))(k[2])}${k[3] || ''} · ${k[2] === '고치기' ? (window.hjT || (x => x))(k[4]) : k[4]}` : l; };
  window.hjAsk = { long: longSay, line: finLine };
  if (lang === 'ko') return;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;

  var dict = {}, pats = [], ready = false;
  var norm = function (s) { return String(s).replace(/\s+/g, ' ').trim(); };
  var esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
  function compile(d) {
    for (var k in d) {
      if (k.indexOf('{0}') < 0) continue;
      var parts = k.split(/\{\d+\}/), idx = (k.match(/\{\d+\}/g) || []).map(function (x) { return +x.slice(1, -1); });
      pats.push({ re: new RegExp('^' + parts.map(esc).join('(.+?)') + '$'), idx: idx, out: d[k], lit: parts.join('').length, key: k });
    }
    pats.sort(function (a, b) { return b.lit - a.lit || b.idx.length - a.idx.length; });   // 같은 말이면 자리가 많은 쪽 먼저("파일 {0}개{1}"가 "파일 {0}개"보다)
  }
  function tr(s) {
    var k = norm(s); if (!k || !HANGUL.test(k)) return null;
    if (Object.prototype.hasOwnProperty.call(dict, k)) return dict[k];
    for (var i = 0; i < pats.length; i++) {
      var m = pats[i].re.exec(k); if (!m) continue;
      var p = pats[i];
      return p.out.replace(/\{(\d+)\}/g, function (_, n) { var j = p.idx.indexOf(+n), v = j >= 0 ? m[j + 1] : ''; var t = tr(v); return t == null ? v : (v.match(/^\s*/)[0] || t.match(/^\s*/)[0]) + t.trim() + (v.match(/\s*$/)[0] || t.match(/\s*$/)[0]); });
    }
    return loose(k, 0);
  }
  var has = function (k) { return Object.prototype.hasOwnProperty.call(dict, k); };
  // 사전과 딱 맞거나, 앞뒤의 글자 아닌 것(숫자·시각·그림)만 떼면 딱 맞는 것
  function exact(k) {
    if (has(k)) return dict[k];
    for (var i = 0; i < pats.length; i++) if (pats[i].re.test(k)) return tr(k);
    var m = /^([^가-힣]*?)([가-힣][\s\S]*?)([^가-힣]*)$/.exec(k); if (!m || !(m[1] || m[3])) return null;
    return has(m[2] + m[3]) ? m[1] + dict[m[2] + m[3]] : has(m[2]) ? m[1] + dict[m[2]] + m[3] : null;
  }
  // 한 마디가 여러 조각으로 이어진 경우: " · "로 나눠 각각, 앞뒤 숫자·기호, 앞(뒤)의 이름 한 낱말
  function loose(k, depth) {
    if (depth > 2) return null;
    var ex = exact(k); if (ex != null) return ex; // 앞에 시각·이름표만 붙은 한 마디("07:48 기준 · 20초마다 새로")는 나누기 전에 통째로
    var co = /^(.+?:) (.+)$/.exec(k); // "쓰는 것: 인터넷 · …" → 앞말 + 나머지
    if (co && has(co[1])) { var rest = tr1(co[2], depth + 1); return dict[co[1]] + ' ' + (rest == null ? co[2] : rest); }
    if (k.indexOf(' · ') > 0) {
      // 이어진 조각을 긴 쪽부터: "더 열어 줄 폴더는 읽기만 · 명령은 공동 작업실에서"처럼 사전 열쇠 안에 " · "가 있는 것
      var parts = k.split(' · '), n = parts.length, any = false, outp = [];
      for (var a = 0; a < n;) {
        var hit = null, z = n;
        for (; z > a; z--) { var seg = parts.slice(a, z).join(' · '); if (!HANGUL.test(seg)) { if (z === a + 1) hit = seg; continue; } hit = z < n ? exact(seg + ' ·') : null; hit = hit != null ? hit.replace(/\s*·$/, '') : exact(seg); if (hit != null) { any = true; break; } if (z === a + 1) break; }
        if (hit == null) { z = a + 1; var one = tr1(parts[a], depth + 1); if (one != null && one !== parts[a]) { any = true; hit = one; } else hit = parts[a]; }
        outp.push(hit); a = z > a ? z : a + 1;
      }
      if (any) return outp.join(' · ');
    }
    var mm = /^([^가-힣]*?)([가-힣][\s\S]*?)([^가-힣]*)$/.exec(k);
    if (mm && (mm[1] || mm[3])) {
      var pu = (mm[3].match(/^[:.?!)…]+/) || [''])[0]; // "…뒀어요: a.txt" → 열쇠 "…뒀어요:" + 값
      var t2 = pu ? tr1(mm[2] + pu, depth + 1) : null; if (t2 != null) return mm[1] + t2 + mm[3].slice(pu.length);
      t2 = tr1(mm[2], depth + 1); if (t2 != null) return mm[1] + t2 + mm[3];
    }
    var nm = /^(\S{1,12}) (.+)$/.exec(k); // "디아 기본 설정" → 디아 + 번역
    // 한 글자 뒷말(예: '글')은 뜻이 갈려서 안 바꿈
    if (nm && (nm[2].match(/[가-힣]/g) || []).length >= 2) { var t3 = tr1(nm[2], depth + 1); if (t3 != null && t3 !== norm(nm[2])) return nm[1] + ' ' + t3; }
    var tl = /^(.{2,}) (\S{1,12})$/.exec(k); // "… 디아" 같은 뒤 이름
    if (tl && has(tl[1])) return dict[tl[1]] + ' ' + tl[2];
    return null;
  }
  function tr1(x, depth) {
    var k = norm(x); if (!k) return null; if (!HANGUL.test(k)) return k;
    if (has(k)) return dict[k];
    for (var i = 0; i < pats.length; i++) if (pats[i].re.test(k)) return tr(k);
    return loose(k, depth);
  }
  window.hjT = function (s) { if (!ready) return s; var lines = String(s).split('\n'); return lines.map(function (l) { var t = tr(l); return t == null ? l : (l.match(/^\s*/)[0] + t); }).join('\n'); };

  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'data-tip'];
  var skip = function (el) { return !el || (el.closest && el.closest('[translate="no"],script,style,textarea,pre,code')); };
  // 대화 글(번역 안 함) 안의 한집 안내 줄만(⏸·⚠·ℹ·🔴·상태 줄): 사전과 딱 맞을 때만 바꿈 — 사람·AI가 쓴 글은 그대로
  var HOSTK = /^(?:[⏸⏳⚠ℹ(]|🔴|🔒|🏁|🙋|↩|여기까지 했어요:|🧭 흐름 확인 요청:)|^GitHub |· 작업 #/u;
  function hostTr(v) {
    var k = norm(v); if (!k || !HANGUL.test(k) || !HOSTK.test(k)) return null;
    if (has(k)) return dict[k];
    for (var i = 0; i < pats.length; i++) if (HOSTK.test(pats[i].key) && pats[i].re.test(k)) return tr(k);
    return null;
  }
  window.hjHost = function (s) { if (!ready) return s; var t = hostTr(s), n = String(s).indexOf('\n'); if (t == null && n > 0) t = hostTr(String(s).slice(0, n)); return t == null ? s : t; };   // 방 목록 미리보기처럼 한 줄로 이어 붙인 자리
  function doText(n) {
    var v = n.nodeValue; if (!v || !HANGUL.test(v)) return;
    if (skip(n.parentNode)) {
      var pe = n.parentNode;
      // 한집이 직접 올린 알림 풍선(data-host)은 사람·AI 글이 아니므로 화면 글처럼 옮긴다
      if (pe && pe.closest && pe.closest('[data-host]') && !pe.closest('pre,code,.reply')) { var hv = v.split('\n').map(function (l) { var x = tr(l); return x == null ? l : l.match(/^\s*/)[0] + x + l.match(/\s*$/)[0]; }).join('\n'); if (hv !== v) n.nodeValue = hv; return; }
      if (pe && pe.closest && pe.closest('.bubble,.bub') && !pe.closest('pre,code,.reply')) { var nv = v.split('\n').map(function (l) { var ht = hostTr(l); return ht == null ? l : l.match(/^\s*/)[0] + ht; }).join('\n'); if (nv !== v) n.nodeValue = nv; }
      return;
    }
    var t = tr(v); if (t == null) return;
    var lead = v.match(/^\s*/)[0], tail = v.match(/\s*$/)[0];
    if (n.nodeValue !== lead + t + tail) n.nodeValue = lead + t + tail;
  }
  var noTr = function (el) { return !el || (el.closest && el.closest('[translate="no"]')); };
  function doEl(el) {
    if (noTr(el)) return; // 입력칸(textarea)의 안내 글(placeholder)은 바꿈, 내용은 안 바꿈
    for (var i = 0; i < ATTRS.length; i++) { var a = el.getAttribute && el.getAttribute(ATTRS[i]); if (a && HANGUL.test(a)) { var t = tr(a); if (t != null) el.setAttribute(ATTRS[i], t); } }
    if (el.tagName === 'INPUT' && /^(button|submit)$/i.test(el.type) && HANGUL.test(el.value)) { var tv = tr(el.value); if (tv != null) el.value = tv; }
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { if (noTr(root)) return; doEl(root); }
    var w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null), n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doEl(n); }
  }
  var OBS = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS.concat(['value']) };
  // 우리가 바꾼 글자가 다시 감시에 걸려 끝없이 도는 일이 없게: 바꾸는 동안은 감시를 끔
  var mo = new MutationObserver(function (list) {
    mo.disconnect();
    try {
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (r.type === 'characterData') doText(r.target);
        else if (r.type === 'attributes') doEl(r.target);
        else for (var j = 0; j < r.addedNodes.length; j++) walk(r.addedNodes[j]);
      }
      var tt = HANGUL.test(document.title) ? tr(document.title) : null; if (tt) document.title = tt;
    } finally { mo.observe(document.body, OBS); }
  });
  var st = document.createElement('style'); st.textContent = 'html.hj-wait body{visibility:hidden}'; document.head.appendChild(st);
  document.documentElement.classList.add('hj-wait');
  var shown = false, applied = false;
  function show() { if (shown) return; shown = true; document.documentElement.classList.remove('hj-wait'); }
  function apply() {
    if (applied) return; applied = true;
    if (dict['한집'] && document.title === '한집') document.title = dict['한집'];
    walk(document.body);
    mo.observe(document.body, OBS);
    show();
  }
  // 고른 언어 사전이 없거나 늦으면(1.5초) 한국어 그대로 보여 줌
  setTimeout(show, 1500);
  var base = location.pathname.indexOf('/m') === 0 ? '/m/lang/' : '/lang/';
  fetch(base + lang + '.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : {}; }).then(function (d) {
    dict = d || {}; compile(dict); ready = true;
    var A = window.alert, C = window.confirm, P = window.prompt;
    window.alert = function (m) { return A.call(window, window.hjT(m == null ? '' : m)); };
    window.confirm = function (m) { return C.call(window, window.hjT(m == null ? '' : m)); };
    window.prompt = function (m, v) { return P.call(window, window.hjT(m == null ? '' : m), v); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply); else apply();
  }).catch(function () { show(); });
})();
