#!/usr/bin/env bash
# ============================================================
# 部署后路由验证 (2026-11-15)
# ============================================================
# 干什么:
#   部署完逐个访问关键路径, 看状态码对不对。对不上就报错退出。
#
# 为什么单独一个文件(而不是写在 deploy.sh 里):
#   - 能脱离服务器单独跑: VERIFY_BASE_URL=https://zqzxfsbd.cn bash deploy/verify-routes.sh
#   - 逻辑能用本地假服务验, 不用真的部署一次才知道写没写错
#
# 用法:
#   bash deploy/verify-routes.sh                    # 验本机 3000 端口
#   VERIFY_BASE_URL=https://zqzxfsbd.cn bash deploy/verify-routes.sh
#
# 退出码: 0 = 全部通过, 1 = 有路径状态码不对
# ============================================================
set -u

BASE="${VERIFY_BASE_URL:-http://localhost:3000}"
GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

PASS=0
FAIL=0

# ⚠ 新增页面**必须**登记到下面的清单里。
#   漏登记的后果是「页面 500 了, 部署却报成功」——
#   2026-11-15 上线行业页/场景页/对方核查页时就是漏了这几条, 部署照样报绿。
#
# ⚠ Next.js 是**按需编译**的: 某个页面第一次被请求时要现编译,
#   可能好几秒才响应 → 单次 curl 可能拿到 000/502。所以每个路径重试 3 次再判失败。
#
# ⚠ /admin/track 期望 307(未登录跳登录页), 不是 200 —— 它是后台页。
verify_path() {
  local path="$1"
  local expect="$2"
  local code=""
  local i=0
  while [ $i -lt 3 ]; do
    code=$(curl -s -o /dev/null -w "%{http_code}" "${BASE}${path}" || true)
    [ "$code" = "$expect" ] && break
    i=$((i+1))
    sleep 2
  done
  if [ "$code" = "$expect" ]; then
    echo -e "  ${GREEN}✓${NC} ${path} → ${code}"
    PASS=$((PASS+1))
  else
    echo -e "  ${RED}✗${NC} ${path} → ${code} (期望 ${expect})"
    FAIL=$((FAIL+1))
  fi
}

# ⚠ POST 探针: 用来验**只导出 POST** 的接口。
#   GET 只能证明"路径存在"(405), 证明不了"鉴权真的在最前面" ——
#   所以补一条未登录 POST, 期望 401(鉴权在配额/调模型之前就拦住了)。
verify_post() {
  local path="$1"
  local expect="$2"
  local body="${3:-{\}}"
  local code=""
  local i=0
  while [ $i -lt 3 ]; do
    code=$(curl -s -o /dev/null -w "%{http_code}" -X POST \
      -H 'content-type: application/json' -d "$body" "${BASE}${path}" || true)
    [ "$code" = "$expect" ] && break
    i=$((i+1))
    sleep 2
  done
  if [ "$code" = "$expect" ]; then
    echo -e "  ${GREEN}✓${NC} POST ${path} → ${code}"
    PASS=$((PASS+1))
  else
    echo -e "  ${RED}✗${NC} POST ${path} → ${code} (期望 ${expect})"
    FAIL=$((FAIL+1))
  fi
}

# ⚠ 正文包含探针(2026-11-28 新增): 证明"前端真的上线了", 不只是接口在。
#   背景: 问答 API 上线时全站**零调用方** —— 状态码全绿, 但用户根本摸不到,
#   埋点永远不触发, 连那道出口断言在生产上一次都没真跑过。
#   所以对挂了「问一句」入口的页面, 额外断言页面里真的有那个区块。
verify_body_contains() {
  local path="$1"
  local needle="$2"
  local body=""
  local i=0
  while [ $i -lt 3 ]; do
    body=$(curl -s "${BASE}${path}" || true)
    case "$body" in
      *"$needle"*) break ;;
    esac
    i=$((i+1))
    sleep 2
  done
  case "$body" in
    *"$needle"*)
      echo -e "  ${GREEN}✓${NC} ${path} 含「${needle}」"
      PASS=$((PASS+1))
      ;;
    *)
      echo -e "  ${RED}✗${NC} ${path} 不含「${needle}」(前端入口没上线?)"
      FAIL=$((FAIL+1))
      ;;
  esac
}

# ⚠ 计数探针: 断言某个片段在页面里**至少出现 N 次**。
#   用来区分"同一个东西出现一次"和"出现在该出现的所有位置上"——
#   例如首页的 /labour-guide 入口有 3 处: 导航栏 / 法律合规左侧竖列 / 深色板块按钮。
#   只查"页面含不含某个词"分辨不了这些: 深色板块的徽章里也写着「劳动用工实务库」,
#   竖列入口被删了, "含这个词"照样绿。
verify_body_min_count() {
  local path="$1"
  local needle="$2"
  local min="$3"
  local body=""
  local i=0
  while [ $i -lt 3 ]; do
    body=$(curl -s "${BASE}${path}" || true)
    case "$body" in
      *"$needle"*) break ;;
    esac
    i=$((i+1))
    sleep 2
  done
  local n
  n=$(printf '%s' "$body" | grep -o -F -- "$needle" | wc -l | tr -d ' ')
  if [ "$n" -ge "$min" ]; then
    echo -e "  ${GREEN}✓${NC} ${path} 含「${needle}」×${n} (≥${min})"
    PASS=$((PASS+1))
  else
    echo -e "  ${RED}✗${NC} ${path} 含「${needle}」×${n} (期望 ≥${min})"
    FAIL=$((FAIL+1))
  fi
}

# ⚠ 反向探针: 断言某个片段**不在**页面里。
#   用来钉住"用户明确要求删掉/改掉的东西, 别哪天又被加回来"。
#   典型: 「一套平台, 三件事」改成平铺后, 页面里不能再有横向滚动轨道的痕迹;
#         「法律文书 + 案件分析」被剔除后, 首页正文里不能再出现这两个词。
#   ⚠ 反向探针是**最容易被自己骗到**的一类: needle 拼错或页面里其实还有,
#     就会永远红, 而"永远红的守卫"等于没有守卫 —— 所以每条反向探针都要配反证。
verify_body_not_contains() {
  local path="$1"
  local needle="$2"
  local body=""
  local i=0
  while [ $i -lt 3 ]; do
    body=$(curl -s "${BASE}${path}" || true)
    case "$body" in
      *"$needle"*) break ;;
    esac
    i=$((i+1))
    sleep 2
  done
  case "$body" in
    *"$needle"*)
      echo -e "  ${RED}✗${NC} ${path} 仍含「${needle}」(该删/该改的东西又回来了?)"
      FAIL=$((FAIL+1))
      ;;
    *)
      echo -e "  ${GREEN}✓${NC} ${path} 不含「${needle}」"
      PASS=$((PASS+1))
      ;;
  esac
}

echo "验证目标: ${BASE}"
# --- 公开页面 ---
verify_path "/" 200
verify_path "/pricing" 200
verify_path "/login" 200
verify_path "/method" 200
verify_path "/register" 200
verify_path "/marketing/privacy" 200
verify_path "/marketing/terms" 200
# --- 获客落地页 (2026-11-15 新增) ---
verify_path "/industries" 200
verify_path "/industries/catering" 200
verify_path "/cases" 200
verify_path "/cases/labour-overtime-hourly-rate" 200
verify_path "/partner-check" 200
# --- 劳动用工实务库 (2026-11-28 新增) ---
# 公开页: 展示层(自有表述)渲染的劳动用工实务知识库
verify_path "/labour-guide" 200
verify_path "/labour-guide/p1c1" 200
# ⚠ 首页主推位: 状态码 200 不代表板块真的渲染出来了 —— 首页 200 但「劳动用工实务库」
#   那块没上线, 用户照样从首页摸不到库。所以要断言首页正文里确实有这段字。
verify_body_contains "/" "劳动用工实务库"
# ⚠ 首页的实务库入口计数: 光看"含「劳动用工实务库」"分辨不出入口还在不在
#   (深色板块的标题里也有这几个字)。
#   全站首页的 /labour-guide 链接应该是 **2 处**:
#     ① 顶部导航的「实务库」
#     ② 深色板块的「进入劳动用工实务库」按钮
#   ⚠ 2026-12-01: 原来是 3 处 —— 法律合规卡左侧那条竖列直入口按用户要求删掉了
#     (下面深色板块已经有一个完整入口, 不重复占位)。
#     计数跟着改, 别让这条探针变成永远会红的噪音。
verify_body_min_count "/" 'href="/labour-guide"' 2
# --- 首页排版守卫 (2026-12-01 第二轮改版) ---
# 用户要求: ① 左右留白太多 → 首页改用宽容器(container-wide);
#           ② 「一套平台, 三件事」直接平铺, 不再做横向滚动展示屏;
#           ③ 这一区块剔除「法律文书 + 案件分析」。
# 这三条都**只写在代码注释里 = 等于没有保障**, 所以在这里钉死:
#   - 宽容器: 断言首页正文里出现 container-wide(改回窄容器 → 红)
#   - 平铺:   **反向**断言页面里不能再有 snap-x(横向滚动吸附的痕迹)
#   - 剔除:   **反向**断言首页正文里不能再出现「法律文书」「案件分析」
# ⚠ 这两条反向探针各自配了反证(tests/deploy/verify-routes.test.sh):
#   假服务器故意返回一个"带轮播 + 带法律文书"的旧首页 → 这两条必须变红。
#   没有反证的话, 它们可能因为 needle 写错而永远绿, 那就是假守卫。
verify_body_contains "/" "container-wide"
verify_body_not_contains "/" "snap-x"
verify_body_not_contains "/" "法律文书"
verify_body_not_contains "/" "案件分析"
# ⚠ 2026-12-01 第三轮: 用户指出「三件事」里财务模型 / 行业方法论量化两张卡中间空旷,
#   要补内容 → 页面上补了能力清单。
#   这两条探针防的是「清单被改版时静默删掉」(卡片又变回空壳, 但没人在意)。
verify_body_contains "/" "收入驱动线"
verify_body_contains "/" "DCF 折现"
# ⚠ 2026-12-01 第四轮: 用户指出深色板块(劳动用工实务库)那些黑卡片"字体太小, 显的太空旷"
#   → 篇卡标题上到 18px(md 以上)、主题链接上到 16px。
#   这两条探针防的是「字号被改版时静默退回小字」(卡片又变回空壳, 但没人在意)。
# ⚠ 探针查的是**页面上真的渲染出来的字号类** —— 只写在代码注释里不算数。
#   md:text-lg  = 篇卡标题(md 断点以上 18px)
#   text-base text-paper-200/85 = 篇卡主题链接(16px)
verify_body_contains "/" "md:text-lg"
verify_body_contains "/" "text-base text-paper-200/85"
# 自绘流程图走 API 路由流式返回(不进 public/, 也不加交付包体积)
verify_path "/api/labour-guide/chart/chart-01" 200
# --- 劳动用工问答 API (2026-11-28 新增) ---
# 只导出了 POST -> GET 应返回 405(方法不允许), 证明路由确实建起来了。
verify_path "/api/labour-guide/answer" 405
# 未登录 POST 应返回 401 —— 鉴权在**配额扣减和调模型之前**就拦住了,
# 所以这条探针不会碰业务数据, 也不会消耗任何额度。
verify_post "/api/labour-guide/answer" 401 '{"question":"试用期最长多久"}'
# ⚠ 前端入口是否真的上线(不只是接口在): 公开页与章节页都要有「问一句」区块。
#   这条探针防的是"接口上线但没入口" —— 那种情况所有状态码都是绿的, 功能却用不了。
verify_body_contains "/labour-guide" "AI 问答"
verify_body_contains "/labour-guide/p1c1" "AI 问答"
# --- 后台漏斗看板: 未登录应跳登录 ---
verify_path "/admin/track" 307

# --- 财务模型导出接口(2026-11-15 新增) ---
# 未登录应返回 401(鉴权兜住), 不是 404 —— 404 说明路由根本没建起来。
# 用一个不存在的模型 id 探: 鉴权在查库之前就拦住了, 不会碰业务数据。
verify_path "/api/finance/models/deploy-probe/export" 401

# --- 支付相关接口(2026-11-17 新增) ---
# 未登录应返回 401(鉴权兜住), 不是 404 —— 404 说明路由根本没建起来。
verify_path "/api/billing/status" 401
# 微信支付回调路由只导出了 POST → 用 GET 探应返回 405(方法不允许),
# 证明路由存在(404 就说明回调根本没建起来, 用户付了钱收不到通知)。
verify_path "/api/wechat/pay/notify" 405

# --- 管理员退款接口(2026-12-08 第三十七版新增) ---
# ⚠ 必须登记: 漏登记的后果是「接口 500/404 了, 部署却报成功」。
# 只导出了 POST → GET 探 405, 证明路由建起来了(不是 404)。
verify_path "/api/admin/billing/refund" 405
# 未登录 POST → 403(鉴权在查库/退钱之前就拦住了)。
# ⚠ 这条探针**不会**真的退钱: 鉴权在最前面, 请求到不了微信支付接口。
verify_post "/api/admin/billing/refund" 403 '{"orderNo":"deploy-probe","reason":"deploy-probe"}'

# --- 埋点接收端 ---
# 用一个**不在白名单里**的事件名探针: 接口会返回 204 但**不写库**,
# 所以这个探针不会污染漏斗数据(白名单里的事件名会真的落库, 不能用)。
TRACK_CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST \
  -H 'content-type: application/json' \
  -d '{"event":"deploy_check_probe","path":"/deploy-check"}' \
  "${BASE}/api/track" || true)
if [ "$TRACK_CODE" = "204" ]; then
  echo -e "  ${GREEN}✓${NC} POST /api/track → ${TRACK_CODE}"
  PASS=$((PASS+1))
else
  echo -e "  ${RED}✗${NC} POST /api/track → ${TRACK_CODE} (期望 204)"
  FAIL=$((FAIL+1))
fi

echo "  ── 通过 ${PASS} / 失败 ${FAIL}"
[ "$FAIL" -eq 0 ] || exit 1
exit 0
