#!/bin/bash
# ============================================================
# 设置/创建管理员账号 (2026-11-16)
#
# 用法:
#   sudo bash /opt/compliance-saas/deploy/set-admin-account.sh
#   → 读一次性种子文件 deploy/admin-seed.env(随部署包带上来), 用完即删
#
#   sudo bash /opt/compliance-saas/deploy/set-admin-account.sh '邮箱' '密码'
#   → 手工指定(密码请用**单引号**, 双引号会让 $ 被 shell 吃掉)
#
# 做了什么:
#   1. 把 SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD 写进 .env 与 secrets 备份
#      (secrets 备份那处必须写: deploy.sh 每次部署会从它还原 .env,
#       不写的话下次部署就把管理员密码抹回旧的)
#   2. 立刻跑 prisma db seed → seed 造出/更新 SUPER_ADMIN 账号(密码是 bcrypt 存库的)
#   3. 密码另存 /opt/.compliance-saas.admin-password (600, root)
#   4. **删掉一次性种子文件** —— 明文不该在服务器上多躺一天
#
# ★ 密码全程不经 shell 解析:
#   密码里带 $ 时, sed "s|...|$3IVl418|" 会被 shell 展开成空串, 少一截还不报错。
#   所以这里用 awk 从**文件**读值重写 .env, 写完逐字节回读比对。
#
# ★ 为什么管理员要单独建, 不能把 demo 提权:
#   demo 账号的密码是公开的(验收脚本每次都在用), 提权等于把整个后台交给
#   任何知道那串字的人。管理员必须是独立账号 + 独立强密码。
# ============================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/compliance-saas}"
SECRETS_BACKUP="${SECRETS_BACKUP:-/opt/.compliance-saas.secrets.env}"
ADMIN_PW_FILE="${ADMIN_PW_FILE:-/opt/.compliance-saas.admin-password}"
ENV_FILE="$APP_DIR/.env"
SEED_FILE="$APP_DIR/deploy/admin-seed.env"
SEED_SKIP="${SEED_SKIP:-0}"

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; RED='\033[0;31m'; NC='\033[0m'
log()  { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[✗]${NC} $1"; exit 1; }

[ -f "$ENV_FILE" ] || err "找不到 $ENV_FILE, 没动任何文件"

# ------------------------------------------------------------
# 1. 拿邮箱和密码
# ------------------------------------------------------------
ADMIN_EMAIL=""; ADMIN_PW=""
if [ "$#" -ge 2 ]; then
  ADMIN_EMAIL="$1"; ADMIN_PW="$2"
  echo -e "${BLUE}── 用命令行参数提供的凭据 ──${NC}"
elif [ -f "$SEED_FILE" ]; then
  # 一次性种子文件(随包带上来)
  ADMIN_EMAIL="$(grep '^SEED_ADMIN_EMAIL=' "$SEED_FILE" | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^["\x27]//; s/["\x27]$//')"
  ADMIN_PW="$(grep '^SEED_ADMIN_PASSWORD=' "$SEED_FILE" | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^["\x27]//; s/["\x27]$//')"
  echo -e "${BLUE}── 读一次性种子文件 ──${NC}"
else
  err "没有一次性种子文件($SEED_FILE), 也没给参数。用法: bash $0 '邮箱' '密码'"
fi

[ -n "$ADMIN_EMAIL" ] || err "管理员邮箱为空, 没动任何文件"
[ -n "$ADMIN_PW" ] || err "管理员密码为空, 没动任何文件"
case "$ADMIN_EMAIL" in
  *@*.*) : ;;
  *) err "管理员邮箱不像样($ADMIN_EMAIL), 没动任何文件" ;;
esac
case "$ADMIN_PW" in
  \"*|\'*) err "密码不能以引号开头/结尾(会被 .env 解析规则切掉), 没动任何文件" ;;
esac

echo "  管理员邮箱: $ADMIN_EMAIL"
echo "  密码长度: ${#ADMIN_PW}"

# ------------------------------------------------------------
# 2. 写 .env + secrets 备份(从文件读值, 写完回读比对)
# ------------------------------------------------------------
TMP_PW="$(mktemp)"; chmod 600 "$TMP_PW"; printf '%s' "$ADMIN_PW" > "$TMP_PW"
TMP_MAIL="$(mktemp)"; chmod 600 "$TMP_MAIL"; printf '%s' "$ADMIN_EMAIL" > "$TMP_MAIL"
trap 'rm -f "$TMP_PW" "$TMP_MAIL" 2>/dev/null || true' EXIT

# 用 awk 从**文件**读值, 重写某一行(没有则追加)
write_kv() {
  local target="$1" key="$2" valfile="$3" tmp
  [ -f "$target" ] || { : > "$target"; }
  tmp="$(mktemp)"
  awk -v key="$key" -v valfile="$valfile" '
    BEGIN { while ((getline line < valfile) > 0) v = line; close(valfile) }
    index($0, key "=") == 1 { print key "=" v; found = 1; next }
    { print }
    END { if (!found) print key "=" v }
  ' "$target" > "$tmp"
  cat "$tmp" > "$target"
  rm -f "$tmp"
}
# 回读比对: 写进去的必须和要写的一模一样(静默写错是最坏的失败方式)
verify_kv() {
  local got
  got="$(grep "^$2=" "$1" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r' || true)"
  [ "$got" = "$3" ] || err "回读比对失败: $1 里 $2 的值和要写的不一致(长度 ${#got} vs ${#3})"
  log "回读比对通过: $1 的 $2"
}

for f in "$ENV_FILE" "$SECRETS_BACKUP"; do
  if [ "$f" = "$SECRETS_BACKUP" ] && [ ! -f "$f" ]; then
    warn "secrets 备份不存在($f), 跳过 —— 下次部署还原 .env 时管理员密码会回退"
    continue
  fi
  write_kv "$f" "SEED_ADMIN_EMAIL"   "$TMP_MAIL"
  verify_kv "$f" "SEED_ADMIN_EMAIL"   "$ADMIN_EMAIL"
  write_kv "$f" "SEED_ADMIN_PASSWORD" "$TMP_PW"
  verify_kv "$f" "SEED_ADMIN_PASSWORD" "$ADMIN_PW"
  chmod 600 "$f"
done

# 独立密码文件(root 600), 便于随时查看
printf '%s\n' "$ADMIN_PW" > "$ADMIN_PW_FILE"
chmod 600 "$ADMIN_PW_FILE"
[ "$(cat "$ADMIN_PW_FILE" | tr -d '\r\n')" = "$ADMIN_PW" ] || err "回读比对失败: $ADMIN_PW_FILE 内容不一致"
log "回读比对通过: $ADMIN_PW_FILE"

# ------------------------------------------------------------
# 2.5 立刻删掉一次性种子文件
#
# ★ 放在这里, 不放在最后: 凭据已经**持久化**到 .env / secrets 备份 / 密码文件,
#   种子文件就是多余的一份明文副本 —— 明文在服务器上多躺一秒都是风险。
#   放在写入+校验之后, 是为了「写失败时文件还在, 凭据不丢」;
#   放在 seed 之后就不行了 —— seed 失败会带着明文文件一起留在服务器上。
# ------------------------------------------------------------
if [ -f "$SEED_FILE" ]; then
  rm -f "$SEED_FILE"
  log "已删除一次性种子文件(明文不该在服务器上多躺): $SEED_FILE"
fi

# ------------------------------------------------------------
# 3. 造出 SUPER_ADMIN (跑 seed)
# ------------------------------------------------------------
if [ "$SEED_SKIP" = "1" ]; then
  warn "SEED_SKIP=1, 跳过 seed (本地测试模式)"
  exit 0
fi

[ "$(id -u)" -eq 0 ] || err "需要 root(跑 prisma db seed), 用 sudo bash 跑"

echo -e "${BLUE}── 同步管理员账号 ──${NC}"
# ⚠ prisma db seed 是子进程, **只继承已导出的环境变量**, 不读 .env 文件。
#    写成光秃秃的 `export SEED_ADMIN_PASSWORD` 导出的是**空变量** →
#    seed 看不到密码 → 账号密码不写库, 而脚本还会打印「已同步」的假成功。
export SEED_ADMIN_EMAIL="$ADMIN_EMAIL"
export SEED_ADMIN_PASSWORD="$ADMIN_PW"

cd "$APP_DIR"
SEED_OUT="$(npx prisma db seed 2>&1)" || {
  warn "prisma db seed 执行失败, 输出如下:"
  echo "$SEED_OUT" | tail -15
  err "管理员账号未同步"
}
echo "$SEED_OUT" | grep -E "管理员|demo|Seed done" || true

if echo "$SEED_OUT" | grep -q "管理员已同步"; then
  log "seed 已确认: 管理员密码同步生效"
elif echo "$SEED_OUT" | grep -q "跳过管理员创建"; then
  err "seed 跳过了管理员创建 —— 它没拿到 SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD"
else
  warn "无法从 seed 输出判定同步结果, 请人工登录管理员账号确认"
fi

# ------------------------------------------------------------
# 4. 收尾
# ------------------------------------------------------------
echo ""
echo -e "${GREEN}════ 完成 ════${NC}"
echo "  管理员账号: $ADMIN_EMAIL"
echo "  查看密码:   sudo cat $ADMIN_PW_FILE"
echo "  登录入口:   https://zqzxfsbd.cn/login"
echo "  ⚠ 这个账号是 SUPER_ADMIN, 密码别外传"
