#!/bin/bash
# 在服务器上执行的补丁脚本: 补做 7.5(固定 demo 密码) + 7.7(crontab)
# 用法: sudo bash /opt/compliance-saas/deploy/patch-post-deploy.sh
set -e

APP_DIR="/opt/compliance-saas"
SECRETS_BACKUP="/opt/.compliance-saas.secrets.env"
DEMO_PW_FILE="/opt/.compliance-saas.demo-password"

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; RED='\033[0;31m'; NC='\033[0m'
log()  { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[✗]${NC} $1"; exit 1; }

[ "$(id -u)" -ne 0 ] && err "需要 root, 用 sudo bash 跑"
[ -f "$APP_DIR/.env" ] || err "找不到 $APP_DIR/.env"
cd "$APP_DIR"

# 从 .env 取值, 并剥掉外层引号
# 为什么要剥引号: .env 里写成 SEED_DEMO_PASSWORD="abc" 时, 不剥引号会把引号
# 当成密码的一部分 → seed 写入的是带引号的密码, 登录时输不带引号永远失败。
# deploy.sh 7.6 步用的是同一套剥离规则, 两边必须保持一致。
read_env_value() {
  grep "^$1=" "$APP_DIR/.env" 2>/dev/null | head -1 | cut -d= -f2- \
    | tr -d '\r' | sed 's/^["\x27]//; s/["\x27]$//'
}

# ============================================================
# 7.5 固定 demo 账号密码
# ============================================================
echo -e "${BLUE}── 固定 demo 账号密码 ──${NC}"

# ⚠⚠ 2026-12-09 第三十九版: 密码的**唯一存放点**是独立密码文件。
#   原来写进 .env + secrets 备份 —— 那三条泄漏路径(PM2 dump 644 / 部署备份多份副本 /
#   手工改密码落进 .bash_history)线上都真实发生过。这里与 deploy.sh 7.5 步保持一致。
DEMO_PW=$(cat "$DEMO_PW_FILE" 2>/dev/null | tr -d '\r\n' || true)
if [ -z "$DEMO_PW" ]; then
  # 22 位字母数字 (base64 会带出 = + /, 这里过滤掉)
  NEW_DEMO_PW=$(head -c 33 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-22)
  [ -z "$NEW_DEMO_PW" ] && err "生成 demo 密码失败, 请手工写入 $DEMO_PW_FILE 后重跑"
  printf '%s\n' "$NEW_DEMO_PW" > "$DEMO_PW_FILE"
  chmod 600 "$DEMO_PW_FILE"
  DEMO_PW="$NEW_DEMO_PW"
  log "已生成并固定 demo 密码 → $DEMO_PW_FILE (唯一存放点)"
else
  log "demo 密码已在独立密码文件中固定, 保持不变"
fi

# ⚠ 删掉 .env / secrets 里可能残留的旧明文
sed -i '/^SEED_DEMO_PASSWORD=/d' "$APP_DIR/.env" 2>/dev/null || true
if [ -f "$SECRETS_BACKUP" ]; then
  sed -i '/^SEED_DEMO_PASSWORD=/d' "$SECRETS_BACKUP" 2>/dev/null || true
  chmod 600 "$SECRETS_BACKUP"
fi

# 独立密码文件 (root 权限 600), 便于随时查看而不必翻 .env
echo "$DEMO_PW" > "$DEMO_PW_FILE"
chmod 600 "$DEMO_PW_FILE"
log "demo 密码文件: $DEMO_PW_FILE"

# ============================================================
# 立即把密码同步到 demo 账号 (不用等下次 seed)
# ============================================================
# ⚠ 关键 (2026-11-13 修正): prisma db seed 跑的是子进程, 子进程只继承**已导出**
#    的环境变量, 不读 .env 文件。所以必须 `export SEED_DEMO_PASSWORD=<值>`。
#    写成光秃秃的 `export SEED_DEMO_PASSWORD` 导出的是一个**空变量** ——
#    seed 照样看不到密码 → 密码不写库, 而且脚本还会打印「已同步」的假成功。
#    这就是上一版补丁脚本的 bug。
export SEED_DEMO_PASSWORD="$DEMO_PW"

DEMO_EMAIL=$(read_env_value SEED_DEMO_EMAIL)
if [ -n "$DEMO_EMAIL" ]; then
  export SEED_DEMO_EMAIL="$DEMO_EMAIL"
else
  DEMO_EMAIL="demo@example.com"
fi

echo -e "${BLUE}── 同步 demo 账号密码 ──${NC}"
echo "  demo 账号: $DEMO_EMAIL"
echo "  传给 seed 的密码长度: ${#SEED_DEMO_PASSWORD}"

SEED_OUT=$(npx prisma db seed 2>&1) || {
  warn "prisma db seed 执行失败, 输出如下:"
  echo "$SEED_OUT" | tail -15
  err "demo 密码未同步"
}
echo "$SEED_OUT" | grep -E "demo|Seed done" || true

if echo "$SEED_OUT" | grep -q "密码已按 SEED_DEMO_PASSWORD 同步"; then
  log "seed 已确认: demo 密码同步生效"
elif echo "$SEED_OUT" | grep -q "密码未改动"; then
  err "seed 没拿到 SEED_DEMO_PASSWORD (输出显示「密码未改动」) —— 检查密码文件是否有值"
else
  warn "无法从 seed 输出判定同步结果, 请人工登录 demo 账号确认"
fi

# ⚠⚠⚠ 立刻 unset (2026-12-09 第三十九版): 不 unset 的话, 这个变量会留在
#   当前 shell 的环境里, 任何后续命令都可能把它继承进进程快照(PM2 dump 644)。
unset SEED_DEMO_PASSWORD

# ============================================================
# 7.7 定时清理任务
# ============================================================
echo -e "${BLUE}── 配置定时清理任务 ──${NC}"
mkdir -p "$APP_DIR/logs"
CRON_LINE="*/30 * * * * cd $APP_DIR && /usr/bin/env node scripts/cleanup.cjs >> $APP_DIR/logs/cleanup.log 2>&1"
# ⚠ 不能写成 ( crontab -l | grep -v marker ; echo ... ) | crontab -
#   服务器上 root 往往一个 crontab 都没有 → crontab -l 退出码非 0;
#   就算 crontab 存在但为空, grep -v 无输出也退出 1。
#   配合 set -e, 整个脚本会**中断在写 crontab 这一步**, 后面全不跑。
#   正确写法: 旧内容取不出来就当空, 用 awk 过滤, 再拼上新行。
OLD_CRON=$(crontab -l 2>/dev/null || true)
{ printf '%s\n' "$OLD_CRON" | awk 'NF && !/compliance-saas-cleanup/'; echo "$CRON_LINE # compliance-saas-cleanup"; } | crontab -
log "crontab 已配置 (每 30 分钟)"

# ---- 7.9 数据库每日备份 (2026-11-19) ----
# 与 deploy.sh 的 7.9 步同源: 隐私政策对外承诺「备份保留 30 天」, 那就得真有备份在跑。
# 以前这条 cron 只写在 docs/LIGHTHOUSE_DEPLOY.md 的手工步骤里, deploy.sh 从来不装 ——
# 于是「备份保留 30 天」是一句没有备份支撑的空承诺: 磁盘一坏, 全库(用户合规底稿)就没了。
# ⚠ 变量名用 OLD_CRON_BACKUP(不复用 OLD_CRON): crontab.test.sh 会用
#   `sed -n '/^OLD_CRON=/p; ...'` 抽「清理任务那两行」跟本文件逐字比对,
#   复用同名变量会让抽取片段多出两行 → 两边不一致 → 回归红。
BACKUP_CRON_LINE="0 3 * * * cd $APP_DIR && /usr/bin/env bash deploy/backup-db.sh >> $APP_DIR/logs/backup-db.log 2>&1"
OLD_CRON_BACKUP=$(crontab -l 2>/dev/null || true)
{ printf '%s\n' "$OLD_CRON_BACKUP" | awk 'NF && !/compliance-saas-backup/'; echo "$BACKUP_CRON_LINE # compliance-saas-backup"; } | crontab -
BACKUP_CRON_COUNT=$(crontab -l 2>/dev/null | grep -c 'compliance-saas-backup' || true)
if [ "${BACKUP_CRON_COUNT:-0}" -lt 1 ]; then
  warn "数据库备份 cron 配置失败(回读不到条目), 请手动检查: crontab -l"
else
  log "crontab 已配置: 每日 03:00 数据库备份"
fi
if ! command -v pg_dump >/dev/null 2>&1; then
  warn "系统没有 pg_dump, 备份任务会失败 —— 请执行: sudo apt-get install -y postgresql-client"
fi

# 立刻跑一次 cleanup.cjs 的动作挪到「清理备份目录」之后 ——
# 先清再跑, 报出来的数量才是真的(反过来会出现「刚清完又说清了 0 个」)。

# ============================================================
# 补做: 清掉备份目录里残留的用户数据 (2026-11-13 起; 2026-11-19 扩到用户数据)
# ============================================================
# 背景: 部署第 3 步是 `mv "$APP_DIR" "$BACKUP_DIR"` —— 整个应用目录被搬进
#   /opt/compliance-saas.bak.<时间戳>/, **连用户上传的合同原件一起搬走了**
#   (.cache/contract-review/*.docx), 连同 storage/ 里的合规报告与法律文书。
#   备份目录里的合同原件**永远清不掉**。
#   事实: 11/12 部署后 cleanup 报「合同原件 0 个」, 不是本来就没有,
#         而是它们已经躲进备份目录里了 —— 合同原件等于没清。
#   合同原件是用户商业秘密; 合规报告与法律文书含个人信息;
echo -e "${BLUE}── 清理备份目录里的用户数据 ──${NC}"
BAK_CLEANED=0
BAK_SCANNED=0
BAK_USERDATA=0
for d in /opt/compliance-saas.bak.*; do
  [ -d "$d" ] || continue
  BAK_SCANNED=$((BAK_SCANNED + 1))
  CACHE="$d/.cache/contract-review"
  if [ -d "$CACHE" ]; then
    N=$(find "$CACHE" -maxdepth 1 -type f -name '*.docx' 2>/dev/null | wc -l)
    if [ "${N:-0}" -gt 0 ]; then
      find "$CACHE" -maxdepth 1 -type f -name '*.docx' -delete 2>/dev/null || true
      BAK_CLEANED=$((BAK_CLEANED + N))
    fi
  fi
  # 合规报告 / 法律文书: 同样是用户数据, 备份目录里不该留。
  # ⚠ 保护阀: 线上 $APP_DIR/storage 整个不见了, 说明部署正在进行中
  #   (第 3 步刚把应用目录搬走, 第 4.1b 步还没还原) —— 这时备份目录里的那份
  #   **可能是唯一的一份**, 绝对不能删, 这次先跳过, 下次再清。
  if [ -d "$APP_DIR/storage" ]; then
    for sub in reports legal; do
      SD="$d/storage/$sub"
      [ -d "$SD" ] || continue
      N=$(find "$SD" -type f \( -name '*.pdf' -o -name '*.docx' \) 2>/dev/null | wc -l)
      if [ "${N:-0}" -gt 0 ]; then
        find "$SD" -type f \( -name '*.pdf' -o -name '*.docx' \) -delete 2>/dev/null || true
        BAK_USERDATA=$((BAK_USERDATA + N))
      fi
    done
  else
    warn "线上 $APP_DIR/storage 不存在(可能正在部署) —— 备份目录里的用户数据这次先不删"
  fi
done
log "扫了 $BAK_SCANNED 个备份目录, 清掉合同原件 $BAK_CLEANED 个, 清掉用户数据 $BAK_USERDATA 个"

# 立刻跑一次 cleanup.cjs, 顺便验证脚本能通
if node scripts/cleanup.cjs; then
  log "cleanup.cjs 执行成功"
else
  warn "cleanup.cjs 返回非 0, 检查 $APP_DIR/logs/cleanup.log"
fi

# ============================================================
# 补做: 保留期策略表自检 (2026-11-19)
# ============================================================
# 保留期口径只有一个来源: scripts/retention-policy.cjs。
# 这里自检一下 —— 口径坏了(比如有人把备份保留期从 30 天改成 7 天),
# 清理脚本就会按错的口径删数据。
echo -e "${BLUE}── 保留期策略表自检 ──${NC}"
if [ -f "$APP_DIR/scripts/retention-policy.cjs" ]; then
  if node "$APP_DIR/scripts/retention-policy.cjs" --check; then
    log "保留期策略表自检通过"
  else
    err "保留期策略表自检失败 —— 口径有问题, 清理脚本会按错的口径删数据"
  fi
else
  warn "没有 scripts/retention-policy.cjs —— 保留期策略表缺失, 请随下一次部署补上"
fi

# ============================================================
# 补做: 日志轮转 (2026-11-19, 风险 #8)
# ============================================================
# 应用日志(PM2 out/err、cleanup.log)和 nginx 日志以前都没有轮转规则 ——
# 日志目录一直涨, 磁盘满了整台机器的服务一起挂。
# 保留 90 天, 与隐私政策「日志信息保留 90 天」一致。
echo -e "${BLUE}── 安装日志轮转规则 ──${NC}"
LOGROTATE_SRC="$APP_DIR/deploy/logrotate-compliance-saas.conf"
LOGROTATE_DST="/etc/logrotate.d/compliance-saas"
if [ ! -f "$LOGROTATE_SRC" ]; then
  warn "没有 deploy/logrotate-compliance-saas.conf —— 日志不会轮转, 请随下一次部署补上"
elif ! command -v logrotate >/dev/null 2>&1; then
  warn "系统没装 logrotate, 跳过(装上后重跑本脚本)"
else
  mkdir -p /etc/logrotate.d
  # nginx 日志: 系统自带规则的话**不能两个配置同时管同一个文件** ——
  # logrotate 会报 "duplicate log entry" 然后**整轮轮转都不做**
  # (不只是 nginx 不转, 是所有服务的日志都不转)。所以先把占着的挪开。
  #
  # ⚠ 挪开的**目录**必须在 /etc/logrotate.d 外面 (2026-11-21 同步 deploy.sh 的修法):
  #   logrotate 会解析该目录下**所有**文件, 只有扩展名落在 taboo 列表里的才跳过
  #   (.disabled / .rpmsave / .dpkg-old / ~ …)。
  #   只给文件名加后缀 `.disabled-by-compliance-saas` —— 那个扩展名**不在**
  #   taboo 列表里 → logrotate 照样解析它 → "duplicate log entry" → **整轮轮转都不做**。
  #   而且每次部署都会再挪一次, 后缀越加越长。
  NGINX_STASH_DIR="/etc/logrotate.d.disabled-by-compliance-saas"
  mkdir -p "$NGINX_STASH_DIR"
  NGINX_MOVED=""
  for f in /etc/logrotate.d/*; do
    [ -f "$f" ] || continue
    base=$(basename "$f")
    dest="$NGINX_STASH_DIR/$base"
    # 我们自己上一版留下的: **纯垃圾**, 直接删(马上会重装一份新的)
    case "$base" in
      compliance-saas|compliance-saas.*)
        rm -f "$f" 2>/dev/null || true
        continue
        ;;
    esac
    # 之前版本用「加后缀」方式挪开、仍留在 /etc/logrotate.d 里的文件 —— 也要挪出去
    case "$base" in
      *disabled-by-compliance-saas*)
        rm -f "$dest" 2>/dev/null || true
        mv "$f" "$dest" 2>/dev/null || true
        NGINX_MOVED="${NGINX_MOVED} $base"
        continue
        ;;
    esac
    if grep -q '/var/log/nginx' "$f" 2>/dev/null; then
      rm -f "$dest" 2>/dev/null || true
      mv "$f" "$dest" 2>/dev/null || true
      NGINX_MOVED="${NGINX_MOVED} $base"
    fi
  done
  if [ -n "$NGINX_MOVED" ]; then
    log "已把系统自带的 nginx 轮转规则挪出 /etc/logrotate.d:${NGINX_MOVED} → $NGINX_STASH_DIR(挪回去即可恢复)"
  fi
  if grep -q '/var/log/nginx' /etc/logrotate.conf 2>/dev/null; then
    sed '/# --- BEGIN nginx ---/,/# --- END nginx ---/d' "$LOGROTATE_SRC" \
      | sed "s#/opt/compliance-saas#${APP_DIR}#g" > "$LOGROTATE_DST"
    warn "/etc/logrotate.conf 里已包含 nginx 规则 —— 只安装应用日志的轮转, nginx 沿用系统配置"
  else
    sed "s#/opt/compliance-saas#${APP_DIR}#g" "$LOGROTATE_SRC" > "$LOGROTATE_DST"
    log "已安装 nginx 日志的轮转规则(90 天)"
  fi
  chmod 644 "$LOGROTATE_DST"
  if logrotate -d "$LOGROTATE_DST" >/dev/null 2>&1; then
    log "logrotate 配置语法校验通过"
  else
    warn "logrotate -d 校验报错, 请手动查: logrotate -d $LOGROTATE_DST"
  fi
  # 整目录干跑: 失败原因要分类(与 deploy.sh 用同一个分类器, 单一事实源)。
  #   2026-11-21 实测: 线上干跑非零退出的真因是 /var/log 目录**组可写**,
  #   logrotate 跳过直接放在该目录下的系统日志(auth.log/wtmp 等登录审计)——
  #   与本平台配置无关(我们的 pattern 在两个子目录里), 但那些系统日志
  #   当前**不会轮转**、会持续增长。
  LOGROTATE_CLASSIFY="$APP_DIR/deploy/logrotate-classify.sh"
  LOGROTATE_DIR_LOG="/tmp/logrotate-dir-check.log"
  if logrotate -d /etc/logrotate.d >"$LOGROTATE_DIR_LOG" 2>&1; then
    log "logrotate 整目录干跑通过"
  elif [ -f "$LOGROTATE_CLASSIFY" ]; then
    # ⚠ --category 在「有问题」时退出码是 1, 兜底必须用 `|| true`(保留 stdout);
    #   写成 `|| echo "OTHER"` 会把 "OTHER" 追加到 stdout, 变量变成两行, 比较永远不相等
    ROTATE_CATEGORY=$(bash "$LOGROTATE_CLASSIFY" "$LOGROTATE_DIR_LOG" --category 2>/dev/null) || true
    if [ -z "$ROTATE_CATEGORY" ]; then
      ROTATE_CATEGORY="OTHER"
    fi
    if [ "$ROTATE_CATEGORY" = "OK" ]; then
      log "logrotate 整目录干跑通过"
    else
      bash "$LOGROTATE_CLASSIFY" "$LOGROTATE_DIR_LOG" --message 2>/dev/null \
        | while IFS= read -r LINE; do warn "$LINE"; done
    fi
  else
    warn "logrotate -d /etc/logrotate.d 没跑通 —— 定时轮转走 /etc/logrotate.conf(它 include 这个目录), 所以定时轮转可能同样失败, 请查: cat $LOGROTATE_DIR_LOG"
  fi
  if grep -q 'logs/\*\.log' "$LOGROTATE_DST" 2>/dev/null; then
    log "已回读确认: 日志轮转规则在位 ($LOGROTATE_DST)"
  else
    warn "回读不到日志轮转规则, 请手动检查 $LOGROTATE_DST"
  fi
fi

# ============================================================
# 自检
# ============================================================
echo ""
echo -e "${GREEN}════ 补丁完成 ════${NC}"
echo -e "${BLUE}自检:${NC}"
if [ -f "$DEMO_PW_FILE" ] && [ -n "$(cat "$DEMO_PW_FILE" 2>/dev/null | tr -d '\r\n')" ]; then
  log "密码文件存在且非空 ($DEMO_PW_FILE) —— 这是 demo 密码的唯一存放点"
else
  err "密码文件不存在或为空"
fi
# ⚠ 旧部署遗留检查: .env / secrets 里不该再有明文口令
if grep -q '^SEED_DEMO_PASSWORD=' "$APP_DIR/.env" 2>/dev/null; then
  err "$APP_DIR/.env 里仍有 SEED_DEMO_PASSWORD —— 它会进 PM2 dump 与部署备份, 必须删掉"
else
  log ".env 里没有 SEED_DEMO_PASSWORD(符合第三十九版口径)"
fi
# 回读 crontab 确认真的装上了(静默失败过一次, 必须回读)
CRON_COUNT=$(crontab -l 2>/dev/null | grep -c 'compliance-saas-cleanup' || true)
if [ "${CRON_COUNT:-0}" -ge 1 ]; then
  log "crontab 已配置"
else
  err "crontab 未配置"
fi

echo ""
echo "demo 账号: $DEMO_EMAIL"
echo "demo 密码: sudo cat $DEMO_PW_FILE"
echo "crontab:   $(crontab -l 2>/dev/null | grep compliance-saas-cleanup)"
