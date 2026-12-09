#!/bin/bash
# ============================================================
# 设置 demo 账号密码 (2026-11-16 初始; 2026-12-09 第三十九版改)
# ============================================================
#
# 用法:
#   sudo bash /opt/compliance-saas/deploy/set-demo-password.sh
#   → 弹出隐藏输入框, 粘贴密码回车即可 (推荐, 密码不进 shell 历史)
#
#   sudo bash /opt/compliance-saas/deploy/set-demo-password.sh '密码'
#   → 自动化用。⚠ 密码里有 $ @ 等字符时必须用**单引号**, 双引号会被 shell 吃掉。
#   ⚠⚠ 命令行传参的密码会落进 root 的 .bash_history —— 自动化场景请改用
#      「把密码写进一个 600 权限的临时文件, 再用 PW_FILE=<路径> 调用」。
#
# ⚠⚠⚠ 2026-12-09 第三十九版: 密码的**唯一存放点**是独立密码文件
#   /opt/.compliance-saas.demo-password (root:root 600)。
#
#   原来写在 .env 的 SEED_DEMO_PASSWORD 有三条真实泄漏路径(线上都发生过):
#     ① .env → Next.js 运行时环境变量 → PM2 继承 → `pm2 save` 写进
#        /root/.pm2/dump.pm2 (权限 **644**, 本地任何用户可读);
#     ② .env → secrets 备份 + 随 APP_DIR 搬进 .bak 部署备份
#        (线上曾有 3 个 .bak 各带一份明文副本);
#     ③ 运维手工改密码时密码值出现在命令行 → 落进 root 的 .bash_history
#        (线上实测第 990 行命中)。
#
#   现在: 不写 .env、不写 secrets、不进部署备份; seed 需要的
#   SEED_DEMO_PASSWORD 由本脚本**临时 export**, 跑完立刻 unset。
#
# 做了什么:
#   1. /opt/.compliance-saas.demo-password   的密码值 (600, root)
#   2. **删掉** .env / secrets 里可能残留的 SEED_DEMO_PASSWORD (旧部署)
#   3. 立刻跑一次 prisma db seed → 密码**马上**生效, 不用等下次部署
#
# ★ 为什么密码全程不经过 shell 解析:
#   密码里带 $ 时, `sed "s|...|$3IVl418|"` 里的 $3 会被 shell 当成位置参数展开成空串,
#   写进去的密码少一截, 而且**不报错** —— 症状是「明明改了密码却登不进去」。
#   所以这里: 用 printf '%s' 写文件(密码是变量, 只展开一次, 不做二次解析),
#             最后**回读比对**, 写错立刻报错。
#
# ★ 为什么必须回读比对:
#   静默写错是最坏的失败方式 —— 脚本报「成功」, 但密码没进去。
#   所以写完回读一次, 逐字节比对, 对不上就 exit 1。
# ============================================================
set -euo pipefail

# 路径做成可覆盖(本地测试用假目录, 不碰真实生产路径)
APP_DIR="${APP_DIR:-/opt/compliance-saas}"
SECRETS_BACKUP="${SECRETS_BACKUP:-/opt/.compliance-saas.secrets.env}"
DEMO_PW_FILE="${DEMO_PW_FILE:-/opt/.compliance-saas.demo-password}"
ENV_FILE="$APP_DIR/.env"
SEED_SKIP="${SEED_SKIP:-0}"     # 1 = 只写文件, 不跑 seed(本地测试用)
# PW_FILE: 从文件读密码(自动化用, 不进命令行 → 不进 shell 历史)
PW_FILE="${PW_FILE:-}"

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; RED='\033[0;31m'; NC='\033[0m'
log()  { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err() { echo -e "${RED}[✗]${NC} $1"; exit 1; }

# ------------------------------------------------------------
# 1. 拿密码
# ------------------------------------------------------------
if [ -n "$PW_FILE" ]; then
  [ -f "$PW_FILE" ] || err "PW_FILE 指定的文件不存在: $PW_FILE"
  PW=$(cat "$PW_FILE" | tr -d '\r\n')
  echo -e "${BLUE}── 从文件读取密码 ──${NC}"
  rm -f "$PW_FILE"   # 用完即删
elif [ "$#" -ge 1 ]; then
  PW="$1"
  echo -e "${BLUE}── 用命令行参数提供的密码 ──${NC}"
  echo -e "${YELLOW}[!] 命令行传参的密码会落进 shell 历史 —— 自动化请改用 PW_FILE=<路径>${NC}"
elif [ -t 0 ]; then
  echo -e "${BLUE}── 请输入新的 demo 密码 (输入不回显) ──${NC}"
  read -r -s -p "demo 密码: " PW
  echo
  read -r -s -p "再输一次确认:  " PW2
  echo
  [ "$PW" = "$PW2" ] || err "两次输入不一致, 没动任何文件"
else
  err "没有终端可以交互输入, 请用 PW_FILE=<路径> 调用"
fi

[ -n "$PW" ] || err "密码为空, 没动任何文件"
# 前后带引号会被 .env 解析规则切掉 → 直接拒绝
case "$PW" in
  \"*|\'*) err "密码不能以引号开头/结尾(会被 .env 解析规则切掉), 没动任何文件" ;;
esac
# 不能含换行(一行密码的前提)
case "$PW" in
  *$'\n'*) err "密码不能含换行, 没动任何文件" ;;
esac

echo "密码长度: ${#PW}"

# ------------------------------------------------------------
# 2. 写文件 + 回读比对
# ------------------------------------------------------------

# 把密码写进一个临时文件(权限 600), 后续都用文件传值, 不进命令行
TMP_PW="$(mktemp)"
chmod 600 "$TMP_PW"
printf '%s' "$PW" > "$TMP_PW"
cleanup() { rm -f "$TMP_PW" 2>/dev/null || true; }
trap cleanup EXIT

# 独立密码文件 (唯一存放点)
printf '%s\n' "$PW" > "$DEMO_PW_FILE"
chmod 600 "$DEMO_PW_FILE"
PW_FILE_GOT="$(cat "$DEMO_PW_FILE" | tr -d '\r\n')"
[ "$PW_FILE_GOT" = "$PW" ] || err "回读比对失败: $DEMO_PW_FILE 的内容不一致"
log "回读比对通过: $DEMO_PW_FILE"

# ⚠ 删掉 .env / secrets 里可能残留的旧明文(旧部署遗留)
if [ -f "$ENV_FILE" ]; then
  if grep -q '^SEED_DEMO_PASSWORD=' "$ENV_FILE"; then
    sed -i '/^SEED_DEMO_PASSWORD=/d' "$ENV_FILE"
    log "已从 $ENV_FILE 删除残留的 SEED_DEMO_PASSWORD(它会进 PM2 dump / 部署备份)"
  fi
fi
if [ -f "$SECRETS_BACKUP" ]; then
  if grep -q '^SEED_DEMO_PASSWORD=' "$SECRETS_BACKUP"; then
    sed -i '/^SEED_DEMO_PASSWORD=/d' "$SECRETS_BACKUP"
    chmod 600 "$SECRETS_BACKUP"
    log "已从 $SECRETS_BACKUP 删除残留的 SEED_DEMO_PASSWORD"
  fi
fi

# ------------------------------------------------------------
# 3. 立刻同步进数据库
# ------------------------------------------------------------
if [ "$SEED_SKIP" = "1" ]; then
  warn "SEED_SKIP=1, 跳过 seed (本地测试模式)"
  exit 0
fi

[ "$(id -u)" -eq 0 ] || err "需要 root(跑 prisma db seed), 用 sudo bash 跑"

echo -e "${BLUE}── 同步 demo 账号密码 ──${NC}"

# ⚠ 关键: prisma db seed 是子进程, **只继承已导出的环境变量**, 不读 .env 文件。
#    写成光秃秃的 `export SEED_DEMO_PASSWORD` 导出的是个**空变量** ——
#    seed 看不到密码 → 密码不写库, 而脚本还会打印「已同步」的假成功。
export SEED_DEMO_PASSWORD="$PW"

DEMO_EMAIL="$(grep '^SEED_DEMO_EMAIL=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^["\x27]//; s/["\x27]$//' || true)"
if [ -n "$DEMO_EMAIL" ]; then
  export SEED_DEMO_EMAIL="$DEMO_EMAIL"
else
  DEMO_EMAIL="demo@example.com"
fi

echo "  demo 账号: $DEMO_EMAIL"
echo "  传给 seed 的密码长度: ${#SEED_DEMO_PASSWORD}"

cd "$APP_DIR"
SEED_OUT="$(npx prisma db seed 2>&1)" || {
  warn "prisma db seed 执行失败, 输出如下:"
  echo "$SEED_OUT" | tail -15
  err "demo 密码未同步"
}
echo "$SEED_OUT" | grep -E "demo|Seed done" || true

if echo "$SEED_OUT" | grep -q "密码已按 SEED_DEMO_PASSWORD 同步"; then
  log "seed 已确认: demo 密码同步生效"
elif echo "$SEED_OUT" | grep -q "密码未改动"; then
  err "seed 没拿到 SEED_DEMO_PASSWORD(输出显示「密码未改动」) —— 密码未变更"
else
  warn "无法从 seed 输出判定同步结果, 请人工登录 demo 账号确认"
fi

# ⚠⚠⚠ 立刻 unset: 否则这个变量会继续留在当前 shell 的环境里 ——
#   任何后续命令(尤其 pm2 start / pm2 save)都可能把它继承进进程快照。
unset SEED_DEMO_PASSWORD

echo ""
echo -e "${GREEN}════ 完成 ════${NC}"
echo "  demo 账号: $DEMO_EMAIL"
echo "  查看密码: sudo cat $DEMO_PW_FILE"
echo "  (密码只写在 $DEMO_PW_FILE 一处, root 600; 不在 .env / secrets / 部署备份里)"
echo "  下次部署不会把它改回去 —— deploy.sh 7.5/7.6 会从同一个文件读出来再同步一次"
