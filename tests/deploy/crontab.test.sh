#!/bin/bash
# ============================================================
# crontab 写入片段回归测试 (直接从源文件里抽取代码来跑)
# 场景: 没有 crontab / 空 crontab / 有其它任务 / 重复执行
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")" && pwd)"
# 用例目录放临时目录, 不往项目里写垃圾
WORK="${TMPDIR:-/tmp}/zq-cron-test"
SRC_DIR="$BASE/../../deploy"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); echo "  PASS  $1"; }
bad() { FAIL=$((FAIL+1)); echo "  FAIL  $1"; [ -n "${2:-}" ] && echo "        $2"; }

CRON_LINE="*/30 * * * * cd /opt/compliance-saas && /usr/bin/env node scripts/cleanup.cjs >> /opt/compliance-saas/logs/cleanup.log 2>&1"

# ---- 从源文件抽取实际使用的两行 ----
extract_new() {
  sed -n '/^OLD_CRON=/p; /^OLD_CRON=.*/{n;p;}' "$1"
}
SNIP_DEPLOY=$(extract_new "$SRC_DIR/deploy.sh")
SNIP_PATCH=$(extract_new "$SRC_DIR/patch-post-deploy.sh")

echo "deploy.sh 片段:"
echo "$SNIP_DEPLOY" | sed 's/^/    /'
echo ""

if [ -z "$SNIP_DEPLOY" ]; then bad "能从 deploy.sh 抽取到 crontab 片段"; else ok "能从 deploy.sh 抽取到 crontab 片段"; fi
if [ "$SNIP_DEPLOY" = "$SNIP_PATCH" ]; then ok "deploy.sh 与 patch 脚本用的是同一套写法"; else bad "deploy.sh 与 patch 脚本用的是同一套写法" "不一致"; fi

# ---- 准备三个场景的假 crontab ----
setup_fake() { # 状态: none | empty | other
  CASE="$WORK/cases/cron-$1"
  rm -rf "$CASE"; mkdir -p "$CASE/fakebin"
  cp "$BASE/fakebin/crontab" "$CASE/fakebin/crontab"
  chmod +x "$CASE/fakebin/crontab"
  case "$1" in
    none)  : ;;
    empty) : > "$CASE/fakebin/crontab.txt" ;;
    other) echo "0 3 * * * /opt/other-job.sh" > "$CASE/fakebin/crontab.txt" ;;
  esac
  export PATH="$CASE/fakebin:$PATH"
  STORE="$CASE/fakebin/crontab.txt"
}

echo ""
echo "C1 服务器上**没有** crontab (最常见的真实状态)"
setup_fake none
( eval "$SNIP_DEPLOY" ) > /dev/null 2>&1
RC=$?
[ "$RC" -eq 0 ] && ok "C1.1 片段执行成功" || bad "C1.1 片段执行成功" "退出码=$RC"
CNT=$(grep -c 'compliance-saas-cleanup' "$STORE" 2>/dev/null || true)
[ "${CNT:-0}" -eq 1 ] && ok "C1.2 写入了 1 条任务" || bad "C1.2 写入了 1 条任务" "实际=${CNT:-0}"

echo ""
echo "C2 crontab 存在但为空"
setup_fake empty
( eval "$SNIP_DEPLOY" ) > /dev/null 2>&1
RC=$?
[ "$RC" -eq 0 ] && ok "C2.1 片段执行成功" || bad "C2.1 片段执行成功" "退出码=$RC"
CNT=$(grep -c 'compliance-saas-cleanup' "$STORE" 2>/dev/null || true)
[ "${CNT:-0}" -eq 1 ] && ok "C2.2 写入了 1 条任务" || bad "C2.2 写入了 1 条任务" "实际=${CNT:-0}"

echo ""
echo "C3 crontab 里已有别的任务 → 必须保留"
setup_fake other
( eval "$SNIP_DEPLOY" ) > /dev/null 2>&1
CNT=$(grep -c 'compliance-saas-cleanup' "$STORE" 2>/dev/null || true)
[ "${CNT:-0}" -eq 1 ] && ok "C3.1 清理任务 1 条" || bad "C3.1 清理任务 1 条" "实际=${CNT:-0}"
grep -q 'other-job.sh' "$STORE" && ok "C3.2 原有任务被保留" || bad "C3.2 原有任务被保留"

echo ""
echo "C4 重复执行 → 不能堆积"
setup_fake none
( eval "$SNIP_DEPLOY" ) > /dev/null 2>&1
( eval "$SNIP_DEPLOY" ) > /dev/null 2>&1
( eval "$SNIP_DEPLOY" ) > /dev/null 2>&1
CNT=$(grep -c 'compliance-saas-cleanup' "$STORE" 2>/dev/null || true)
[ "${CNT:-0}" -eq 1 ] && ok "C4.1 跑 3 次仍只有 1 条" || bad "C4.1 跑 3 次仍只有 1 条" "实际=${CNT:-0}"

echo ""
echo "C5 旧写法对照 (证明这才是当初没配上的根因)"
setup_fake none
OLD_SNIP="( crontab -l 2>/dev/null | grep -v 'compliance-saas-cleanup' ; echo \"\$CRON_LINE # compliance-saas-cleanup\" ) | crontab -"
( set -e; set -o pipefail; eval "$OLD_SNIP" ) > /dev/null 2>&1
RC=$?
CNT=$(grep -c 'compliance-saas-cleanup' "$STORE" 2>/dev/null || true)
if [ "${CNT:-0}" -eq 0 ]; then
  ok "C5.1 旧写法在「没有 crontab」时确实一条都写不进去(退出码=$RC) ← 这就是根因"
else
  bad "C5.1 旧写法失败复现" "旧写法居然成功了, 与判断不符"
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL / 共 $((PASS+FAIL))"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
