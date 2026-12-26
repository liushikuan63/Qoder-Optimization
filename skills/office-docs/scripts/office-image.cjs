'use strict';

const fs = require('node:fs');
const path = require('node:path');

// 只读文件头，避免为获得宽高完整解码每个图片。
function imgDims(b) {
  if (b.length >= 10 && b.toString('ascii', 0, 3) === 'GIF') {
    return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  }
  if (b.length >= 26 && b.toString('ascii', 0, 2) === 'BM') {
    if (b.readUInt32LE(14) === 12) return { w: b.readUInt16LE(18), h: b.readUInt16LE(20) };
    return { w: b.readInt32LE(18), h: Math.abs(b.readInt32LE(22)) };
  }
  if (b.length > 24 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') {
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  if (b.length > 4 && b[0] === 0xFF && b[1] === 0xD8) {   // JPEG：扫描 SOF 段
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xFF) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
        return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

const IMG_TYPES = { '.png': 'png', '.jpg': 'jpg', '.jpeg': 'jpg', '.gif': 'gif', '.bmp': 'bmp' };

function imageOptions(file, maxWidth, sourceDir = '.') {
  // Markdown 图片优先按源文档定位，兼容旧版从命令当前目录引用的文件。
  const relative = path.resolve(sourceDir, file);
  const target = fs.existsSync(relative) ? relative : file;
  const type = IMG_TYPES[path.extname(target).toLowerCase()];
  if (!type) throw new Error('不支持的图片格式（支持 png / jpg / gif / bmp）: ' + file);
  if (!fs.existsSync(target)) throw new Error('图片不存在: ' + file);
  const data = fs.readFileSync(target);
  const dims = imgDims(data);
  if (!dims || !(dims.w > 0 && dims.h > 0)) throw new Error('无法读取图片尺寸: ' + file);
  const width = Math.min(dims.w, Math.round(maxWidth));
  if (!(width > 0)) throw new Error('图片宽度需为正数: ' + file);
  const height = Math.max(1, Math.round(dims.h * width / dims.w));
  return { type, data, transformation: { width, height } };
}

module.exports = { imgDims, imageOptions };
