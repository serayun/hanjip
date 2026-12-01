'use strict';
// 시험 뒤 임시 폴더 지우기: 윈도우는 방금 끈 프로그램이 폴더를 잠깐 잡고 있어 EBUSY가 남(rmSync maxRetries는 폴더 EBUSY엔 안 먹음)
const fs = require('node:fs');
module.exports = async function rmRetry(dir, tries = 40) {
  for (let i = 0; ; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; }
    catch (e) { if (i >= tries || !['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(e.code)) throw e; await new Promise(r => setTimeout(r, 250)); }
  }
};
