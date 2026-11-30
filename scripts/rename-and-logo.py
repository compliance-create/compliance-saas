"""一次性把 src/ 里的 "合规 SaaS" 替换成 "众泉咨询法商宝典",并把导航 logo 改成 logo.svg"""
import os
import re

ROOT = r"C:\Users\Administrator\.minimax-agent-cn\projects\compliance-saas"
SRC = os.path.join(ROOT, "src")

# 1. 文字: 合规 SaaS → 众泉咨询法商宝典
text_pattern = re.compile(r"合规\s*SaaS")
text_replacement = "众泉咨询法商宝典"
text_count = 0
text_files = []

# 2. logo: <Scale className="h-6 w-6 text-accent-300" /> → <img src="/logo.svg" ...>
logo_pattern = re.compile(r'<Scale\s+className="h-6 w-6 text-accent-300"\s*/>')
logo_replacement = '<img src="/logo.svg" alt="众泉咨询法商宝典" className="h-7 w-7" />'
logo_count = 0
logo_files = []

for dirpath, _, filenames in os.walk(SRC):
    for fn in filenames:
        if not (fn.endswith(".tsx") or fn.endswith(".ts")):
            continue
        p = os.path.join(dirpath, fn)
        with open(p, "r", encoding="utf-8") as f:
            content = f.read()
        original = content
        content = text_pattern.sub(text_replacement, content)
        content = logo_pattern.sub(logo_replacement, content)
        if content != original:
            with open(p, "w", encoding="utf-8", newline="") as f:
                f.write(content)
            rel = os.path.relpath(p, ROOT)
            if text_pattern.search(original):
                text_count += 1
                text_files.append(rel)
            if logo_pattern.search(original):
                logo_count += 1
                logo_files.append(rel)

print(f"文字替换: {text_count} 个文件")
for f in text_files:
    print(f"  - {f}")
print(f"\nlogo 替换: {logo_count} 个文件")
for f in logo_files:
    print(f"  - {f}")
