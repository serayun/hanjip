#!/usr/bin/env node
'use strict';
// 작업실 다리(2.0 카운슬 12-19, 세라 P1 "첫 화면 멤버가 작업실을 못 씀"):
// 한집이 깨운 멤버 프로그램(Claude Code·Codex)이 MCP(stdio)로 말하면 한 줄씩 한집 화면 서버의 /wr-mcp 로 넘기고 답을 돌려준다.
// 이 다리로 쓸 수 있는 건 작업실 도구뿐이고, 표(HANJIP_WR_TICKET)는 그 일 하나에만 맞는다(한집이 일마다 새로 만들고 시간이 지나면 버림).
// Node 기본 모듈만. 표와 주소는 환경 변수로만 받고 어디에도 적지 않는다.
const http = require('node:http');
const readline = require('node:readline');

const url = new URL(process.env.HANJIP_WR_URL || 'http://127.0.0.1:8740/wr-mcp');
const ticket = String(process.env.HANJIP_WR_TICKET || '');
if (!/^(127\.0\.0\.1|localhost)$/.test(url.hostname) || url.protocol !== 'http:' || !/^[a-f0-9]{48}$/.test(ticket)) { process.stderr.write('wr-bridge: 설정이 이상해서 멈춤\n'); process.exit(2); }

function post(line) {
  return new Promise(resolve => {
    const body = Buffer.from(line, 'utf8');
    const req = http.request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': body.length, 'x-hanjip-wr': ticket } }, res => {
      const parts = []; res.on('data', c => parts.push(c)); res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(parts).toString('utf8') }));
    });
    req.on('error', () => resolve({ status: 0, text: '' }));
    req.setTimeout(10 * 60e3, () => req.destroy());
    req.end(body);
  });
}

const rl = readline.createInterface({ input: process.stdin });
let pending = 0, closed = false;
const maybeExit = () => { if (closed && pending === 0) process.exit(0); };
rl.on('line', async line => {
  const t = line.trim(); if (!t) return;
  let msg = null; try { msg = JSON.parse(t); } catch { return; }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
  pending += 1;
  try {
    const r = await post(t);
    if (msg.id === undefined) return; // 알림엔 답 없음
    let out = null; try { out = r.status === 200 ? JSON.parse(r.text) : null; } catch { out = null; }
    if (!out || typeof out !== 'object' || out.jsonrpc !== '2.0') out = { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message: r.status === 403 ? '작업실 표가 맞지 않거나 끝났어요' : '한집에 닿지 못했어요' } };
    process.stdout.write(JSON.stringify(out) + '\n');
  } finally { pending -= 1; maybeExit(); }
});
// 입력이 닫혀도 보내 둔 요청의 답은 마저 돌려주고 끝낸다
rl.on('close', () => { closed = true; maybeExit(); });
