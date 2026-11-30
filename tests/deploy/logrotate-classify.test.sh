#!/usr/bin/env bash
# ============================================================
# logrotate 干跑结果分类器 · 实跑守卫 (2026-11-21)
# ============================================================
# 守什么:
#   deploy.sh 里「干跑失败要不要紧」的结论**直接决定要不要动系统权限**:
#     判成 DUPLICATE   → 立刻改本平台的 logrotate 配置
#     判成 SYSTEM_PERM → 只是系统级问题, 本平台规则是好的
#     判成 OURS_PERM   → 影响本平台, 必须处理
#     判成 OTHER       → 真问题, 人工看
#   判错的后果: 误导运维去改 /var/log 权限, 或者把真问题当噪音放过。
#
#   本机没有 logrotate, 所以这个守卫用**夹具日志**实跑分类器,
#   其中主夹具是**线上 2026-11-21 那次干跑的真实输出**。
#
# 反证:
#   把「insecure permissions」的判定删掉 → 系统级问题会被误判成 OTHER, 守卫必须红
#   把「duplicate」优先级降下来 → 重复登记会被误判, 守卫必须红
#
# 用法: bash tests/deploy/logrotate-classify.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")/../.." && pwd)"
CLASSIFY="$BASE/deploy/logrotate-classify.sh"

PASS=0
FAIL=0
pass() { PASS=$((PASS+1)); echo "  ✓ $1"; }
fail() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

if [ ! -f "$CLASSIFY" ]; then
  echo "找不到 $CLASSIFY"
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "▶ 语法"
if bash -n "$CLASSIFY" 2>/dev/null; then pass "分类器语法正确"; else fail "分类器有语法错误"; fi

# 返回类别
cat_of() {
  bash "$CLASSIFY" "$1" --category 2>/dev/null || true
}
# 返回说明文本
msg_of() {
  bash "$CLASSIFY" "$1" --message 2>/dev/null || true
}

expect_cat() {
  # $1 = 夹具文件, $2 = 期望类别, $3 = 说明
  local got
  got=$(cat_of "$1")
  if [ "$got" = "$2" ]; then
    pass "$3 → 判定为 $2"
  else
    fail "$3 → 判定为 $got(期望 $2)"
  fi
}

echo ""
echo "▶ 夹具 1: 线上 2026-11-21 的真实干跑输出"
# 这段是线上真跑 logrotate -d /etc/logrotate.d 抓下来的:
#   没有任何 duplicate, 全部报错都是同一条 insecure permissions,
#   且被跳过的都是 /var/log 下的**系统日志**(syslog/auth.log/wtmp…),
#   没有一条提到 compliance-saas 或 nginx。
cat > "$TMP/real-system-perm.log" <<'EOF'
reading config file /etc/logrotate.conf
reading config file /etc/logrotate.d/alternatives
reading config file /etc/logrotate.d/apport
reading config file /etc/logrotate.d/apt
reading config file /etc/logrotate.d/bootlog
reading config file /etc/logrotate.d/compliance-saas
reading config file /etc/logrotate.d/dpkg
reading config file /etc/logrotate.d/postgresql-common
reading config file /etc/logrotate.d/rsyslog
reading config file /etc/logrotate.d/ubuntu-pro-client
reading config file /etc/logrotate.d/ufw
reading config file /etc/logrotate.d/unattended-upgrades
reading config file /etc/logrotate.d/wtmp
considering log /var/log/compliance-saas/*.log
considering log /var/log/nginx/*.log
  log: needs rotation
considering log /var/log/wtmp
considering log /var/log/btmp
considering log /var/log/apt/history.log
  log: does not exist -- skipping
error: skipping "/var/log/syslog" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/auth.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/kern.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/mail.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/cron.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/dpkg.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/ufw.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/boot.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/btmp" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/wtmp" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
EOF
expect_cat "$TMP/real-system-perm.log" "SYSTEM_PERM" "线上真实输出(全是 /var/log 系统日志权限不安全)"
MSG=$(msg_of "$TMP/real-system-perm.log")
if echo "$MSG" | grep -q '与本平台无关'; then
  pass "说明里明确写了「与本平台无关」"
else
  fail "说明里没说清与本平台无关 —— 运维会误以为要改我们的配置"
fi
if echo "$MSG" | grep -q '不会轮转'; then
  pass "说明里点出了真实后果(系统日志不会轮转、会持续增长)"
else
  fail "说明里没点出真实后果"
fi
if echo "$MSG" | grep -q 'chmod 755 /var/log'; then
  pass "说明里给了可执行的修法(且注明要先确认采集器依赖)"
else
  fail "说明里没给可执行的修法"
fi
if echo "$MSG" | grep -q '采集器依赖'; then
  pass "说明里保留了「先确认采集器依赖」的前置条件"
else
  fail "说明里没保留采集器依赖的前置条件 —— 可能打断在用的日志采集"
fi

echo ""
echo "▶ 夹具 2: 重复登记(会让整轮轮转都不做)"
cat > "$TMP/dup.log" <<'EOF'
reading config file /etc/logrotate.conf
reading config file /etc/logrotate.d/compliance-saas
error: duplicate log entry for /var/log/nginx/access.log
considering log /var/log/syslog
EOF
expect_cat "$TMP/dup.log" "DUPLICATE" "有 duplicate log entry"
MSG2=$(msg_of "$TMP/dup.log")
if echo "$MSG2" | grep -q '重复登记'; then
  pass "重复登记的说明点明了「整轮轮转都不做」"
else
  fail "重复登记的说明没点明后果"
fi

echo ""
echo "▶ 夹具 3: 权限不安全冲着我们的日志来"
cat > "$TMP/ours-perm.log" <<'EOF'
reading config file /etc/logrotate.d/compliance-saas
error: skipping "/opt/compliance-saas/logs/err-0.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
error: skipping "/var/log/nginx/access.log" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
EOF
expect_cat "$TMP/ours-perm.log" "OURS_PERM" "权限不安全冲着本平台日志来"

echo ""
echo "▶ 夹具 4: 其它错误(语法错等)"
cat > "$TMP/other.log" <<'EOF'
reading config file /etc/logrotate.d/compliance-saas
error: unknown option
error: bad rotation count
EOF
expect_cat "$TMP/other.log" "OTHER" "语法错之类的其它错误"

echo ""
echo "▶ 夹具 5: 干净的干跑输出"
cat > "$TMP/clean.log" <<'EOF'
reading config file /etc/logrotate.conf
reading config file /etc/logrotate.d/compliance-saas
considering log /opt/compliance-saas/logs/*.log
  log: does not exist -- skipping
considering log /var/log/nginx/*.log
  log: does not exist -- skipping
EOF
expect_cat "$TMP/clean.log" "OK" "没有 error 行"

echo ""
echo "▶ 优先级: duplicate 高于一切"
cat > "$TMP/dup-and-perm.log" <<'EOF'
error: duplicate log entry for /var/log/nginx/access.log
error: skipping "/var/log/syslog" because parent directory has insecure permissions (It's world writable or writable by group which is not "root")
EOF
expect_cat "$TMP/dup-and-perm.log" "DUPLICATE" "重复登记与权限不安全同时出现"

echo ""
echo "▶ 边界: 文件不存在 / 空文件"
expect_cat "$TMP/does-not-exist.log" "OTHER" "干跑输出文件不存在"
: > "$TMP/empty.log"
expect_cat "$TMP/empty.log" "OK" "空的干跑输出文件"

echo ""
echo "▶ deploy.sh 必须调用这个分类器(不能内联两份逻辑)"
DEPLOY="$BASE/deploy/deploy.sh"
if grep -q 'logrotate-classify.sh' "$DEPLOY"; then
  pass "deploy.sh 调用了 logrotate-classify.sh"
else
  fail "deploy.sh 没有调用分类器 —— 分类逻辑可能内联了(没法离线验证)"
fi
# 内联的旧写法(直接 grep 干跑日志算数量)必须已经不在了
if grep -q "grep -ci 'duplicate log entry' \"\$LOGROTATE_DIR_LOG\"" "$DEPLOY"; then
  fail "deploy.sh 里还留着内联的分类逻辑 —— 两处会漂移"
else
  pass "deploy.sh 里没有内联的重复逻辑(单一事实源)"
fi

# ⚠ 2026-11-21 实测踩到: `--category` 模式在「有问题」时退出码是 1。
#   所以 deploy.sh 里取类别时, 兜底写法必须是 `|| true`(保留 stdout),
#   **不能**是 `|| echo "OTHER"` —— 后者会把 "OTHER" **追加**到 stdout 后面,
#   变量变成两行("SYSTEM_PERM\nOTHER"), 比较时永远不相等 → 走错分支。
if grep -q 'ROTATE_CATEGORY=\$(bash .*|| echo "OTHER")' "$DEPLOY"; then
  fail "deploy.sh 取类别时用了 || echo \"OTHER\" —— 会把变量污染成两行, 比较永远不相等"
else
  pass "deploy.sh 取类别时没有用 || echo 追加兜底值(变量不会被污染)"
fi
if grep -q 'ROTATE_CATEGORY=\$(bash .*--category.*) || true' "$DEPLOY"; then
  pass "deploy.sh 用 || true 保留分类器的 stdout"
else
  fail "deploy.sh 取类别的方式不对 —— 兜底应该是 || true 而不是追加一个值"
fi

# 分类器本身的退出码约定: --category 有问题时返回 1, OK 时返回 0
if bash "$CLASSIFY" "$TMP/clean.log" --category >/dev/null 2>&1; then
  pass "分类器: OK 时 --category 退出码为 0"
else
  fail "分类器: OK 时 --category 退出码不该非零"
fi
if bash "$CLASSIFY" "$TMP/dup.log" --category >/dev/null 2>&1; then
  fail "分类器: 有问题时 --category 退出码应为非零(deploy.sh 靠它判断)"
else
  pass "分类器: 有问题时 --category 退出码非零"
fi
# --message 模式永远返回 0 —— deploy.sh 用它把说明逐行 warn 出来,
# 非零会打断 while 管道
if bash "$CLASSIFY" "$TMP/dup.log" --message >/dev/null 2>&1; then
  pass "分类器: --message 模式退出码为 0(不会打断逐行输出的管道)"
else
  fail "分类器: --message 模式退出码不该非零 —— 会打断 deploy.sh 的输出管道"
fi

echo ""
echo "▶ 反证: 守卫必须能抓住问题"
# 反证一: 把「insecure permissions」的判定删掉 → 线上那种输出会误判成 OTHER
BROKEN="$TMP/classify-no-perm.sh"
sed "s@PERM=\$(grep -ci 'insecure permissions'@PERM=0; : \$(grep -ci 'insecure permissions'@" \
  "$CLASSIFY" > "$BROKEN"
if diff -q "$CLASSIFY" "$BROKEN" >/dev/null 2>&1; then
  fail "反证副本没造好(没改到 PERM 判定)"
else
  # 副本必须**能跑**, 否则「判不出 SYSTEM_PERM」是因为脚本坏了, 不是因为分类变了
  if bash -n "$BROKEN" 2>/dev/null; then
    GOT=$(bash "$BROKEN" "$TMP/real-system-perm.log" --category 2>/dev/null || true)
    if [ -z "$GOT" ]; then
      fail "改坏的副本跑不出类别(输出为空)—— 反证是假通过"
    elif [ "$GOT" = "SYSTEM_PERM" ]; then
      fail "删掉权限判定后仍判成 SYSTEM_PERM —— 守卫恒真了"
    else
      pass "删掉权限判定后判成 $GOT —— 守卫抓得住(不是恒真)"
    fi
  else
    fail "改坏的副本语法就坏了 —— 反证副本没造好"
  fi
fi

# 反证二: 把 duplicate 的优先级降下来 → 必须被抓
#   改法: 把第一分支的判定条件换掉, 让 SYSTEM_PERM 抢先。
#   ⚠ 不能靠「删掉整个 if 分支」来改 —— 那样会把后面的 elif 链拆断,
#     副本语法直接坏掉, 跑不出任何输出 → 反证变成**假通过**
#     (「空输出 ≠ DUPLICATE」看起来通过, 其实什么都没测到)。
#   所以这里做**同构替换**(两行换两行), 保证副本语法有效、能跑出类别。
# ⚠ 用 node 改副本, 不用 python: 本机 python 是 Store 占位符(exit 9009),
#   python 改失败会留下一个**空文件**, 同样会造成假通过。
BROKEN2="$TMP/classify-dup-last.sh"
node -e '
const fs = require("fs");
const src = fs.readFileSync(process.argv[1], "utf8");
const before = `if [ "$DUP" -gt 0 ]; then\n  CATEGORY="DUPLICATE"\n`;
const after  = `if [ "$PERM" -gt 0 ] && [ "$OTHER" -eq 0 ]; then\n  CATEGORY="SYSTEM_PERM"\n`;
if (!src.includes(before)) { console.error("没找到要换的那段"); process.exit(3); }
const out = src.replace(before, after);
if (out === src) { console.error("替换没生效"); process.exit(3); }
fs.writeFileSync(process.argv[2], out, "utf8");
' "$CLASSIFY" "$BROKEN2" >/dev/null 2>&1
if [ ! -s "$BROKEN2" ] || diff -q "$CLASSIFY" "$BROKEN2" >/dev/null 2>&1; then
  fail "反证副本没造好(duplicate 优先级没改, 或副本是空的)"
else
  # 副本必须**能跑**, 否则「判不出 DUPLICATE」是因为脚本坏了, 不是因为分类变了
  if bash -n "$BROKEN2" 2>/dev/null; then
    GOT2=$(bash "$BROKEN2" "$TMP/dup.log" --category 2>/dev/null || true)
    if [ -z "$GOT2" ]; then
      fail "改坏的副本跑不出类别(输出为空)—— 反证是假通过"
    elif [ "$GOT2" = "DUPLICATE" ]; then
      fail "降优先级后仍判成 DUPLICATE —— 守卫恒真了"
    else
      pass "降优先级后判成 $GOT2 —— 守卫抓得住"
    fi
  else
    fail "改坏的副本语法就坏了 —— 反证副本没造好"
  fi
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
