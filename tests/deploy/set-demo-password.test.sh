#!/bin/bash
# ============================================================
# set-demo-password.sh 单测 (2026-11-16)
#
# ★ 重点不是「脚本能跑」, 是「密码一个字符都不能被 shell 吃掉」。
#   密码里带 $ 时, sed "s|...|$3IVl418|" 会被 shell 展开成空串,
#   写进去的密码少一截而且**不报错** —— 症状是「明明改了密码却登不进去」。
#   所以这里用真密码实跑, 逐字节比对写进 .env 的值。
#
# 用法: bash tests/deploy/set-demo-password.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$BASE/../.." && pwd)"
SCRIPT="${SCRIPT_OVERRIDE:-$ROOT/deploy/set-demo-password.sh}"

PASS=0
FAIL=0
ok()  { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1${2:+   → $2}"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP" 2>/dev/null || true' EXIT

# ------------------------------------------------------------
echo "▶ 语法"
if bash -n "$SCRIPT" 2>/dev/null; then ok "set-demo-password.sh 语法正确"; else bad "set-demo-password.sh 语法错误"; fi

# ------------------------------------------------------------
echo "▶ 密码带 $ 和 @ 时必须逐字节写进去 (最容易出错的场景)"
APP="$TMP/app"; SEC="$TMP/secrets.env"; PWF="$TMP/demo-pw"
mkdir -p "$APP"
printf 'DATABASE_URL="postgres://x"\nSEED_DEMO_EMAIL="demo@example.com"\n' > "$APP/.env"
printf 'AUTH_SECRET="s3cret"\n' > "$SEC"

# 这串里有 $3 —— 双引号写会被 shell 展开成空串
PW='wuK@ATnsakMY$3IVl418'
OUT=$(APP_DIR="$APP" SECRETS_BACKUP="$SEC" DEMO_PW_FILE="$PWF" SEED_SKIP=1 \
      bash "$SCRIPT" "$PW" 2>&1) || bad "脚本执行失败" "$(echo "$OUT" | tail -5)"

# .env 里的值
GOT_ENV="$(grep '^SEED_DEMO_PASSWORD=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_ENV" = "$PW" ] && ok ".env 里写进去的密码逐字节一致" || bad ".env 密码不对" "得到 [$GOT_ENV] 期望 [$PW]"

# secrets 备份
GOT_SEC="$(grep '^SEED_DEMO_PASSWORD=' "$SEC" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_SEC" = "$PW" ] && ok "secrets 备份里也写进去了" || bad "secrets 备份密码不对" "得到 [$GOT_SEC]"

# 独立密码文件
GOT_FILE="$(cat "$PWF" | tr -d '\r\n')"
[ "$GOT_FILE" = "$PW" ] && ok "独立密码文件内容一致" || bad "密码文件内容不对" "得到 [$GOT_FILE]"

# 关键: $3 没被吃掉
case "$GOT_ENV" in
  *'$3'*) ok "密码里的 \$3 完整保留(没被 shell 展开成空串)" ;;
  *) bad "密码里的 \$3 丢了 —— 这正是本脚本要防的坑" ;;
esac

# ------------------------------------------------------------
echo "▶ 用 deploy.sh 那套 read_env_value 规则回读 (必须一致)"
# deploy.sh 7.6 步: grep | cut -d= -f2- | tr -d '\r' | sed 剥外层引号
READ_BACK="$(grep '^SEED_DEMO_PASSWORD=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^["\x27]//; s/["\x27]$//')"
[ "$READ_BACK" = "$PW" ] && ok "deploy.sh 的回读规则能读出同一个值" || bad "deploy.sh 回读不一致" "得到 [$READ_BACK]"

# ------------------------------------------------------------
echo "▶ 其它 .env 行不能被动到"
grep -q '^DATABASE_URL="postgres://x"$' "$APP/.env" && ok "DATABASE_URL 没被动" || bad "DATABASE_URL 被改了"
grep -q '^SEED_DEMO_EMAIL="demo@example.com"$' "$APP/.env" && ok "SEED_DEMO_EMAIL 没被动" || bad "SEED_DEMO_EMAIL 被改了"
grep -q '^AUTH_SECRET="s3cret"$' "$SEC" && ok "secrets 里的 AUTH_SECRET 没被动" || bad "AUTH_SECRET 被改了"

# ------------------------------------------------------------
echo "▶ 原来没有这一行时要追加, 且不能出现两行"
rm -f "$TMP/app2.env"
APP2="$TMP/app2"; mkdir -p "$APP2"
printf 'DATABASE_URL="postgres://x"\n' > "$APP2/.env"
APP_DIR="$APP2" SECRETS_BACKUP="$TMP/none.env" DEMO_PW_FILE="$TMP/pw2" SEED_SKIP=1 \
  bash "$SCRIPT" 'abc123' >/dev/null 2>&1 || true
CNT="$(grep -c '^SEED_DEMO_PASSWORD=' "$APP2/.env" || true)"
[ "$CNT" = "1" ] && ok "缺失时追加了一行(只有 1 行)" || bad "行数不对" "SEED_DEMO_PASSWORD 出现了 $CNT 行"
grep -q '^SEED_DEMO_PASSWORD=abc123$' "$APP2/.env" && ok "追加的值正确" || bad "追加的值不对"

# ------------------------------------------------------------
echo "▶ 已有这一行时要替换, 且不能出现两行"
APP3="$TMP/app3"; mkdir -p "$APP3"
printf 'SEED_DEMO_PASSWORD="oldoldold"\nDATABASE_URL="postgres://x"\n' > "$APP3/.env"
APP_DIR="$APP3" SECRETS_BACKUP="$TMP/none3.env" DEMO_PW_FILE="$TMP/pw3" SEED_SKIP=1 \
  bash "$SCRIPT" 'newnewnew' >/dev/null 2>&1 || true
CNT3="$(grep -c '^SEED_DEMO_PASSWORD=' "$APP3/.env" || true)"
[ "$CNT3" = "1" ] && ok "替换而不是追加(只有 1 行)" || bad "行数不对" "出现了 $CNT3 行"
grep -q '^SEED_DEMO_PASSWORD=newnewnew$' "$APP3/.env" && ok "旧值已被替换掉" || bad "旧值没被替换"

# ------------------------------------------------------------
echo "▶ 引号包裹的旧值也要能正确替换"
APP4="$TMP/app4"; mkdir -p "$APP4"
printf 'SEED_DEMO_PASSWORD="quotedold"\n' > "$APP4/.env"
APP_DIR="$APP4" SECRETS_BACKUP="$TMP/none4.env" DEMO_PW_FILE="$TMP/pw4" SEED_SKIP=1 \
  bash "$SCRIPT" 'freshpw' >/dev/null 2>&1 || true
grep -q '^SEED_DEMO_PASSWORD=freshpw$' "$APP4/.env" && ok "引号旧值被替换成不带引号的新值" || bad "引号旧值没替换好" "$(grep '^SEED_DEMO_PASSWORD=' "$APP4/.env")"

# ------------------------------------------------------------
echo "▶ 拒绝危险密码 (前后带引号)"
APP5="$TMP/app5"; mkdir -p "$APP5"
printf 'SEED_DEMO_PASSWORD=keepme\n' > "$APP5/.env"
APP_DIR="$APP5" SECRETS_BACKUP="$TMP/none5.env" DEMO_PW_FILE="$TMP/pw5" SEED_SKIP=1 \
  bash "$SCRIPT" '"quoted"' >/dev/null 2>&1 && bad "带引号的密码应该被拒绝" || ok "带引号的密码被拒绝了"
grep -q '^SEED_DEMO_PASSWORD=keepme$' "$APP5/.env" && ok "被拒绝时没有动 .env" || bad "被拒绝却改了 .env"

# ------------------------------------------------------------
echo "▶ SEED_SKIP=1 时不许碰数据库"
OUT5=$(APP_DIR="$APP2" SECRETS_BACKUP="$TMP/none.env" DEMO_PW_FILE="$TMP/pw9" SEED_SKIP=1 \
       bash "$SCRIPT" 'x9x9x9' 2>&1)
echo "$OUT5" | grep -q "跳过 seed" && ok "跳过 seed 的提示有打出来" || bad "没看到跳过 seed 的提示"
echo "$OUT5" | grep -qi "prisma" && bad "不该出现 prisma 相关输出" || ok "没有碰 prisma"

# ------------------------------------------------------------
echo "▶ 守卫本身有效性 (反证: 密码被 shell 吃掉时必须能看出来)"
# 模拟老写法: 双引号里带 $3 → 被展开成空串
# (set +u: $3 是未绑定的位置参数, 在 set -u 下会直接报错退出, 反而看不出「被吃掉」的效果)
BROKEN=$(set +u; PW2="wuK@ATnsakMY$3IVl418"; echo "$PW2")
[ "$BROKEN" != "$PW" ] && ok "反证成立: 双引号写法确实会吃掉 \$3" || bad "反证失效(双引号没吃掉 \$3, 说明测试环境行为不同)"
[ -n "$BROKEN" ] && ok "反证里拿到的是被截短的密码: [$BROKEN]" || bad "反证里拿到的是空串, 说明命令直接失败了"

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
