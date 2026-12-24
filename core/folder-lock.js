'use strict';
// 폴더 하나에 손대는 일(작업실 합치기·되돌리기·작업 되돌리기)을 줄 세운다(2.0 카운슬 12-19 세라 P1):
// 두 창·폰에서 같은 프로젝트에 합치기와 되돌리기를 거의 동시에 누르면 저장점이 엇갈려 되돌리기 기록이 틀어질 수 있었다.
// 같은 폴더는 하나씩, 다른 폴더는 따로. 멤버가 그 폴더에서 일하는 중이면 기다리지 않고 바로 거절(busy).
const path = require('node:path');

function createFolderLock({ platform = process.platform, busy = () => false } = {}) {
  const tails = new Map();
  const keyOf = f => { const k = path.resolve(String(f)); return platform === 'win32' ? k.toLowerCase() : k; };
  const fail = () => Object.assign(new Error('WORKROOM_FOLDER_BUSY'), { code: 'WORKROOM_FOLDER_BUSY' });
  // fn은 이 폴더 차례가 오면 돈다. 차례를 기다리는 동안 멤버 일이 시작됐으면 그때도 거절.
  async function run(folder, fn) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) return fn();
    const k = keyOf(folder);
    let isBusy = false; try { isBusy = busy(folder) === true; } catch { isBusy = true; }
    if (isBusy) throw fail();
    const prev = tails.get(k) || Promise.resolve();
    let release; const mine = new Promise(r => { release = r; });
    const tail = prev.then(() => mine);
    tails.set(k, tail);
    await prev;
    try {
      let b = false; try { b = busy(folder) === true; } catch { b = true; }
      if (b) throw fail();
      return await fn();
    } finally { release(); if (tails.get(k) === tail) tails.delete(k); }
  }
  return { run, held: () => tails.size };
}

module.exports = { createFolderLock };
