'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createTranslator } = require('../shared/i18n');
const transitions = { waiting: ['running', 'cancelled'], running: ['paused', 'cancelled', 'completed', 'review'], paused: ['running', 'cancelled'], review: ['completed', 'cancelled'], cancelled: [], completed: [] };
// 일이 끝난 까닭: done 끝남 · evidence 증거 확인 필요(말한 것과 증거가 안 맞거나 올리기 전 확인) · result 멤버가 실패·일부라고 적음 ·
// incident 프로그램 쪽 사고(로그인·빈 답·끊김) · failed 오류로 멈춤 · timeout 시간 제한
const ENDS = new Set(['done', 'evidence', 'result', 'incident', 'failed', 'timeout']);
function createQueue(dataDir, getMembers, { now = Date.now, locale = 'en', onChange = () => {}, isReviewer = () => false, warn = console.warn } = {}) {
  const t = createTranslator(locale), file = path.join(dataDir, 'queue.json');
  const fail = (key, code = 'BAD_INPUT') => { throw Object.assign(new Error(t(key)), { code }); };
  fs.mkdirSync(dataDir, { recursive: true });
  let rows = [], recovered = false, readOnly = false, raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    // Only an absent file is an empty queue. Never overwrite unreadable storage.
    if (error.code !== 'ENOENT') {
      readOnly = true;
      try { warn(t('queue.readOnly')); } catch { /* Warning sinks are optional. */ }
    }
  }
  if (raw !== undefined) {
    try { rows = JSON.parse(raw); if (!Array.isArray(rows) || rows.some(r => !r || !Object.hasOwn(transitions, r.status) || !Number.isSafeInteger(r.id) || r.id < 1)) throw Error(); }
    catch {
      // Preserve the exact bytes first; EXCL never replaces an older backup.
      try { fs.copyFileSync(file, file + '.broken-' + now() + '-' + randomUUID(), fs.constants.COPYFILE_EXCL); fs.unlinkSync(file); }
      catch { fail('queue.storage'); }
      rows = []; recovered = true;
      try { warn(t('queue.recovered')); } catch { /* Warning sinks cannot prevent recovery. */ }
    }
  }
  function actor(member) {
    const m = getMembers().find(m => m.id === member?.id && !m.disabled);
    if (!m || !['owner', 'bot'].includes(m.role)) fail('queue.denied', 'FORBIDDEN');
    return m;
  }
  function clean(value, max = 200) {
    if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) fail('queue.input');
    return value.trim();
  }
  function save(next) {
    if (readOnly) fail('queue.readOnly', 'QUEUE_READ_ONLY');
    try { fs.writeFileSync(file + '.tmp', JSON.stringify(next, null, 1)); fs.renameSync(file + '.tmp', file); }
    catch { fail('queue.storage'); }
    rows = next;
    try { onChange(); } catch { /* Saved state remains authoritative. */ }
  }
  return {
    recovered, get readOnly() { return readOnly; },
    list(member) { actor(member); return rows.map(r => ({ ...r })); },
    add(member, args = {}) {
      actor(member); if (readOnly) fail('queue.readOnly', 'QUEUE_READ_ONLY');
      const m = actor(member), assignee = getMembers().find(x => x.name === args.assignee && !x.disabled && ['owner', 'bot'].includes(x.role));
      if (!assignee) fail('queue.input');
      if (m.role !== 'owner' && m.id !== assignee.id) fail('queue.denied', 'FORBIDDEN');
      const stamp = new Date(now()).toISOString();
      const row = { id: Math.max(0, ...rows.map(r => r.id)) + 1, title: clean(args.title), assignee: assignee.name,
        assigneeId: assignee.id, folder: clean(args.folder), report: '', status: 'waiting', created: stamp, updated: stamp };
      save([...rows, row]); return { ...row };
    },
    update(member, args = {}) {
      actor(member); if (readOnly) fail('queue.readOnly', 'QUEUE_READ_ONLY');
      const m = actor(member), row = rows.find(r => r.id === args.id);
      if (!row) fail('queue.missing');
      if (row.status === 'review') {
        if (m.role !== 'owner' && isReviewer(m, { ...row }) !== true) fail('queue.reviewDenied', 'FORBIDDEN');
      } else if (m.role !== 'owner' && m.id !== row.assigneeId) fail('queue.denied', 'FORBIDDEN');
      if (args.expected_updated !== row.updated) fail('queue.stale');
      if (!transitions[row.status].includes(args.status)) fail('queue.transition');
      const report = args.report === undefined ? row.report : clean(args.report, 1000);
      if (['completed', 'review'].includes(args.status) && !report) fail('queue.reportRequired');
      // Folder/report are metadata only: never read files or execute a worker.
      // 끝난 까닭(12-12): 화면이 '멈춤'과 '증거 확인'을 글자 추측이 아니라 같은 값으로 가르게. 아는 값만 받는다.
      const end = ENDS.has(args.end) ? { end: args.end } : {};
      const next = { ...row, report, status: args.status, ...end, updated: new Date(Math.max(now(), Date.parse(row.updated) + 1)).toISOString() };
      save(rows.map(r => r.id === row.id ? next : r)); return { ...next };
    },
  };
}
module.exports = { createQueue, transitions, ENDS };
