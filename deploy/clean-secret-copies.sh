#!/usr/bin/env bash
# ============================================================
# clean-secret-copies.sh —— 清理「密钥副本」(每部署一次都必须跑)
# ============================================================
#
# 背景(为什么需要这个脚本):
#   deploy.sh 第 3 步会把整个 $APP_DIR 搬进备份目录 /opt/compliance-saas.bak.*,
#   **.env 也在里面** → 备份目录里躺着一份完整的生产密钥明文。
#   备份保留最近 3 个 → 磁盘上同时存在 4 份明文(.env + secrets 备份 + 3 个 .bak)。
#   而且 /opt 根目录还会攒下历史版本脚本留下的 .env.bak* / .secrets.env.bak* 文件。
#   → **每部署一次就多一份密钥副本**, 密钥轮换时旧副本还留在磁盘上。
#
# 契约:
#   只删「副本」, 永不删「正本」:
#     正本 1 = $APP_DIR/.env           (运行时真正加载的那份)
#     正本 2 = $SECRETS_BACKUP          (跨部署还原用的那一份)
#   判定「某候选文件是不是多余副本」:
#     · 它的每个键都存在于正本            → 是同一份密钥的副本 → 删
#     · 它含有正本没有、且 .env.example 里也没有的键
#                                       → 是**旧配置表**遗留的死值(旧定价变量、
#                                         已迁走的旧密码) → 删(删掉是安全收益)
#     · 它含有 .env.example 里声明、正本却缺的键
#                                       → 正本有缺口, 不确定, **保留并报出来** → 退出码 1
#     · 它非空但一个键都解析不出来        → 没法判断, **保留并报出来** → 退出码 1
#   任何情况下, 下面两个文件**绝不会被删**:
#     $APP_DIR/.env 与 $SECRETS_BACKUP(正本)、任何 .env.example(模板, 无密钥)
#
# 用法:
#   bash deploy/clean-secret-copies.sh [--app-dir DIR] [--secrets-backup FILE]
#                                      [--opt-root DIR] [--dry-run]
#
# 输出(供机器解析, 每行一条):
#   CLEANED <path>              已删除
#   KEPT <path> reason=<原因>   保留(安全阀拦下)
#   ABORT <原因>                正本不可信, 什么都不删
#   RESIDUAL <path>             复查后仍在
#   SUMMARY cleaned=<n> kept=<n> residual=<n>
#
# 退出码:
#   0 = 该清的清干净了, 且复查无残留
#   1 = 有东西被安全阀保留 / 正本不可信 / 复查有残留  → 调用方必须当失败处理
# ============================================================

set -u

APP_DIR="${APP_DIR:-/opt/compliance-saas}"
SECRETS_BACKUP="${SECRETS_BACKUP:-/opt/.compliance-saas.secrets.env}"
OPT_ROOT="${OPT_ROOT:-/opt}"
DRY_RUN=0

while [ $# -gt 0 ]; do
  case "$1" in
    --app-dir)       APP_DIR="${2:-}"; shift 2 ;;
    --secrets-backup) SECRETS_BACKUP="${2:-}"; shift 2 ;;
    --opt-root)      OPT_ROOT="${2:-}"; shift 2 ;;
    --dry-run)       DRY_RUN=1; shift ;;
    -h|--help)       sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
done

LIVE_ENV="$APP_DIR/.env"
ENV_EXAMPLE="$APP_DIR/.env.example"

# ------------------------------------------------------------
# 工具函数
# ------------------------------------------------------------
# 生产 .env 的判据: DATABASE_URL 必须是 postgres:// 开头(dev 是 file://)
is_prod_env() {
  [ -f "$1" ] || return 1
  local db
  db="$(grep -m1 '^DATABASE_URL=' "$1" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  case "$db" in
    postgresql://*|postgres://*) return 0 ;;
    *) return 1 ;;
  esac
}

# 取出一个 env 文件里声明的键名(只取键名, 不碰值)
# ⚠ 去重不用 `sort -u`: Git Bash 的 PATH 里 C:\Windows\System32 排在 /usr/bin 前面,
#   `sort` 会命中 DOS 老工具 sort.exe —— 它不认 -u, 会打印
#   「-uThe system cannot find the file specified.」然后什么都不输出 →
#   键集合变空 → 清理逻辑看起来在跑、其实啥也没判出来(恒绿假象)。用 awk 去重。
env_keys() {
  grep -oE '^[A-Za-z_][A-Za-z0-9_]*=' "$1" 2>/dev/null | sed 's/=$//' | awk '!seen[$0]++'
}

# 列表去重(同上, 不用 sort -u)
uniq_lines() {
  awk '!seen[$0]++'
}

# 列出所有「疑似密钥副本」的候选文件
list_candidates() {
  # (a) 备份目录里的 .env
  #   ⚠ 不用 find: Git Bash 里没有 findutils, `find` 会落到 Windows 自带的
  #   find.exe(那是文本搜索工具, 不是找文件)→ 静默找不到任何东西 → 清理假绿。
  #   这里用纯 shell glob 展开, 跨平台一致。
  for d in "$OPT_ROOT"/compliance-saas.bak.*; do
    [ -d "$d" ] || continue
    for f in "$d"/.env "$d"/*/.env; do
      [ -f "$f" ] || continue
      case "$f" in
        */node_modules/*|*/.next/*) continue ;;
      esac
      printf '%s\n' "$f"
    done
  done
  # (b) /opt 根目录下历史遗留的 .env 备份文件
  #   ⚠ 必须同时列 `.*` 开头的隐藏文件模式: bash 的通配符 `*` **不匹配以点开头的
  #   文件名**(除非模式本身就以字面量点开头) → 只写 `*.env.bak*` 会漏掉
  #   `.compliance-saas.env.bak.*` / `.compliance-saas.secrets.env.bak.*` 这类真身。
  #   (线上那 3 个历史遗留文件全是隐藏文件 —— 漏了就等于没清)
  for f in "$OPT_ROOT"/.env.bak* "$OPT_ROOT"/*.env.bak* "$OPT_ROOT"/.*.env.bak* \
           "$OPT_ROOT"/.secrets.env.* "$OPT_ROOT"/*.secrets.env.* "$OPT_ROOT"/.*.secrets.env.*; do
    [ -f "$f" ] || continue
    printf '%s\n' "$f"
  done
}

CLEANED=0
KEPT=0
RESIDUAL=0

handle_candidate() {
  local f="$1" missing="" dead="" keep="" k
  [ -f "$f" ] || return 0
  # 正本自己永远不碰
  case "$f" in
    "$LIVE_ENV"|"$SECRETS_BACKUP") return 0 ;;
    *.env.example) return 0 ;;
  esac

  local cand_keys
  cand_keys="$(env_keys "$f")"

  # 非空却一个键都解析不出来 → 不敢判断, 保留
  if [ -z "$cand_keys" ] && [ -s "$f" ]; then
    echo "KEPT $f reason=unparseable_nonempty"
    KEPT=$((KEPT+1))
    return 0
  fi

  # 分档: 缺键(正本有它没有 → 没关系) vs 多键(它有正本没有的键)
  while IFS= read -r k; do
    [ -n "$k" ] || continue
    if ! printf '%s\n' "$CANON_KEYS" | grep -qx "$k"; then
      if [ -f "$ENV_EXAMPLE" ] && grep -qE "^$k=" "$ENV_EXAMPLE" 2>/dev/null; then
        # .env.example 声明了它、正本却没有 → 正本有缺口, 保留
        keep="$keep $k"
      else
        # 旧配置表的死值 → 删
        dead="$dead $k"
      fi
    fi
  done <<EOF
$cand_keys
EOF

  if [ -n "$keep" ]; then
    echo "KEPT $f reason=missing_in_canonical($keep )"
    KEPT=$((KEPT+1))
    return 0
  fi

  if [ "$DRY_RUN" -eq 1 ]; then
    if [ -n "$dead" ]; then
      echo "DRYRUN $f reason=dead_keys($dead )"
    else
      echo "DRYRUN $f reason=redundant_copy"
    fi
    return 0
  fi

  if rm -f "$f" 2>/dev/null && [ ! -e "$f" ]; then
    if [ -n "$dead" ]; then
      echo "CLEANED $f reason=dead_keys($dead )"
    else
      echo "CLEANED $f reason=redundant_copy"
    fi
    CLEANED=$((CLEANED+1))
  else
    echo "KEPT $f reason=rm_failed"
    KEPT=$((KEPT+1))
  fi
}

# ------------------------------------------------------------
# 主流程
# ------------------------------------------------------------

# 正本不可信 → 什么都不删(宁可留着副本, 也不能删掉唯一的正本)
if ! is_prod_env "$LIVE_ENV"; then
  echo "ABORT live_env_not_production($LIVE_ENV)"
  echo "SUMMARY cleaned=0 kept=0 residual=0"
  exit 1
fi
if ! is_prod_env "$SECRETS_BACKUP"; then
  echo "ABORT secrets_backup_not_production($SECRETS_BACKUP)"
  echo "SUMMARY cleaned=0 kept=0 residual=0"
  exit 1
fi

CANON_KEYS="$({ env_keys "$LIVE_ENV"; env_keys "$SECRETS_BACKUP"; } | uniq_lines)"

LIST="$(mktemp "${TMPDIR:-/tmp}/zq-secret-copies.XXXXXX" 2>/dev/null || echo "")"
if [ -z "$LIST" ]; then
  echo "ABORT cannot_create_temp_list"
  echo "SUMMARY cleaned=0 kept=0 residual=0"
  exit 1
fi
list_candidates | uniq_lines > "$LIST"

while IFS= read -r f; do
  [ -n "$f" ] || continue
  handle_candidate "$f"
done < "$LIST"

# 复查: 还有候选没清掉吗
# ⚠ dry-run 下什么都不删, 复查必然「有残留」→ 退出码会恒为 1(那就是个坏判据)。
#   所以 dry-run 不做残留复查, 只报告将要清什么。
if [ "$DRY_RUN" -eq 0 ]; then
  list_candidates | uniq_lines > "$LIST.after"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    echo "RESIDUAL $f"
    RESIDUAL=$((RESIDUAL+1))
  done < "$LIST.after"
fi
rm -f "$LIST" "$LIST.after"

echo "SUMMARY cleaned=$CLEANED kept=$KEPT residual=$RESIDUAL"

if [ "$KEPT" -gt 0 ] || [ "$RESIDUAL" -gt 0 ]; then
  exit 1
fi
exit 0
