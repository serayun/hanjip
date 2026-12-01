'use strict';
// ✍ 피드백 보드(10:20·10:28): 검수 영상의 원하는 장면에 그림과 글을 남겨 한 번에 저장.
// 영상은 <작업 루트>/_review 아래 mp4만. 저장은 <영상>.feedback/ 폴더에 feedback.json·feedback.md·note-NN-초.png.
// 구조는 바깥 게시물(영상 피드백 보드)에서 배웠고, 코드는 새로 썼다.
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');

const MAX_NOTES = 60, MAX_TEXT = 2000, MAX_PNG = 4 * 1024 * 1024, MAX_DEPTH = 5, MAX_VIDEOS = 500;
const MAX_JSON = 2 * 1024 * 1024, TICKET_MS = 15 * 60 * 1000;
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IMG_RE = /^note-\d{2}-\d{5}\.png$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const fail = code => Object.assign(new Error(code), { code });

const stamp = t => { const w = Math.floor(t); return `${String(Math.floor(w / 60)).padStart(2, '0')}:${String(w % 60).padStart(2, '0')}.${Math.round((t - w) * 10) % 10}`; };

function createFeedback({ workRoot, io = fs, now = () => new Date() } = {}) {
  const root = () => {
    if (!workRoot) return null;
    const r = path.join(path.resolve(workRoot), '_review');
    try { return io.statSync(r).isDirectory() ? r : null; } catch { return null; }
  };
  const need = () => { const r = root(); if (!r) throw fail('FEEDBACK_NO_ROOT'); return r; };

  // 상대 경로 → 실제 경로(밖으로 못 나감, mp4만)
  function videoPath(rel) {
    const r = need();
    const s = String(rel || '');
    if (!/\.mp4$/i.test(s) || s.length > 400) throw fail('FEEDBACK_BAD_VIDEO');
    const parts = s.split(/[\\/]/);
    if (parts.some(x => !x || x === '.' || x === '..' || /[<>:"|?*\x00-\x1f]/.test(x) || /[. ]$/.test(x) || RESERVED.test(x))) throw fail('FEEDBACK_BAD_VIDEO');
    const full = path.join(r, ...parts);
    let real; try { real = io.realpathSync(full); } catch { throw fail('FEEDBACK_BAD_VIDEO'); }
    const base = io.realpathSync(r);
    if (!real.startsWith(base + path.sep)) throw fail('FEEDBACK_BAD_VIDEO');
    let st; try { st = io.statSync(real); } catch { throw fail('FEEDBACK_BAD_VIDEO'); }
    if (!st.isFile()) throw fail('FEEDBACK_BAD_VIDEO');
    return real;
  }
  const folderFor = v => v + '.feedback';
  // 피드백 폴더도 영상과 같은 경계(교차 검토): 링크가 아니고, 실제 경로가 _review 안. 없으면 null
  function folderReal(v, fix = true) {
    if (fix) recover(v);
    const f = folderFor(v);
    let st; try { st = io.lstatSync(f); } catch { return null; }
    if (st.isSymbolicLink() || !st.isDirectory()) throw fail('FEEDBACK_BAD_FOLDER');
    const base = io.realpathSync(need());
    if (!io.realpathSync(f).startsWith(base + path.sep)) throw fail('FEEDBACK_BAD_FOLDER');
    return f;
  }
  // 바꿔 끼우던 중에 끊겼으면 되살리기(교차 검토): 현재본이 없고 .old-가 있으면 가장 최근 것을 되돌리고, 남은 .new-·.old-는 치움
  function recover(v) {
    const f = folderFor(v), dir = path.dirname(f), base = path.basename(f);
    let names = []; try { names = io.readdirSync(dir); } catch { return; }
    const olds = names.filter(n => n.startsWith(base + '.old-')).sort(), news = names.filter(n => n.startsWith(base + '.new-'));
    let cur = true; try { io.lstatSync(f); } catch { cur = false; }
    if (!cur && olds.length) { try { io.renameSync(path.join(dir, olds.pop()), f); } catch { /* 다음에 */ } }
    for (const n of [...olds, ...news]) {
      const p = path.join(dir, n);
      try { const st = io.lstatSync(p); if (st.isDirectory() && !st.isSymbolicLink()) io.rmSync(p, { recursive: true, force: true }); } catch { /* 다음에 */ }
    }
  }
  // 폴더 안 파일: 링크가 아니고 일반 파일, 크기 상한
  function readInside(dir, name, max) {
    const f = path.join(dir, name);
    let st; try { st = io.lstatSync(f); } catch { return null; }
    if (st.isSymbolicLink() || !st.isFile() || st.size > max) throw fail('FEEDBACK_BAD_FILE');
    return io.readFileSync(f);
  }

  function list() {
    const r = root(); if (!r) return { ready: false, videos: [] };
    const out = [];
    const walk = (dir, depth) => {
      if (out.length >= MAX_VIDEOS) return;
      let names = []; try { names = io.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const d of names) {
        if (out.length >= MAX_VIDEOS) return;
        if (d.name.startsWith('.')) continue;
        const full = path.join(dir, d.name);
        if (d.isDirectory()) { if (depth < MAX_DEPTH && !d.name.endsWith('.feedback')) walk(full, depth + 1); continue; }
        if (!d.isFile() || !/\.mp4$/i.test(d.name)) continue;
        let st; try { st = io.statSync(full); } catch { continue; }
        let done = false; try { done = io.statSync(path.join(folderFor(full), 'feedback.json')).isFile(); } catch { done = false; }
        out.push({ v: path.relative(r, full).split(path.sep).join('/'), at: st.mtimeMs, size: st.size, done });
      }
    };
    walk(r, 0);
    out.sort((a, b) => b.at - a.at);
    return { ready: true, videos: out };
  }

  function load(rel) {
    const dir = folderReal(videoPath(rel)); if (!dir) return { notes: [] };
    const raw = readInside(dir, 'feedback.json', MAX_JSON); if (!raw) return { notes: [] };
    try { const d = JSON.parse(raw.toString('utf8')); return d && typeof d === 'object' && Array.isArray(d.notes) ? { ...d, rev: Number.isSafeInteger(d.rev) ? d.rev : 1 } : { notes: [] }; } catch { return { notes: [] }; }
  }

  // 영상은 통째로 읽지 않고 잠깐 쓰는 표로 흘려 보낸다(교차 검토): 표 → { file, size }
  const tickets = new Map();
  function ticket(rel) {
    const file = videoPath(rel), t = crypto.randomBytes(24).toString('hex');
    const at = Date.now();
    for (const [k, x] of tickets) if (at - x.at > TICKET_MS) tickets.delete(k);
    if (tickets.size > 50) tickets.delete(tickets.keys().next().value);
    tickets.set(t, { file, at });
    return t;
  }
  function stream(t) {
    const x = tickets.get(String(t || ''));
    if (!x || Date.now() - x.at > TICKET_MS) return null;
    try { const st = io.statSync(x.file); return st.isFile() ? { file: x.file, size: st.size } : null; } catch { return null; }
  }

  // rev: 화면이 읽은 판 번호. 지금 판과 다르면 그림을 주지 않음(읽는 사이 다른 창이 저장, 교차 검토)
  function image(rel, name, rev) {
    if (!IMG_RE.test(String(name || ''))) throw fail('FEEDBACK_BAD_IMAGE');
    if (!Number.isSafeInteger(rev) || rev !== (Number(load(rel).rev) || 0)) throw fail('FEEDBACK_CONFLICT');
    const dir = folderReal(videoPath(rel)); const b = dir && readInside(dir, name, MAX_PNG);
    if (!b) throw fail('FEEDBACK_BAD_IMAGE');
    return b;
  }

  function build(rel, v, notes, summary, made, rev, noKeep = false) {
    if (!Array.isArray(notes) || notes.length > MAX_NOTES) throw fail('FEEDBACK_BAD_NOTES');
    if (typeof summary !== 'string' || summary.length > MAX_TEXT) throw fail('FEEDBACK_BAD_NOTES');
    const folder = folderFor(v);
    const cur = folderReal(v);
    const existing = new Map();
    if (cur) for (const n of io.readdirSync(cur)) if (IMG_RE.test(n)) { const b = readInside(cur, n, MAX_PNG); if (b) existing.set(n, b); }
    const clean = notes.map(n => {
      if (!n || typeof n !== 'object') throw fail('FEEDBACK_BAD_NOTES');
      const t = n.t, text = n.text === undefined ? '' : n.text;
      if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t >= 86400 || typeof text !== 'string' || text.length > MAX_TEXT) throw fail('FEEDBACK_BAD_NOTES');
      let raw = null;
      if (n.keep) {
        if (noKeep) throw fail('FEEDBACK_BAD_IMAGE');   // 사본은 화면이 가진 그림 데이터로만(교차 검토: 최신 폴더의 같은 이름을 읽지 않음)
        if (typeof n.keep !== 'string' || !IMG_RE.test(n.keep) || !existing.has(n.keep)) throw fail('FEEDBACK_BAD_IMAGE');
        raw = existing.get(n.keep);
      } else if (n.png) {
        const m = typeof n.png === 'string' && /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(n.png);
        if (!m) throw fail('FEEDBACK_BAD_IMAGE');
        raw = Buffer.from(m[1], 'base64');
        if (raw.length > MAX_PNG || !raw.subarray(0, 8).equals(PNG_HEAD)) throw fail('FEEDBACK_BAD_IMAGE');
      }
      return { t, text: text.trim(), raw, drawn: n.drawn === true, from: notes.indexOf(n) };
    }).sort((a, b) => a.t - b.t || a.from - b.from);
    // 새 묶음을 옆 폴더에 다 만든 뒤에만 바꿔 끼운다(교차 검토: 중간에 실패해도 예전 피드백이 그대로)
    const stamp_ = Date.now() + '-' + process.pid;
    const next = `${folder}.new-${stamp_}`;
    io.mkdirSync(next); made(next);
    const put = (name, data) => io.writeFileSync(path.join(next, name), data);
    const when = now();
    const items = [];
    const lines = [`# 피드백 · ${path.basename(v)}`, '', `영상: \`${String(rel)}\``, `저장: ${when.toLocaleString('sv-SE').slice(0, 16)}`, ''];
    if (summary.trim()) lines.push('## 전체 의견', summary.trim(), '');
    lines.push('## 장면별', '');
    clean.forEach((n, i) => {
      let img = '';
      if (n.raw) { img = `note-${String(i + 1).padStart(2, '0')}-${String(Math.floor(n.t * 10)).padStart(5, '0')}.png`; put(img, n.raw); }
      items.push({ n: i + 1, t: Math.round(n.t * 100) / 100, time: stamp(n.t), text: n.text, image: img, drawn: n.drawn, from: n.from });
      lines.push(`${i + 1}. **${stamp(n.t)}** — ${n.text || '(글 없음)'}${img ? ` · 그림 \`${img}\`${n.drawn ? ' (표시 있음)' : ''}` : ''}`);
    });
    const data = { video: String(rel), saved: when.toISOString(), rev, summary: summary.trim(), notes: items };
    put('feedback.json', JSON.stringify({ ...data, notes: items.map(({ from, ...x }) => x) }, null, 2));
    put('feedback.md', lines.join('\n') + '\n');
    return items;
  }

  // base: 화면이 읽었던 저장본 번호(rev, 처음이면 0). 그사이 다른 창이 저장했으면 덮어쓰지 않음(교차 검토)
  function save(rel, notes, summary = '', base) {
    const v = videoPath(rel), folder = folderFor(v);
    const cur = load(rel), now_ = Number.isSafeInteger(cur.rev) ? cur.rev : 0;
    if (!Number.isSafeInteger(base) || base < 0) throw fail('FEEDBACK_NO_REV');   // 화면이 읽은 판 번호 없이는 저장 안 함(교차 검토)
    if (base !== now_) throw fail('FEEDBACK_CONFLICT');
    let made = '';
    try {
      const r = build(rel, v, notes, summary, d => { made = d; }, now_ + 1);
      const old = `${folder}.old-${Date.now()}-${process.pid}`;
      const had = !!folderReal(v, false);
      if (had) io.renameSync(folder, old);
      try { io.renameSync(made, folder); made = ''; }
      catch (e) { if (had) io.renameSync(old, folder); throw e; }
      if (had) { try { io.rmSync(old, { recursive: true, force: true }); } catch { /* 다음에 */ } }
      return { saved: r.length, notes: r, rev: now_ + 1 };
    } finally { if (made) { try { io.rmSync(made, { recursive: true, force: true }); } catch { /* 남은 임시 폴더 */ } } }
  }

  // 겹친 저장(교차 검토): 화면 초안을 현재본 옆 사본 폴더에 그대로 남김(현재본은 안 건드림)
  function saveCopy(rel, notes, summary = '') {
    const v = videoPath(rel), folder = folderFor(v), cur = load(rel);
    let made = '';
    try {
      const r = build(rel, v, notes, summary, d => { made = d; }, Number(cur.rev) || 0, true);
      const name = `${path.basename(folder)}.copy-${now().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
      io.renameSync(made, path.join(path.dirname(folder), name)); made = '';
      return { saved: r.length, copy: name };
    } finally { if (made) { try { io.rmSync(made, { recursive: true, force: true }); } catch { /* 남은 임시 폴더 */ } } }
  }

  return { root, list, load, ticket, stream, image, save, saveCopy, videoPath };
}

module.exports = { createFeedback, stamp, MAX_NOTES };
