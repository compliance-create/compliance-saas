#!/usr/bin/env bash
# ============================================================
# 路由验证脚本 · 反向验证 (2026-11-15)
# ============================================================
# 验什么:
#   deploy/verify-routes.sh **真的能抓出坏路由**。
#
# 为什么必须反向验:
#   部署脚本第 9 步如果恒真(不管页面好不好都报"通过"), 那它就是安慰剂 ——
#   页面 500 了部署照样报绿, 人根本发现不了。
#   所以这里起一个假服务器, 让它故意返回一个坏状态码, 断言脚本会报错退出。
#
# 顺带验:
#   - 全部正常时 exit 0
#   - 有一页坏了时 exit 1, 且输出里指名道姓是哪个路径
#   - 白名单外的事件名探针不会写库(接口对未知事件返回 204)
#
# 用法: bash tests/deploy/verify-routes.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$BASE/deploy/verify-routes.sh"
MOCK="$BASE/tests/deploy/mock-server.cjs"
PORT=${PORT:-34117}

PASS=0
FAIL=0
pass() { PASS=$((PASS+1)); echo "  ✓ $1"; }
fail() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

if [ ! -f "$SCRIPT" ]; then
  echo "找不到 $SCRIPT"
  exit 1
fi

start_mock() {
  node "$MOCK" "$PORT" "$1" >/dev/null 2>&1 &
  MOCK_PID=$!
  # 等它起来
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if curl -s -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null; then break; fi
    sleep 0.5
  done
}
stop_mock() {
  kill "$MOCK_PID" 2>/dev/null || true
  wait "$MOCK_PID" 2>/dev/null || true
}
trap stop_mock EXIT

echo "▶ 全部正常时应该 exit 0"
start_mock good
OUT=$(VERIFY_BASE_URL="http://127.0.0.1:$PORT" bash "$SCRIPT" 2>&1)
RC=$?
stop_mock
if [ "$RC" -eq 0 ]; then pass "exit 0"
else fail "应该是 0, 实际 $RC"; echo "$OUT" | tail -5; fi

echo "$OUT" | grep -q "通过 17 / 失败 0" && pass "统计是 17 项全过" || fail "统计不对: $(echo "$OUT" | tail -1)"

echo ""
echo "▶ 有一页坏了时必须 exit 1 并且指名道姓"
start_mock broken
OUT=$(VERIFY_BASE_URL="http://127.0.0.1:$PORT" bash "$SCRIPT" 2>&1)
RC=$?
stop_mock
if [ "$RC" -eq 1 ]; then pass "exit 1"
else fail "应该是 1, 实际 $RC"; fi

echo "$OUT" | grep -q "/cases" && pass "输出里点名了坏掉的 /cases" || fail "输出里没提到 /cases"
echo "$OUT" | grep -q "失败 1" && pass "失败计数是 1" || fail "失败计数不对: $(echo "$OUT" | tail -1)"
# ✗ 前后有 ANSI 颜色码, 所以不能直接 grep "✗ /cases" —— 抓那一行再单独找标记
echo "$OUT" | grep "/cases" | grep -q "✗" && pass "用的是 ✗ 标记(不是恒真通过)" || fail "没看到 ✗ 标记"

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
