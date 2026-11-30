// scripts/scan-corruption.cjs
// 扫描所有源码文件, 看哪些还有"中文被 PowerShell 弄成乱码"的现象
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'src');
const MOJIBAKE_PATTERNS = [
  '鐢ㄦ埛', '鍗忚', '娉曞晢', '瀹濆吀', '涓嶈兘', '鏈嶅姟', '瀹㈡埛',
  '缃戠粶', '绾犻', '鑷宸', '璁块棶', '瀵嗙爜', '閭ｄ紶', '鍐嶆',
  '婵', '瀹', '鐐', '椤', '锛', '涔', '鏍', '鎴', '鍚',
];

let corrupt = [];
let ok = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      walk(full);
    } else if (/\.(tsx?|jsx?|cjs|mjs)$/.test(entry.name)) {
      const content = fs.readFileSync(full, 'utf8');
      const hits = MOJIBAKE_PATTERNS.filter(p => content.includes(p));
      if (hits.length > 0) {
        corrupt.push({ file: path.relative(ROOT, full), hits });
      } else {
        ok++;
      }
    }
  }
}

walk(ROOT);

console.log('扫描完毕');
console.log('OK 文件数:', ok);
console.log('损坏文件数:', corrupt.length);
console.log('---');
for (const c of corrupt) {
  console.log(`CORRUPT: ${c.file}  (匹配: ${c.hits.slice(0, 3).join(', ')})`);
}
