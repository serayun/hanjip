const $ = id => document.getElementById(id);
(async () => { const c = await HJ.cfg(); $('door').value = c.door; $('names').value = c.names; if (c.key) $('key').placeholder = '저장됨(바꾸려면 새로 붙여 넣기)'; })();
$('save').onclick = async () => {
  // 한집의 [복사]는 "문 주소 열쇠"를 함께 준다 — 같은 PC에 한집이 둘이면 문 번호가 달라서(12-22 새 계정 시험)
  const both = /^(http:\/\/127\.0\.0\.1:\d+)\s+(\S+)$/.exec($('key').value.trim()); if (both) { $('door').value = both[1]; $('key').value = both[2]; }
  const key = $('key').value.trim(), door = $('door').value.trim() || 'http://127.0.0.1:8730';
  if (key && !/^[a-f0-9]{64}$/.test(key)) { $('msg').textContent = '열쇠는 64자(0-9, a-f)예요'; return; }
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(door)) { $('msg').textContent = '문 주소는 http://127.0.0.1:포트 만 돼요(이 PC 안에서만)'; return; }
  await chrome.storage.local.set({ door, names: $('names').value.trim(), ...(key ? { key } : {}) });
  $('key').value = ''; $('msg').textContent = '확인하는 중…';
  try { await HJ.call('recent', { limit: 1 }); $('msg').textContent = '연결됐어요 ✓'; } catch (e) { $('msg').textContent = e.message; }
};
