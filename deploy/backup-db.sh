#!/usr/bin/env bash
# 数据库每日备份 + 保留 30 天(对齐隐私政策「备份保留 30 天」的对外承诺)
# 建议加到 crontab:  0 3 * * *  /opt/compliance-saas/deploy/backup-db.sh
set -euo pipefail

# 备份文件里是**整库数据**(含姓名、身份证号、合同内容等个人信息)。
# 默认 umask 022 会把 .sql.gz 造成 644 —— 服务器上任何用户都能读。
# 这里直接压到 077: 只有 root 能读备份文件。
umask 077

APP_DIR=${APP_DIR:-/opt/compliance-saas}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/compliance}

# ============================================================
# 保留期: **只有一个数据源** —— scripts/retention-policy.cjs
# ============================================================
# 为什么不再在这里写死 KEEP_DAYS=7:
#   隐私政策对外承诺「备份保留 30 天」(src/app/marketing/privacy/page.tsx),
#   而这个脚本原来只留 7 天 —— 对不上。备份里是**整库数据**(含个人信息),
#   留得比承诺久, 就等于把「注销后 30 天内清除」这条承诺架空了。
#   以前期限散在好几个地方各写各的, 改一处忘一处就出事;
#   现在期限只在 scripts/retention-policy.cjs 里定义一次, 这里读它。
#
# 读不到策略表时退回 30 天: 宁可多留备份, 也不能把承诺悄悄缩成 7 天。
POLICY_KEEP_DAYS=""
if [ -f "$APP_DIR/scripts/retention-policy.cjs" ] && command -v node >/dev/null 2>&1; then
  POLICY_KEEP_DAYS=$(node "$APP_DIR/scripts/retention-policy.cjs" --get db-backups.retentionDays 2>/dev/null || true)
fi
case "$POLICY_KEEP_DAYS" in
  '' | *[!0-9]*) POLICY_KEEP_DAYS=30 ;;
esac

# 运维显式覆盖优先(应急: 磁盘紧张时手动改成 3)
if [ -n "${KEEP_DAYS:-}" ]; then
  EFFECTIVE_KEEP_DAYS="$KEEP_DAYS"
  KEEP_SOURCE="环境变量 KEEP_DAYS 覆盖"
else
  EFFECTIVE_KEEP_DAYS="$POLICY_KEEP_DAYS"
  KEEP_SOURCE="scripts/retention-policy.cjs 的 db-backups.retentionDays"
fi
case "$EFFECTIVE_KEEP_DAYS" in
  '' | *[!0-9]*) EFFECTIVE_KEEP_DAYS=30; KEEP_SOURCE="兜底默认值" ;;
esac

# 打印实际生效的保留期 —— 事后核对「到底留了几天」只能看这一行,
# 以前脚本只写死 7, 没人知道线上留的是几天。
echo "[$(date)] 备份保留期: ${EFFECTIVE_KEEP_DAYS} 天 (来源: ${KEEP_SOURCE}; 策略表口径 ${POLICY_KEEP_DAYS} 天)"

mkdir -p "$BACKUP_DIR"
TS=$(date +%Y%m%d_%H%M%S)
FILE="$BACKUP_DIR/compliance_${TS}.sql.gz"

# 从 .env 读 DB 密码
DB_URL=$(grep -E '^DATABASE_URL=' "$APP_DIR/.env" | head -1 | cut -d= -f2-)
# 解析 user / pass / host / db
USER=$(echo "$DB_URL" | sed -nE 's|.*://([^:]+):.*|\1|p')
PASS=$(echo "$DB_URL" | sed -nE 's|.*://[^:]+:([^@]+)@.*|\1|p')
HOST=$(echo "$DB_URL" | sed -nE 's|.*@([^:/]+).*|\1|p')
DB=$(  echo "$DB_URL" | sed -nE 's|.*/([^?]+).*|\1|p')

PGPASSWORD="$PASS" pg_dump -U "$USER" -h "$HOST" -d "$DB" --no-owner --clean | gzip > "$FILE"
echo "[$(date)] backup ok: $FILE ($(du -h "$FILE" | cut -f1))"

# 清理超过保留期的旧备份
find "$BACKUP_DIR" -name "compliance_*.sql.gz" -mtime +$EFFECTIVE_KEEP_DAYS -delete
echo "[$(date)] cleanup done (keep last $EFFECTIVE_KEEP_DAYS days)"

# 列出当前所有备份
ls -lh "$BACKUP_DIR" | tail -10
