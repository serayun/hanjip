// 한집 기억 화면(SeraLab Next — 0.35부터 본체). 오른쪽 '기억' 탭 안에 그린다 — 기억 엔진이 열려 있으면 index.html의 loadMemory가 부른다.
// 다섯 가지: 찾기 · 중요한 기억 · 이어가기 · 확인 대기 · 보관. 고급(가져오기·의미 검색·범위 숨기기)은 '보관' 아래 접어 둔다.
(function () {
  if (typeof document === 'undefined') return;
  // 세라랩 가져오기는 우리 집 전용(공개판 내보내기에서 false로 바뀜, 카운슬 11-27 F3)
  const HOME_IMPORT = false;
  const KIND = { note: '메모', fact: '사실', decision: '결정', handoff: '인계', question: '열린 질문', council: '카운슬 결론' };
  const STATE = { candidate: '확인 대기', current: '지금 기억', superseded: '새 기억으로 이어짐', corrected: '정정됨', historical: '지난 기억', withdrawn: '잠시 뺌' };
  const MERR = { MEMORY_ENGINE_OFF: '기억 엔진을 열지 못했어요', MEMORY_FORBIDDEN: '이 기억은 바꿀 수 없어요', MEMORY_LIMIT: '오늘 남길 수 있는 수를 다 썼어요', MEMORY_TIME: '날짜를 다시 확인해 주세요',
    MEMORY_STATE: '지금 상태에서는 할 수 없어요', MEMORY_BACKUP: '백업 파일을 읽지 못했어요', MEMORY_BACKUP_HASH: '백업 파일이 바뀌었거나 손상됐어요. 되돌리지 않았어요', MEMORY_CORRUPT: '기억 파일이 손상된 것 같아요. 백업에서 되돌려 주세요',
    MEMORY_NEWER: '더 새 한집이 만든 기억 파일이에요. 한집을 업데이트해 주세요', MEMORY_NO_SQLITE: '이 PC의 Node.js가 오래돼서 기억 엔진을 못 써요(22.13 이상 필요)', MEMORY_UNKNOWN_FILE: '기억 자리에 다른 파일이 있어요',
    MEMORY_CONFIRM: '확인 창에서 승인해야 해요', IMPORT_PATH: '폴더나 파일 위치를 다시 확인해 주세요(전체 경로)', IMPORT_MISSING: '그 위치에 파일이 없어요', IMPORT_NOT_SQLITE: '세라랩 기억 파일이 아니에요',
    IMPORT_SHAPE: '세라랩 기억 파일 모양이 달라서 읽지 못했어요', IMPORT_COPY: '복사본을 만들지 못했어요', IMPORT_BIG: '파일이 너무 커요', IMPORT_TOKEN: '분석을 다시 해 주세요',
    EMBED_URL: '이 PC 주소만 넣을 수 있어요(예: http://127.0.0.1:11434/v1)', EMBED_MODEL: '모델 이름을 확인해 주세요', EMBED_OFF: '그 주소에서 답이 없어요. 프로그램이 켜져 있는지 확인해 주세요', EMBED_HTTP: '임베딩 서버가 답을 못 했어요(모델 이름 확인)' };
  const errT = r => (r && MERR[r.error]) || (typeof errText === 'function' ? errText(r || {}) : '못 했어요');
  const post = (p, b) => api('/api/memory/x/' + p, 'POST', b || {}).catch(() => ({ error: 'network' }));
  const get = p => api('/api/memory/x/' + p).catch(() => ({ error: 'network' }));
  const X = { tab: 'find', kind: '', open: '', scope: '', msg: '', imp: null, edit: '' };
  const day = v => (v ? (typeof fmtDay === 'function' ? fmtDay(v) : String(v).slice(0, 10)) : '');
  const say = t => { X.msg = t || ''; };

  const style = document.createElement('style');
  style.textContent = '.mxtabs{margin-bottom:10px}.mxi{border-top:1px solid var(--line);padding:9px 0}.mxi .mt{font-size:11.5px;color:var(--muted);display:flex;gap:6px;flex-wrap:wrap;align-items:center}' +
    '.mxi .mx{font-size:13.5px;white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0}.mxi b.tt{display:block;font-size:13.5px;margin-top:4px}.mxb{font-size:11px;padding:1px 7px;border-radius:99px;background:var(--chip);color:var(--ink2)}' +
    '.mxb.w{background:var(--accentSoft);color:var(--accentInk)}.mxrow{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.mxrow input,.mxrow select{flex:1 1 140px;min-width:0}#memQ{flex:1 1 100%}.mxmsg{font-size:13px;color:var(--accentInk);min-height:1.2em}' +
    '#memBox input:not([type=checkbox]),#memBox select,#memBox textarea{min-height:38px;padding:6px 10px;border-radius:8px;border:1px solid var(--line2);background:var(--panel);color:var(--ink);font:inherit;font-size:13.5px;box-sizing:border-box;max-width:100%}' +
    '#memBox textarea{min-height:64px;resize:vertical}#memBox input:focus-visible,#memBox select:focus-visible,#memBox textarea:focus-visible,#memBox button:focus-visible,#memBox summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}' +
    '.mxtabs{display:flex}.mxtabs button{flex:1 1 auto;padding:0 10px;font-size:13px;white-space:nowrap}.mxf{gap:8px}.mxf>b{margin-top:6px}#memBox details>summary{cursor:pointer;min-height:32px;display:flex;align-items:center;gap:6px}#memBox details>summary::before{content:"▸";color:var(--muted)}#memBox details[open]>summary::before{content:"▾"}#memBox details>summary::-webkit-details-marker{display:none}#memBox details.pl>.mxf{display:flex;flex-direction:column;gap:6px;margin-top:8px;padding-top:8px;border-top:1px solid var(--line)}' +
    '.mxh{font-size:12px;color:var(--muted);border-left:2px solid var(--line);padding-left:8px;margin:4px 0}.mxf textarea,.mxf input{width:100%}.mxi button.ghost,.mxf button.ghost{min-height:34px}';
  document.head.appendChild(style);

  const badges = m => `<span class="mxb">${esc(KIND[m.kind] || KIND.note)}</span>${m.state !== 'current' ? `<span class="mxb w">${esc(STATE[m.state] || m.state)}</span>` : ''}${m.pin ? '<span class="mxb w">📌 고정</span>' : ''}${m.audience === 'owner' ? '<span class="mxb">나만 보기</span>' : ''}${m.needs_review ? '<span class="mxb w">다른 의견 있음</span>' : ''}`;
  const item = (m, acts) => `<div class="mxi"><div class="mt">${badges(m)}<span>${esc(day(m.observed_at || m.at))}${m.scope ? ' · ' + esc(m.scope) : ''}${m.by ? ' · ' + esc(m.by) : ''}</span></div>
    ${m.title ? `<b class="tt" translate="no">${esc(m.title)}</b>` : ''}<div class="mx clamp" translate="no">${esc(m.text)}</div>
    <div class="acts"><button class="ghost" data-mx="open" data-id="${esc(m.id)}">자세히</button>${acts || ''}</div></div>`;
  const kindSel = (id, cur, all) => `<label class="sr" for="${id}">종류</label><select id="${id}">${all ? `<option value="">모든 종류</option>` : ''}${Object.keys(KIND).filter(k => all || k !== 'council').map(k => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(KIND[k])}</option>`).join('')}</select>`;

  async function viewFind(r) {
    const q = typeof MQ === 'string' ? MQ : '';
    const res = await get('search?limit=100&q=' + encodeURIComponent(q) + (X.kind ? '&kinds=' + X.kind : ''));
    const items = res.items || [];
    return `<div class="pl mxf"><label for="memQ" class="sr">기억 찾기</label><div class="mxrow"><input id="memQ" placeholder="기억 찾기 (예: 배포 방식, 공개일)" value="${esc(q)}">${kindSel('mxKind', X.kind, true)}</div>
      ${items.map(m => item(m, `<button class="ghost" data-mx="pin" data-id="${esc(m.id)}" data-on="${m.pin ? 0 : 1}">${m.pin ? '고정 풀기' : '📌 고정'}</button>`)).join('') || `<p class="empty">${q ? '찾는 기억이 없어요. 다른 말로 찾아 보세요.' : '아직 기억이 없어요. 아래 칸이나 대화의 📌 버튼으로 남겨 보세요.'}</p>`}</div>
      <div class="pl mxf"><b>직접 남기기</b><label for="memNew" class="sr">남길 내용</label><textarea id="memNew" rows="3" maxlength="6000" placeholder="남길 것 (예: 공개일은 정하지 않는다)"></textarea>
      <div class="mxrow">${kindSel('mxNewKind', 'note')}<label class="sr" for="mxNewScope">방·프로젝트</label><input id="mxNewScope" maxlength="60" placeholder="방·프로젝트 (비우면 전체)" value="${esc(X.scope)}"></div>
      <details><summary>고급</summary><div class="mxrow"><label class="sr" for="mxNewTitle">제목</label><input id="mxNewTitle" maxlength="200" placeholder="제목"><label class="sr" for="mxNewKey">사실 이름표</label><input id="mxNewKey" maxlength="120" placeholder="사실 이름표 (같은 이름표면 새 기억이 옛 기억을 이어요)"></div>
      <label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" id="mxNewOwner"> 나만 보기 (멤버에게 넘기지 않음)</label></details>
      <div class="acts"><button class="ghost" data-mx="save">남기기</button></div></div>`;
  }
  async function viewPinned(home) {
    return `<div class="pl"><b>중요한 기억</b><p>고정한 기억이에요. 찾기 탭에서 📌 고정을 누르면 여기에 모여요.</p>
      ${(home.pinned || []).map(m => item(m, `<button class="ghost" data-mx="pin" data-id="${esc(m.id)}" data-on="0">고정 풀기</button>`)).join('') || '<p class="empty">아직 고정한 기억이 없어요</p>'}</div>`;
  }
  async function viewHandoff(home) {
    const scopes = (home.scopes || []).filter(s => s.name);
    const h = await get('handoff?scope=' + encodeURIComponent(X.scope));
    const sec = (t, list) => (list && list.length ? `<b>${t}</b>${list.map(m => item(m)).join('')}` : '');
    return `<div class="pl mxf"><b>지난 작업 이어가기</b><p>방·프로젝트마다 마지막 인계, 정한 것, 아직 열린 질문을 모아 보여요.</p>
      <label class="sr" for="mxScope">방·프로젝트</label><select id="mxScope"><option value="">전체(방 없음)</option>${scopes.map(s => `<option value="${esc(s.name)}"${s.name === X.scope ? ' selected' : ''}>${esc(s.name)} (${s.count})</option>`).join('')}</select>
      ${h.handoff ? `<b>마지막 인계</b>${item(h.handoff)}` : '<p class="empty">이 범위에 남긴 인계가 없어요</p>'}${sec('정한 것', h.decisions)}${sec('열린 질문', h.questions)}
      ${h.facts && h.facts.length ? `<b>지금 맞는 사실</b>${h.facts.map(f => `<div class="mxh" translate="no"><b>${esc(f.fact_key)}</b> — ${esc(f.text)}</div>`).join('')}` : ''}
      <label for="mxHand" class="sr">인계 남기기</label><textarea id="mxHand" rows="3" maxlength="6000" placeholder="여기까지 한 일과 다음에 할 일을 적어 두면, 다음에 이어서 하기 쉬워요"></textarea>
      <div class="acts"><button class="ghost" data-mx="handoff">인계 남기기</button></div></div>`;
  }
  async function viewReview(home) {
    const c = home.candidates || [], rv = home.review || [];
    return `<div class="pl"><b>확인 기다리는 기억</b><p>멤버가 남긴 기억은 내가 승인해야 정식 기억이 돼요. 승인 전에는 다른 멤버에게 넘어가지 않아요.</p>
      ${c.map(m => item(m, `<button class="ghost" data-mx="approve" data-id="${esc(m.id)}">승인</button><button class="ghost danger" data-mx="forget" data-id="${esc(m.id)}">지우기</button>`)).join('') || '<p class="empty">확인할 기억이 없어요</p>'}</div>
      ${rv.length ? `<div class="pl"><b>다른 의견이 달린 기억</b><p>멤버가 틀렸거나 낡았다고 알린 기억이에요. 자세히를 눌러 확인해 주세요.</p>${rv.map(m => item(m)).join('')}</div>` : ''}`;
  }
  async function viewKeep(home) {
    const st = home.status || {}, em = st.embed || {}, bk = home.backups || [], imp = X.imp;
    const scopes = (home.scopes || []).filter(s => s.name);
    return `<div class="pl"><b>내 기억 보관</b><p>기억은 이 PC에만 있어요. 백업은 기억 전체를 파일 하나로 떠 두는 것이고, 내보내기는 메모 앱에서 열 수 있는 글 파일(.md)로 꺼내는 거예요.</p>
      <div class="acts"><button class="ghost" data-mx="backup">지금 백업</button><button class="ghost" data-mx="export">글 파일로 내보내기</button></div>
      ${bk.map(b => `<div class="mxi"><div class="mt"><span translate="no">${esc(day(b.made_at))} · ${esc(String(b.made_at).slice(11, 16))}</span><span>${b.total === null ? '' : `기억 ${b.total}개`}</span></div><div class="acts"><button class="ghost" data-mx="restore" data-id="${esc(b.file)}">이 백업으로 되돌리기</button></div></div>`).join('') || '<p class="empty">아직 백업이 없어요</p>'}</div>
      <details class="pl"><summary><b>고급</b></summary>
      ${HOME_IMPORT ? `<div class="mxf"><b>세라랩에서 가져오기</b><p>세라랩 원본은 읽기만 해요. 복사본을 떠서 살펴본 뒤, 무엇을 가져올지 먼저 보여 드려요. 가져온 기억은 처음엔 나만 보기예요.</p>
      <label class="sr" for="mxVault">세라랩 Vault 폴더</label><input id="mxVault" placeholder="세라랩 Vault 폴더 (전체 경로)">
      <label class="sr" for="mxLtm">장기 기억 파일</label><input id="mxLtm" placeholder="장기 기억 파일 memory.sqlite (선택)">
      <label class="sr" for="mxCont">인계 파일</label><input id="mxCont" placeholder="인계 파일 continuity.sqlite (선택)">
      <div class="acts"><button class="ghost" data-mx="imp-prepare">살펴보기</button></div>
      ${imp ? `<div class="mxh">가져올 수 있는 기억 ${imp.report.take}개 · 새로 ${imp.report.fresh}개 · 이미 있음 ${imp.report.same}개 · 바뀜 ${imp.report.changed}개<br>건너뜀: 지운 것 ${imp.report.skip.deleted || 0} · 빈 것 ${imp.report.skip.empty || 0} · 비밀처럼 보임 ${imp.report.skip.secret || 0} · 읽지 못함 ${imp.report.skip['bad-json'] || 0}</div>
        <div class="acts"><button class="ghost" data-mx="imp-apply">가져오기</button></div>` : ''}</div>` : ''}
      <div class="mxf"><b>뜻으로 찾기 (선택)</b><p>이 PC에서 도는 임베딩 프로그램(Ollama, LM Studio 등)이 있으면 낱말이 달라도 뜻이 비슷한 기억을 같이 찾아요. 없어도 기억 찾기는 잘 돼요. 기억이 PC 밖으로 나가지 않게 이 PC 주소만 받아요.</p>
      <label class="sr" for="mxEmbUrl">주소</label><input id="mxEmbUrl" placeholder="http://127.0.0.1:11434/v1" value="${esc(em.url || '')}"><label class="sr" for="mxEmbModel">모델</label><input id="mxEmbModel" placeholder="임베딩 모델 이름" value="${esc(em.model || '')}">
      <div class="acts"><button class="ghost" data-mx="embed">연결</button>${em.url ? '<button class="ghost" data-mx="embed-off">끊기</button>' : ''}</div>
      ${em.url ? `<div class="mxh">${em.on ? `연결됨 · 색인 ${em.indexed}개 · 남은 것 ${em.pending}개` : '설정은 있지만 지금은 연결이 안 돼요'}</div>` : ''}</div>
      ${scopes.length ? `<div class="mxf"><b>방 안에서만 보이기</b><p>표시한 방·프로젝트의 기억은 그 방에서 일할 때만 멤버에게 넘어가요.</p>${scopes.map(s => `<label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" data-mxscope="${esc(s.name)}"${s.private ? ' checked' : ''}> <span translate="no">${esc(s.name)}</span></label>`).join('')}</div>` : ''}
      <p class="hint">기억 파일은 암호로 잠그지 않아요. 이 PC의 윈도우 계정과 디스크 잠금으로 지켜 주세요.</p></details>`;
  }
  async function viewOpen() {
    const r = await get('get?id=' + encodeURIComponent(X.open)); const m = r.item;
    if (!m) { X.open = ''; return `<p class="empty">${esc(errT(r))}</p>`; }
    const src = m.source ? ({ 'hanjip-pin': '한집 📌', 'seralab-record': '세라랩 작업 기록', 'seralab-memory': '세라랩 장기 기억', 'seralab-continuity': '세라랩 인계' }[m.source.kind] || m.source.kind) : '직접 남김';
    const editing = X.edit === 'revise', fixing = X.edit === 'correct';
    return `<div class="pl mxf"><div class="acts"><button class="ghost" data-mx="close">← 목록으로</button></div>
      <div class="mt mxrow">${badges(m)}</div>${m.title ? `<b translate="no">${esc(m.title)}</b>` : ''}
      ${editing ? `<label class="sr" for="mxEdit">고칠 내용</label><textarea id="mxEdit" rows="6" maxlength="6000">${esc(m.text)}</textarea><div class="acts"><button class="ghost" data-mx="revise-go">고친 내용 저장</button><button class="ghost" data-mx="edit-x">취소</button></div>`
        : `<div class="mx" translate="no" style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px">${esc(m.text)}</div>`}
      ${fixing ? `<p>틀린 기억은 지우지 않고 "정정됨"으로 남기고, 맞는 내용을 새 기억으로 이어요.</p><label class="sr" for="mxFix">맞는 내용</label><textarea id="mxFix" rows="4" maxlength="6000" placeholder="맞는 내용"></textarea><label class="sr" for="mxWhy">이유</label><input id="mxWhy" maxlength="300" placeholder="왜 바뀌었나요 (선택)"><div class="acts"><button class="ghost" data-mx="correct-go">정정하기</button><button class="ghost" data-mx="edit-x">취소</button></div>` : ''}
      <div class="mxh">본 날 ${esc(day(m.observed_at))} · 기록한 날 ${esc(day(m.at))}${m.effective_until ? ` · ${esc(day(m.effective_until))}까지 유효` : ''}<br>출처: ${esc(src)} · 쓴 이: <span translate="no">${esc(m.by || '-')}</span>${m.scope ? ` · 방: <span translate="no">${esc(m.scope)}</span>` : ''}${m.fact_key ? ` · 이름표: <span translate="no">${esc(m.fact_key)}</span>` : ''}</div>
      ${m.supersedes ? `<div class="acts"><button class="ghost" data-mx="open" data-id="${esc(m.supersedes)}">이전 기억 보기</button></div>` : ''}${m.superseded_by ? `<div class="acts"><button class="ghost" data-mx="open" data-id="${esc(m.superseded_by)}">이어진 새 기억 보기</button></div>` : ''}
      ${m.objections.length ? `<b>다른 의견</b>${m.objections.map(o => `<div class="mxh" translate="no"><b>${esc(o.by)}</b> — ${esc(o.text)}</div>`).join('')}` : ''}
      ${m.history.length > 1 ? `<details><summary>고친 이력 ${m.history.length}개</summary>${m.history.map(h => `<div class="mxh"><span>${esc(day(h.at))} · ${esc(STATE[h.state] || h.state || '')}</span>${h.text ? `<div translate="no" style="white-space:pre-wrap">${esc(h.text.slice(0, 600))}</div>` : ''}</div>`).join('')}</details>` : ''}
      ${editing || fixing ? '' : `<div class="acts">${m.state === 'candidate' ? `<button class="ghost" data-mx="approve" data-id="${esc(m.id)}">승인</button>` : ''}<button class="ghost" data-mx="edit" data-v="revise">고치기</button>${['current', 'candidate'].includes(m.state) ? '<button class="ghost" data-mx="edit" data-v="correct">틀렸어요(정정)</button>' : ''}
        <button class="ghost" data-mx="pin" data-id="${esc(m.id)}" data-on="${m.pin ? 0 : 1}">${m.pin ? '고정 풀기' : '📌 고정'}</button><button class="ghost" data-mx="aud" data-id="${esc(m.id)}" data-v="${m.audience === 'owner' ? 'all' : 'owner'}">${m.audience === 'owner' ? '멤버에게도 보이기' : '나만 보기로'}</button>
        ${m.state === 'withdrawn' ? `<button class="ghost" data-mx="unwithdraw" data-id="${esc(m.id)}">되살리기</button>` : `<button class="ghost" data-mx="withdraw" data-id="${esc(m.id)}">잠시 빼기</button>`}<button class="ghost danger" data-mx="forget" data-id="${esc(m.id)}">지우기</button></div>`}</div>`;
  }

  async function draw(box, r) {
    const home = await get('home');
    if (home.error) { box.innerHTML = `<div class="pl"><div class="ph"><b>기억</b></div><p>${esc(errT(home))}</p></div>`; return true; }
    const n = (home.candidates || []).length + (home.review || []).length;
    const tabs = [['find', '찾기'], ['pinned', '중요한 기억'], ['handoff', '이어가기'], ['review', n ? `확인 대기 ${n}` : '확인 대기'], ['keep', '보관']];
    const body = X.open ? await viewOpen() : X.tab === 'pinned' ? await viewPinned(home) : X.tab === 'handoff' ? await viewHandoff(home) : X.tab === 'review' ? await viewReview(home) : X.tab === 'keep' ? await viewKeep(home) : await viewFind(r);
    const c = (home.status && home.status.counts) || {};
    // 0.36: 기억이 하나도 없으면 하위 탭 대신 쓰는 법 한 줄 + 찾기·남기기만(보관의 가져오기는 그대로 열 수 있게)
    const fresh = !c.total && !n && !X.open && X.tab === 'find';
    const guide = fresh ? `<div class="pl"><b>이렇게 써요</b><p>대화에서 남기고 싶은 글 아래 📌 기억하기를 누르거나, 아래에 직접 적어요. 멤버들은 일을 시작할 때 지금 맞는 기억을 참고해요. 예: "공개일은 아직 정하지 않았다", "블로그 글은 존댓말로".</p><p class="hint">다른 AI 앱에서 쓰던 대화를 이어 가려면, 이어 갈 내용을 요약해서 아래 직접 남기기에 붙여 넣거나 프로젝트 방에 파일로 붙이고 멤버에게 "이걸 기억으로 정리해 줘"라고 부탁해요.</p><p class="hint"><button class="linkbtn" data-mx="tab" data-v="keep">${HOME_IMPORT ? '예전 기억 가져오기·백업' : '기억 백업·내보내기'}</button></p></div>` : '';
    box.innerHTML = `<div class="pl"><div class="ph"><b>한집 기억</b><span>기억 ${c.total || 0}개</span></div>
      <p>기억마다 출처와 고친 이력이 남고, 틀린 건 정정으로 남아요. 멤버가 남긴 기억은 내가 승인하고, 전부 이 PC에만 있어요.</p>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" id="memOn"${home.enabled ? ' checked' : ''}> 기억 쓰기</label></div>
      ${guide}${X.open || fresh ? '' : `<div class="seg mxtabs" role="tablist" aria-label="기억 메뉴">${tabs.map(([k, t]) => `<button type="button" role="tab" aria-selected="${X.tab === k}" aria-checked="${X.tab === k}" data-mx="tab" data-v="${k}">${t}</button>`).join('')}</div>`}
      <div class="mxmsg" role="status" aria-live="polite">${esc(X.msg)}</div>${body}`;
    X.msg = '';
    return true;
  }
  const redraw = () => { if (typeof loadMemory === 'function') return loadMemory(); };
  const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const done = (r, okText) => { say(r && r.error ? errT(r) : okText); return !(r && r.error); };

  document.addEventListener('click', async ev => {
    const b = ev.target.closest && ev.target.closest('[data-mx]'); if (!b || !b.closest('#memBox')) return;
    const a = b.dataset.mx, id = b.dataset.id || X.open;
    if (a === 'tab') { X.tab = b.dataset.v; X.open = ''; X.edit = ''; return redraw(); }
    if (a === 'open') { X.open = b.dataset.id; X.edit = ''; return redraw(); }
    if (a === 'close') { X.open = ''; X.edit = ''; return redraw(); }
    if (a === 'edit') { X.edit = b.dataset.v; return redraw(); }
    if (a === 'edit-x') { X.edit = ''; return redraw(); }
    b.disabled = true;
    if (a === 'save') { done(await post('save', { text: val('memNew'), kind: val('mxNewKind'), scope: val('mxNewScope'), title: val('mxNewTitle'), fact_key: val('mxNewKey'), audience: document.getElementById('mxNewOwner')?.checked ? 'owner' : 'all' }), '기억했어요'); }
    else if (a === 'handoff') { done(await post('save', { text: val('mxHand'), kind: 'handoff', scope: X.scope, fact_key: 'handoff:' + X.scope }), '인계를 남겼어요'); }
    else if (a === 'pin') { done(await post('revise', { id, pin: b.dataset.on === '1', reason: 'pin' }), b.dataset.on === '1' ? '고정했어요' : '고정을 풀었어요'); }
    else if (a === 'aud') { done(await post('revise', { id, audience: b.dataset.v, reason: 'audience' }), b.dataset.v === 'owner' ? '이제 나만 봐요' : '이제 멤버에게도 넘어가요'); }
    else if (a === 'approve') { done(await post('approve', { id }), '승인했어요'); }
    else if (a === 'withdraw') { done(await post('withdraw', { id }), '잠시 빼 뒀어요. 되살릴 수 있어요'); }
    else if (a === 'unwithdraw') { done(await post('restore', { id }), '되살렸어요'); }
    else if (a === 'revise-go') { if (done(await post('revise', { id, text: val('mxEdit') }), '고쳤어요. 이전 내용은 이력에 남아요')) X.edit = ''; }
    else if (a === 'correct-go') { const r = await post('correct', { id, text: val('mxFix'), reason: val('mxWhy') }); if (done(r, '정정했어요')) { X.edit = ''; if (r.replacement) X.open = r.replacement.id; } }
    else if (a === 'forget') { if (await ask('이 기억을 지울까요?\n내용과 고친 이력까지 지워지고 되돌릴 수 없어요. 잠깐 빼 두려면 "잠시 빼기"를 쓰세요.', { ok: '지우기' })) { if (done(await api('/api/memory/remove', 'POST', { id }).catch(() => ({ error: 'network' })), '지웠어요')) X.open = ''; } }
    else if (a === 'backup') { done(await post('backup'), '백업했어요'); }
    else if (a === 'export') { const r = await post('export'); done(r, r.dir ? `글 파일 ${r.n}개로 내보냈어요: ${r.dir}` : ''); }
    else if (a === 'restore') { if (await ask('이 백업으로 되돌릴까요?\n지금 기억은 따로 남겨 두고, 백업한 때의 기억으로 바꿔요.', { ok: '되돌리기' })) done(await post('restore-backup', { file: b.dataset.id, confirm: true }), '백업으로 되돌렸어요'); }
    else if (a === 'imp-prepare') { const r = await post('import/prepare', { vault: val('mxVault'), memory: val('mxLtm'), continuity: val('mxCont') }); X.imp = r.error ? null : r; done(r, '살펴봤어요. 아래 수를 확인해 주세요'); }
    else if (a === 'imp-apply') { if (X.imp && await ask(`세라랩 기억 ${X.imp.report.fresh + X.imp.report.changed}개를 가져올까요?\n가져오기 전에 지금 기억을 백업해요. 세라랩 원본은 바뀌지 않아요.`, { ok: '가져오기' })) { const r = await post('import/apply', { token: X.imp.token, confirm: true }); if (done(r, `가져왔어요: 새로 ${r.added}개 · 바뀜 ${r.changed}개 · 그대로 ${r.same}개`)) X.imp = null; } }
    else if (a === 'embed') { done(await post('embed', { url: val('mxEmbUrl'), model: val('mxEmbModel') }), '연결했어요. 기억을 조금씩 색인해요'); }
    else if (a === 'embed-off') { done(await post('embed', { off: true }), '연결을 끊었어요'); }
    return redraw();
  });
  document.addEventListener('change', async ev => {
    const t = ev.target; if (!t.closest || !t.closest('#memBox')) return;
    if (t.id === 'mxKind') { X.kind = t.value; return redraw(); }
    if (t.id === 'mxScope') { X.scope = t.value; return redraw(); }
    if (t.dataset && t.dataset.mxscope) { done(await post('scope', { name: t.dataset.mxscope, private: t.checked }), t.checked ? '이제 그 방 안에서만 보여요' : '이제 어느 방에서나 보여요'); return redraw(); }
  });
  window.hjMemory = { draw };
})();
