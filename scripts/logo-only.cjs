// 替换 navbar 风格的 logo 图标 → logo.svg
const fs = require("fs");
const path = require("path");

const ROOT = "C:\\Users\\Administrator\\.minimax-agent-cn\\projects\\compliance-saas";
const SRC = path.join(ROOT, "src");

// 匹配 navbar 风格的 logo (任何 h-6 w-6 图标, 常见 ShieldCheck / Scale)
const patterns = [
  { re: /<ShieldCheck className="h-6 w-6 text-brand-600"\s*\/>/g, label: "ShieldCheck" },
  { re: /<Scale className="h-6 w-6 text-accent-300"\s*\/>/g, label: "Scale" },
  { re: /<Scale className="h-6 w-6 text-brand-600"\s*\/>/g, label: "Scale-blue" },
  { re: /<Scale className="h-6 w-6 text-paper-200"\s*\/>/g, label: "Scale-paper" },
];
const logoReplacement = '<img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />';

let logoCount = 0;
const logoFiles = [];

function walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(p);
    } else if (e.name.endsWith(".tsx")) {
      const content = fs.readFileSync(p, "utf-8");
      let newContent = content;
      for (const p of patterns) {
        newContent = newContent.replace(p.re, logoReplacement);
      }
      if (newContent !== content) {
        fs.writeFileSync(p, newContent, "utf-8");
        const rel = path.relative(ROOT, p).replace(/\\/g, "/");
        logoCount++;
        logoFiles.push(rel);
      }
    }
  }
}

walk(SRC);

console.log(`logo 替换: ${logoCount} 个文件`);
logoFiles.forEach((f) => console.log(`  - ${f}`));
