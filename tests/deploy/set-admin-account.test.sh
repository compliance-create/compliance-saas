#!/bin/bash
# ============================================================
# set-admin-account.sh 单测 (2026-11-16)
#
# ★ 重点是「一次性明文凭据用完必须消失」和「密码一个字符都不能被 shell 吃掉」。
#   种子文件里是明文 SEED_ADMIN_PASSWORD —— 用完不删就等于在服务器上长期留一份明文。
#
# 用法: bash tests/deploy/set-admin-account.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$BASE/../.." && pwd)"
SCRIPT="${SCRIPT_OVERRIDE:-$ROOT/deploy/set-admin-account.sh}"

PASS=0
FAIL=0
ok()  { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1${2:+   → $2}"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP" 2>/dev/null || true' EXIT

# ------------------------------------------------------------
echo "▶ 语法"
if bash -n "$SCRIPT" 2>/dev/null; then ok "set-admin-account.sh 语法正确"; else bad "set-admin-account.sh 语法错误"; fi

# ------------------------------------------------------------
echo "▶ 读一次性种子文件并逐字节写进 .env / secrets"
APP="$TMP/app"; SEC="$TMP/secrets.env"; PWF="$TMP/admin-pw"
mkdir -p "$APP/deploy"
printf 'DATABASE_URL="postgres://x"\nSEED_DEMO_PASSWORD="TEST-DEMO-PW-0000"\n' > "$APP/.env"
printf 'AUTH_SECRET="s3cret"\n' > "$SEC"

# 密码故意带 $ 和 @ —— 双引号写法会被 shell 吃掉
PW='ad$min@Zq9xK3mQp7wRt2YbNc4VfHl6Js'
MAIL='admin@zqzxfsbd.cn'
printf '# 一次性\nSEED_ADMIN_EMAIL=%s\nSEED_ADMIN_PASSWORD=%s\n' "$MAIL" "$PW" > "$APP/deploy/admin-seed.env"

OUT=$(APP_DIR="$APP" SECRETS_BACKUP="$SEC" ADMIN_PW_FILE="$PWF" SEED_SKIP=1 \
      bash "$SCRIPT" 2>&1) || bad "脚本执行失败" "$(echo "$OUT" | tail -6)"

GOT_MAIL="$(grep '^SEED_ADMIN_EMAIL=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_MAIL" = "$MAIL" ] && ok ".env 里管理员邮箱正确" || bad "邮箱不对" "得到 [$GOT_MAIL]"

GOT_PW="$(grep '^SEED_ADMIN_PASSWORD=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_PW" = "$PW" ] && ok ".env 里管理员密码逐字节一致" || bad "密码不对" "得到 [$GOT_PW]"

GOT_SEC="$(grep '^SEED_ADMIN_PASSWORD=' "$SEC" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_SEC" = "$PW" ] && ok "secrets 备份里也写进去了" || bad "secrets 备份密码不对" "得到 [$GOT_SEC]"

GOT_FILE="$(cat "$PWF" | tr -d '\r\n')"
[ "$GOT_FILE" = "$PW" ] && ok "独立密码文件内容一致" || bad "密码文件内容不对"

case "$GOT_PW" in
  *'$min'*) ok "密码里的 \$ 完整保留(没被 shell 展开)" ;;
  *) bad "密码里的 \$ 丢了" ;;
esac

# ------------------------------------------------------------
echo "▶ 其它行不能被动"
grep -q '^DATABASE_URL="postgres://x"$' "$APP/.env" && ok "DATABASE_URL 没被动" || bad "DATABASE_URL 被改了"
grep -q '^SEED_DEMO_PASSWORD="TEST-DEMO-PW-0000"$' "$APP/.env" && ok "demo 密码行没被动" || bad "demo 密码行被改了"
grep -q '^AUTH_SECRET="s3cret"$' "$SEC" && ok "secrets 里的 AUTH_SECRET 没被动" || bad "AUTH_SECRET 被改了"

# ------------------------------------------------------------
echo "▶ 一次性种子文件必须被删掉 (明文不该在服务器上多躺)"
if [ -f "$APP/deploy/admin-seed.env" ]; then bad "一次性种子文件还在"; else ok "一次性种子文件已删除"; fi

# ------------------------------------------------------------
echo "▶ 用 deploy.sh 那套回读规则读出来要一致"
RB="$(grep '^SEED_ADMIN_PASSWORD=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^["\x27]//; s/["\x27]$//')"
[ "$RB" = "$PW" ] && ok "deploy.sh 的回读规则能读出同一个值" || bad "回读不一致" "得到 [$RB]"

# ------------------------------------------------------------
echo "▶ 重复运行要幂等 (不能出现两行)"
APP2="$TMP/app2"; SEC2="$TMP/secrets2.env"; PWF2="$TMP/pw2"
mkdir -p "$APP2/deploy"
printf 'DATABASE_URL="postgres://x"\n' > "$APP2/.env"
printf 'AUTH_SECRET="s"\n' > "$SEC2"
printf 'SEED_ADMIN_EMAIL=%s\nSEED_ADMIN_PASSWORD=%s\n' "$MAIL" "$PW" > "$APP2/deploy/admin-seed.env"
APP_DIR="$APP2" SECRETS_BACKUP="$SEC2" ADMIN_PW_FILE="$PWF2" SEED_SKIP=1 bash "$SCRIPT" >/dev/null 2>&1 || true
# 第二次: 种子文件已删 → 没给参数 → 应该报错且不动文件
BEFORE="$(grep -c '^SEED_ADMIN_PASSWORD=' "$APP2/.env" || true)"
APP_DIR="$APP2" SECRETS_BACKUP="$SEC2" ADMIN_PW_FILE="$PWF2" SEED_SKIP=1 bash "$SCRIPT" >/dev/null 2>&1 && bad "没有种子文件时应该报错退出" || ok "没有种子文件时明确报错退出"
AFTER="$(grep -c '^SEED_ADMIN_PASSWORD=' "$APP2/.env" || true)"
[ "$BEFORE" = "1" ] && [ "$AFTER" = "1" ] && ok "重复运行没有产生第二行" || bad "行数不对" "before=$BEFORE after=$AFTER"

# ------------------------------------------------------------
echo "▶ 参数方式也能用"
APP3="$TMP/app3"; PWF3="$TMP/pw3"
mkdir -p "$APP3"
printf 'DATABASE_URL="postgres://x"\n' > "$APP3/.env"
APP_DIR="$APP3" SECRETS_BACKUP="$TMP/none3.env" ADMIN_PW_FILE="$PWF3" SEED_SKIP=1 \
  bash "$SCRIPT" 'ops@zqzxfsbd.cn' 'AnotherPass123' >/dev/null 2>&1 || true
grep -q '^SEED_ADMIN_EMAIL=ops@zqzxfsbd.cn$' "$APP3/.env" && ok "参数方式写入了邮箱" || bad "参数方式邮箱不对"
grep -q '^SEED_ADMIN_PASSWORD=AnotherPass123$' "$APP3/.env" && ok "参数方式写入了密码" || bad "参数方式密码不对"

# ------------------------------------------------------------
echo "▶ 邮箱不像样时要拒绝, 且不动文件"
APP4="$TMP/app4"; mkdir -p "$APP4"
printf 'SEED_ADMIN_PASSWORD=keepme\n' > "$APP4/.env"
APP_DIR="$APP4" SECRETS_BACKUP="$TMP/none4.env" ADMIN_PW_FILE="$TMP/pw4" SEED_SKIP=1 \
  bash "$SCRIPT" 'not-an-email' 'somepass123' >/dev/null 2>&1 && bad "非法邮箱应该被拒绝" || ok "非法邮箱被拒绝了"
grep -q '^SEED_ADMIN_PASSWORD=keepme$' "$APP4/.env" && ok "被拒绝时没有动 .env" || bad "被拒绝却改了 .env"

# ------------------------------------------------------------
echo "▶ SEED_SKIP=1 时不许碰数据库"
APP5="$TMP/app5"; mkdir -p "$APP5/deploy"
printf 'DATABASE_URL="postgres://x"\n' > "$APP5/.env"
printf 'SEED_ADMIN_EMAIL=a@b.com\nSEED_ADMIN_PASSWORD=zzzzzzzzzzzz\n' > "$APP5/deploy/admin-seed.env"
OUT5=$(APP_DIR="$APP5" SECRETS_BACKUP="$TMP/none5.env" ADMIN_PW_FILE="$TMP/pw5" SEED_SKIP=1 bash "$SCRIPT" 2>&1)
echo "$OUT5" | grep -q "跳过 seed" && ok "跳过 seed 的提示有打出来" || bad "没看到跳过 seed 的提示"
echo "$OUT5" | grep -qi "prisma" && bad "不该出现 prisma 相关输出" || ok "没有碰 prisma"

# ------------------------------------------------------------
echo "▶ 守卫本身有效性 (反证)"
# 反证: 种子文件如果没被删, 就等于明文长期留在服务器上
APP6="$TMP/app6"; mkdir -p "$APP6/deploy"
printf 'DATABASE_URL="postgres://x"\n' > "$APP6/.env"
printf 'SEED_ADMIN_EMAIL=a@b.com\nSEED_ADMIN_PASSWORD=zzzzzzzzzzzz\n' > "$APP6/deploy/admin-seed.env"
APP_DIR="$APP6" SECRETS_BACKUP="$TMP/none6.env" ADMIN_PW_FILE="$TMP/pw6" SEED_SKIP=1 bash "$SCRIPT" >/dev/null 2>&1 || true
if [ -f "$APP6/deploy/admin-seed.env" ]; then bad "反证失败: 种子文件竟然还在"; else ok "反证成立: 种子文件确实被删掉了"; fi

# 反证: 指纹必须排除 admin-seed.env, 否则删掉它会让指纹对不上
FPC="$ROOT/scripts/pkg-fingerprint.cjs"
if grep -q "'admin-seed.env'" "$FPC"; then
  ok "指纹已排除 admin-seed.env(删掉它不会让指纹失配)"
else
  bad "指纹没排除 admin-seed.env —— 部署后删掉它会让「内容指纹一致」误报不匹配"
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
