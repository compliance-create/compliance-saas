#!/usr/bin/env bash
# ============================================================
# 部署脚本 · 应用日志跨部署保留守卫 (2026-11-21)
# ============================================================
# 守什么:
#   2026-11-21 发现的真问题: 部署第 3 步 `mv "$APP_DIR" "$BACKUP_DIR"`
#   把**整个应用目录**搬走, logs/ 也在里面。而 logs/ 没像 certs/、storage/
#   那样被暂存还原 → **每次部署都把应用日志历史清空**。
#   于是 logrotate 里那条「应用日志保留 90 天」的规则**形同虚设**:
#   文件每次部署都被丢, 90 代历史永远攒不出来。
#   典型的「配了却没生效」—— 配置文件写得再对, 每次部署把它清空也白搭。
#
# 为什么必须**实跑**而不是静态匹配:
#   静态 grep 只能证明「脚本里有还原这段字」, 证明不了「还原真的能拿回文件」。
#   这里把 deploy.sh 里那两段(带 >>> 标记)抽出来, 在临时目录里真跑一遍
#   「暂存 → 整个目录被搬走 → 还原」, 然后断言文件内容还在。
#
# 反证:
#   1. 删掉还原块 → 实跑必须丢日志
#   2. 把还原里的 cp -a 改成不复制 → 实跑必须丢日志
#   3. 把还原块挪到 PM2 之后 → 顺序检查必须红
#   恒真的守卫等于没有守卫。
#
# 用法: bash tests/deploy/logs-preserve.test.sh [另一个 deploy.sh 路径]
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="${1:-$BASE/deploy/deploy.sh}"

PASS=0
FAIL=0
pass() { PASS=$((PASS+1)); echo "  ✓ $1"; }
fail() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

if [ ! -f "$SCRIPT" ]; then
  echo "找不到 $SCRIPT"
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# 从 deploy.sh 里抽出带标记的代码块
extract_block() {
  # $1 = 标记名(如 LOGS_STASH), $2 = 源文件
  awk -v b="# >>> $1_BEGIN" -v e="# >>> $1_END" '
    index($0, b) == 1 { inb = 1; next }
    index($0, e) == 1 { inb = 0; next }
    inb { print }
  ' "$2"
}

echo "▶ 语法"
if bash -n "$SCRIPT" 2>/dev/null; then pass "deploy.sh 语法正确"; else fail "deploy.sh 有语法错误"; fi

SRC=$(cat "$SCRIPT")

echo ""
echo "▶ 两段代码必须在位(带可提取标记)"
for MARK in LOGS_STASH LOGS_RESTORE; do
  if grep -q "^# >>> ${MARK}_BEGIN$" "$SCRIPT" && grep -q "^# >>> ${MARK}_END$" "$SCRIPT"; then
    pass "$MARK 块有 BEGIN/END 标记(可实跑验证)"
  else
    fail "$MARK 块缺少标记 —— 守卫没法实跑, 只能退回静态匹配"
  fi
done

extract_block LOGS_STASH "$SCRIPT" > "$TMP/stash.sh"
extract_block LOGS_RESTORE "$SCRIPT" > "$TMP/restore.sh"
if [ -s "$TMP/stash.sh" ]; then pass "暂存块抽出来非空"; else fail "暂存块抽出来是空的"; fi
if [ -s "$TMP/restore.sh" ]; then pass "还原块抽出来非空"; else fail "还原块抽出来是空的"; fi

# ------------------------------------------------------------
# 实跑: 暂存 → 整个目录被搬走 → 还原
# ------------------------------------------------------------
# 内部建 app/logs 并放三种形态的日志:
#   err-0.log        当前日志
#   err-0.log.1      上一次轮转出来的
#   err-0.log.2.gz   更早一轮轮转压缩出来的
#   这三种正是 logrotate「保留 90 天」的产出形态 —— 全都该被保留。
run_roundtrip() {
  # $1 = sandbox 根; $2 = stash 块; $3 = restore 块
  local SB="$1"
  rm -rf "$SB"
  mkdir -p "$SB/app/logs"
  printf 'CURRENT-LOG-CONTENT\n' > "$SB/app/logs/err-0.log"
  printf 'ROTATED-1\n'           > "$SB/app/logs/err-0.log.1"
  printf 'ROTATED-2-GZ\n'        > "$SB/app/logs/err-0.log.2.gz"
  mkdir -p "$SB/app/logs/sub"
  printf 'SUB-LOG\n'             > "$SB/app/logs/sub/nested.log"

  cat > "$SB/runner.sh" <<'RUNNER'
#!/usr/bin/env bash
set -u
APP_DIR="$1"; LOGS_STASH="$2"; STASH_BLOCK="$3"; RESTORE_BLOCK="$4"
log()  { echo "[log]  $1"; }
warn() { echo "[warn] $1"; }
# 暂存
source "$STASH_BLOCK"
# 模拟部署第 3 步: 整个应用目录被搬走(备份目录另存, 这里只保留「搬走」这个效果)
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR"
# 还原
source "$RESTORE_BLOCK"
RUNNER
  bash "$SB/runner.sh" "$SB/app" "$SB/stash" "$2" "$3" >"$SB/out.log" 2>&1
  return 0
}

echo ""
echo "▶ 实跑: 暂存 → 整个目录被搬走 → 还原"
SB="$TMP/sb-ok"
run_roundtrip "$SB" "$TMP/stash.sh" "$TMP/restore.sh"
if [ -f "$SB/app/logs/err-0.log" ] && grep -q 'CURRENT-LOG-CONTENT' "$SB/app/logs/err-0.log"; then
  pass "当前日志( err-0.log )内容保住了"
else
  fail "当前日志没保住 —— 部署一次就清空历史"
fi
if [ -f "$SB/app/logs/err-0.log.1" ] && grep -q 'ROTATED-1' "$SB/app/logs/err-0.log.1"; then
  pass "轮转历史第 1 代( err-0.log.1 )保住了"
else
  fail "轮转历史第 1 代没保住 —— 90 天规则攒不出历史"
fi
if [ -f "$SB/app/logs/err-0.log.2.gz" ] && grep -q 'ROTATED-2-GZ' "$SB/app/logs/err-0.log.2.gz"; then
  pass "轮转历史第 2 代( err-0.log.2.gz )保住了"
else
  fail "轮转历史第 2 代没保住"
fi
if [ -f "$SB/app/logs/sub/nested.log" ] && grep -q 'SUB-LOG' "$SB/app/logs/sub/nested.log"; then
  pass "logs/ 下的子目录也保住了"
else
  fail "logs/ 下的子目录没保住"
fi
if [ ! -d "$SB/stash" ]; then
  pass "还原完成后暂存目录被清掉(不在 /opt/ 下留长期副本占磁盘)"
else
  fail "暂存目录还原后没清掉 —— 每次部署在磁盘上多留一份日志"
fi
if grep -q '应用日志已还原到' "$SB/out.log"; then
  pass "还原动作有明确日志输出(部署时能看见)"
else
  fail "还原动作没有日志输出 —— 又变成静默行为"
fi

echo ""
echo "▶ 实跑: 首次部署(没有 logs/ 目录)不能报错"
SB2="$TMP/sb-first"
rm -rf "$SB2"; mkdir -p "$SB2/app"
cat > "$SB2/runner.sh" <<'RUNNER'
#!/usr/bin/env bash
set -u
APP_DIR="$1"; LOGS_STASH="$2"; STASH_BLOCK="$3"; RESTORE_BLOCK="$4"
log()  { echo "[log]  $1"; }
warn() { echo "[warn] $1"; }
source "$STASH_BLOCK"
rm -rf "$APP_DIR"; mkdir -p "$APP_DIR"
source "$RESTORE_BLOCK"
RUNNER
if bash "$SB2/runner.sh" "$SB2/app" "$SB2/stash" "$TMP/stash.sh" "$TMP/restore.sh" >"$SB2/out.log" 2>&1; then
  if [ -d "$SB2/app/logs" ]; then
    pass "首次部署时 logs/ 目录被正常创建(PM2 不会因为目录不存在起不来)"
  else
    fail "首次部署时 logs/ 目录没建 —— PM2 可能起不来"
  fi
else
  fail "首次部署场景直接报错退出"
fi

echo ""
echo "▶ 顺序: 还原必须在 PM2 重启之前"
# PM2 重启前还原, 日志才继续追加到**原来那个文件**里;
# 反过来(重启后才还原)等于把上下文割断, 排查线上问题会丢掉前后两段。
STASH_LINE=$(grep -n '^# >>> LOGS_STASH_BEGIN$' "$SCRIPT" | head -1 | cut -d: -f1)
RESTORE_LINE=$(grep -n '^# >>> LOGS_RESTORE_BEGIN$' "$SCRIPT" | head -1 | cut -d: -f1)
PM2_LINE=$(grep -n 'pm2 start ecosystem.config.js' "$SCRIPT" | head -1 | cut -d: -f1)
if [ -n "$STASH_LINE" ] && [ -n "$RESTORE_LINE" ] && [ -n "$PM2_LINE" ]; then
  if [ "$STASH_LINE" -lt "$RESTORE_LINE" ] && [ "$RESTORE_LINE" -lt "$PM2_LINE" ]; then
    pass "暂存($STASH_LINE) → 还原($RESTORE_LINE) → PM2 重启($PM2_LINE) 顺序正确"
  else
    fail "顺序不对: 暂存=$STASH_LINE 还原=$RESTORE_LINE PM2=$PM2_LINE"
  fi
else
  fail "定位不到暂存/还原/PM2 的行号"
fi

echo ""
echo "▶ 备份目录里不能留 logs/ 副本"
# 暂存的那份已经在 $LOGS_STASH, 备份目录里那份再留着就是两份同样的日志占磁盘
# (备份目录保留最近 3 个)。这是「配了却没生效」的另一种: 白占空间。
if echo "$SRC" | grep -q 'BACKUP_DIR/logs'; then
  pass "备份目录里的 logs/ 副本会被清掉"
else
  fail "备份目录里留着 logs/ 副本 —— 每次部署白占一份磁盘"
fi

echo ""
echo "▶ 反证: 守卫必须能抓住问题"
# 反证一: 删掉整个还原块 → 实跑必须丢日志
BROKEN="$TMP/deploy-no-restore.sh"
awk '
  /^# >>> LOGS_RESTORE_BEGIN$/ { skip = 1; next }
  /^# >>> LOGS_RESTORE_END$/   { skip = 0; next }
  !skip { print }
' "$SCRIPT" > "$BROKEN"
if grep -q 'LOGS_RESTORE_BEGIN' "$BROKEN"; then
  fail "反证副本没造好(还原块还在)"
else
  extract_block LOGS_STASH "$BROKEN" > "$TMP/stash-broken.sh"
  extract_block LOGS_RESTORE "$BROKEN" > "$TMP/restore-broken.sh"
  SBB="$TMP/sb-broken"
  run_roundtrip "$SBB" "$TMP/stash-broken.sh" "$TMP/restore-broken.sh"
  if [ -f "$SBB/app/logs/err-0.log" ] && grep -q 'CURRENT-LOG-CONTENT' "$SBB/app/logs/err-0.log"; then
    fail "删掉还原块后日志竟然还在 —— 守卫恒真了"
  else
    pass "删掉还原块后日志确实丢失 —— 守卫抓得住(不是恒真)"
  fi
fi

# 反证二: 把还原里的 cp -a 换成不复制 → 实跑必须丢日志
BROKEN2="$TMP/deploy-no-copy.sh"
sed 's@cp -a "\$LOGS_STASH/\." "\$APP_DIR/logs/" 2>/dev/null || true@: (cp 被改坏: 故意不复制)@' \
  "$SCRIPT" > "$BROKEN2"
if diff -q "$SCRIPT" "$BROKEN2" >/dev/null 2>&1; then
  fail "反证副本没造好(cp 那行没改到)"
else
  extract_block LOGS_STASH "$BROKEN2" > "$TMP/stash-broken2.sh"
  extract_block LOGS_RESTORE "$BROKEN2" > "$TMP/restore-broken2.sh"
  SBB2="$TMP/sb-broken2"
  run_roundtrip "$SBB2" "$TMP/stash-broken2.sh" "$TMP/restore-broken2.sh"
  if [ -f "$SBB2/app/logs/err-0.log" ] && grep -q 'CURRENT-LOG-CONTENT' "$SBB2/app/logs/err-0.log"; then
    fail "cp 改坏后日志竟然还在 —— 守卫恒真了"
  else
    pass "cp 改坏后日志确实丢失 —— 守卫抓得住"
  fi
fi

# 反证三: 还原块整体挪到 PM2 之后 → 顺序检查必须红
extract_block LOGS_RESTORE "$SCRIPT" > "$TMP/restore-body.txt"
BROKEN3="$TMP/deploy-restore-after-pm2.sh"
awk -v bodyfile="$TMP/restore-body.txt" '
  /^# >>> LOGS_RESTORE_BEGIN$/ { blk = 1; next }
  /^# >>> LOGS_RESTORE_END$/   { blk = 0; next }
  blk { next }
  { print
    if ($0 ~ /pm2 start ecosystem\.config\.js/) {
      print "# >>> LOGS_RESTORE_BEGIN"
      while ((getline line < bodyfile) > 0) print line
      close(bodyfile)
      print "# >>> LOGS_RESTORE_END"
    }
  }
' "$SCRIPT" > "$BROKEN3"
if diff -q "$SCRIPT" "$BROKEN3" >/dev/null 2>&1; then
  fail "反证副本没造好(还原块没挪动)"
else
  R_LINE=$(grep -n '^# >>> LOGS_RESTORE_BEGIN$' "$BROKEN3" | head -1 | cut -d: -f1)
  P_LINE=$(grep -n 'pm2 start ecosystem.config.js' "$BROKEN3" | head -1 | cut -d: -f1)
  if [ -n "$R_LINE" ] && [ -n "$P_LINE" ] && [ "$R_LINE" -gt "$P_LINE" ]; then
    pass "还原挪到 PM2 之后时顺序检查会红(挪后 $R_LINE > $P_LINE)"
  else
    fail "还原挪到 PM2 之后, 顺序检查没抓出来(守卫可能恒真)"
  fi
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
