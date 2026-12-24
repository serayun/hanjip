'use strict';
// 대화 글 꾸미기("마크다운이 안 돼, 링크가 엉뚱하게 걸려"): 안전한 작은 마크다운.
// - 먼저 전부 이스케이프하고, 그 위에 허용한 모양만 태그로 바꾼다(HTML 직접 넣기 불가).
// - 링크는 http(s)만. 주소 글자는 URL에 쓰는 ASCII만 → "주소입니다" 같은 한글·괄호·별표가 따라붙지 않음.
// - 지원: ```코드 블록```(복사 버튼) · `코드` · **굵게** · *기울임* · | 표 | · [글](주소) · 맨주소 · # 제목 · > 인용 · - 목록 · 1. 목록 · --- 선
// 이 파일은 PC·폰 화면에 그대로 끼워 넣고(브라우저), 시험은 Node에서.
(function (root) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 이스케이프된 글 안의 주소(&amp; 등은 그대로 두고, 따옴표·꺾쇠·한글·공백에서 끝)
  const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&;%+=,*()]+/g;
  function trimUrl(u) {
    let tail = '';
    for (;;) {
      const m = u.match(/(?:[.,;:!?*]|&#39;|&quot;)$/);
      if (m) { tail = m[0] + tail; u = u.slice(0, -m[0].length); continue; }
      if (u.endsWith(')') && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) { tail = ')' + tail; u = u.slice(0, -1); continue; }
      if (u.endsWith(']') && (u.match(/\[/g) || []).length < (u.match(/\]/g) || []).length) { tail = ']' + tail; u = u.slice(0, -1); continue; }
      break;
    }
    return [u, tail];
  }
  const a = (href, label) => `<a class="lk" href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;

  function inline(h, keep) {
    // `코드`
    h = h.replace(/`([^`\n]+)`/g, (m, c) => keep(`<code>${c}</code>`));
    // [글](주소)
    // 주소 안의 짝 맞는 괄호 (…)는 주소로(예: …기록(Build%20in%20Public)…), 짝 없는 ) 에서 끝
    h = h.replace(/\[([^\]\n]{1,300})\]\((https?:\/\/(?:[A-Za-z0-9\-._~:/?#[\]@!$&;%+=,*]|\([A-Za-z0-9\-._~:/?#[\]@!$&;%+=,*]*\))+)\)/g, (m, t, u) => keep(a(u, t)));
    // 맨주소
    h = h.replace(URL_RE, m => { const [u, tail] = trimUrl(m); return (u.length > 10 ? keep(a(u, u)) : u) + tail; });
    // **굵게**
    h = h.replace(/\*\*([^*\n][^\n]*?)\*\*/g, '<b>$1</b>');
    // *기울임* — 별표 바로 안쪽이 빈칸이 아니고 바깥이 글자·숫자가 아닐 때만(2*3*4 같은 셈은 그대로)
    h = h.replace(/(^|[^*\p{L}\p{N}])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![*\p{L}\p{N}])/gu, '$1<i>$2</i>');
    return h;
  }

  function md(text) {
    const hold = [];
    const keep = s => { hold.push(s); return `\u0000${hold.length - 1}\u0000`; };
    let src = esc(text).replace(/\r\n?/g, '\n');
    // ```코드 블록```
    src = src.replace(/```[^\n`]*\n([\s\S]*?)```/g, (m, c) => keep(`<div class="cb"><button class="cbcopy" type="button">복사</button><pre><code>${c.replace(/\n$/, '')}</code></pre></div>`));
    const out = [];
    let list = null;
    const B = h => out.push({ b: true, h }), T = h => out.push({ b: false, h });
    const flush = () => { if (list) { B(`<${list.t} class="md">${list.items.map(i => `<li>${i}</li>`).join('')}</${list.t}>`); list = null; } };
    const lines = src.split('\n');
    const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]; let m;
      // | 표 | — 둘째 줄이 |---|---| 이고 칸 수가 맞을 때만
      if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|(?:\s*:?-{1,}:?\s*\|)+\s*$/.test(lines[i + 1] || '') && cells(line).length === cells(lines[i + 1]).length) {
        flush(); const n = cells(line).length, body = []; let j = i + 2;
        for (; j < lines.length && /^\s*\|.*\|\s*$/.test(lines[j]); j++) body.push(cells(lines[j]));
        const tr = (c, t) => `<tr>${Array.from({ length: n }, (_, k) => `<${t}>${inline(c[k] || '', keep)}</${t}>`).join('')}</tr>`;
        B(`<div class="mt"><table><thead>${tr(cells(line), 'th')}</thead><tbody>${body.map(c => tr(c, 'td')).join('')}</tbody></table></div>`); i = j - 1; continue;
      }
      if ((m = line.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/)) && !/^\s*[-*]{3,}\s*$/.test(line)) {
        const t = m[1] ? 'ol' : 'ul';
        if (!list || list.t !== t) { flush(); list = { t, items: [] }; }
        list.items.push(inline(m[2], keep)); continue;
      }
      flush();
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { B('<hr class="md">'); continue; }
      if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { B(`<div class="mh">${inline(m[2], keep)}</div>`); continue; }
      if ((m = line.match(/^&gt;\s?(.*)$/))) { B(`<div class="mq">${inline(m[1], keep) || '&nbsp;'}</div>`); continue; }
      T(inline(line, keep));
    }
    flush();
    // 일반 줄끼리만 줄바꿈(\n, 말풍선이 pre-wrap) — 블록 앞뒤엔 안 넣음(빈 줄 안 생기게)
    let html = out.map((x, i) => (i && !x.b && !out[i - 1].b ? '\n' : '') + x.h).join('');
    for (let i = 0; i < 3 && /\u0000\d+\u0000/.test(html); i++) html = html.replace(/\u0000(\d+)\u0000/g, (m, n) => hold[Number(n)]);
    return html;
  }
  const api = { md, esc };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.HJMD = api;
})(typeof window !== 'undefined' ? window : globalThis);
