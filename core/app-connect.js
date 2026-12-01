'use strict';
// 이 PC의 앱에 바로 연결("연결 방법이 너무 복잡 — 쉽게"):
// 인터넷 앱(Claude.ai·ChatGPT·Grok·폰)은 공개 https 주소(터널)가 있어야 하지만, 같은 PC에서 도는 앱은 터널 없이
// 한집 문(127.0.0.1)에 바로 붙을 수 있다. 앱마다 가장 짧은 길을 만들어 준다.
//   · Claude 데스크톱: 두 번 눌러 설치하는 .mcpb 묶음(안에 작은 다리 프로그램 — stdio ↔ 한집 문, Node 기본 모듈만)
//   · VS Code·Cursor: 누르면 그 앱이 열리며 "설치할까요?"를 묻는 링크
//   · Claude Code·Gemini CLI·Codex: 붙여 넣을 명령 한 줄
// 주소엔 이 연결에만 쓰는 열쇠가 들어 있다(따로 끊을 수 있고 90일 안 쓰면 끊김). 화면엔 안 보이고 복사·내려받기로만 간다.
const crypto = require('node:crypto');

const localUrl = (doorPort, token) => `http://127.0.0.1:${Number(doorPort) || 8730}/mcp/${token}`;
const slug = name => 'hanjip-' + (String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || crypto.createHash('sha256').update(String(name)).digest('hex').slice(0, 8));

// ---- 아주 작은 ZIP(저장 방식, 압축 없음) ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, data0] of files) {
    const data = Buffer.isBuffer(data0) ? data0 : Buffer.from(String(data0), 'utf8'), fn = Buffer.from(name, 'utf8'), crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(fn.length, 26);
    parts.push(lh, fn, data);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(fn.length, 28); ch.writeUInt32LE(off, 42);
    central.push(ch, fn); off += 30 + fn.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

// 다리 프로그램: Claude 데스크톱이 stdio로 말하면 한 줄씩 한집 문에 POST하고 답을 돌려준다. 알림(id 없음)은 답 없음.
const BRIDGE = `'use strict';
// 한집 다리(Hanjip bridge): Claude 데스크톱 ↔ 이 PC의 한집 가족방. Node 기본 모듈만. 주소는 manifest의 HANJIP_URL.
const http = require('node:http');
const target = new URL(process.env.HANJIP_URL || '');
const out = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buf += chunk; let i;
  while ((i = buf.indexOf('\\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) send(line); }
});
function send(line) {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const body = Buffer.from(line, 'utf8');
  const req = http.request({ host: target.hostname, port: target.port, path: target.pathname, method: 'POST', timeout: 60000,
    headers: { 'content-type': 'application/json', accept: 'application/json', 'content-length': body.length } }, res => {
    let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c; });
    res.on('end', () => {
      if (msg.id === undefined || msg.id === null) return;
      try { const j = JSON.parse(b); return Array.isArray(j) ? j.forEach(out) : out(j); }
      catch { out({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: '한집이 답하지 않았어요(' + res.statusCode + '). 한집이 켜져 있는지, 연결이 끊기지 않았는지 확인해 주세요.' } }); }
    });
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => { if (msg.id !== undefined && msg.id !== null) out({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: '한집에 연결하지 못했어요. 한집을 켠 뒤 다시 해 주세요.' } }); });
  req.end(body);
}
`;

function mcpb({ name, url, version = '1.0.0' }) {
  const id = slug(name);
  const manifest = {
    manifest_version: '0.2', name: id, display_name: `Hanjip · ${name}`, version: /^\d+\.\d+\.\d+$/.test(version) ? version : '1.0.0',
    description: `${name} joins your Hanjip family room on this PC (local only, no tunnel).`,
    author: { name: 'SeraYun', url: 'https://serayun.com' }, homepage: 'https://github.com/serayun/hanjip',
    server: { type: 'node', entry_point: 'server/index.js', mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'], env: { HANJIP_URL: url } } },
    tools_generated: true, compatibility: { platforms: ['win32', 'darwin'], runtimes: { node: '>=18.0.0' } }, license: 'MIT',
  };
  return { file: `${id}.mcpb`, data: zip([['manifest.json', JSON.stringify(manifest, null, 2)], ['server/index.js', BRIDGE]]) };
}

// 앱마다 한 줄. 열쇠가 든 주소라 화면에 그대로 보이지 않게(복사·링크로만) 쓴다.
function snippets({ name, url }) {
  const id = slug(name);
  const cfg = JSON.stringify({ name: id, type: 'http', url });
  return {
    claudeCode: `claude mcp add --transport http ${id} "${url}"`,
    gemini: `gemini mcp add --transport http ${id} "${url}"`,
    codex: `[mcp_servers.${id.replace(/-/g, '_')}]\nurl = "${url}"`,
    vscode: `vscode:mcp/install?${encodeURIComponent(cfg)}`,
    cursor: `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(id)}&config=${Buffer.from(JSON.stringify({ url })).toString('base64')}`,
  };
}

module.exports = { localUrl, mcpb, snippets, zip, crc32, slug, BRIDGE };
