'use strict';
// 폴더를 윈도 휴지통으로(영구 삭제 아님, "휴지통만"). 윈도에 기본으로 있는 VisualBasic FileIO를 PowerShell로 부른다.
// 경로는 명령줄이 아니라 환경 변수로 넘겨 따옴표·특수 문자 문제가 없게 한다. 셸 없이(shell:false).
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const fail = code => Object.assign(new Error(code), { code });
const PS = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName Microsoft.VisualBasic; " +
  "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:HANJIP_TRASH_PATH, 'OnlyErrorDialogs', 'SendToRecycleBin')";

function createTrash({ platform = process.platform, env = process.env, run = execFile, io = fs } = {}) {
  // 지울 수 있는 곳: root 안쪽 폴더만(root 자체·바깥·링크는 거절)
  return function toTrash(folder, root) {
    return new Promise((resolve, reject) => {
      const f = path.resolve(String(folder || '')), r = path.resolve(String(root || ''));
      if (!root || !f.startsWith(r + path.sep)) return reject(fail('TRASH_OUTSIDE'));
      let st; try { st = io.lstatSync(f); } catch { return resolve(false); } // 이미 없음
      if (!st.isDirectory() || st.isSymbolicLink()) return reject(fail('TRASH_ODD'));
      if (io.realpathSync(f) !== path.join(io.realpathSync(r), path.relative(r, f))) return reject(fail('TRASH_ODD'));
      if (platform !== 'win32') return reject(fail('TRASH_UNSUPPORTED'));
      const ps = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      run(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS],
        { windowsHide: true, timeout: 120000, shell: false, env: { ...env, HANJIP_TRASH_PATH: f } },
        err => (err ? reject(fail('TRASH_FAILED')) : resolve(true)));
    });
  };
}

module.exports = { createTrash };
