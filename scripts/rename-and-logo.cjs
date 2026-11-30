// 一次性把 src/ 里的 "合规 SaaS" 替换成 "众泉咨询法商宝典", 并把导航 logo 改成 logo.svg
const fs = require("fs");
const path = require("path");

const ROOT = "C:\\Users\\Administrator\\.minimax-agent-cn\\projects\\compliance-saas";
const SRC = path.join(ROOT, "src");

const textPattern = /合规\s*SaaS/g;
const textReplacement = "众泉咨询法商宝典";
const logoPattern = /<Scale\s+className="h-6 w-6 text-accent-300"\s*\/>/g;
const logoReplacement = '<img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />';

let textCount = 0;
const textFiles = [];
let logoCount = 0;
const logoFiles = [];

function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(p);
    } else if (e.name.endsWith(".tsx") || e.name.endsWith(".ts")) {
      const content = fs.readFileSync(p, "utf-8");
      const original = content;
      let newContent = content.replace(textPattern, textReplacement);
      newContent = newContent.replace(logoPattern, logoReplacement);
      if (newContent !== original) {
        fs.writeFileSync(p, newContent, "utf-8");
        const rel = path.relative(ROOT, p).replace(/\\/g, "/");
        if (original.match(textPattern)) {
          textCount++;
          textFiles.push(rel);
        }
        if (original.match(logoPattern)) {
          logoCount++;
          logoFiles.push(rel);
        }
      }
    }
  }
}

walk(SRC);

console.log(`文字替换: ${textCount} 个文件`);
textFiles.forEach((f) => console.log(`  - ${f}`));
console.log(`\nlogo 替换: ${logoCount} 个文件`);
logoFiles.forEach((f) => console.log(`  - ${f}`));
