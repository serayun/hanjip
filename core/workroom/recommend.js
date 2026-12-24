'use strict';
// 진단(diagnose.js) → 추천 하나. 순수 함수라 시험하기 쉽다.
// 모드: comfy(편안하게, 내 컴퓨터 우선) · balanced(균형) · focus(집중 작업). 대화하는 식구 수와 동시에 도는 작업 수는 따로.
const NEED_GB = 20; // 바탕 이미지 + 기본 도구 + 여유

function slotsFor(ramGB, mode) {
  const per = mode === 'focus' ? 4 : mode === 'balanced' ? 6 : 8; // 작업 하나당 잡아 두는 RAM(GB)
  const keep = mode === 'focus' ? 4 : 6; // 사람 몫으로 남기는 RAM
  return Math.max(1, Math.min(6, Math.floor((ramGB - keep) / per)));
}

function recommend(pc, { mode, installRoot } = {}) {
  const warn = [], block = [];
  if (pc.platform !== 'win32') block.push('platform');
  if (pc.wsl?.state === 'needs-install') block.push('wsl-install');
  else if (pc.wsl?.state === 'needs-update') block.push('wsl-update');
  if (pc.wsl?.distros?.some(d => d.name === 'Hanjip-Room')) warn.push('exists');
  // 설치는 데이터 폴더가 있는 드라이브에 한다(교차 검토) — 그 드라이브를 보여 준다. 모르면 가장 여유 있는 곳.
  const norm = r => String(r || '').toLowerCase().replace(/[\\/]+$/, '');
  const disk = (installRoot && (pc.disks || []).find(d => norm(d.root) === norm(installRoot))) || [...(pc.disks || [])].sort((a, b) => b.freeGB - a.freeGB)[0] || null;
  if (!disk || disk.freeGB < NEED_GB) block.push('disk');
  else if (disk.freeGB < NEED_GB * 3) warn.push('disk-low');
  const ram = Number(pc.ramGB) || 0;
  if (ram < 8) block.push('ram');
  const gpu = (pc.gpus || [])[0] || null;
  const pick = mode || (pc.battery ? 'comfy' : ram >= 32 ? 'balanced' : 'comfy');
  if (pc.battery) warn.push('battery');
  return {
    mode: pick, slots: ram ? slotsFor(ram, pick) : 1, gpu: gpu ? { name: gpu.name, vramGB: Math.round(gpu.vramMB / 1024) } : null,
    disk: disk ? { root: disk.root, freeGB: disk.freeGB } : null, needGB: NEED_GB, warn, block, ok: block.length === 0 || (block.length === 1 && block[0] === 'wsl-install'),
  };
}

// 실행 중 조절(세라): 여유 RAM·디스크가 모자라면 새 작업은 대기
function canStart({ freeRamGB, freeDiskGB, running, slots }) {
  if (running >= slots) return { ok: false, why: 'slots' };
  if (Number(freeRamGB) < 2) return { ok: false, why: 'ram' };
  if (Number(freeDiskGB) < 5) return { ok: false, why: 'disk' };
  return { ok: true };
}

module.exports = { recommend, slotsFor, canStart, NEED_GB };
