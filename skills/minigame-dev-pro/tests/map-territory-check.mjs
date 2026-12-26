#!/usr/bin/env node
// map-territory-check.mjs — 地图领土合规检查（1.0.5）
// 仅枚举交付物中待人工复核的图片。文件名和扩展名无法证明图像内容。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

function main() {
  const imgs = [];
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(png|jpe?g|webp|svg|gif|avif|bmp|tiff?)$/i.test(e.name)) imgs.push(path.relative(ROOT, p));
    }
  }
  walk(ROOT);
  if (imgs.length === 0) { console.log('未含图片素材；map-territory-check=PASS'); process.exit(0); }
  console.log(`map-territory-check=REVIEW，待人工确认是否含地图的图片共 ${imgs.length} 张：\n${imgs.join('\n')}`);
  console.log('如含地图，复核来源、审图要求及领土表示。中国全图须完整表示大陆、海南岛、台湾岛、南海诸岛、钓鱼岛及其附属岛屿等，按《公开地图内容表示规范》第五条核对线段画法。');
  process.exitCode = 1;
}
main();
