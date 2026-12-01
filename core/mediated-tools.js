'use strict';
const fs = require('node:fs'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createTranslator } = require('../shared/i18n');

// Model has no process. Other host processes are trusted; this is NOT an OS sandbox.
function createMediatedTools({ workRoot, permissions, locale, maxBytes = 65536, maxEntries = 500, fs: io = fs } = {}) {
  const t = createTranslator(locale);
  const error = (key, code) => Object.assign(new Error(t(key)), { code });
  const denied = () => { throw error('mediated.denied', 'MEDIATED_DENIED'); };
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1048576 ||
      !Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 1000 ||
      typeof workRoot !== 'string' || !path.isAbsolute(workRoot) || typeof permissions?.canWrite !== 'function') denied();
  const root = path.resolve(workRoot), lock = path.join(root, '.mediated-lock');
  let rootStat, lockStat, closed = false, review = false;
  const changed = new Set();
  const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
  function rootCheck() {
    if (permissions.canWrite(root) !== true || io.realpathSync(root) !== root ||
        io.lstatSync(root).isSymbolicLink() || !same(io.statSync(root), rootStat)) denied();
    if (lockStat && !closed && (permissions.canWrite(lock) !== true || io.lstatSync(lock).isSymbolicLink() ||
        !same(io.lstatSync(lock), lockStat))) denied();
  }
  function check(relative, directory = false, missing = false) {
    rootCheck();
    if (typeof relative !== 'string' || relative.length > 1024 ||
        /[\\:\x00-\x1f\x7f]/.test(relative) || path.isAbsolute(relative)) denied();
    const parts = relative === '.' && directory ? [] : relative.split('/');
    if (parts.some(p => !p || p === '.' || p === '..' || /~[0-9]+(?:\.|$)/i.test(p) || /[. ]$/.test(p) ||
        /^\.mediated-|^\.git$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) denied();
    if (!directory && !parts.length) denied();
    let target = root;
    for (let i = 0; i < parts.length; i++) {
      target = path.join(target, parts[i]);
      if (permissions.canWrite(target) !== true) denied();
      let stat;
      try { stat = io.lstatSync(target); }
      catch (e) { if (missing && i === parts.length - 1 && e.code === 'ENOENT') return target; throw e; }
      if (stat.isSymbolicLink() || io.realpathSync(target) !== target) denied();
      if (i < parts.length - 1 || directory) { if (!stat.isDirectory()) denied(); }
      else if (!stat.isFile() || stat.nlink !== 1) denied();
    }
    return target;
  }
  try {
    rootStat = io.statSync(root);
    if (!rootStat.isDirectory()) denied();
    rootCheck();
    if (permissions.canWrite(lock) !== true) denied();
    const fd = io.openSync(lock, 'wx', 0o600);
    try { lockStat = io.fstatSync(fd); } finally { io.closeSync(fd); }
  } catch (e) { throw error('mediated.locked', 'MEDIATED_LOCKED'); }
  function incident() { review = true; throw error('mediated.review', 'MEDIATED_REVIEW'); }
  function executeTool(name, args = {}) {
    if (closed || review) throw error('mediated.review', 'MEDIATED_REVIEW');
    let temp;
    try {
      if (!['read_file', 'write_file', 'list_dir'].includes(name) || !args ||
          typeof args !== 'object' || Array.isArray(args) ||
          Object.keys(args).some(k => !['path', ...(name === 'write_file' ? ['content'] : [])].includes(k))) denied();
      const target = check(args.path, name === 'list_dir', name === 'write_file');
      if (name === 'list_dir') {
        const dir = io.opendirSync(target), entries = []; let seen = 0, omitted = 0;
        try {
          let entry;
          while ((entry = dir.readSync())) {
            if (entry.name.startsWith('.mediated-') || entry.name === '.git') continue;
            if (++seen > maxEntries) throw error('mediated.limit', 'MEDIATED_LIMIT');
            try { check(args.path === '.' ? entry.name : args.path + '/' + entry.name, entry.isDirectory()); }
            catch (e) { rootCheck(); if (e.code !== 'MEDIATED_DENIED') throw e; omitted++; continue; }
            entries.push({ name: entry.name, type: entry.isDirectory() ? 'directory' : 'file' });
          }
          check(args.path, true);
        } finally { dir.closeSync(); }
        return { entries: entries.sort((a, b) => a.name.localeCompare(b.name)), omitted };
      }
      if (name === 'read_file') {
        const fd = io.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
        try {
          const stat = io.fstatSync(fd);
          if (!stat.isFile() || stat.nlink !== 1 || !same(stat, io.statSync(check(args.path)))) denied();
          const bytes = Buffer.alloc(maxBytes + 1); let size = 0, n;
          while (size < bytes.length && (n = io.readSync(fd, bytes, size, bytes.length - size, null))) size += n;
          if (size > maxBytes) throw error('mediated.limit', 'MEDIATED_LIMIT');
          check(args.path);
          return { content: new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)) };
        } finally { io.closeSync(fd); }
      }
      if (typeof args.content !== 'string' || Buffer.byteLength(args.content) > maxBytes)
        throw error('mediated.limit', 'MEDIATED_LIMIT');
      temp = path.join(path.dirname(target), '.mediated-' + randomUUID());
      if (permissions.canWrite(temp) !== true) denied();
      let mode = 0o600;
      try { mode = io.statSync(target).mode & 0o777; } catch (e) { if (e.code !== 'ENOENT') throw e; }
      const fd = io.openSync(temp, 'wx', 0o600);
      try { io.writeFileSync(fd, args.content, 'utf8'); io.fchmodSync(fd, mode); io.fsyncSync(fd); } finally { io.closeSync(fd); }
      // Same-directory temporary file, then recheck BOTH paths immediately before rename.
      check(args.path, false, true);
      if (permissions.canWrite(temp) !== true || io.realpathSync(temp) !== temp) incident();
      io.renameSync(temp, target); temp = undefined;
      try { check(args.path); } catch { incident(); }
      changed.add(args.path);
      return { writtenBytes: Buffer.byteLength(args.content) };
    } catch (e) {
      try { rootCheck(); } catch { incident(); }
      if (e.code?.startsWith('MEDIATED_')) throw e;
      throw error('mediated.denied', 'MEDIATED_DENIED');
    } finally {
      // Never follow a replaced parent during cleanup. Unknown residue is left for review.
      if (temp) try { rootCheck(); if (permissions.canWrite(temp) === true && io.realpathSync(temp) === temp) io.unlinkSync(temp); } catch {}
    }
  }
  function evidence() {
      const changedFiles = [];
      for (const file of changed) try { check(file); changedFiles.push(file); } catch { review = true; }
      try { rootCheck(); } catch { review = true; }
      return { changedFiles, commands: [], status: review ? 'review' : 'completed',
        warning: review ? t('mediated.review') : '', scope: t('mediated.scope'), outsideObserved: false };
  }
  return Object.freeze({ executeTool, evidence,
    report() {
      const record = evidence();
      return { status: record.status, evidence: record, markdown: [record.warning, record.scope,
        t('mediated.changed', { count: record.changedFiles.length })].filter(Boolean).join('\n\n') };
    },
    close() {
      if (closed) return;
      closed = true;
      try { rootCheck(); if (permissions.canWrite(lock) !== true || !same(io.lstatSync(lock), lockStat)) denied(); io.unlinkSync(lock); }
      catch { review = true; }
    },
  });
}
module.exports = { createMediatedTools };
