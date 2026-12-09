#!/bin/bash
# ============================================================
# set-demo-password.sh 单测 (2026-11-16 初始; 2026-12-09 第三十九版重写)
# ============================================================
#
# ★ 第三十九版改了什么(口径变了, 测试必须跟着变):
#   demo 密码的**唯一存放点**从「.env 的 SEED_DEMO_PASSWORD + secrets 备份」
#   改成了「/opt/.compliance-saas.demo-password 一个文件」(root 600)。
#
#   原因(线上真实发生过):
#     ① .env → Next.js 运行时环境变量 → PM2 继承 → `pm2 save` 写进
#        /root/.pm2/dump.pm2(权限 **644**);
#     ② .env → secrets 备份 + 随部署目录搬进 .bak 备份(多份明文副本);
#     ③ 手工改密码时密码值出现在命令行 → 落进 root 的 .bash_history。
#
# ★ 本测试守三件事:
#   A. 密码**逐字节**写进独立密码文件(带 $ 和 @ 的最易出错场景);
#   B. .env 与 secrets 里**不得**留下明文口令(旧部署残留必须被删掉);
#   C. 守卫自己有效: 把脚本改坏(改回写 .env 的老写法) → 本测试必须能抓住。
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
# 核心检查: .env / secrets 里不得有明文口令
# 返回 0 = 干净(通过); 返回 1 = 发现明文(必须报红)
# ------------------------------------------------------------
assert_no_plaintext() {
  local app="$1" sec="$2" rc=0
  if grep -q '^SEED_DEMO_PASSWORD=' "$app/.env" 2>/dev/null; then rc=1; fi
  if [ -f "$sec" ] && grep -q '^SEED_DEMO_PASSWORD=' "$sec" 2>/dev/null; then rc=1; fi
  return $rc
}

# ------------------------------------------------------------
echo "▶ 密码带 \$ 和 @ 时必须逐字节写进独立密码文件 (最容易出错的场景)"
APP="$TMP/app"; SEC="$TMP/secrets.env"; PWF="$TMP/demo-pw"
mkdir -p "$APP"
printf 'DATABASE_URL="postgres://x"\nSEED_DEMO_EMAIL="demo@example.com"\n' > "$APP/.env"
printf 'AUTH_SECRET="s3cret"\n' > "$SEC"

# 这串里有 $3 —— 双引号写会被 shell 展开成空串
# ⚠ 用一个**纯粹编造的**口令: 本仓库是 public 的, 任何历史真实口令都不许留在里面。
PW='Fake$Pw$3!Aa7Zx'
OUT=$(APP_DIR="$APP" SECRETS_BACKUP="$SEC" DEMO_PW_FILE="$PWF" SEED_SKIP=1 \
      bash "$SCRIPT" "$PW" 2>&1) || bad "脚本执行失败" "$(echo "$OUT" | tail -5)"

# 独立密码文件
GOT_FILE="$(cat "$PWF" | tr -d '\r\n')"
[ "$GOT_FILE" = "$PW" ] && ok "独立密码文件内容逐字节一致" || bad "密码文件内容不对" "得到 [$GOT_FILE]"

# 关键: $3 没被吃掉
case "$GOT_FILE" in
  *'$3'*) ok "密码里的 \$3 完整保留(没被 shell 展开成空串)" ;;
  *) bad "密码里的 \$3 丢了 —— 这正是本脚本要防的坑" ;;
esac

# ------------------------------------------------------------
echo "▶ 第三十九版核心口径: .env / secrets 里**不得**留明文口令"
if assert_no_plaintext "$APP" "$SEC"; then
  ok ".env 与 secrets 里都没有 SEED_DEMO_PASSWORD"
else
  bad ".env 或 secrets 里仍有明文口令 —— 它会进 PM2 dump(644) 与部署备份"
fi

# ------------------------------------------------------------
echo "▶ 旧部署残留的明文口令行必须被**删掉**(不是替换)"
APP2="$TMP/app2"; mkdir -p "$APP2"
printf 'SEED_DEMO_PASSWORD="oldoldold"\nDATABASE_URL="postgres://x"\n' > "$APP2/.env"
SEC2="$TMP/sec2.env"; printf 'SEED_DEMO_PASSWORD="oldsec"\nAUTH_SECRET="s3cret"\n' > "$SEC2"
APP_DIR="$APP2" SECRETS_BACKUP="$SEC2" DEMO_PW_FILE="$TMP/pw2" SEED_SKIP=1 \
  bash "$SCRIPT" 'newnewnew' >/dev/null 2>&1 || true
if grep -q '^SEED_DEMO_PASSWORD=' "$APP2/.env"; then
  bad ".env 里残留的明文口令没被删掉"
else
  ok ".env 里的残留明文口令已被删除"
fi
if grep -q '^SEED_DEMO_PASSWORD=' "$SEC2"; then
  bad "secrets 里的残留明文口令没被删掉"
else
  ok "secrets 里的残留明文口令已被删除"
fi
grep -q '^DATABASE_URL="postgres://x"$' "$APP2/.env" && ok "DATABASE_URL 没被动" || bad "DATABASE_URL 被改了"
grep -q '^AUTH_SECRET="s3cret"$' "$SEC2" && ok "secrets 里的 AUTH_SECRET 没被动" || bad "AUTH_SECRET 被改了"
GOT2="$(cat "$TMP/pw2" | tr -d '\r\n')"
[ "$GOT2" = 'newnewnew' ] && ok "新密码写进了独立密码文件" || bad "密码文件内容不对" "得到 [$GOT2]"

# ------------------------------------------------------------
echo "▶ 拒绝危险密码 (前后带引号) 且不动任何文件"
APP3="$TMP/app3"; mkdir -p "$APP3"
printf 'DATABASE_URL="postgres://x"\n' > "$APP3/.env"
APP_DIR="$APP3" SECRETS_BACKUP="$TMP/none3.env" DEMO_PW_FILE="$TMP/pw3" SEED_SKIP=1 \
  bash "$SCRIPT" '"quoted"' >/dev/null 2>&1 && bad "带引号的密码应该被拒绝" || ok "带引号的密码被拒绝了"
grep -q '^DATABASE_URL="postgres://x"$' "$APP3/.env" && ok "被拒绝时没有动 .env" || bad "被拒绝却改了 .env"
[ ! -f "$TMP/pw3" ] && ok "被拒绝时没有写密码文件" || bad "被拒绝却写了密码文件"

# ------------------------------------------------------------
echo "▶ PW_FILE 方式: 从文件读密码, 用完即删 (自动化场景不进命令行)"
APP4="$TMP/app4"; mkdir -p "$APP4"
printf 'DATABASE_URL="postgres://x"\n' > "$APP4/.env"
SRC="$TMP/pw-src"; printf '%s' 'FromFile$2026!Zz' > "$SRC"
APP_DIR="$APP4" SECRETS_BACKUP="$TMP/none4.env" DEMO_PW_FILE="$TMP/pw4" SEED_SKIP=1 \
  bash "$SCRIPT" 2>&1 >/dev/null <<< "" || true
# 上面那次是走交互分支(没有终端) → 应当失败; 用 PW_FILE 重跑
APP_DIR="$APP4" SECRETS_BACKUP="$TMP/none4.env" DEMO_PW_FILE="$TMP/pw4" SEED_SKIP=1 \
  PW_FILE="$SRC" bash "$SCRIPT" >/dev/null 2>&1 || true
GOT4="$(cat "$TMP/pw4" 2>/dev/null | tr -d '\r\n')"
[ "$GOT4" = 'FromFile$2026!Zz' ] && ok "PW_FILE 方式写入正确" || bad "PW_FILE 方式写入不对" "得到 [$GOT4]"
[ ! -f "$SRC" ] && ok "密码源文件用完即删" || bad "密码源文件没删(会留在磁盘上)"

# ------------------------------------------------------------
echo "▶ SEED_SKIP=1 时不许碰数据库"
OUT5=$(APP_DIR="$APP2" SECRETS_BACKUP="$TMP/none.env" DEMO_PW_FILE="$TMP/pw9" SEED_SKIP=1 \
       bash "$SCRIPT" 'x9x9x9' 2>&1)
echo "$OUT5" | grep -q "跳过 seed" && ok "跳过 seed 的提示有打出来" || bad "没看到跳过 seed 的提示"
echo "$OUT5" | grep -qi "prisma" && bad "不该出现 prisma 相关输出" || ok "没有碰 prisma"

# ------------------------------------------------------------
echo "▶ 守卫本身有效性 (反证: 检查器遇到明文必须报红)"
# 检查器本身要是恒绿的, 上面那些断言就全是摆设 —— 所以直接往 .env / secrets
# 塞一行明文, 断言检查器**必须**报红。
# (脚本变异版的反证放在 node 守卫 outbound-pii-guard.test.cjs 里 ——
#  那里做字符串变异更可靠, 而这里的脚本一改, 变异锚点就要跟着改, 太脆。)
MUTAPP="$TMP/mutapp"; MUTSEC="$TMP/mutsec.env"
mkdir -p "$MUTAPP"
printf 'DATABASE_URL="postgres://x"\nSEED_DEMO_PASSWORD=Leaked$PlainText\n' > "$MUTAPP/.env"
printf 'AUTH_SECRET="s3cret"\n' > "$MUTSEC"
if assert_no_plaintext "$MUTAPP" "$MUTSEC"; then
  bad "反证失效: .env 里有明文口令, 检查却没报红 —— 守卫恒绿"
else
  ok "反证成立: 检查器抓到了 .env 里的明文口令"
fi
printf 'SEED_DEMO_PASSWORD=Leaked$PlainText\n' > "$MUTSEC"
if assert_no_plaintext "$MUTAPP" "$MUTSEC"; then
  bad "反证失效: secrets 里有明文口令, 检查却没报红"
else
  ok "反证成立: 检查器抓到了 secrets 里的明文口令"
fi

# ------------------------------------------------------------
echo "▶ 另一个反证: 密码被 shell 吃掉时必须能看出来"
BROKEN=$(set +u; PW2="Fake$Pw$3!Aa7Zx"; echo "$PW2")
[ "$BROKEN" != "$PW" ] && ok "反证成立: 双引号写法确实会吃掉 \$3" || bad "反证失效(双引号没吃掉 \$3, 说明测试环境行为不同)"
[ -n "$BROKEN" ] && ok "反证里拿到的是被截短的密码: [$BROKEN]" || bad "反证里拿到的是空串, 说明命令直接失败了"

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
