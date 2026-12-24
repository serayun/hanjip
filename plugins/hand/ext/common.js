// 한집 문(이 PC 127.0.0.1)에 확장 전용 열쇠로 말 걸기. 열쇠는 이 브라우저의 확장 저장소에만.
const HJ = {
  async cfg() { const c = await chrome.storage.local.get(['door', 'key', 'names']); return { door: String(c.door || 'http://127.0.0.1:8730').replace(/\/+$/, ''), key: String(c.key || ''), names: String(c.names || '디아,세라,리나,제이미') }; },
  async call(cmd, body = {}) {
    const c = await HJ.cfg();
    if (!/^[a-f0-9]{64}$/.test(c.key)) throw new Error('먼저 ⚙ 설정에 한집 확장 열쇠를 넣어 주세요');
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(c.door)) throw new Error('문 주소는 http://127.0.0.1:포트 만 돼요');
    let r; try { r = await fetch(`${c.door}/ext/${cmd}`, { method: 'POST', headers: { authorization: 'Bearer ' + c.key, 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
    catch { throw new Error('한집에 연결 못 했어요(한집이 켜져 있나요?)'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) throw new Error('열쇠가 맞지 않아요(한집 🍨 웹투게더에서 새로 만들어 주세요)');
    if (!r.ok || !j.ok) throw new Error(j.error || '보내지 못했어요');
    return j.text;
  },
};
