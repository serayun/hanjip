'use strict';
const fs = require('node:fs');
const path = require('node:path');
const MAX_AVATAR = 2 * 1024 * 1024;

function imageType(b, ext) {
  if (ext === 'png' && b.length >= 45 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
      b.readUInt32BE(8) === 13 && b.toString('ascii', 12, 16) === 'IHDR' &&
      b.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))) return 'image/png';
  if (ext === 'jpg' && b.length >= 4 && b[0] === 255 && b[1] === 216 && b[2] === 255 &&
      b[b.length - 2] === 255 && b[b.length - 1] === 217) return 'image/jpeg';
  if (ext === 'webp' && b.length >= 20 && b.toString('ascii', 0, 4) === 'RIFF' &&
      b.readUInt32LE(4) === b.length - 8 && b.toString('ascii', 8, 12) === 'WEBP' &&
      ['VP8 ', 'VP8L', 'VP8X'].includes(b.toString('ascii', 12, 16))) return 'image/webp';
  return null;
}

// Flat, member-owned filenames only. No decoding, directories, URLs or filesystem writes.
function validAvatarPath(id, value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return false;
  if (value === '') return true; // Restore the existing <id> extension lookup.
  if (value.length > 120 || !/^[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(value)) return false;
  const stem = value.slice(0, value.lastIndexOf('.'));
  return stem === id || stem.startsWith(id + '-');
}

function readAvatar(dir, id, members, selected = '') {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !members.some(m => m.id === id)) return null;
  if (!validAvatarPath(id, selected)) return null;
  try {
    if (!fs.lstatSync(dir).isDirectory() || fs.lstatSync(dir).isSymbolicLink()) return null;
    const root = fs.realpathSync(dir);
    for (const filename of selected ? [selected] : ['png', 'jpg', 'webp'].map(ext => `${id}.${ext}`)) {
      const ext = filename.split('.').pop();
      let fd;
      try {
        const file = path.join(root, filename);
        const st = fs.lstatSync(file);
        if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > MAX_AVATAR) continue;
        if (fs.realpathSync(file) !== file) continue;
        fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
        const opened = fs.fstatSync(fd);
        if (!opened.isFile() || opened.nlink !== 1 || opened.size > MAX_AVATAR || opened.ino !== st.ino) continue;
        // Bounded read also protects against a file growing after stat().
        const buffer = Buffer.alloc(MAX_AVATAR + 1);
        let size = 0, count;
        while (size < buffer.length && (count = fs.readSync(fd, buffer, size, buffer.length - size, null))) size += count;
        if (size > MAX_AVATAR) continue;
        const data = buffer.subarray(0, size), type = imageType(data, ext);
        if (type) return { data, type };
      } catch { /* Missing, inaccessible or malformed images use the UI fallback. */ }
      finally { if (fd !== undefined) fs.closeSync(fd); }
    }
  } catch { /* No avatar directory yet. */ }
  return null;
}
module.exports = { readAvatar, MAX_AVATAR, validAvatarPath, imageType };
