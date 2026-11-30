#!/bin/bash
# 验证「一行命令清掉备份目录里的合同原件」这条命令
set -u
BASE="${TMPDIR:-/tmp}/zq-oneliner-test"
rm -rf "$BASE"; mkdir -p "$BASE"

# 场景1: 有两个备份目录, 各有一个 docx + 一个 txt
mkdir -p "$BASE/compliance-saas.bak.20261025-112040/.cache/contract-review"
mkdir -p "$BASE/compliance-saas.bak.20261112-235755/.cache/contract-review"
printf 'x' > "$BASE/compliance-saas.bak.20261025-112040/.cache/contract-review/a.docx"
printf 'x' > "$BASE/compliance-saas.bak.20261025-112040/.cache/contract-review/a.txt"
printf 'x' > "$BASE/compliance-saas.bak.20261112-235755/.cache/contract-review/b.docx"
# 场景2: 一个没有 .cache 的备份目录
mkdir -p "$BASE/compliance-saas.bak.20260202-000000"

echo "--- 执行前 ---"
find "$BASE" -name '*.docx' | sed "s|$BASE|.|"

# ★ 这就是要发给用户的那一行 (把 BASE 换成 /opt; 服务器上外层加 sudo)
sh -c 'for d in '"$BASE"'/compliance-saas.bak.*; do [ -d "$d" ] || continue; find "$d/.cache/contract-review" -maxdepth 1 -type f -name "*.docx" -print -delete 2>/dev/null; done'

echo "--- 执行后剩下的 docx (应为 0) ---"
find "$BASE" -name '*.docx' | wc -l

echo "--- 非 docx 文件应保留 ---"
find "$BASE" -name '*.txt' | wc -l

echo "--- 无匹配目录时不能报错 ---"
mkdir -p "$BASE/empty"
sh -c 'for d in '"$BASE"'/empty/nothing.bak.*; do [ -d "$d" ] || continue; echo found; done'
echo "无匹配时退出码: $?"

rm -rf "$BASE"
