/* 🧭 한집 흐름 확인(1.3) 화면: 멤버가 쓴 흐름 설명서를 한 장짜리 흐름도로 그리고, 줄마다 확정/수정을 받아 방에 돌려보낸다.
   한집 본 화면의 api·esc·ROOM·refresh 와 plugins/flow/flow.js(window.hjFlow)를 쓴다. 다른 플러그인의 hjPlugin* 함수는 덮어쓰지 않고 이어 붙인다.
   모양은 방장이 11-22에 확정한 기준(프로젝트 문서 "흐름도_확인화면_기준"). 단추·딱지는 shadcn/ui(MIT) 모양을 따랐고, 아이콘은 이 파일에 직접 그렸다(밖에서 불러오지 않음). */
(function () {
  if (window.openFlow || !window.hjFlow) return;
  const F = window.hjFlow;
  const e = F.esc, rich = F.rich;
  const tr = s => (typeof window.hjT === 'function' ? window.hjT(s) : s);
  const seen = new Map();   // 글 번호 → { spec, from }
  let cur = null, picks = [], lastFocus = null;

  const P = {
    square: '<rect x="4" y="4" width="16" height="16" rx="3"/>',
    house: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    star: '<path d="M12 3l2.700 5.600 6.100.900-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.900z"/>',
    brush: '<path d="M4 20c0-3 2-4 4-4s3 1.500 3 3-1 3-3 3-4-.500-4-2z"/><path d="M10.500 16.500L20 4l-1.500 5.500-6 8"/>',
    gift: '<path d="M4 11h16v9H4z"/><path d="M3 7h18v4H3z"/><path d="M12 7v13"/><path d="M12 7c-2-4-6-3-4 0"/><path d="M12 7c2-4 6-3 4 0"/>',
    tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/><path d="M10.500 8.500l4.500 2.500-4.500 2.500z"/>',
    split: '<path d="M4 12h6"/><path d="M10 12l5-6h5"/><path d="M10 12l5 6h5"/>',
    play: '<path d="M8 5v14l11-7z" fill="currentColor"/>',
    bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8a3 3 0 0 1 6 0"/>',
    settings: '<path d="M4 7h9"/><path d="M19 7h1"/><circle cx="16" cy="7" r="2.500"/><path d="M4 17h3"/><path d="M13 17h7"/><circle cx="10" cy="17" r="2.500"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1-4 5-6 8-6s7 2 8 6"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6"/><path d="M9 16h6"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.500-4.500"/>',
    send: '<path d="M4 12l16-8-6 16-3-7z"/>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.500" cy="10" r="1.500"/><path d="M21 16l-5-5-8 8"/>',
    list: '<path d="M10 6h10"/><path d="M10 12h10"/><path d="M10 18h10"/><path d="M4 6l1 1 2-2"/><path d="M4 12l1 1 2-2"/><path d="M4 18l1 1 2-2"/>',
    message: '<path d="M4 5h16v11H9l-5 4z"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16"/><path d="M8 3v4"/><path d="M16 3v4"/>',
    map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14"/><path d="M15 6v14"/>',
    code: '<path d="M8 8l-4 4 4 4"/><path d="M16 8l4 4-4 4"/><path d="M13 6l-2 12"/>',
    box: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4"/><path d="M12 12v8"/>',
    rotate: '<path d="M4 12a8 8 0 1 0 2.600-5.900"/><path d="M4 4v4.500h4.500"/>',
    check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
    pencil: '<path d="M4 20l1-4.500L16.500 4l3.500 3.500L8.500 19z"/><path d="M14 6.500l3.500 3.500"/>'
  };
  const ico = n => `<svg class="fl-i" viewBox="0 0 24 24" aria-hidden="true">${P[n] || P.square}</svg>`;
  const KIND_ICON = { screen: 'square', step: 'list', choice: 'split', ad: 'tv', reward: 'gift', result: 'box' };
  const KIND_CLS = { screen: 'k-a', step: 'k-a', choice: 'k-b', ad: 'k-c', reward: 'k-d', result: 'k-d' };

  const css = `
#ovFlow{position:fixed;inset:0;z-index:60;display:none;background:rgba(15,18,15,.5);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}
#ovFlow.on{display:flex}
#ovFlow *{box-sizing:border-box}
#ovFlow [hidden]{display:none!important}
#ovFlow{--fl-bg:#f3f5f9;--fl-card:#fff;--fl-ink:#141b26;--fl-muted:#5a6677;--fl-hair:#dde3ec;--fl-path:#2f5bea;--fl-path-soft:#dfe7fd;--fl-path-flow:#9db6ff;
 --fl-a:#2f5bea;--fl-a-bg:#eaf0ff;--fl-b:#b86a00;--fl-b-bg:#fff3dc;--fl-c:#7b3fc4;--fl-c-bg:#f3eafd;--fl-d:#12805a;--fl-d-bg:#e2f6ee;
 --fl-ask-bg:#fff8e1;--fl-ask-line:#f1d48a;--fl-ask:#92610a;--fl-yes:#15803d;--fl-no:#c2410c;--fl-rail:30px;--fl-spine:34px}
:root[data-theme="dark"] #ovFlow{--fl-bg:#0f141b;--fl-card:#19212c;--fl-ink:#e9eef5;--fl-muted:#9aa7b8;--fl-hair:#2b3644;--fl-path:#7f9dff;--fl-path-soft:#1f2c4d;--fl-path-flow:#3c57b8;
 --fl-a:#8fabff;--fl-a-bg:#1c2847;--fl-b:#f2b34a;--fl-b-bg:#3a2c10;--fl-c:#c79bf5;--fl-c-bg:#2d2140;--fl-d:#5fd3a6;--fl-d-bg:#14342a;
 --fl-ask-bg:#2c2410;--fl-ask-line:#5c4a17;--fl-ask:#f2c55c;--fl-yes:#1f9d57;--fl-no:#dd5a1e}
@media (prefers-color-scheme: dark){:root[data-theme="system"] #ovFlow{--fl-bg:#0f141b;--fl-card:#19212c;--fl-ink:#e9eef5;--fl-muted:#9aa7b8;--fl-hair:#2b3644;--fl-path:#7f9dff;--fl-path-soft:#1f2c4d;--fl-path-flow:#3c57b8;
 --fl-a:#8fabff;--fl-a-bg:#1c2847;--fl-b:#f2b34a;--fl-b-bg:#3a2c10;--fl-c:#c79bf5;--fl-c-bg:#2d2140;--fl-d:#5fd3a6;--fl-d-bg:#14342a;
 --fl-ask-bg:#2c2410;--fl-ask-line:#5c4a17;--fl-ask:#f2c55c;--fl-yes:#1f9d57;--fl-no:#dd5a1e}}
.fl{margin:auto;width:min(720px,100%);height:min(920px,100%);display:flex;flex-direction:column;background:var(--fl-bg);color:var(--fl-ink);border-radius:22px;overflow:hidden;border:1px solid var(--fl-hair);font-size:16px;line-height:1.5}
.fl-top{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--fl-hair);background:var(--fl-card)}
.fl-top h2{margin:0;font-size:19px;flex:1;min-width:0}
.fl-eb{display:inline-flex;align-items:center;height:24px;font-size:12px;font-weight:700;background:var(--fl-ask-bg);color:var(--fl-ask);border:1px solid var(--fl-ask-line);padding:0 10px;border-radius:6px;flex:none}
.fl-body{flex:1;overflow:auto;padding:18px 18px 26px;display:flex;flex-direction:column;gap:18px}
.fl-lead{margin:0;color:var(--fl-muted)}
.fl-i{display:block;width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.fl-how{margin:0;display:flex;align-items:center;gap:10px;background:var(--fl-card);border:1px solid var(--fl-hair);border-radius:10px;padding:10px 12px;font-size:15px;line-height:1.45}
.fl-how b{font-weight:700}
.fl-keys{display:inline-flex;gap:6px;margin-left:4px;vertical-align:middle}
.fl-key{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border:1px solid var(--fl-hair);border-radius:6px;font-size:12.5px;font-weight:600;color:var(--fl-muted);background:var(--fl-bg)}
.fl-key .fl-i{width:13px;height:13px;stroke-width:2.6}
.fl-leg{display:flex;flex-wrap:wrap;gap:8px}
.fl-chip{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;padding:3px 10px 3px 8px;border-radius:999px}
.fl-chip::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}
.k-a{color:var(--fl-a);background:var(--fl-a-bg)}.k-b{color:var(--fl-b);background:var(--fl-b-bg)}.k-c{color:var(--fl-c);background:var(--fl-c-bg)}.k-d{color:var(--fl-d);background:var(--fl-d-bg)}
.fl-start{display:inline-flex;align-items:center;gap:8px;margin-left:var(--fl-rail);padding:8px 16px 8px 12px;border-radius:999px;background:var(--fl-path);color:var(--fl-card);font-weight:700}
.fl-start .fl-i{width:18px;height:18px}
.fl-loop{position:relative;padding-left:var(--fl-rail)}
.fl-loop::before{content:"";position:absolute;left:calc(var(--fl-rail) + var(--fl-spine) - 2px);top:0;bottom:34px;width:4px;border-radius:2px;background:var(--fl-path);background-image:repeating-linear-gradient(180deg,var(--fl-path) 0 16px,var(--fl-path-flow) 16px 24px);background-size:100% 24px}
.fl-loop.back::before{bottom:80px}
.fl-loop.back::after{content:"";position:absolute;left:6px;top:40px;bottom:15px;width:calc(var(--fl-rail) - 6px);border:3px solid var(--fl-path);border-right:0;border-radius:16px 0 0 16px;opacity:.55}
.fl-rail{position:absolute;left:6px;width:3px;top:58px;bottom:33px;background-image:repeating-linear-gradient(180deg,transparent 0 18px,var(--fl-path) 18px 26px);background-size:100% 26px;pointer-events:none}
@media (prefers-reduced-motion: no-preference){.fl-loop::before{animation:fl-down 1s linear infinite}.fl-rail{animation:fl-up 1.3s linear infinite}
 @keyframes fl-down{to{background-position-y:24px}}@keyframes fl-up{to{background-position-y:-26px}}}
.fl-back{position:relative;display:inline-flex;align-items:center;gap:6px;margin-top:14px;font-size:14px;font-weight:700;color:var(--fl-path);background:var(--fl-path-soft);padding:4px 14px 4px 10px;border-radius:999px}
.fl-back .fl-i{width:16px;height:16px;stroke-width:2.4}
.fl-gap{position:relative;height:34px}
.fl-gap span{position:absolute;left:calc(var(--fl-spine) + 18px);top:50%;transform:translateY(-50%);font-size:13px;font-weight:600;color:var(--fl-path);background:var(--fl-bg);padding:1px 8px;border-radius:999px;border:1.5px solid var(--fl-path-soft)}
.fl-node{position:relative;display:grid;grid-template-columns:44px minmax(0,1fr);gap:12px;align-items:start;background:var(--fl-card);border:1px solid var(--fl-hair);border-radius:14px;padding:12px 14px 12px 12px;box-shadow:0 1px 2px rgb(20 27 38 / .06)}
.fl-ico{width:44px;height:44px;border-radius:12px;display:grid;place-items:center}
.fl-node h3{margin:0;font-size:17px;font-weight:700;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}
.fl-node p{margin:2px 0 0;color:var(--fl-muted);font-size:15px}
.fl-node p b,.fl-lead b{color:var(--fl-ink);font-weight:700}
.fl-kind{font-size:11.5px;font-weight:700;padding:1px 8px;border-radius:999px}
.fl-aside{margin:8px 0 0!important;font-size:13.5px!important;border-top:1px dashed var(--fl-hair);padding-top:7px}
.fl-fork{position:relative;margin:10px 0 0 calc(var(--fl-spine) + 22px);padding:12px;border-radius:14px;background:var(--fl-b-bg);border:1.5px dashed var(--fl-b);display:flex;flex-direction:column;gap:10px}
.fl-fork::before{content:"";position:absolute;left:-22px;top:26px;width:22px;border-top:2.5px dashed var(--fl-b)}
.fl-fork h4{margin:0;font-size:15px;font-weight:700;color:var(--fl-b)}
.fl-fork .fl-check{margin:0}
.fl-opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
.fl-opt{background:var(--fl-card);border:1px solid var(--fl-hair);border-radius:12px;padding:10px 12px;min-width:0}
.fl-opt strong{display:block;font-size:14.5px}
.fl-steps{margin:6px 0 0;padding:0;list-style:none;display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;font-size:13.5px}
.fl-steps li{padding:2px 9px;border-radius:999px;font-weight:600}
.fl-steps li + li::before{content:"→";margin-right:6px;margin-left:-4px;color:var(--fl-muted);font-weight:400}
.fl-to{color:var(--fl-muted);border:1px solid var(--fl-hair)}
.fl-check{margin:10px 0 0;display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;background:var(--fl-ask-bg);border:1px solid var(--fl-ask-line);border-radius:10px;padding:8px 8px 8px 12px}
.fl-check .tx{flex:1 1 14ch;min-width:0;font-size:15px;font-weight:700;line-height:1.35;color:var(--fl-ink)}
.fl-badge{display:inline-flex;align-items:center;height:24px;padding:0 9px;border-radius:6px;font-size:12px;font-weight:700;line-height:1;background:var(--fl-ask);color:var(--fl-ask-bg);flex:none;margin-left:auto;transition:background .15s}
.fl-how .fl-badge{margin-left:0}
.fl-tg{display:inline-flex;flex:none;background:var(--fl-card);border:1px solid var(--fl-hair);border-radius:8px;overflow:hidden;box-shadow:0 1px 2px rgb(20 27 38 / .06)}
.fl-tg button{width:38px;height:32px;min-height:0;padding:0;display:grid;place-items:center;border:0;border-radius:0;background:transparent;color:var(--fl-muted);cursor:pointer;transition:background .15s,color .15s}
.fl-tg button + button{border-left:1px solid var(--fl-hair)}
.fl-tg .fl-i{width:17px;height:17px;stroke-width:2.4}
.fl-tg button:hover{background:var(--fl-bg);color:var(--fl-ink)}
.fl-tg button:focus-visible{outline:2px solid var(--fl-path);outline-offset:-2px}
.fl-tg button.yes[aria-pressed="true"]{background:var(--fl-yes);color:#fff}
.fl-tg button.no[aria-pressed="true"]{background:var(--fl-no);color:#fff}
.fl-check[data-pick="ok"]{border-color:var(--fl-yes)}.fl-check[data-pick="ok"] .fl-badge{background:var(--fl-yes);color:#fff}
.fl-check[data-pick="fix"]{border-color:var(--fl-no)}.fl-check[data-pick="fix"] .fl-badge{background:var(--fl-no);color:#fff}
.fl-note{flex:1 1 100%;display:flex;flex-direction:column;gap:4px}
.fl-note label{font-size:12.5px;font-weight:700;color:var(--fl-no)}
.fl-note textarea{font:inherit;font-size:15px;width:100%;min-height:60px;resize:vertical;border:1px solid var(--fl-hair);border-radius:8px;background:var(--fl-card);color:var(--fl-ink);padding:8px 10px}
.fl-whole{display:flex;flex-direction:column;gap:10px}.fl-whole .fl-check{margin:0}
.fl-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:12px 18px;border-top:1px solid var(--fl-hair);background:var(--fl-card)}
.fl-tally{margin:0;flex:1;min-width:0;font-size:14.5px;font-weight:700;font-variant-numeric:tabular-nums}
.fl-tally span{color:var(--fl-muted);font-weight:500}
.fl-err{margin:0;font-size:13.5px;color:var(--fl-no);flex:1 1 100%}
.fl-mcard{display:flex;align-items:center;gap:10px;margin-top:8px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--panel);max-width:520px}
.fl-mcard .t{flex:1;min-width:0}.fl-mcard b{display:block}.fl-mcard small{color:var(--muted)}
.fl-mcard.bad{border-style:dashed}
@media (max-width:520px){#ovFlow{--fl-rail:22px;--fl-spine:30px}.fl{border-radius:0}.fl-node{grid-template-columns:38px minmax(0,1fr);gap:10px}.fl-ico{width:38px;height:38px}}
`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const ov = document.createElement('div'); ov.id = 'ovFlow'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', '흐름 확인');
  document.body.appendChild(ov);

  let n = 0;
  function checkRow(text) {
    const i = n++;
    return `<div class="fl-check" data-i="${i}"><span class="tx">${e(text)}</span><span class="fl-badge">${e(tr('확인'))} ${i + 1}</span><span class="fl-tg"><button type="button" class="yes" id="flc${i}ok" aria-pressed="false" aria-label="${e(tr('확정'))}" title="${e(tr('확정'))}">${ico('check')}</button><button type="button" class="no" id="flc${i}fix" aria-pressed="false" aria-label="${e(tr('수정'))}" title="${e(tr('수정'))}">${ico('pencil')}</button></span><span class="fl-note" hidden><label for="flc${i}note">${e(tr('무엇을 어떻게 바꿀까요?'))}</label><textarea id="flc${i}note" maxlength="500"></textarea></span></div>`;
  }
  function draw(spec) {
    n = 0;
    const kinds = [...new Set(spec.steps.map(s => s.kind).concat(spec.steps.flatMap(s => (s.fork ? ['choice'].concat(s.fork.options.flatMap(o => o.steps.map(x => x.kind).filter(Boolean))) : []))))];
    let h = `<div class="fl-start">${ico('play')}${e(spec.start)}</div><div class="fl-loop${spec.back ? ' back' : ''}">${spec.back ? '<span class="fl-rail" aria-hidden="true"></span>' : ''}`;
    for (const s of spec.steps) {
      h += `<div class="fl-gap">${s.via ? `<span>${e(s.via)}</span>` : ''}</div>`;
      h += `<article class="fl-node"><div class="fl-ico ${KIND_CLS[s.kind]}">${ico(s.icon || KIND_ICON[s.kind])}</div><div><h3>${e(s.name)} <span class="fl-kind ${KIND_CLS[s.kind]}">${e(tr(F.KINDS[s.kind]))}</span></h3>${s.text ? `<p>${rich(s.text)}</p>` : ''}${s.check ? checkRow(s.check) : ''}${s.aside ? `<p class="fl-aside">${rich(s.aside)}</p>` : ''}</div></article>`;
      if (s.fork) h += `<div class="fl-fork"><h4>${e(s.fork.question)}</h4><div class="fl-opts">${s.fork.options.map(o => `<div class="fl-opt"><strong>${e(o.label)}</strong>${o.steps.length ? `<ul class="fl-steps">${o.steps.map(x => `<li class="${KIND_CLS[x.kind] || 'fl-to'}">${e(x.text)}</li>`).join('')}</ul>` : ''}</div>`).join('')}</div>${s.fork.check ? checkRow(s.fork.check) : ''}</div>`;
    }
    h += (spec.back ? `<div class="fl-back">${ico('rotate')}${e(spec.back)}</div>` : '') + '</div>';
    const whole = spec.whole.length ? `<div class="fl-whole">${spec.whole.map(checkRow).join('')}</div>` : '';
    const how = n ? `<p class="fl-how"><span class="fl-badge">${e(tr('확인'))}</span><span><b>${e(tr('옆의 버튼을 클릭하여 확정하거나 수정하세요.'))}</b> <span class="fl-keys"><span class="fl-key">${ico('check')}${e(tr('확정'))}</span><span class="fl-key">${ico('pencil')}${e(tr('수정'))}</span></span></span></p>` : '';
    const legend = `<div class="fl-leg">${Object.keys(F.KINDS).filter(k => kinds.includes(k)).map(k => `<span class="fl-chip ${KIND_CLS[k]}">${e(tr(F.KINDS[k]))}</span>`).join('')}</div>`;
    return `<div class="fl"><div class="fl-top"><span class="fl-eb">${e(tr('아직 계획 · 확인용'))}</span><h2>${e(spec.title)}</h2><button type="button" class="ghost" id="flClose">${e(tr('닫기'))}</button></div>
<div class="fl-body">${spec.lead ? `<p class="fl-lead">${rich(spec.lead)}</p>` : ''}${how}${legend}<div class="fl-flow">${h}</div>${whole}</div>
<div class="fl-foot"><p class="fl-tally" id="flTally" role="status"></p><button type="button" class="btn primary" id="flSend"${n ? '' : ' hidden'}>${e(tr('결과 보내기'))}</button><p class="fl-err" id="flErr" role="alert" hidden></p></div></div>`;
  }
  const key = id => 'hj_flow_' + id;
  const save = () => { try { localStorage.setItem(key(cur.id), JSON.stringify(picks)); } catch { /* 저장 못 해도 화면은 그대로 */ } };
  function paint() {
    let ok = 0, fix = 0;
    ov.querySelectorAll('.fl-check').forEach(r => {
      const p = picks[Number(r.dataset.i)] || { v: '', note: '' };
      r.dataset.pick = p.v;
      r.querySelector('.yes').setAttribute('aria-pressed', String(p.v === 'ok'));
      r.querySelector('.no').setAttribute('aria-pressed', String(p.v === 'fix'));
      r.querySelector('.fl-note').hidden = p.v !== 'fix';
      const ta = r.querySelector('textarea'); if (document.activeElement !== ta) ta.value = p.note || '';
      if (p.v === 'ok') ok++; if (p.v === 'fix') fix++;
    });
    const total = cur.spec.checks, left = total - ok - fix, t = document.getElementById('flTally');
    if (t) t.innerHTML = total ? `${e(tr('확정'))} ${ok} · ${e(tr('수정'))} ${fix} <span>· ${left ? e(tr('아직 고르지 않은 것')) + ' ' + left : e(tr('모두 골랐어요'))}</span>` : `<span>${e(tr('확인할 줄이 없는 흐름이에요.'))}</span>`;
  }
  function close() { ov.classList.remove('on'); ov.innerHTML = ''; cur = null; if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  window.openFlow = function (id) {
    const it = seen.get(Number(id)); if (!it) return;
    lastFocus = document.activeElement; cur = { id: Number(id), spec: it.spec, from: it.from };
    picks = []; try { const v = JSON.parse(localStorage.getItem(key(cur.id)) || '[]'); if (Array.isArray(v)) picks = v; } catch { picks = []; }
    for (let i = 0; i < cur.spec.checks; i++) if (!picks[i] || typeof picks[i] !== 'object') picks[i] = { v: '', note: '' };
    ov.innerHTML = draw(cur.spec); ov.classList.add('on'); paint();
    const c = document.getElementById('flClose'); if (c) c.focus();
  };
  ov.addEventListener('click', async ev => {
    if (ev.target === ov) return close();
    const b = ev.target.closest('button'); if (!b || !cur) return;
    if (b.id === 'flClose') return close();
    const row = b.closest('.fl-check');
    if (row) {
      const i = Number(row.dataset.i), v = b.classList.contains('yes') ? 'ok' : 'fix';
      picks[i].v = picks[i].v === v ? '' : v; save(); paint();
      if (picks[i].v === 'fix') row.querySelector('textarea').focus();
      return;
    }
    if (b.id === 'flSend') {
      const err = document.getElementById('flErr'), left = picks.filter(p => !p.v).length;
      const say = m => { err.textContent = m; err.hidden = false; };
      if (left) return say(tr('아직 고르지 않은 줄이 있어요. 줄마다 확정이나 수정을 골라 주세요.'));
      if (picks.some(p => p.v === 'fix' && !String(p.note || '').trim())) return say(tr('수정을 고른 줄에는 무엇을 바꿀지 적어 주세요.'));
      b.disabled = true;
      const owner = typeof S !== 'undefined' && S ? S.owner : '';
      const text = F.report(cur.spec, picks, cur.from && cur.from !== owner ? cur.from : '', window.HJ_LANG);
      const r = await api('/api/send', 'POST', { room: typeof ROOM !== 'undefined' ? ROOM : '', text, replyTo: cur.id }).catch(() => ({ error: 'network' }));
      if (r && r.error) { b.disabled = false; return say(typeof errText === 'function' ? errText(r) : tr('보내지 못했어요. 다시 눌러 주세요.')); }
      try { localStorage.removeItem(key(cur.id)); } catch { /* 무시 */ }
      close(); if (typeof refresh === 'function') refresh();
    }
  });
  ov.addEventListener('input', ev => { const row = ev.target.closest && ev.target.closest('.fl-check'); if (!row || !cur) return; picks[Number(row.dataset.i)].note = ev.target.value; save(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && ov.classList.contains('on')) close(); });
  document.addEventListener('click', ev => { const b = ev.target.closest && ev.target.closest('[data-flow]'); if (b) window.openFlow(b.dataset.flow); });

  // 본 화면이 부르는 것들 — 플러그인이 꺼져 있으면(hjFlowOn=false) 아무것도 바꾸지 않는다
  window.hjFlowStrip = text => (window.hjFlowOn && F.find(text) ? F.strip(text) : text);
  window.hjFlowCard = m => {
    if (!window.hjFlowOn || !m || !m.text) return '';
    const r = F.find(m.text); if (!r) return '';
    if (!r.ok) return `<div class="fl-mcard bad"><span>🧭</span><div class="t"><b>${e(tr('흐름 설명서를 읽지 못했어요'))}</b><small>${e(tr('모양이 맞지 않아요. 멤버에게 다시 써 달라고 해 주세요.'))}</small></div></div>`;
    seen.set(Number(m.id), { spec: r.spec, from: m.from });
    return `<div class="fl-mcard"><span>🧭</span><div class="t"><b>${e(r.spec.title)}</b><small>${e(tr('흐름도'))} · ${e(tr('확인'))} ${r.spec.checks}</small></div><button type="button" class="btn primary" data-flow="${Number(m.id)}">${e(tr('흐름 열기'))}</button></div>`;
  };
  // 입력칸 단추: 보낼 글 앞에 요청 표시를 붙인다(그 글에만 흐름 설명서 쓰는 법이 실려 간다)
  window.hjFlowAsk = function () {
    const box = document.getElementById('msg'); if (!box) return;
    if (!F.asks(box.value)) box.value = F.mark(window.HJ_LANG) + ': ' + box.value;
    box.focus(); box.setSelectionRange(box.value.length, box.value.length);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const pb = window.hjPluginButtons, pn = window.hjPluginBanner, po = window.hjPluginOpen;
  window.hjPluginButtons = id => (id === 'flow' ? '' : (pb ? pb(id) : ''));
  window.hjPluginBanner = id => (pn ? pn(id) : '');
  window.hjPluginOpen = k => (po ? po(k) : false);
})();
