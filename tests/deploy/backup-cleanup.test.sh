#!/usr/bin/env bash
# ============================================================
# 部署脚本 · 备份目录清理守卫 (2026-11-21)
# ============================================================
# 守什么:
#   2026-11-21 线上实测发现: 两个**历史**备份目录里留着 logs/ 副本
#   (11/19 和 11/23 的部署留下的 —— 那时还没有清理逻辑)。
#   而 deploy.sh 第 3 步只清**本次**备份目录里的 logs/ 与 storage/,
#   「保留最近 3 个」的那几个旧目录不在删除范围内 → 里面的用户 PII
#   (合规报告/法律文书, 含姓名与身份证号) 会一直躺在磁盘上。
#
#   本轮修法: 淘汰旧备份之前, 先把所有备份目录(含**保留**的那 3 个)
#   里的 storage/ 与 logs/ 清掉 —— 备份目录的用途是回滚**代码**。
#
#   ⚠ 这段会删数据 → 必须有安全阀:
#     当前 $APP_DIR/storage 必须存在、且暂存已还原(否则当前数据本身就不完整),
#     否则**跳过**清理 storage/ —— 宁可占磁盘, 也不能两头都没数据。
#
# 为什么**实跑**: 静态 grep 只能证明「有这段字」, 证明不了「删对了目录、
# 没删错东西」。这里造假备份目录真跑一遍。
#
# 反证:
#   1. 去掉安全阀 → 当前数据不完整时也删 storage/, 守卫必须红
#   2. 把清理范围写成当前 APP_DIR → 守卫必须红
#
# 用法: bash tests/deploy/backup-cleanup.test.sh
#
# ⚠⚠ 2026-11-30 实测修的坑: **Windows 上 `find` 不是 Unix 的 find**
#   `bash xxx.sh`(非登录 shell)时 PATH 里 `/c/Windows/system32/find` 排在
#   GNU find 前面 —— 那是 Windows 的**文本搜索工具**:
#     find <dir> -type f  →  "FIND: Parameter format not correct"
#   而 deploy.sh 的计数写法把 stderr 用 2>/dev/null 吞掉了 →
#   **文件计数恒为 0** → 安全阀的 `0 >= 0` 恒真 → 备份里的 storage/ 被无条件删掉
#   → 守卫误报「当前数据被误删 / 安全阀没起作用」。
#   (同一个脚本在服务器上跑: GNU find 4.8, 21/21 全绿 —— 生产逻辑本身没问题。)
#   → 所以每个 runner 开头都加 `PATH="/usr/bin:$PATH"` 把 GNU find 提到最前面。
#     ⚠ 必须是**加 PATH**而不是改抽出来的代码 —— 改代码就等于测的不是线上那一份了。
# ============================================================
set -u
# ⚠⚠ Windows 上 `find` 不是 Unix 的 find(详见文件头的说明) ——
#   这里把 GNU find 提到 PATH 最前面, **本文件自己**的 find 调用也才能算数。
#   (runner 里的 PATH 也会继承到这里, 但各自也写了一遍, 保持 runner 自洽。)
PATH="/usr/bin:$PATH"
BASE="$(cd "$(dirname "$0")/../.." && pwd)"
DEPLOY="$BASE/deploy/deploy.sh"

PASS=0
FAIL=0
pass() { PASS=$((PASS+1)); echo "  ✓ $1"; }
fail() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

if [ ! -f "$DEPLOY" ]; then
  echo "找不到 $DEPLOY"
  exit 1
fi

echo "▶ 语法"
if bash -n "$DEPLOY" 2>/dev/null; then pass "deploy.sh 语法正确"; else fail "deploy.sh 有语法错误"; fi

SRC=$(cat "$DEPLOY")

echo ""
echo "▶ 关键特征必须在位"
for PAT in 'CURRENT_STORAGE_COUNT' 'BACKUP_STORAGE_COUNT' 'compliance-saas.bak.\*' 'rm -rf "\$d/storage"' 'rm -rf "\$d/logs"'; do
  if echo "$SRC" | grep -q -- "$PAT"; then
    pass "存在: $PAT"
  else
    fail "缺少: $PAT"
  fi
done
# ⚠ 安全阀必须**比对文件数**, 不能只看目录存在:
#   目录在但里面是空的(还原失败/本来就没文件)时, 只看存在性会判成「完好」,
#   于是把备份里唯一一份用户数据删掉 → 两边都空, 数据真没了。
if echo "$SRC" | grep -q 'CURRENT_STORAGE_COUNT.*-ge.*BACKUP_STORAGE_COUNT'; then
  pass "storage/ 的删除受「文件数比对」保护(不是只看目录存不存在)"
else
  fail "storage/ 的删除没有文件数比对 —— 可能把用户数据删空"
fi

# ------------------------------------------------------------
# 实跑: 抽出清理逻辑, 在沙箱里真跑
# ------------------------------------------------------------
# 从 deploy.sh 里抽出「清理旧备份」那一段(从标记到 ls -dt 那几行)
# 为了可测, 这里用 awk 抓取从 "# 清理旧备份" 到 "done || true" 的区间。
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

extract_cleanup() {
  # $1 = 源文件, $2 = 输出文件, $3 = 可选: 沙箱根路径(把 /opt/... 改写到沙箱)
  local SB="${3:-}"
  awk '
    /^# 清理旧备份 \(保留最近 3 个\)/ { grab = 1 }
    grab { print }
    grab && /^done \|\| true$/ { exit }
  ' "$1" > "$2"
  # ⚠ 必须改写**抽出来的 cleanup.sh** 本身 —— 备份目录的通配路径写在那里面,
  #   不在 runner.sh 里。之前改 runner.sh 等于什么都没改 → 清理逻辑找不到目录,
  #   而 `set -u` 下 $d 未定义直接退出 → 看起来「没清」但其实根本没跑。
  # ⚠ 分隔符必须用 |: 沙箱路径里含 /
  if [ -n "$SB" ]; then
    sed -i "s|/opt/compliance-saas\.bak\.\*|$SB/bak.*|g" "$2"
  fi
}

extract_cleanup "$DEPLOY" "$TMP/cleanup.sh"
if [ -s "$TMP/cleanup.sh" ]; then
  pass "清理逻辑抽出来非空"
else
  fail "清理逻辑抽出来是空的 —— 标记或区间变了"
fi

# 沙箱: 造 5 个备份目录 + 当前目录
# $2 = 当前 storage 里的文件数(数字), $3 = 每个备份 storage 里的文件数(数字)
make_sandbox() {
  local SB="$1"
  local CUR_N="${2:-0}"
  local BAK_N="${3:-0}"
  rm -rf "$SB"
  mkdir -p "$SB/app"
  local i
  for i in $(seq 1 "$CUR_N"); do
    mkdir -p "$SB/app/storage/reports"
    printf 'x' > "$SB/app/storage/reports/cur$i.pdf"
  done
  [ "$CUR_N" -gt 0 ] || mkdir -p "$SB/app/storage"
  local j
  for j in 1 2 3 4 5; do
    mkdir -p "$SB/bak.2026010$j/logs" "$SB/bak.2026010$j/storage" "$SB/bak.2026010$j/certs"
    printf 'x' > "$SB/bak.2026010$j/logs/err-0.log"
    printf 'x' > "$SB/bak.2026010$j/certs/a.pem"
    # ⚠ 2026-11-21 线上实测: **历史**备份目录里还留着 .cache/(合同原件副本)
    #   和 public/docs/generated/(对外可下载的旧报告副本) → 这两样也必须被清掉。
    mkdir -p "$SB/bak.2026010$j/.cache/contract-review" "$SB/bak.2026010$j/public/docs/generated"
    printf 'contract' > "$SB/bak.2026010$j/.cache/contract-review/c1.docx"
    printf 'report' > "$SB/bak.2026010$j/public/docs/generated/old.pdf"
    local k
    for k in $(seq 1 "$BAK_N"); do
      printf 'x' > "$SB/bak.2026010$j/storage/b$k.pdf"
    done
  done
  # ⚠ 必须让 mtime **递进** —— deploy.sh 用 `ls -dt` 按 mtime 排序来「保留最近 3 个」。
  #   沙箱里所有目录都是刚创建的(mtime 相同)→ 排序不稳定 →
  #   保留逻辑会删掉**随机**的 3 个, 断言就没法确定性地测。
  local m
  for m in 1 2 3 4 5; do
    touch -d "2026-01-0$m 00:00:00" "$SB/bak.2026010$m"
  done
}

run_cleanup() {
  # $1 = 沙箱根
  local SB="$1"
  # 每次按当前沙箱重新抽取并改写 —— 备份目录的通配路径要指向这个沙箱
  extract_cleanup "$DEPLOY" "$TMP/cleanup.sh" "$SB"
  cat > "$SB/run.sh" <<RUNNER
#!/usr/bin/env bash
set -u
PATH="/usr/bin:\$PATH"
APP_DIR="$SB/app"
STORAGE_STASH="$SB/stash"
BACKUP_DIR=""
info() { echo "[i] \$1"; }
log()  { echo "[✓] \$1"; }
warn() { echo "[!] \$1"; }
source "$TMP/cleanup.sh"
RUNNER
  bash "$SB/run.sh" > "$SB/out.log" 2>&1
  return 0
}

echo ""
echo "▶ 实跑 1: 当前数据 ≥ 备份 → 备份里的 storage/logs/certs 都该被清掉"
SB="$TMP/sb-ok"
make_sandbox "$SB" 3 2     # 当前 3 个文件, 备份各 2 个 → 当前是超集, 删备份安全
run_cleanup "$SB"
LEFTOVER_STORAGE=0
LEFTOVER_LOGS=0
LEFTOVER_CERTS=0
LEFTOVER_CACHE=0
LEFTOVER_PUBLICDOCS=0
for d in "$SB"/bak.*; do
  [ -d "$d" ] || continue
  [ -d "$d/storage" ] && LEFTOVER_STORAGE=$((LEFTOVER_STORAGE+1))
  [ -d "$d/logs" ] && LEFTOVER_LOGS=$((LEFTOVER_LOGS+1))
  [ -d "$d/certs" ] && LEFTOVER_CERTS=$((LEFTOVER_CERTS+1))
  [ -d "$d/.cache" ] && LEFTOVER_CACHE=$((LEFTOVER_CACHE+1))
  [ -d "$d/public/docs/generated" ] && LEFTOVER_PUBLICDOCS=$((LEFTOVER_PUBLICDOCS+1))
done
if [ "$LEFTOVER_STORAGE" -eq 0 ]; then
  pass "备份目录里的 storage/ 全被清掉了(用户 PII 不再滞留)"
else
  fail "还有 $LEFTOVER_STORAGE 个备份目录留着 storage/"
fi
if [ "$LEFTOVER_LOGS" -eq 0 ]; then
  pass "备份目录里的 logs/ 全被清掉了"
else
  fail "还有 $LEFTOVER_LOGS 个备份目录留着 logs/"
fi
if [ "$LEFTOVER_CERTS" -eq 0 ]; then
  pass "备份目录里的 certs/ 全被清掉了"
else
  fail "还有 $LEFTOVER_CERTS 个备份目录留着 certs/"
fi
if [ "$LEFTOVER_CACHE" -eq 0 ]; then
  pass "备份目录里的 .cache/ 全被清掉了(合同原件副本不再滞留)"
else
  fail "还有 $LEFTOVER_CACHE 个备份目录留着 .cache/(里面是用户上传的合同原件)"
fi
if [ "$LEFTOVER_PUBLICDOCS" -eq 0 ]; then
  pass "备份目录里的 public/docs/generated/ 全被清掉了(对外可下载的旧报告副本)"
else
  fail "还有 $LEFTOVER_PUBLICDOCS 个备份目录留着 public/docs/generated/"
fi
if [ "$(find "$SB/app/storage" -type f 2>/dev/null | wc -l | tr -d ' ')" -eq 3 ]; then
  pass "★ 当前目录的用户数据没被误删(3 个文件都在)"
else
  fail "★ 当前目录的用户数据被误删了 —— 这段逻辑动了不该动的东西"
fi
# 保留最近 3 个 → 5 个目录应该剩 3 个
REMAIN=$(ls -d "$SB"/bak.* 2>/dev/null | wc -l | tr -d ' ')
if [ "$REMAIN" -eq 3 ]; then
  pass "保留最近 3 个备份目录(剩 $REMAIN 个)"
else
  fail "备份目录保留数不对(剩 $REMAIN 个, 期望 3)"
fi

echo ""
echo "▶ 实跑 2: 当前数据 < 备份 → 必须**保留**备份里的 storage(不能删)"
SB2="$TMP/sb-unsafe"
make_sandbox "$SB2" 1 4     # 当前 1 个, 备份各 4 个 → 当前缺东西, 不敢删
run_cleanup "$SB2"
KEPT_STORAGE=0
for d in "$SB2"/bak.*; do
  [ -d "$d" ] || continue
  [ -d "$d/storage" ] && KEPT_STORAGE=$((KEPT_STORAGE+1))
done
if [ "$KEPT_STORAGE" -gt 0 ]; then
  pass "当前数据少于备份时, 备份里的 storage/ 保留了(不冒险丢数据)"
else
  fail "当前数据少于备份时还是删了 storage/ —— 安全阀没起作用"
fi
if grep -q '不敢删' "$SB2/out.log"; then
  pass "跳过了清理并明确告警"
else
  fail "跳过了清理但没有告警 —— 又变成静默行为"
fi

echo ""
echo "▶ 实跑 3: 当前 storage **目录存在但为空**、备份里有数据 → 必须保留"
# ⚠ 这是最危险的组合: 只看「目录存不存在」会判成「完好」→
#   把备份里唯一一份用户数据删掉 → 两边都空, 数据真没了。
SB3="$TMP/sb-empty-dir"
make_sandbox "$SB3" 0 3     # 当前 0 个文件(目录在), 备份各 3 个
run_cleanup "$SB3"
KEPT3=0
for d in "$SB3"/bak.*; do
  [ -d "$d" ] || continue
  [ -d "$d/storage" ] && KEPT3=$((KEPT3+1))
done
if [ "$KEPT3" -gt 0 ]; then
  pass "当前 storage 为空时, 备份里的 storage/ 被保留(没有误删唯一一份)"
else
  fail "当前 storage 为空时还是删了备份的 storage/ —— 会把用户数据删空"
fi

echo ""
echo "▶ 反证: 守卫必须能抓住问题"
# 反证一: 把文件数比对短路成「永远相等」→ 当前 storage 为空时也会删备份的
#   → 变成「把用户数据删空」→ 必须被抓
BROKEN="$TMP/deploy-no-guard.sh"
node -e '
const fs = require("fs");
const src = fs.readFileSync(process.argv[1], "utf8");
const before = `if [ "$CURRENT_STORAGE_COUNT" -ge "$BACKUP_STORAGE_COUNT" ]; then`;
const after  = `if true; then`;
if (!src.includes(before)) { console.error("没找到文件数比对那一行"); process.exit(3); }
const out = src.replace(before, after);
if (out === src) { console.error("替换没生效"); process.exit(3); }
fs.writeFileSync(process.argv[2], out, "utf8");
' "$DEPLOY" "$BROKEN" >/dev/null 2>&1
if diff -q "$DEPLOY" "$BROKEN" >/dev/null 2>&1; then
  fail "反证副本没造好(文件数比对没改掉)"
else
  SB4="$TMP/sb-broken"
  make_sandbox "$SB4" 0 3     # 当前 0 个, 备份各 3 个
  extract_cleanup "$BROKEN" "$TMP/cleanup-broken.sh" "$SB4"
  if bash -n "$TMP/cleanup-broken.sh" 2>/dev/null; then
    cat > "$SB4/run.sh" <<RUNNER
#!/usr/bin/env bash
set -u
PATH="/usr/bin:\$PATH"
APP_DIR="$SB4/app"
STORAGE_STASH="$SB4/stash"
BACKUP_DIR=""
info() { echo "[i] \$1"; }
log()  { echo "[✓] \$1"; }
warn() { echo "[!] \$1"; }
source "$TMP/cleanup-broken.sh"
RUNNER
    bash "$SB4/run.sh" > "$SB4/out.log" 2>&1
    BROKE_STORAGE=0
    BROKE_TOTAL=0
    for d in "$SB4"/bak.*; do
      [ -d "$d" ] || continue
      BROKE_TOTAL=$((BROKE_TOTAL+1))
      [ -d "$d/storage" ] && BROKE_STORAGE=$((BROKE_STORAGE+1))
    done
    if [ "$BROKE_STORAGE" -eq 0 ] && [ "$BROKE_TOTAL" -gt 0 ]; then
      pass "去掉文件数比对后, 当前 storage 为空时也删了备份的数据 —— 守卫抓得住(不是恒真)"
    else
      fail "去掉文件数比对后仍保留 $BROKE_STORAGE/$BROKE_TOTAL 个目录的 storage/ —— 反证没抓到"
    fi
  else
    pass "改坏的副本语法就坏了(也算抓出来)"
  fi
fi

# 反证二: 把清理范围误写成当前 APP_DIR → 必须被抓
BROKEN2="$TMP/deploy-wrong-target.sh"
node -e '
const fs = require("fs");
const src = fs.readFileSync(process.argv[1], "utf8");
const before = `rm -rf "$d/storage"`;
const after  = `rm -rf "$APP_DIR/storage"`;
if (!src.includes(before)) { console.error("没找到那行"); process.exit(3); }
const out = src.replace(before, after);
if (out === src) { console.error("替换没生效"); process.exit(3); }
fs.writeFileSync(process.argv[2], out, "utf8");
' "$DEPLOY" "$BROKEN2" >/dev/null 2>&1
if diff -q "$DEPLOY" "$BROKEN2" >/dev/null 2>&1; then
  fail "反证副本没造好(没改到目标路径)"
else
  SB4="$TMP/sb-broken2"
  make_sandbox "$SB4" 3 2
  extract_cleanup "$BROKEN2" "$TMP/cleanup-broken2.sh" "$SB4"
  cat > "$SB4/run.sh" <<RUNNER
#!/usr/bin/env bash
set -u
PATH="/usr/bin:\$PATH"
APP_DIR="$SB4/app"
STORAGE_STASH="$SB4/stash"
BACKUP_DIR=""
info() { echo "[i] \$1"; }
log()  { echo "[✓] \$1"; }
warn() { echo "[!] \$1"; }
source "$TMP/cleanup-broken2.sh"
RUNNER
  bash "$SB4/run.sh" > "$SB4/out.log" 2>&1
  if [ "$(find "$SB4/app/storage" -type f 2>/dev/null | wc -l | tr -d ' ')" -eq 3 ]; then
    fail "清理范围写错后当前用户数据竟然还在 —— 反证没抓到"
  else
    pass "清理范围写错会删到当前用户数据 —— 守卫抓得住"
  fi
fi

# 反证三: 把 .cache 的清理去掉 → 合同原件副本必须留下来, 守卫才抓得住
BROKEN3="$TMP/deploy-no-cache-clean.sh"
node -e '
const fs = require("fs");
const src = fs.readFileSync(process.argv[1], "utf8");
const before = `rm -rf "$d/.cache" 2>/dev/null || true`;
const after  = `: # 反证: 故意不删 .cache`;
if (!src.includes(before)) { console.error("没找到 .cache 清理那一行"); process.exit(3); }
const out = src.replace(before, after);
if (out === src) { console.error("替换没生效"); process.exit(3); }
fs.writeFileSync(process.argv[2], out, "utf8");
' "$DEPLOY" "$BROKEN3" >/dev/null 2>&1
if diff -q "$DEPLOY" "$BROKEN3" >/dev/null 2>&1; then
  fail "反证副本没造好(.cache 清理没改掉)"
else
  SB5="$TMP/sb-broken3"
  make_sandbox "$SB5" 3 2
  extract_cleanup "$BROKEN3" "$TMP/cleanup-broken3.sh" "$SB5"
  if bash -n "$TMP/cleanup-broken3.sh" 2>/dev/null; then
    cat > "$SB5/run.sh" <<RUNNER
#!/usr/bin/env bash
set -u
PATH="/usr/bin:\$PATH"
APP_DIR="$SB5/app"
STORAGE_STASH="$SB5/stash"
BACKUP_DIR=""
info() { echo "[i] \$1"; }
log()  { echo "[✓] \$1"; }
warn() { echo "[!] \$1"; }
source "$TMP/cleanup-broken3.sh"
RUNNER
    bash "$SB5/run.sh" > "$SB5/out.log" 2>&1
    KEPT_CACHE=0
    for d in "$SB5"/bak.*; do
      [ -d "$d" ] || continue
      [ -d "$d/.cache" ] && KEPT_CACHE=$((KEPT_CACHE+1))
    done
    if [ "$KEPT_CACHE" -gt 0 ]; then
      pass "去掉 .cache 清理后合同原件副本确实留存 —— 守卫抓得住(不是恒真)"
    else
      fail "去掉 .cache 清理后备份里仍没有 .cache —— 反证没抓到"
    fi
  else
    pass "改坏的副本语法就坏了(也算抓出来)"
  fi
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]