/* 🌳 한집 정리 그림(트리·마인드맵, 12-16): 23:42 "트리랑 마인드맵 구조… 한집에 넣고 싶어서", 23:43 "할 일이나 검토? 복잡한 게 하나로 정리 가능하잖아".
   - 흐름 확인(plugins/flow)과 같은 생각: 멤버는 정해진 모양의 자료(```hanjip-map JSON)만 쓰고, 그림은 한집이 그린다. 멤버가 화면 코드를 쓰지 않으니 누가 써도 같은 모양.
   - 서버(Node)와 화면(브라우저)이 같은 파일을 쓴다. 글은 전부 무해하게 바꾸고(esc), @는 전각으로(다른 멤버를 부르지 않게).
   - 보기 둘: mind(가운데에서 양옆으로) · tree(위에서 아래로). 좁은 화면에선 mind도 위에서 아래로 쌓인다. */
(function (root) {
  'use strict';
  var LIMIT = { title: 80, center: 40, name: 50, note: 90, branches: 8, items: 8, raw: 20000 };
  var FENCE = /```hanjip-map[^\n`]*\n([\s\S]*?)```/;
  var TONES = ['done', 'todo', 'warn', 'plain'];

  function str(v, max) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').replace(/@/g, '＠').trim().slice(0, max) : ''; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // 받은 자료를 정해진 모양으로만 남긴다. 못 쓰면 { ok:false, why }
  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: 'shape' };
    var center = str(raw.center, LIMIT.center) || str(raw.title, LIMIT.center); if (!center) return { ok: false, why: 'center' };
    if (!Array.isArray(raw.branches) || !raw.branches.length) return { ok: false, why: 'branches' };
    var branches = raw.branches.slice(0, LIMIT.branches).map(function (b) {
      if (!b || typeof b !== 'object') return null;
      var name = str(b.name, LIMIT.name); if (!name) return null;
      var items = (Array.isArray(b.items) ? b.items : []).slice(0, LIMIT.items).map(function (x) {
        var t = str(typeof x === 'string' ? x : x && x.name, LIMIT.name); if (!t) return null;
        return { name: t, note: x && typeof x === 'object' ? str(x.note, LIMIT.note) : '' };
      }).filter(Boolean);
      return { name: name, note: str(b.note, LIMIT.note), tone: TONES.indexOf(b.tone) >= 0 ? b.tone : 'plain', items: items };
    }).filter(Boolean);
    if (!branches.length) return { ok: false, why: 'branches' };
    return { ok: true, spec: { title: str(raw.title, LIMIT.title), center: center, view: raw.view === 'tree' ? 'tree' : 'mind', branches: branches } };
  }

  // 글에서 정리 그림 찾기 → { ok, spec } | { ok:false, why } | null(블록 없음)
  function find(text) {
    var m = FENCE.exec(String(text || '')); if (!m) return null;
    if (m[1].length > LIMIT.raw) return { ok: false, why: 'big' };
    var raw; try { raw = JSON.parse(m[1]); } catch (e) { return { ok: false, why: 'json' }; }
    return normalize(raw);
  }
  // 대화 풍선에서는 긴 자료 대신 한 줄만(그림은 풍선 아래에)
  function strip(text) { return String(text || '').replace(FENCE, '(🌳 정리 그림 — 아래)'); }

  function leafHtml(it) { return '<li><span class="hm-leaf">' + esc(it.name) + '</span>' + (it.note ? '<small>' + esc(it.note) + '</small>' : '') + '</li>'; }
  function branchHtml(b) {
    return '<div class="hm-b hm-' + b.tone + '"><div class="hm-bn">' + esc(b.name) + (b.note ? '<small>' + esc(b.note) + '</small>' : '') + '</div>'
      + (b.items.length ? '<ul>' + b.items.map(leafHtml).join('') + '</ul>' : '') + '</div>';
  }
  // 그림(HTML). 색은 화면 토큰만(어두운 화면에서도 읽히게)
  function html(spec) {
    var head = spec.title && spec.title !== spec.center ? '<div class="hm-t">' + esc(spec.title) + '</div>' : '';
    if (spec.view === 'tree') {
      return '<div class="hm hm-tree" role="figure" aria-label="' + esc(spec.title || spec.center) + '">' + head + '<div class="hm-c">' + esc(spec.center) + '</div><ul class="hm-root">'
        + spec.branches.map(function (b) { return '<li>' + branchHtml(b) + '</li>'; }).join('') + '</ul></div>';
    }
    var L = [], R = [];
    spec.branches.forEach(function (b, i) { (i < Math.ceil(spec.branches.length / 2) ? L : R).push(b); });
    return '<div class="hm hm-mind" role="figure" aria-label="' + esc(spec.title || spec.center) + '">' + head + '<div class="hm-row">'
      + '<div class="hm-col hm-l">' + L.map(branchHtml).join('') + '</div>'
      + '<div class="hm-c">' + esc(spec.center) + '</div>'
      + '<div class="hm-col hm-r">' + R.map(branchHtml).join('') + '</div></div></div>';
  }
  var CSS = [
    '.hm{margin:8px 0 2px;padding:12px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--soft);max-width:760px;font-size:var(--t-sm)}',
    '.hm-t{font-weight:600;margin-bottom:8px}',
    '.hm-c{align-self:center;justify-self:center;padding:8px 14px;border-radius:var(--r-md);background:var(--accent);color:var(--panel);font-weight:600;text-align:center}',
    '.hm-row{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:18px;align-items:center}',
    '.hm-col{display:flex;flex-direction:column;gap:8px;min-width:0}',
    '.hm-b{position:relative;border:1px solid var(--line2);border-radius:var(--r-md);background:var(--panel);padding:8px 10px;min-width:0}',
    '.hm-l .hm-b::after,.hm-r .hm-b::before{content:"";position:absolute;top:50%;width:18px;border-top:1px solid var(--line2)}',
    '.hm-l .hm-b::after{right:-19px}.hm-r .hm-b::before{left:-19px}',
    '.hm-bn{font-weight:600}.hm-bn small,.hm li small{display:block;font-weight:400;color:var(--muted)}',
    '.hm-done{border-left:3px solid var(--ok)}.hm-todo{border-left:3px solid var(--accent)}.hm-warn{border-left:3px solid var(--busy)}',
    '.hm ul{margin:4px 0 0;padding-left:16px}.hm li{margin:2px 0;overflow-wrap:anywhere}',
    '.hm-tree .hm-c{display:inline-block;margin-bottom:6px}',
    '.hm-root{list-style:none;padding-left:12px;border-left:1px solid var(--line2);margin:0}',
    '.hm-root>li{position:relative;padding-left:12px;margin:8px 0}.hm-root>li::before{content:"";position:absolute;left:-12px;top:16px;width:20px;border-top:1px solid var(--line2)}',
    '@media (max-width:640px){.hm-row{grid-template-columns:1fr}.hm-c{order:-1}.hm-l .hm-b::after,.hm-r .hm-b::before{display:none}}'
  ].join('\n');

  // 멤버에게 주는 짧은 안내(스킬 skills/map.md와 같은 내용)
  var GUIDE = [
    '정리·상태·할 일·비교처럼 가지가 있는 내용은 그림으로 답해도 돼. **화면 코드를 쓰지 말고** 이 블록 하나만:',
    '```hanjip-map',
    '{ "title": "제목(없어도 됨)", "center": "가운데 한마디", "view": "mind",',
    '  "branches": [ { "name": "가지", "note": "가지 한 줄(없어도 됨)", "tone": "done", "items": ["잎", { "name": "잎", "note": "잎 한 줄" }] } ] }',
    '```',
    '- view: mind(가운데에서 양옆, 앞 절반이 왼쪽) · tree(위에서 아래). tone: done(끝남) · todo(할 일) · warn(조심) · plain.',
    '- 가지는 여덟 개 안, 잎은 가지마다 여덟 개 안, 글은 짧게. 블록 밖에는 한두 줄만.'
  ].join('\n');

  // 브라우저: 그림 칸 꾸밈을 한 번 넣고, 본 화면이 부르는 두 함수
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    try { var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); } catch (e) { /* 꾸밈 없이도 글은 보임 */ }
    window.hjMapStrip = function (text) { var r = find(text); return r && r.ok ? strip(text) : text; };
    window.hjMapCard = function (m) { var r = m && m.text ? find(m.text) : null; return r && r.ok ? html(r.spec) : ''; };
  }

  var api = { LIMIT: LIMIT, normalize: normalize, find: find, strip: strip, html: html, CSS: CSS, GUIDE: GUIDE, esc: esc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.hjMap = api;
})(typeof window !== 'undefined' ? window : this);
