#!/usr/bin/env bash
# ============================================================
# 部署脚本 · seed 不得删除用户作答守卫 (2026-11-21)
# ============================================================
# 守什么:
#   线上实测(2026-11-21)发现的真问题:
#     AuditRun=7  Report=2  但 AuditAnswer=0
#   其中 2 次审核是 COMPLETED、报告都在 → 用户**确实填过答案**。
#   答案去哪了?  seed 里原来写的是:
#     await prisma.checklistItem.deleteMany({ where: { moduleId: moduleRow.id } });
#     ... 然后 prisma.checklistItem.create(...)   ← 删了重建
#   而 schema 里:
#     model AuditAnswer {
#       item ChecklistItem @relation(fields:[itemId], references:[id], onDelete: Cascade)
#     }
#   → **每次部署跑 seed, 用户的审核答案都被级联删除**,
#     而且 ChecklistItem 重建后 id 全变(cuid 随机)。
#   表现: 审核点数据一直是对的(79/118 条), 但用户填的东西每次部署后就没了,
#   **而且没有任何报错** —— 这是「配了却没生效」的又一个变体。
#
# 本守卫:
#   ① 静态: seed 里不许再出现 deleteMany(ChecklistItem) / 删了重建的写法
#   ② 静态: 必须有「按稳定键幂等更新」+「有作答引用的旧项不删」
#   ③ 实跑: 用真的 Prisma schema 验证级联关系确实存在(证明这个坑是真的)
#   ④ 反证: 把 seed 改回 deleteMany → 守卫必须红
#
# 用法: bash tests/deploy/seed-keeps-answers.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")/../.." && pwd)"
SEED="$BASE/prisma/seed.ts"
SCHEMA="$BASE/prisma/schema.prisma"

PASS=0
FAIL=0
pass() { PASS=$((PASS+1)); echo "  ✓ $1"; }
fail() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

if [ ! -f "$SEED" ]; then
  echo "找不到 $SEED"
  exit 1
fi

echo "▶ 语法"
if [ -f "$BASE/node_modules/.bin/tsc" ]; then
  if (cd "$BASE" && ./node_modules/.bin/tsc --noEmit -p tsconfig.json >/dev/null 2>&1); then
    pass "项目类型检查通过"
  else
    fail "项目类型检查失败"
  fi
else
  fail "找不到 tsc"
fi

SRC=$(cat "$SEED")

# ⚠⚠ 必须**先剥注释**再判定 (2026-11-21 实测踩到, 这个坑在同一个项目里踩过三次):
#   seed 里为了说明「原来这里是 deleteMany + create」, 注释里就写着
#   `deleteMany` + `create` 这几个字 —— 不剥注释的话, grep 必然命中,
#   守卫会**恒真**(永远是"通过"的, 因为注释里就有那串字)。
#   剥法: 块注释 /* */ + 整行注释 //
SEED_CODE=$(printf '%s\n' "$SRC" | sed -e 's://.*::' | perl -0777 -pe 's:/\*.*?\*/::gs' 2>/dev/null)
if [ -z "$SEED_CODE" ] || [ "$SEED_CODE" = "$SRC" ]; then
  # perl 不可用或剥不动 → 退回 node
  SEED_CODE=$(node -e '
const fs = require("fs");
const s = fs.readFileSync(process.argv[1], "utf8");
const out = s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
process.stdout.write(out);
' "$SEED")
fi
if [ -z "$SEED_CODE" ]; then
  fail "剥注释失败 —— 守卫没法判定(会恒真)"
else
  pass "已剥注释(避免注释里的旧写法造成恒真)"
fi

echo ""
echo "▶ seed 不得再删光审核点(会级联删掉用户作答)"
# 旧的危险写法: deleteMany + create —— 判定的是**代码**, 不是注释
if echo "$SEED_CODE" | grep -q 'checklistItem\.deleteMany'; then
  fail "seed 代码里还有 checklistItem.deleteMany —— 会级联删掉用户的 AuditAnswer"
else
  pass "seed 代码里没有 checklistItem.deleteMany"
fi
# 反向验证: 剥注释后仍能抓到真的 deleteMany(证明剥注释没把判定能力弄坏)
printf '%s\n' "$SEED_CODE" | grep -q 'auditAnswer\.count' \
  && pass "剥注释后仍能匹配到代码(判定能力没被误伤)" \
  || fail "剥注释后什么都匹配不到 —— 判定逻辑坏了"

echo ""
echo "▶ 必须按稳定键幂等更新(保住 id, 外键才有效)"
if echo "$SEED_CODE" | grep -q 'existingByKey'; then
  pass "有按稳定键索引已有审核点的逻辑"
else
  fail "没有按稳定键索引 —— 改动审核点会换 id, 用户的作答就失去依据"
fi
if echo "$SEED_CODE" | grep -q 'checklistItem\.update'; then
  pass "走 update 而不是 delete+create(id 不变)"
else
  fail "没有 update 分支 —— id 会变, AuditAnswer 外键失效"
fi
if echo "$SEED_CODE" | grep -q 'auditAnswer\.count'; then
  pass "删旧项前会检查有没有作答引用"
else
  fail "删旧项前不检查作答引用 —— 会删掉用户作答的依据"
fi

echo ""
echo "▶ 实跑: 确认 schema 里确实存在这个级联(证明这个坑是真的)"
# 用真的 Prisma schema 解析, 不是靠 grep 字符串
node -e '
const fs = require("fs");
const schema = fs.readFileSync(process.argv[1], "utf8");
// 取 AuditAnswer 模型块
const m = schema.match(/model AuditAnswer \{[\s\S]*?\n\}/);
if (!m) { console.error("NO_MODEL"); process.exit(3); }
const hasCascade = /onDelete:\s*Cascade/.test(m[0]);
const hasItemRel = /ChecklistItem/.test(m[0]);
const ci = schema.match(/model ChecklistItem \{[\s\S]*?\n\}/);
const ciHasAnswers = ci ? /AuditAnswer\[\]/.test(ci[0]) : false;
if (hasCascade && hasItemRel && ciHasAnswers) {
  console.log("CASCADE_CONFIRMED");
} else {
  console.error("cascade=" + hasCascade + " rel=" + hasItemRel + " back=" + ciHasAnswers);
  process.exit(3);
}
' "$SCHEMA" >/dev/null 2>&1
if [ $? -eq 0 ]; then
  pass "schema 确认: AuditAnswer.itemId → ChecklistItem 是 onDelete: Cascade(所以删审核点=删作答)"
else
  fail "没能从 schema 确认级联关系 —— 守卫的判据需要复核"
fi

echo ""
echo "▶ 剥注释的正确性: 注释里写 deleteMany 不该误报"
# 这个用例针对的是「守卫恒真」这个坑:
#   seed 的注释里**故意**写着 deleteMany + create(说明原来错在哪),
#   如果不剥注释, grep 必然命中 → 守卫永远「通过」→ 等于没有守卫。
#   所以这里验证: 剥注释后, 注释里那句不该被当成代码。
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
COMMENT_ONLY="$TMP/seed-comment-only.ts"
cat > "$COMMENT_ONLY" <<'EOF'
// 原来这里是 `deleteMany` + `create` —— 每次部署跑 seed 都会删光审核点
/* 块注释里也写着 deleteMany */
/*
 * 多行注释
 * checklistItem.deleteMany
 */
const real = await prisma.checklistItem.update({ where: { id: 'x' }, data: {} });
const cnt = await prisma.auditAnswer.count({ where: { itemId: 'x' } });
EOF
CC=$(node -e '
const fs = require("fs");
const s = fs.readFileSync(process.argv[1], "utf8");
process.stdout.write(s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""));
' "$COMMENT_ONLY")
if echo "$CC" | grep -q 'checklistItem\.deleteMany'; then
  fail "剥注释后注释里的 deleteMany 仍被匹配 —— 守卫会恒真"
else
  pass "剥注释后注释里的 deleteMany 不再误报(守卫不是恒真的)"
fi
if echo "$CC" | grep -q 'checklistItem\.update'; then
  pass "剥注释后代码仍然匹配得到(没把判定能力弄坏)"
else
  fail "剥注释后代码也匹配不到了 —— 判定逻辑坏了"
fi

echo ""
echo "▶ 部署日志必须能看到「审核点同步」那几行(否则没法证明用户作答没丢)"
# 为什么单独要求:
#   deploy.sh 打印 seed 输出时只 `tail -8`, 而「✓ labour: 79 items (新增 0 / 更新 79)」
#   在更早的位置 → **正好被截掉**。
#   结果: 部署日志里看不到「新增 0 / 更新 79」, 也就**看不到任何证据**证明
#   这次 seed 走的是幂等更新(而不是把审核点删了重建 → 用户作答全被级联删光)。
#   「看不见」= 「不知道」= 出事了也不知道 —— 必须让它显式打在部署日志里。
DEPLOY_SH="$BASE/deploy/deploy.sh"
if [ ! -f "$DEPLOY_SH" ]; then
  fail "找不到 deploy.sh"
else
  # ⚠⚠ shell 脚本**没有块注释**, 而且路径通配符里就有 `/*`
  #   (例: storage/reports/<userId>/*) —— 用剥块注释的正则去处理 deploy.sh,
  #   会从第一个 `/*` 一直吞到下一个 `*/`, **半个文件都被吃掉**(2026-11-21 实测:
  #   提取出来 23809 字节, SEED_LOG / grep -E 全部消失, 守卫直接失效)。
  #   shell 的注释只有 `#`, 所以只剥整行 `#` 注释。
  DEPLOY_CODE=$(node -e '
  const fs = require("fs");
  const s = fs.readFileSync(process.argv[1], "utf8");
  const lines = s.split(/\r?\n/);
  process.stdout.write(lines.filter((l) => !/^\s*#/.test(l)).join("\n"));
  ' "$DEPLOY_SH")
  # ⚠ 还要检查「提取没把文件吃掉」: 提取结果至少得有一半原文长度,
  #   否则等于「什么都没检查」(恒真的守卫)。
  #   ⚠ 原文长度要用 wc -c 取**文件字节数**, 不能用 ${#DEPLOY_SH} ——
  #   那是**路径字符串的长度**(82), 拿它做阈值 → 判定恒真, 检查等于没做。
  DEPLOY_RAW_LEN=$(wc -c < "$DEPLOY_SH" | tr -d ' ')
  DEPLOY_CODE_LEN=${#DEPLOY_CODE}
  if [ "$DEPLOY_CODE_LEN" -lt $(( DEPLOY_RAW_LEN / 4 )) ]; then
    fail "提取出来的 deploy.sh 代码只有 ${DEPLOY_CODE_LEN} 字节(原文 ${DEPLOY_RAW_LEN}) —— 提取过程把文件吃掉了, 守卫会恒真"
  else
    pass "提取出来的 deploy.sh 代码长度正常(${DEPLOY_CODE_LEN}/${DEPLOY_RAW_LEN} 字节)"
  fi
  # ⚠ 更硬的判据: 提取结果必须包含文件**末尾**的「部署成功」横幅 ——
  #   说明没被截断(上一次用 /* 剥注释时, 整个后半段都没了, 而守卫还在"通过")。
  if echo "$DEPLOY_CODE" | grep -qF '部署成功'; then
    pass "提取结果包含文件末尾的内容(没被截断)"
  else
    fail "提取结果里连文件末尾的「部署成功」都没有 —— 提取把文件吃掉了, 守卫会恒真"
  fi
  # ⚠ 用 grep -F(定长字符串): 正则里的 \( 在不同 shell 里转义规则不一样,
  #   实测写成 "items \\(新增" 会被 grep 报 "Unmatched ( or \(" → 守卫直接失效。
  #   deploy.sh 里那行是 `grep -E 'items \(新增|有作答引用'`, 所以按片段判定:
  if echo "$DEPLOY_CODE" | grep -qF 'SEED_LOG' \
    && echo "$DEPLOY_CODE" | grep -qF 'grep -E' \
    && echo "$DEPLOY_CODE" | grep -qF '新增' \
    && echo "$DEPLOY_CODE" | grep -qF '有作答引用'; then
    pass "deploy.sh 会把 seed 的审核点同步行单独打出来"
  else
    fail "deploy.sh 没有把 seed 的「items (新增…/更新…)」行打出来 —— 部署日志里看不到用户作答有没有被删"
  fi
  if echo "$DEPLOY_CODE" | grep -qF 'SEED_LOG' && echo "$DEPLOY_CODE" | grep -qF 'grep -E'; then
    pass "deploy.sh 从完整的 seed 输出里 grep(不是只 tail 末尾几行)"
  else
    fail "deploy.sh 没有保留完整的 SEED_LOG 去 grep"
  fi
fi

echo ""
echo "▶ 反证: 把 seed 改回 deleteMany → 守卫必须红"
BROKEN="$TMP/seed-broken.ts"
node -e '
const fs = require("fs");
const src = fs.readFileSync(process.argv[1], "utf8");
// 把幂等更新改回「删光重建」—— 正是线上出问题的那个写法
const before = `    const existing = await prisma.checklistItem.findMany({ where: { moduleId: moduleRow.id } });`;
const after  = `    await prisma.checklistItem.deleteMany({ where: { moduleId: moduleRow.id } });\n    const existing: never[] = [];`;
if (!src.includes(before)) { console.error("没找到目标行"); process.exit(3); }
const out = src.replace(before, after);
if (out === src) { console.error("替换没生效"); process.exit(3); }
fs.writeFileSync(process.argv[2], out, "utf8");
' "$SEED" "$BROKEN" >/dev/null 2>&1
if [ ! -s "$BROKEN" ]; then
  fail "反证副本没造好"
else
  BROKEN_CODE=$(node -e '
const fs = require("fs");
const s = fs.readFileSync(process.argv[1], "utf8");
process.stdout.write(s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""));
' "$BROKEN")
  if echo "$BROKEN_CODE" | grep -q 'checklistItem\.deleteMany'; then
    pass "改回 deleteMany 后被守卫抓到 —— 守卫不是恒真的"
  else
    fail "改回 deleteMany 后守卫居然没抓到 —— 守卫恒真了"
  fi
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
