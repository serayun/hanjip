'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { NAME } = require('./providers/registry');

// C1: API keys are Windows DPAPI blobs (this PC + this Windows user only) at <dir>/<provider>.dpapi.
// Writing happens in PowerShell (Read-Host -AsSecureString) so the key never passes through Node or a screen.
// Reading decrypts right before a request; callers must not log, store or display the value.
const fail = code => Object.assign(new Error(code), { code });
const powershell = env => path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function createKeyStore({ dir, platform = process.platform, env = process.env, run = execFileSync, io = fs } = {}) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw fail('KEY_CONFIG');
  const file = name => {
    if (typeof name !== 'string' || !NAME.test(name)) throw fail('KEY_NAME');
    return path.join(dir, name + '.dpapi');
  };
  const quoted = value => "'" + value.replace(/'/g, "''") + "'"; // path is built from a validated name only
  return Object.freeze({
    file,
    has(name) { try { return io.statSync(file(name)).isFile(); } catch (error) { if (error.code === 'KEY_NAME') throw error; return false; } },
    read(name) {
      const target = file(name);
      if (platform !== 'win32') throw fail('KEY_PLATFORM');
      if (!this.has(name)) throw fail('KEY_MISSING');
      let out;
      try {
        out = run(powershell(env), ['-NoProfile', '-NonInteractive', '-Command',
          `$s = (Get-Content -Raw -LiteralPath ${quoted(target)}).Trim() | ConvertTo-SecureString; ` +
          '[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))'],
        { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 });
      } catch { throw fail('KEY_DECRYPT'); } // no PowerShell text is passed on
      const key = String(out).trim();
      if (key.length < 16 || key.length > 256 || /[\s]/.test(key)) throw fail('KEY_BAD');
      return key;
    },
    // For chat-loop's readKey option: decrypt lazily on every request.
    reader(name) { file(name); return () => this.read(name); },
    // PowerShell command that asks for the key on screen (hidden) and writes the DPAPI blob. Used by the .bat tool.
    setCommand(name, prompt) {
      const target = file(name);
      return [powershell(env), ['-NoProfile', '-Command',
        `$s = Read-Host ${quoted(String(prompt).replace(/[\r\n]/g, ' '))} -AsSecureString; ` +
        'if ($s.Length -lt 16) { exit 3 }; ' +
        `New-Item -ItemType Directory -Force -Path ${quoted(dir)} | Out-Null; ` +
        `ConvertFrom-SecureString $s | Set-Content -LiteralPath ${quoted(target)} -Encoding ASCII`]];
    },
    // 한집 설정 화면에서 넣는 키: 값은 표준 입력으로만 PowerShell에 넘기고(명령줄·기록에 안 남음) DPAPI로 바로 저장.
    setValue(name, value) {
      const target = file(name);
      if (platform !== 'win32') throw fail('KEY_PLATFORM');
      const v = String(value || '').trim();
      if (v.length < 16 || v.length > 256 || /\s/.test(v)) throw fail('KEY_BAD');
      try {
        io.mkdirSync(dir, { recursive: true });
        run(powershell(env), ['-NoProfile', '-NonInteractive', '-Command',
          '$v = [Console]::In.ReadToEnd().Trim(); $s = ConvertTo-SecureString $v -AsPlainText -Force; ' +
          `ConvertFrom-SecureString $s | Set-Content -LiteralPath ${quoted(target)} -Encoding ASCII`],
        { input: v, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'], timeout: 15000 });
      } catch { throw fail('KEY_SAVE'); }
      if (!this.has(name)) throw fail('KEY_SAVE');
      return true;
    },
    // true = deleted, false = there was no key. Any other failure (locked, no permission) throws KEY_REMOVE.
    remove(name) {
      const target = file(name);
      try { io.unlinkSync(target); return true; }
      catch (error) { if (error.code === 'ENOENT') return false; throw fail('KEY_REMOVE'); }
    },
  });
}

module.exports = { createKeyStore };
