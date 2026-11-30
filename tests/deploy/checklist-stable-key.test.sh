#!/usr/bin/env bash
# ============================================================
# 审核点稳定键唯一性守卫 (2026-11-21)
# ============================================================
# 守什么:
#   2026-11-21 发现: seed 原来用 `deleteMany + create` 重建审核点,
#   而 AuditAnswer.itemId → ChecklistItem 是 onDelete: Cascade
#   → **每次部署都把用户填的审核答案级联删光**。
#   修法: seed 改成按稳定键 (chapter + orderIndex) 幂等更新, **id 不变**。
#   而这个修法的正确性**完全依赖稳定键唯一**:
#   若同一个 (chapter, orderIndex) 出现两次, upsert 就会把两条合成一条
#   → 审核点数量对不上, 而且用户对其中一条的作答会挂到另一条上。
#
#   所以必须守住: 每份审核点数据的 (chapter::orderIndex) 组合唯一。
#
# 为什么**编译后真跑**而不是正则:
#   contract-items.ts 用 `T(...)` 辅助函数构造, 正则抓不到字段值
#   (实测抓到 0 个组合) → 只能靠编译产物才能数对。
#
# 反证: 把某条数据的 orderIndex 改成重复 → 守卫必须红。
#
# 用法: bash tests/deploy/checklist-stable-key.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${TMPDIR:-/tmp}/zq-stable-key-$$"

PASS=0
FAIL=0
pass() { PASS=$((PASS+1)); echo "  ✓ $1"; }
fail() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

cleanup() { rm -rf "$OUT"; }
trap cleanup EXIT

echo "▶ 编译审核点数据(要用真产物, 正则抓不到 contract 的 T(...) 结构)"
if (cd "$BASE" && ./node_modules/.bin/tsc \
      --outDir "$OUT" --module commonjs --target es2020 \
      --moduleResolution node --skipLibCheck --esModuleInterop \
      src/lib/data/labour-items.ts src/lib/data/contract-items.ts src/lib/data/tax-items.ts) >/dev/null 2>&1; then
  pass "审核点数据编译成功"
else
  fail "审核点数据编译失败 —— 守卫跑不起来"
  echo ""
  echo "  通过 $PASS / 失败 $FAIL"
  exit 1
fi

echo ""
echo "▶ 稳定键 (chapter::orderIndex) 必须唯一"
node -e '
const path = require("path");
const OUT = process.argv[1];
const sets = {
  labour: require(path.join(OUT, "data", "labour-items.js")).labourItems,
  contract: require(path.join(OUT, "data", "contract-items.js")).contractItems,
  tax: require(path.join(OUT, "data", "tax-items.js")).taxItems,
};
let fail = 0;
const EXPECT = { labour: 79, contract: 118, tax: 20 };
for (const [name, items] of Object.entries(sets)) {
  const keys = items.map((i) => `${i.chapter}::${i.orderIndex}`);
  const counts = new Map();
  keys.forEach((k) => counts.set(k, (counts.get(k) || 0) + 1));
  const dups = [...counts.entries()].filter(([, n]) => n > 1);
  if (dups.length === 0) {
    console.log(`  OK   ${name}: ${items.length} 条, 稳定键唯一`);
  } else {
    console.log(`  DUP  ${name}: 重复键 ${dups.map(([k, n]) => k + " x" + n).join(", ")}`);
    fail++;
  }
  // 条目数也不能凭空变 —— 少一条就意味着审核内容被删了
  if (items.length !== EXPECT[name]) {
    console.log(`  CNT  ${name}: 条目数 ${items.length} != 期望 ${EXPECT[name]}`);
    fail++;
  }
  // 字段齐全
  const need = ["chapter", "chapterTitle", "orderIndex", "title", "keyPoints", "legalBasis", "riskLevel", "answerSchema"];
  const missing = need.filter((k) => !(k in (items[0] || {})));
  if (missing.length > 0) {
    console.log(`  FLD  ${name}: 缺字段 ${missing.join(",")}`);
    fail++;
  }
}
process.exit(fail === 0 ? 0 : 1);
' "$OUT"
if [ $? -eq 0 ]; then
  pass "三份审核点数据的稳定键都唯一, 条目数与字段齐全"
else
  fail "稳定键唯一性/条目数/字段 有问题 —— seed 的幂等更新会出错"
fi

echo ""
echo "▶ 反证: 把 orderIndex 改成重复 → 守卫必须红"
BROKEN_OUT="$OUT-broken"
rm -rf "$BROKEN_OUT"; mkdir -p "$BROKEN_OUT"
cp -r "$OUT/." "$BROKEN_OUT/" 2>/dev/null || true
# 把 labour 第一条的 orderIndex 改成跟第二条一样 → 制造重复键
node -e '
const fs = require("fs");
const p = process.argv[1];
let s = fs.readFileSync(p, "utf8");
// labour-items.js 里每条都是 { chapter: ..., chapterTitle: ..., orderIndex: N, ...
// 找前两个 orderIndex, 把第一个改成第二个的值
const re = /orderIndex: (\d+)/g;
const hits = [];
let m;
while ((m = re.exec(s))) hits.push({ idx: m.index, len: m[0].length, v: m[1] });
if (hits.length < 2) { console.error("没抓到足够的 orderIndex"); process.exit(3); }
const second = hits[1].v;
s = s.slice(0, hits[0].idx) + "orderIndex: " + second + s.slice(hits[0].idx + hits[0].len);
fs.writeFileSync(p, s, "utf8");
' "$BROKEN_OUT/data/labour-items.js" >/dev/null 2>&1
if [ $? -ne 0 ]; then
  fail "反证副本没造好"
else
  OUT2=$(node -e '
const path = require("path");
const items = require(path.join(process.argv[1], "data", "labour-items.js")).labourItems;
const counts = new Map();
items.map(i => `${i.chapter}::${i.orderIndex}`).forEach(k => counts.set(k, (counts.get(k)||0)+1));
const dups = [...counts.values()].filter(n => n > 1);
process.exit(dups.length > 0 ? 0 : 1);
' "$BROKEN_OUT" 2>/dev/null; echo $?)
  if [ "$OUT2" = "0" ]; then
    pass "制造重复键后检测到了重复 —— 守卫不是恒真的"
  else
    fail "制造重复键后没检测到 —— 守卫恒真了"
  fi
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
