'use strict';
// 시험용 링크 도우미(#102, 교차 검토): 윈도 일반 계정은 심볼릭 링크 권한이 없어 EPERM.
// - 폴더 링크는 윈도에서 관리자 없이 되는 junction으로 만든다(경로 탈출 시험은 그대로 유효).
// - 파일 링크는 윈도에서 권한이 없으면 그 시험만 "건너뜀(권한 없음)"으로 표시한다.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const win = process.platform === 'win32';

function linkDir(target, at) { fs.symlinkSync(path.resolve(target), at, win ? 'junction' : 'dir'); }

function canFileLink() {
  if (!win) return true;
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-lnk-'));
  try { fs.writeFileSync(path.join(d, 'a'), 'a'); fs.symlinkSync(path.join(d, 'a'), path.join(d, 'b'), 'file'); return true; }
  catch (e) { if (e.code === 'EPERM') return false; throw e; }
  finally { fs.rmSync(d, { recursive: true, force: true }); }
}
const fileLinkSkip = canFileLink() ? false : '윈도 권한 없음: 파일 심볼릭 링크 시험 건너뜀';

module.exports = { linkDir, fileLinkSkip };
