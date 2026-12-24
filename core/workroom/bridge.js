'use strict';
// 작업실 다리(2.0 카운슬 12-19, 세라 P1 "한집이 깨운 멤버가 작업실을 못 씀"):
// 한집이 깨운 Claude Code·Codex 멤버에게 일마다 1회용 표(48자 hex)를 주고, pc/wr-bridge.cjs가 넘겨 주는 MCP 한 줄(JSON-RPC)을 처리한다.
// 표로 쓸 수 있는 건 작업실 도구 다섯과, 웹투게더를 켠 집이면 그 도구들뿐("웹 투게더도 문제 없이 잘되는거야?" — 한집이 부른 멤버에겐 길이 없었다). 셸·가족방·다른 MCP는 그대로 닫힘. 표는 그 멤버 이름과 만료 시각만 들고, 일이 끝나면 바로 버린다.
// 표는 화면·기록 어디에도 적지 않는다.
const crypto = require('node:crypto');
const path = require('node:path');
const { createTools, WORKROOM_TOOLS } = require('../../hall/tools');

const NAMES = new Set(WORKROOM_TOOLS.map(t => t.name));
const TICKET = /^[a-f0-9]{48}$/;

function createWorkroomBridge({ ready, exec, cells, port = () => 8740, root, now = () => Date.now(), tools = null, hand = null } = {}) {
  const tickets = new Map();
  const handOn = () => { try { return hand?.on?.() === true; } catch { return false; } };
  const handNames = () => (handOn() ? (hand.TOOLS || []).map(t => t.name) : []);
  const can = name => (NAMES.has(name) ? on() : handNames().includes(name));
  const on = () => { try { return ready() === true; } catch { return false; } };
  const hall = tools || (exec || hand ? createTools({ touch() {} }, () => [], { workroom: exec ? { on, exec, cells } : null, hand }) : null);
  const sweep = () => { const t = now(); for (const [k, v] of tickets) if (v.exp < t) tickets.delete(k); };
  // 일 하나에 쓸 표. 작업실이 준비 끝이 아니면 null(→ 그 일엔 작업실 도구 없음).
  function forJob(member, limitMs) {
    const names = [...(on() ? NAMES : []), ...handNames()];
    if (!hall || !names.length || typeof member !== 'string' || !member) return null;
    sweep();
    const ticket = crypto.randomBytes(24).toString('hex');
    const life = Math.min(Math.max(Number(limitMs) || 2 * 3600e3, 60e3), 7 * 3600e3) + 10 * 60e3;
    const used = new Set(); // 이 일에서 쓴 작업실 도구(12-20 초보 시험: 작업실에서 한 일을 "실제로 바뀐 파일 없음"으로 잘못 잡던 것)
    tickets.set(ticket, { member, exp: now() + life, used });
    let p = 8740; try { p = Number(port()) || 8740; } catch { p = 8740; }
    return { names, room: on(), hand: handOn(), ticket, url: `http://127.0.0.1:${p}/wr-mcp`, bridge: path.join(root || path.join(__dirname, '..', '..'), 'pc', 'wr-bridge.cjs'), node: process.execPath, done: () => { tickets.delete(ticket); }, used: () => [...used] };
  }
  // MCP 한 줄 처리. 표가 없거나 끝났으면 null(→ 화면 서버가 403).
  async function handle(ticket, msg) {
    const key = String(ticket || '');
    if (!TICKET.test(key)) return null;
    const t = tickets.get(key); if (!t) return null;
    if (t.exp < now()) { tickets.delete(key); return null; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: '잘못된 요청' } };
    const id = msg.id ?? null, ok = result => ({ jsonrpc: '2.0', id, result }), bad = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    switch (msg.method) {
      case 'initialize': return ok({ protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion.slice(0, 20) : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'hanjip-workroom', version: '2' } });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: hall.list().filter(x => can(x.name)) });
      case 'tools/call': {
        const name = String(msg.params?.name || '');
        if (!NAMES.has(name) && !(hand?.TOOLS || []).some(x => x.name === name)) return bad(-32602, '한집이 연 도구만 쓸 수 있어요');
        if (!NAMES.has(name) && !handOn()) return ok({ content: [{ type: 'text', text: '웹투게더가 지금 꺼져 있어요.' }], isError: true });
        if (NAMES.has(name) && !on()) return ok({ content: [{ type: 'text', text: '작업실이 지금 준비되지 않았어요(일시정지·점검 중일 수 있어요).' }], isError: true });
        const args = msg.params?.arguments && typeof msg.params.arguments === 'object' && !Array.isArray(msg.params.arguments) ? msg.params.arguments : {};
        if (NAMES.has(name)) t.used?.add(name);
        try { const text = await hall.call({ name: t.member, role: 'bot' }, name, args); return ok({ content: [{ type: 'text', text: String(text) }] }); }
        catch (e) { return ok({ content: [{ type: 'text', text: String(e?.message || '작업실 오류').slice(0, 500) }], isError: true }); }
      }
      default: return msg.id === undefined ? { jsonrpc: '2.0', result: null } : bad(-32601, '모르는 요청');
    }
  }
  return { forJob, handle, size: () => tickets.size };
}

module.exports = { createWorkroomBridge, WR_TOOL_NAMES: [...NAMES] };
