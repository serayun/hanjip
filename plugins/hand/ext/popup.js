const $ = id => document.getElementById(id);
let tab = null, sel = '';
(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('pg').textContent = tab ? (tab.title || tab.url || '') : '';
  if (!tab || !/^https?:/i.test(String(tab.url || ''))) { $('withPage').checked = false; $('withPage').disabled = true; }
  try { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection()).slice(0, 6000) }); sel = String(r?.result || ''); } catch { sel = ''; }
  $('selN').textContent = sel ? `(${sel.length}자)` : '(없음)'; if (!sel) { $('withSel').checked = false; $('withSel').disabled = true; }
  const { names } = await HJ.cfg();
  $('chips').innerHTML = ''; for (const n of names.split(',').map(s => s.trim()).filter(Boolean).slice(0, 8)) { const b = document.createElement('button'); b.textContent = '@' + n; b.onclick = () => { $('txt').value = `@${n} ` + $('txt').value.replace(/^@\S+\s*/, ''); $('txt').focus(); }; $('chips').appendChild(b); }
  $('txt').focus();
})();
$('go').onclick = async () => {
  const body = { text: $('txt').value.trim() };
  if ($('withPage').checked && tab) { body.url = tab.url; body.title = tab.title || ''; }
  if ($('withSel').checked && sel) body.selection = sel;
  $('go').disabled = true; $('msg').textContent = '보내는 중…';
  try { const t = await HJ.call('send', body); $('msg').textContent = '보냈어요 ✓ ' + t.replace(/^보냄:\s*/, ''); $('txt').value = ''; }
  catch (e) { $('msg').textContent = e.message; }
  $('go').disabled = false;
};
$('txt').addEventListener('keydown', ev => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) $('go').click(); });
for (const b of document.querySelectorAll('[data-t]')) b.onclick = async () => {
  for (const x of document.querySelectorAll('[data-t]')) x.setAttribute('aria-selected', String(x === b));
  for (const s of ['send', 'recent', 'todo']) $(s).hidden = s !== b.dataset.t;
  if (b.dataset.t === 'send') return;
  const out = $(b.dataset.t + 'Out'); out.textContent = '불러오는 중…';
  try { out.textContent = await HJ.call(b.dataset.t, b.dataset.t === 'recent' ? { limit: 15 } : {}); } catch (e) { out.textContent = e.message; }
};
$('opt').onclick = () => chrome.runtime.openOptionsPage();
