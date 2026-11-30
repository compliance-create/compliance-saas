#!/usr/bin/env bash
# ============================================================
# 路由验证脚本 · 反向验证 (2026-11-15 建立 / 2026-11-30 修)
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
#   - 全部正常时 exit 0, 且**每一条探针都过了**(不是"总数对就行")
#   - 有一页坏了时 exit 1, 且输出里指名道姓是哪个路径, 且**只有那一条**坏
#   - 白名单外的事件名探针不会写库(接口对未知事件返回 204)
#
# ⚠ 2026-11-30 修的两个坑(都让这个测试自己变成噪音源):
#   1. 期望条数**写死**成 17 → 脚本长到 26 条之后, 这个测试每次都红在「统计不对」上,
#      真正的坏路由被淹没在噪音里(2026-11-28~11-30 连续两次全套件都栽在同一处, 没查出根因)。
#      现在改成**从脚本里推导**条数, 加新路由不用改测试。
#   2. 假服务器对未登记路径一律返回 200 → 新探针的期望状态码成了一句空话。
#      现在改成白名单(未登记 → 404), 脚本加新探针而假服务器没跟上就立刻变红。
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

# 把 ANSI 颜色码去掉, 好让人一眼看清是哪条探针挂了
strip_ansi() {
  printf '%s' "$1" | tr -d '\033' | sed 's/\[[0-9;]*m//g'
}
show_failures() {
  strip_ansi "$1" | grep '✗' || true
}
# 脚本最后那行统计: "── 通过 N / 失败 M"
summary_line() {
  strip_ansi "$1" | grep -E '通过 [0-9]+ / 失败 [0-9]+' | tail -1
}

# 期望的探针条数**从脚本自己推导**, 不写死数字:
#   verify_path / verify_post / verify_body_contains / verify_body_min_count 的调用行。
#   (函数定义 `verify_path() {` 不会匹配 —— 名字后面要求是空白, 不是左括号)
EXPECTED=$(grep -cE '^[[:space:]]*verify_(path|post|body_contains|body_min_count)[[:space:]]' "$SCRIPT")
# 末尾那条 POST /api/track 是内联 curl, 不走 verify_* 函数, 单独 +1
EXPECTED=$((EXPECTED + 1))
if [ "$EXPECTED" -lt 2 ]; then
  echo "推导出来的探针条数不对: $EXPECTED (脚本结构变了? 先修这个测试)"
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
else fail "应该是 0, 实际 $RC"; show_failures "$OUT"; fi

echo "$OUT" | grep -q "通过 $EXPECTED / 失败 0" \
  && pass "统计是 $EXPECTED 项全过" \
  || { fail "统计不对: $(summary_line "$OUT")"; show_failures "$OUT"; }

echo ""
echo "▶ 有一页坏了时必须 exit 1 并且指名道姓"
start_mock broken
OUT=$(VERIFY_BASE_URL="http://127.0.0.1:$PORT" bash "$SCRIPT" 2>&1)
RC=$?
stop_mock
if [ "$RC" -eq 1 ]; then pass "exit 1"
else fail "应该是 1, 实际 $RC"; fi

echo "$OUT" | grep -q "/cases" && pass "输出里点名了坏掉的 /cases" || fail "输出里没提到 /cases"
# 只有 /cases 这一条坏 → 其余 $((EXPECTED-1)) 条必须都过。
# (写死「失败 1」不够: 假服务器没跟上新探针时, 失败数会是 6/7, 同样是"坏掉了"但原因不同)
echo "$OUT" | grep -q "通过 $((EXPECTED - 1)) / 失败 1" \
  && pass "失败计数是 1(只有坏掉的那条)" \
  || { fail "失败计数不对: $(summary_line "$OUT")"; show_failures "$OUT"; }
# ✗ 前后有 ANSI 颜色码, 所以不能直接 grep "✗ /cases" —— 抓那一行再单独找标记
echo "$OUT" | grep "/cases" | grep -q "✗" && pass "用的是 ✗ 标记(不是恒真通过)" || fail "没看到 ✗ 标记"

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
