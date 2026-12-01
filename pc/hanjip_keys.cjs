'use strict';
// 한집 API 키 도구 (방장 PC 더블클릭용). 사용: node hanjip_keys.cjs set | remove | status
// - 키는 PowerShell이 화면에 안 보이게 받아서 DPAPI로 바로 저장한다. Node·화면·기록에는 지나가지 않는다.
// - 저장 위치: <세라톡>\.local\keys\<공급자>.dpapi (이 PC·이 Windows 계정에서만 풀림, Git 제외).
const path = require('node:path');
const readline = require('node:readline/promises');
const { spawnSync } = require('node:child_process');
const { loadProviders } = require('../core/providers/registry');
const { createKeyStore } = require('../core/keys');
const { createTranslator } = require('../shared/i18n');

const ROOT = path.resolve(__dirname, '..');
const LOCAL = process.env.SERATALK_LOCAL || path.join(ROOT, '.local');

async function main(argv = process.argv.slice(2), { out = console.log, ask, spawn = spawnSync, store, providers, locale = 'ko' } = {}) {
  const t = createTranslator(locale);
  providers = providers || loadProviders();
  store = store || createKeyStore({ dir: path.join(LOCAL, 'keys') });
  const command = argv[0];
  if (command === 'status') {
    for (const p of providers) out(t(store.has(p.name) ? 'keys.have' : 'keys.none', { label: p.label }));
    return 0;
  }
  if (command !== 'set' && command !== 'remove') { out(t('keys.usage')); return 2; }
  providers.forEach((p, i) => out(`${i + 1}. ${p.label}${store.has(p.name) ? ' ✓' : ''}`));
  const close = [];
  if (!ask) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    close.push(() => rl.close()); ask = q => rl.question(q);
  }
  try {
    const pick = providers[Number(String(await ask(t('keys.pick'))).trim()) - 1];
    if (!pick) { out(t('keys.cancelled')); return 1; }
    if (command === 'remove') {
      if (String(await ask(t('keys.confirmRemove', { label: pick.label }))).trim().toLowerCase() !== 'y') { out(t('keys.cancelled')); return 1; }
      let removed;
      try { removed = store.remove(pick.name); } catch { out(t('keys.removeFailed', { label: pick.label })); return 1; }
      out(t(removed ? 'keys.removed' : 'keys.none', { label: pick.label }));
      return 0;
    }
    close.splice(0).forEach(fn => fn()); // free the console for PowerShell's hidden prompt
    const [exe, args] = store.setCommand(pick.name, t('keys.prompt', { label: pick.label }));
    const result = spawn(exe, args, { stdio: 'inherit', windowsHide: false });
    if (result.status !== 0 || !store.has(pick.name)) { out(t('keys.failed')); return 1; }
    out(t('keys.saved', { label: pick.label }));
    return 0;
  } finally { close.forEach(fn => fn()); }
}

if (require.main === module) main().then(code => { process.exitCode = code; }, () => { process.exitCode = 1; });
module.exports = { main };
