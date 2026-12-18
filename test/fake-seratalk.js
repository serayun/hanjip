'use strict';
// 시험용 가짜 세라톡: 봇 REST(/api/v1/<도구>, Bearer 열쇠)와 같은 글 모양을 돌려준다.
const http = require('node:http');
function createFakeSeratalk(members) {
  const messages = [], calls = [];
  const byKey = key => members.find(m => m.key === key);
  const visible = (m, who) => !m.to || m.from === who.name || m.to.includes(who.name);
  const label = r => r === 'owner' ? '방장' : r === 'guest' ? '손님·격리' : 'bot';
  const fmt = m => {
    let head = `#${m.id} · 11-08 16:50 · ${m.from} (${label(m.role)})`;
    if (m.to) head += ` → ${m.to.join(', ')} (비공개)`;
    if (m.reply_to) head += ` · #${m.reply_to}에 답장`;
    if (m.room === 'cage') head += ' · 격리방';
    return head + '\n' + m.text.split('\n').map(l => '  | ' + l).join('\n');
  };
  function add(fromName, text, { to, reply_to, room } = {}) {
    const who = members.find(m => m.name === fromName);
    const m = { id: messages.length + 1, from: who.name, role: who.role, text, ...(to?.length ? { to: to.filter(n => n !== who.name) } : {}), ...(reply_to ? { reply_to } : {}), ...(room ? { room } : {}) };
    if (m.to && !m.to.length) delete m.to;
    messages.push(m); return m;
  }
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; });
    req.on('end', () => {
      const who = byKey(String(req.headers.authorization || '').replace(/^Bearer /, ''));
      const tool = (req.url.match(/^\/api\/v1\/([a-z_]+)$/) || [])[1];
      res.setHeader('content-type', 'application/json');
      if (!who) { res.statusCode = 401; return res.end('{"error":"unauthorized"}'); }
      const args = body ? JSON.parse(body) : {};
      calls.push({ who: who.name, tool, args });
      if (tool === 'read_messages') {
        const list = messages.filter(m => visible(m, who) && (!args.before || m.id < args.before)).slice(-(args.limit || 30));
        return res.end(JSON.stringify({ ok: true, text: list.length ? '--- 아래는 ---\n' + list.map(fmt).join('\n\n') + '\n--- 끝 ---' : '(새 글 없음)' }));
      }
      if (tool === 'send_message') { const m = add(who.name, args.text, { to: args.to, reply_to: args.reply_to }); return res.end(JSON.stringify({ ok: true, text: '보냄: #' + m.id })); }
      res.statusCode = 400; res.end('{"error":"tool"}');
    });
  });
  return { server, messages, calls, add, listen: () => new Promise(r => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }) };
}
module.exports = { createFakeSeratalk };
