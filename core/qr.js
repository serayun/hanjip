'use strict';
// QR 그림(바깥 라이브러리 없이, ISO/IEC 18004): 바이트 모드 · 오류 정정 L · 판 1~9(230바이트까지).
// 쓰는 곳: 폰 연결 주소를 PC 화면에 그림으로 보여 주기(폰 카메라로 찍어 연결). 글 자체는 어디에도 남기지 않는다.
const EC = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30];            // 블록 하나의 오류 정정 바이트 수(L)
const BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2];                // 블록 수(L, 판 9까지는 블록 크기가 모두 같다)
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292];  // 판마다 전체 코드워드 수
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];
const MAX_VERSION = 9;
const capacity = v => TOTAL[v] - EC[v] * BLOCKS[v] - 2;       // 모드 4비트 + 길이 8비트 = 2바이트 안쪽

// GF(256), 원시 다항식 0x11d
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsDivisor(n) { const g = new Uint8Array(n); g[n - 1] = 1; let root = 1;
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) { g[j] = mul(g[j], root); if (j + 1 < n) g[j] ^= g[j + 1]; } root = mul(root, 2); }
  return g; }
function rsRemainder(data, div) { const r = new Uint8Array(div.length);
  for (const b of data) { const f = b ^ r[0]; r.copyWithin(0, 1); r[r.length - 1] = 0; for (let i = 0; i < r.length; i++) r[i] ^= mul(div[i], f); }
  return r; }

function codewords(bytes, v) {
  const dataLen = TOTAL[v] - EC[v] * BLOCKS[v], bits = [];
  const put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4); put(bytes.length, 8); for (const b of bytes) put(b, 8);
  put(0, Math.min(4, dataLen * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xEC; data.length < dataLen; pad ^= 0xEC ^ 0x11) data.push(pad);
  const per = dataLen / BLOCKS[v], div = rsDivisor(EC[v]), blocks = [], ecs = [];
  for (let b = 0; b < BLOCKS[v]; b++) { const d = data.slice(b * per, (b + 1) * per); blocks.push(d); ecs.push(rsRemainder(d, div)); }
  const out = [];
  for (let i = 0; i < per; i++) for (const d of blocks) out.push(d[i]);
  for (let i = 0; i < EC[v]; i++) for (const e of ecs) out.push(e[i]);
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];

function build(bytes, v, mask) {
  const n = 17 + 4 * v, m = Array.from({ length: n }, () => new Array(n).fill(false)), fn = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (x, y, dark) => { m[y][x] = !!dark; fn[y][x] = true; };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy)); if (x >= 0 && x < n && y >= 0 && y < n) set(x, y, d !== 2 && d !== 4); } };
  finder(3, 3); finder(n - 4, 3); finder(3, n - 4);
  const al = ALIGN[v];
  for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const format = k => { const data = (1 << 3) | k; let rem = data; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412, bit = i => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i)); set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i)); for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i)); set(8, n - 8, true); };
  format(0);   // 자리부터 잡아 둔다(값은 가림 무늬를 고른 뒤 다시)
  if (v >= 7) { let rem = v; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const bits = (v << 12) | rem; for (let i = 0; i < 18; i++) { const dark = ((bits >>> i) & 1) !== 0, a = n - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, dark); set(b, a, dark); } }
  const cw = codewords(bytes, v); let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) { if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) { const x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
      if (!fn[y][x] && i < cw.length * 8) { m[y][x] = ((cw[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0; i++; } } }
  const apply = k => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fn[y][x] && MASKS[k](x, y)) m[y][x] = !m[y][x]; };
  const penalty = () => { let p = 0, dark = 0;
    const runs = line => { let s = 0, run = 1; for (let k = 1; k <= line.length; k++) { if (k < line.length && line[k] === line[k - 1]) run++; else { if (run >= 5) s += run - 2; run = 1; } } return s; };
    const pat = line => { let s = 0; const t = line.map(b => (b ? '1' : '0')).join(''); for (const w of ['10111010000', '00001011101']) { let at = -1; while ((at = t.indexOf(w, at + 1)) >= 0) s += 40; } return s; };
    for (let y = 0; y < n; y++) { p += runs(m[y]) + pat(m[y]); for (let x = 0; x < n; x++) if (m[y][x]) dark++; }
    for (let x = 0; x < n; x++) { const col = m.map(r => r[x]); p += runs(col) + pat(col); }
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
    return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10; };
  let best = mask;
  if (!(Number.isInteger(best) && best >= 0 && best < 8)) { let low = Infinity; for (let k = 0; k < 8; k++) { apply(k); format(k); const p = penalty(); if (p < low) { low = p; best = k; } apply(k); } }
  apply(best); format(best);
  return m;
}

// 글 → 켜진 칸의 표(true = 검은 칸). 너무 길면 null.
function matrix(text, { mask } = {}) {
  const bytes = Buffer.from(String(text), 'utf8');
  let v = 1; while (v <= MAX_VERSION && capacity(v) < bytes.length) v++;
  if (v > MAX_VERSION) return null;
  return build(bytes, v, mask);
}
// 글 → SVG 그림(흰 바탕에 검은 칸, 둘레 4칸 여백). 어두운 화면에서도 흰 바탕을 지켜야 카메라가 읽는다.
function svg(text, { label = 'QR' } = {}) {
  const m = matrix(text); if (!m) return '';
  const n = m.length, q = 4, size = n + q * 2; let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) d += `M${x + q} ${y + q}h1v1h-1z`;
  const safe = String(label).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${safe}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

module.exports = { matrix, svg, capacity, MAX_VERSION };
