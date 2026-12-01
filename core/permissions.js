'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createTranslator } = require('../shared/i18n');
const list = value => Array.isArray(value) ? value : [];
const commandName = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value);
const hostname = value => typeof value === 'string' && value.length <= 253 &&
  value.split('.').every(part => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(part));

// A preflight checker, NOT a sandbox. A future runner must bind the executable,
// disable shells, constrain command-specific options, and enforce IO at use time.
function createPermissions(policy = {}, options = {}) {
  const windows = (options.platform || process.platform) === 'win32';
  const p = windows ? path.win32 : path.posix;
  const io = options.fs || fs; // Trusted synthetic filesystem only in tests.
  const t = createTranslator(options.locale);
  const fold = value => windows ? value.toLowerCase() : value;
  function normalize(value) {
    if (typeof value !== 'string' || !value || /[\x00-\x1f\x7f]/.test(value)) return null;
    if (value.split(/[\\/]/).includes('..')) return null;
    if (windows) {
      // Reject device/UNC paths, drive-relative paths, ADS and Windows aliases.
      if (!/^[a-zA-Z]:[\\/]/.test(value) || /[:*?"<>|]/.test(value.slice(2))) return null;
      if (value.slice(3).split(/[\\/]/).some(s => s && s !== '.' &&
        (/[. ]$/.test(s) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))) return null;
    } else if (!p.isAbsolute(value) || value.includes('\\')) return null;
    return p.normalize(value);
  }
  function canonical(value) {
    let current = normalize(value);
    if (!current) return null;
    const suffix = [];
    for (;;) {
      try {
        // lstat first: dangling links are denied instead of treated as new files.
        io.lstatSync(current);
        const real = normalize(io.realpathSync(current));
        return real ? p.join(real, ...suffix) : null;
      } catch (error) {
        if (error.code !== 'ENOENT') return null;
        try { if (io.lstatSync(current).isSymbolicLink()) return null; }
        catch (missing) { if (missing.code !== 'ENOENT') return null; }
        const parent = p.dirname(current);
        if (parent === current) return null;
        suffix.unshift(p.basename(current)); current = parent;
      }
    }
  }
  const within = (root, target) => {
    const relative = p.relative(fold(root), fold(target));
    return !relative || (!relative.startsWith('..' + p.sep) && relative !== '..' && !p.isAbsolute(relative));
  };
  // Missing/invalid lists grant nothing. Freeze a copy, not the caller's object.
  const folders = list(policy?.folders).filter(f => f?.write === true).map(f => {
    const lexical = normalize(f.path), real = lexical && canonical(lexical);
    try { return real && io.statSync(real).isDirectory() ? { lexical, real } : null; }
    catch { return null; }
  }).filter(Boolean);
  const commands = list(policy?.commands).filter(commandName).slice();
  const network = list(policy?.network).filter(hostname).map(h => h.toLowerCase());
  return Object.freeze({
    canWrite(value) {
      const lexical = normalize(value), real = lexical && canonical(lexical);
      return !!real && folders.some(f => {
        // Root replacement cannot silently expand permission after construction.
        const current = canonical(f.lexical);
        return current && fold(current) === fold(f.real) && within(f.lexical, lexical) && within(f.real, real);
      });
    },
    canRun(cmd, args = []) {
      return commandName(cmd) && commands.includes(cmd) && Array.isArray(args) &&
        args.every(arg => typeof arg === 'string' && !/[\x00-\x1f\x7f;&|<>`$%"'()^!]/.test(arg));
    },
    canReach(host) { return hostname(host) && network.includes(host.toLowerCase()); },
    describe() {
      return [folders.length ? folders.map(f => t('permissions.write', { path: f.lexical })).join(', ') : t('permissions.noWrite'),
        commands.length ? commands.map(command => t('permissions.run', { command })).join(', ') : t('permissions.noRun'),
        network.length ? network.map(host => t('permissions.reach', { host })).join(', ') : t('permissions.noNetwork')].join(', ');
    },
  });
}
module.exports = { createPermissions };
