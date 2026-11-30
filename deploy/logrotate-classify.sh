#!/usr/bin/env bash
# ============================================================
# logrotate 干跑结果分类器
# ============================================================
# 为什么要有这个脚本 (2026-11-21):
#   `logrotate -d /etc/logrotate.d` 非零退出有**三种完全不同的**原因,
#   但退出码只有一个 —— 以前一律打成「请手动查」, 真问题被淹没了:
#
#     ① DUPLICATE   duplicate log entry
#                   两个规则管同一个日志文件 → **整轮轮转都不做**。
#                   这是本平台配置的问题, 必须立刻修。
#
#     ② SYSTEM_PERM insecure permissions
#                   父目录(如 /var/log)**组可写**, logrotate 拒绝轮转
#                   **直接位于该目录下**的文件。
#                   这是服务器既有状态, 与本平台配置无关 ——
#                   本平台的两个 pattern 都在**子目录**里
#                   (/opt/compliance-saas/logs、/var/log/nginx), 不在被跳过的范围。
#                   但后果是真的: auth.log / wtmp 这类**登录审计日志**
#                   永不轮转、会持续增长 → 需要人工确认后收紧 /var/log 权限。
#
#     ③ OURS_PERM   insecure permissions, 但**冲着我们的日志**来
#                   → 影响本平台, 必须处理。
#
#     ④ OTHER       其它 error(语法错、找不到目录…) → 真问题, 人工看。
#
#   判断依据是**输出内容**, 不是退出码 —— ②③混在一起时退出码都非零。
#
# 用法:
#   bash logrotate-classify.sh <干跑输出文件> --category   → 打印类别标记
#   bash logrotate-classify.sh <干跑输出文件> --message    → 打印给运维看的说明
#
# 退出码: 0 = 干跑通过; 1 = 有问题(类别见 --category)
# ============================================================
set -u

LOG_FILE="${1:-}"
MODE="${2:---category}"

if [ -z "$LOG_FILE" ] || [ ! -f "$LOG_FILE" ]; then
  if [ "$MODE" = "--category" ]; then echo "OTHER"; else echo "读不到 logrotate 干跑输出文件: $LOG_FILE"; fi
  exit 1
fi

# ⚠ grep -c 在没有匹配时返回 1(且输出 0), 用 || true 兜住, 避免 set -e 直接退出
DUP=$(grep -ci 'duplicate log entry' "$LOG_FILE" 2>/dev/null || true)
PERM=$(grep -ci 'insecure permissions' "$LOG_FILE" 2>/dev/null || true)
ERRS=$(grep -c '^error:' "$LOG_FILE" 2>/dev/null || true)
DUP=${DUP:-0}; PERM=${PERM:-0}; ERRS=${ERRS:-0}
OTHER=$((ERRS - DUP - PERM))
[ "$OTHER" -lt 0 ] && OTHER=0

# 「冲着我们的日志来」的判定: 权限不安全的那几条里, 有没有提到本平台的路径
# (/opt/compliance-saas/logs 或 /var/log/nginx)
OURS=$(grep -i 'insecure permissions' "$LOG_FILE" 2>/dev/null \
        | grep -ci -e 'compliance-saas' -e 'nginx' || true)
OURS=${OURS:-0}

CATEGORY="OTHER"
if [ "$DUP" -gt 0 ]; then
  CATEGORY="DUPLICATE"
elif [ "$OURS" -gt 0 ]; then
  CATEGORY="OURS_PERM"
elif [ "$PERM" -gt 0 ] && [ "$OTHER" -eq 0 ]; then
  CATEGORY="SYSTEM_PERM"
elif [ "$ERRS" -eq 0 ] && [ "$DUP" -eq 0 ] && [ "$PERM" -eq 0 ]; then
  # 没有 error 行 → 干跑其实是通过的(退出码非零可能来自别的原因)
  CATEGORY="OK"
fi

if [ "$MODE" = "--category" ]; then
  echo "$CATEGORY"
  if [ "$CATEGORY" = "OK" ]; then exit 0; else exit 1; fi
fi

case "$CATEGORY" in
  OK)
    echo "logrotate 整目录干跑通过(无 error 行)"
    ;;
  DUPLICATE)
    echo "logrotate 有**重复登记**(两个规则管同一个日志文件)—— 这会让整轮轮转都不做, 请立刻处理。完整输出: cat $LOG_FILE"
    ;;
  OURS_PERM)
    echo "logrotate 干跑报错, 且**影响到本平台的日志**(父目录权限不安全)—— 请处理。完整输出: cat $LOG_FILE"
    ;;
  SYSTEM_PERM)
    VLOG_PERM=$(stat -c '%A %U %G' /var/log 2>/dev/null || echo "读不到")
    echo "logrotate 整目录干跑未通过, 但原因**与本平台无关**: /var/log 目录权限不安全(现在是: $VLOG_PERM)→ logrotate 跳过直接放在该目录下的系统日志(auth.log/wtmp 等登录审计日志), 这些日志当前**不会轮转**、会持续增长。"
    echo "  本平台的两条规则不在被跳过的范围内(pattern 在 /opt/compliance-saas/logs 与 /var/log/nginx 两个子目录)。若要修系统日志轮转, 需先确认没有采集器依赖 /var/log 的组可写状态, 再执行: sudo chmod 755 /var/log"
    ;;
  *)
    echo "logrotate -d /etc/logrotate.d 没跑通(重复登记 $DUP 条 / 权限不安全 $PERM 条 / 其它错误 $OTHER 条)—— 定时轮转走 /etc/logrotate.conf(它 include 这个目录), 所以定时轮转可能同样失败, 请查: cat $LOG_FILE"
    ;;
esac
exit 0
