/* 🧭 한집 흐름 확인(1.3): 흐름 설명서(자료) → 한 장짜리 흐름도. 서버(Node)와 화면(브라우저)이 같은 파일을 쓴다.
   - 어떤 AI든 "흐름 설명서"(정해진 모양의 JSON)만 쓰면 되고, 화면 코드는 AI가 쓰지 않는다 → 누가 써도 같은 모양, 이상한 코드가 섞일 틈 없음.
   - 멤버 글 안의 ```hanjip-flow 블록을 찾아 읽는다. 글은 전부 무해하게 바꾼 뒤 **굵게**만 살린다.
   - 모양 기준은 방장이 11-22에 확정: 굵은 길 하나 · 갈림길만 옆으로 · 화살촉 없음 · 중요한 부분과 확인은 굵게 · 확인 줄은 설명 → 확인 딱지 → 확정/수정 아이콘 단추. */
(function (root) {
  'use strict';
  var MARK = '🧭 흐름 확인 요청';
  // 방장 입력칸과 방에 그대로 보이는 글이라 화면 언어로 쓴다(12-23). 어느 언어로 쓴 표시든 요청으로 알아듣는다.
  var SAY = {
    ko: { mark: MARK, n: '확인', ok: '확정', fix: '수정', none: ' (무엇을 바꿀지 안 적음)', blank: '아직 안 고름', head: '[흐름 확인 결과]', quote: '(「」 안은 멤버가 쓴 문장 그대로)', again: ' — 수정한 줄을 반영해서 흐름 설명서를 다시 올려 줘. 확정한 줄은 그대로 둬.', go: '모두 확정이야. 이 흐름대로 진행해 줘.' },
    en: { mark: '🧭 Flow check request', n: 'Check', ok: 'Confirmed', fix: 'Change', none: ' (no details given)', blank: 'Not answered yet', head: '[Flow check result]', quote: '(text in 「」 is exactly what the member wrote)', again: ' — please update the changed lines and post the flow again. Leave the confirmed lines as they are.', go: 'All confirmed. Go ahead with this flow.' },
    ja: { mark: '🧭 フロー確認の依頼', n: '確認', ok: '確定', fix: '修正', none: '(変える内容は未記入)', blank: 'まだ選んでいません', head: '[フロー確認の結果]', quote: '(「」の中はメンバーが書いた文そのまま)', again: ' — 修正の行を反映して、フロー説明書をもう一度上げて。確定した行はそのままで。', go: 'すべて確定。このフローで進めて。' },
    zh: { mark: '🧭 流程确认请求', n: '确认', ok: '确定', fix: '修改', none: '（没有写要改什么）', blank: '还没选', head: '[流程确认结果]', quote: '（「」里是成员写的原文）', again: ' — 请按修改的行更新后重新发流程说明。已确定的行保持不变。', go: '全部确定。就按这个流程做吧。' },
    es: { mark: '🧭 Solicitud de revisión de flujo', n: 'Punto', ok: 'Confirmado', fix: 'Cambiar', none: ' (sin detalles)', blank: 'Sin responder', head: '[Resultado de la revisión de flujo]', quote: '(lo que va entre 「」 es exactamente lo que escribió el miembro)', again: ' — actualiza las líneas cambiadas y vuelve a publicar el flujo. Deja igual las confirmadas.', go: 'Todo confirmado. Sigue con este flujo.' }
  };
  var say = function (lang) { return SAY[lang] || SAY.ko; };
  var MARKS = Object.keys(SAY).map(function (k) { return SAY[k].mark; });
  var KINDS = { screen: '화면', choice: '고르는 곳', ad: '광고', reward: '받는 것', step: '단계', result: '결과물' };
  var ICONS = ['square', 'house', 'grid', 'star', 'brush', 'gift', 'tv', 'split', 'play', 'bag', 'settings', 'user', 'file', 'search', 'send', 'image', 'list', 'message', 'calendar', 'map', 'code', 'box'];
  var LIMIT = { title: 80, lead: 200, name: 40, text: 300, via: 40, check: 160, steps: 12, options: 3, optSteps: 4, checks: 8, whole: 4, raw: 20000 };
  var FENCE = /```hanjip-flow[^\n`]*\n([\s\S]*?)```/;

  // 멤버가 쓴 글의 @는 전부 전각(＠)으로 — 결과 글이 방장 이름으로 방에 올라갈 때 그 안의 @이름이 다른 멤버를 부르지 않게(교차 검토)
  function str(v, max) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').replace(/@/g, '＠').replace(/🧭/g, '').trim().slice(0, max) : ''; }
  function quiet(s) { return String(s == null ? '' : s).replace(/@/g, '＠').replace(/🧭/g, ''); }
  // 방장의 요청인지: 표시가 글이나 줄의 맨 앞에 있을 때만(단추가 맨 앞에 붙이고, 결과 글은 수정이 있을 때만 마지막 줄 맨 앞에 붙임).
  // 「」 인용 안의 표시는 요청이 아님 — 멤버 글에서는 🧭를 지우고 줄바꿈도 없애므로 줄 맨 앞에 올 수 없음(교차 검토)
  function asks(text) { return typeof text === 'string' && text.split('\n').some(function (l) { l = l.replace(/^[ \t]+/, ''); return MARKS.some(function (m) { return l.indexOf(m) === 0; }); }); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rich(s) { return esc(s).replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>'); }
  function plain(s) { return String(s).replace(/\*\*/g, ''); }

  // 받은 자료를 정해진 모양으로만 남긴다. 못 쓰면 { ok:false, why }
  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: 'shape' };
    var title = str(raw.title, LIMIT.title); if (!title) return { ok: false, why: 'title' };
    if (!Array.isArray(raw.steps) || !raw.steps.length) return { ok: false, why: 'steps' };
    var n = 0, steps = [];
    function check(v) { var c = str(v, LIMIT.check); if (!c || n >= LIMIT.checks) return ''; n++; return c; }
    raw.steps.slice(0, LIMIT.steps).forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var name = str(s.name, LIMIT.name); if (!name) return;
      var o = { name: name, kind: Object.prototype.hasOwnProperty.call(KINDS, s.kind) ? s.kind : 'step', icon: ICONS.indexOf(s.icon) >= 0 ? s.icon : '', text: str(s.text, LIMIT.text), via: str(s.via, LIMIT.via), aside: str(s.aside, LIMIT.text), check: check(s.check), fork: null };
      var f = s.fork;
      if (f && typeof f === 'object' && Array.isArray(f.options)) {
        var opts = f.options.slice(0, LIMIT.options).map(function (p) {
          if (!p || typeof p !== 'object') return null;
          var label = str(p.label, LIMIT.name); if (!label) return null;
          var st = (Array.isArray(p.steps) ? p.steps : []).slice(0, LIMIT.optSteps).map(function (x) {
            var t = str(typeof x === 'string' ? x : x && x.text, LIMIT.name); if (!t) return null;
            return { text: t, kind: x && Object.prototype.hasOwnProperty.call(KINDS, x.kind) ? x.kind : '' };
          }).filter(Boolean);
          return { label: label, steps: st };
        }).filter(Boolean);
        var q = str(f.question, LIMIT.check);
        if (q && opts.length >= 2) o.fork = { question: q, options: opts, check: check(f.check) };
      }
      steps.push(o);
    });
    if (!steps.length) return { ok: false, why: 'steps' };
    var whole = (Array.isArray(raw.whole) ? raw.whole : []).slice(0, LIMIT.whole).map(check).filter(Boolean);
    return { ok: true, spec: { title: title, lead: str(raw.lead, LIMIT.lead), start: str(raw.start, LIMIT.name) || '시작', back: str(raw.back, LIMIT.name), steps: steps, whole: whole, checks: n } };
  }

  // 글에서 흐름 설명서 찾기 → { ok, spec } | { ok:false, why } | null(블록 없음)
  function find(text) {
    var m = FENCE.exec(String(text || '')); if (!m) return null;
    if (m[1].length > LIMIT.raw) return { ok: false, why: 'big' };
    var raw; try { raw = JSON.parse(m[1]); } catch (e) { return { ok: false, why: 'json' }; }
    return normalize(raw);
  }
  // 대화 풍선에서는 긴 자료 대신 한 줄만
  function strip(text) { return String(text || '').replace(FENCE, '(🧭 흐름 설명서 — 아래 카드에서 열어 보세요)'); }
  // 확인받을 문장들(번호 순서 = 화면의 확인 1, 2, 3…)
  function checksOf(spec) {
    var out = [];
    spec.steps.forEach(function (s) { if (s.check) out.push(s.check); if (s.fork && s.fork.check) out.push(s.fork.check); });
    return out.concat(spec.whole);
  }
  // 방에 돌려보낼 결과 글. picks: [{ v: 'ok' | 'fix' | '', note }]
  function report(spec, picks, who, lang) {
    var w = say(lang), list = checksOf(spec), fix = 0;
    var lines = list.map(function (c, i) {
      var p = (picks && picks[i]) || {}, note = str(p.note, 500);   // 방장이 적은 글도 @는 조용하게 — 부르는 건 맨 앞의 원래 멤버 하나뿐
      if (p.v === 'fix') fix++;
      return w.n + ' ' + (i + 1) + '. 「' + quiet(plain(c)) + '」 → ' + (p.v === 'ok' ? w.ok : p.v === 'fix' ? w.fix + (note ? ': ' + note : w.none) : w.blank);
    });
    var head = (who ? '@' + who + ' ' : '') + w.head + ' 「' + quiet(spec.title) + '」 ' + w.quote;
    var tail = fix ? w.mark + w.again : w.go;
    return head + '\n' + lines.join('\n') + '\n' + tail;
  }

  // 멤버에게 실어 보내는 안내(방장이 "흐름 확인 요청"을 보낸 글에만 붙는다 — 늘 붙이지 않음)
  var GUIDE = [
    '방장이 만들기 전에 흐름을 눈으로 확인하고 싶어 해. **화면 코드를 쓰지 말고** 아래 모양의 흐름 설명서만 답에 넣어. 그림은 한집이 그려.',
    '답 안에 이렇게 한 블록:',
    '```hanjip-flow',
    '{ "title": "한 줄 제목", "lead": "한 줄 설명", "start": "시작점 이름", "back": "다시 처음으로 돌아갈 때의 말(없으면 빼기)",',
    '  "steps": [',
    '    { "name": "칸 이름", "kind": "screen", "icon": "house", "text": "한두 문장. **중요한 부분**은 별 둘로 감싸.", "check": "방장이 정해야 하는 것 한 문장", "aside": "곁가지 한 줄(없으면 빼기)" },',
    '    { "via": "이 칸으로 넘어오는 조건", "name": "…", "kind": "step", "text": "…",',
    '      "fork": { "question": "갈림길 질문", "options": [ { "label": "선택 1", "steps": ["다음", "그다음"] }, { "label": "선택 2", "steps": ["…"] } ], "check": "…" } }',
    '  ],',
    '  "whole": ["전체에 걸친 확인 한 문장"] }',
    '```',
    '규칙:',
    '- 칸은 위에서 아래로 한 줄기, **일곱 칸 안**으로. 곁가지(설정·상점 같은 것)는 빼고 한 바퀴만.',
    '- kind: screen(화면) · step(단계) · choice(고르는 곳) · ad(광고) · reward(받는 것) · result(결과물). icon은 ' + ICONS.join(' · ') + ' 중에서(없어도 됨).',
    '- check는 **방장이 정해야 방향이 갈리는 것만**, 전부 합쳐 다섯 개 안. 당연한 것·네가 정해도 되는 것은 넣지 마.',
    '- 말은 존댓말로 짧게. 확인 문장은 "…한다"처럼 맞다/아니다로 답할 수 있게.',
    '- 블록 밖에는 두세 줄만(무엇을 그렸는지, 확인이 끝나면 무엇을 시작할지). 확정 전에는 만들기 시작하지 마.',
    '- "[흐름 확인 결과]"(다른 언어로는 [Flow check result] 등) 글을 받으면: 수정이라고 한 줄만 고쳐서 설명서를 다시 올리고, 모두 확정이면 그 흐름대로 시작해.'
  ].join('\n');

  var api = { MARK: MARK, mark: function (lang) { return say(lang).mark; }, asks: asks, KINDS: KINDS, ICONS: ICONS, LIMIT: LIMIT, GUIDE: GUIDE, normalize: normalize, find: find, strip: strip, checksOf: checksOf, report: report, esc: esc, rich: rich };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.hjFlow = api;
})(typeof window !== 'undefined' ? window : this);
