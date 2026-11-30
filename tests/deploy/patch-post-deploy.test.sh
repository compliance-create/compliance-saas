#!/bin/bash
# ============================================================
# patch-post-deploy.sh 实跑验证 (Windows Git Bash)
# 重点断言: seed 子进程真的收到了 SEED_DEMO_PASSWORD
# ============================================================
set -u

BASE="$(cd "$(dirname "$0")" && pwd)"
# 用例目录放临时目录, 不往项目里写垃圾
WORK="${TMPDIR:-/tmp}/zq-patch-test"
SRC="$BASE/../../deploy/patch-post-deploy.sh"
PASS=0
FAIL=0

ok()   { PASS=$((PASS+1)); echo "  PASS  $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  FAIL  $1"; [ -n "${2:-}" ] && echo "        $2"; }

assert_eq() { # expected actual label
  if [ "$1" = "$2" ]; then ok "$3"; else bad "$3" "期望=[$1] 实际=[$2]"; fi
}
assert_ne() {
  if [ "$1" != "$2" ]; then ok "$3"; else bad "$3" "两者相同=[$1]"; fi
}
assert_has() { # file pattern label
  if grep -q -- "$2" "$1" 2>/dev/null; then ok "$3"; else bad "$3" "文件里找不到: $2"; fi
}
assert_hasnt() {
  if grep -q -- "$2" "$1" 2>/dev/null; then bad "$3" "不该出现: $2"; else ok "$3"; fi
}

setup_case() { # name env_content
  CASE="$WORK/cases/$1"
  rm -rf "$CASE"
  mkdir -p "$CASE/app/scripts" "$CASE/fakebin"
  cp "$BASE/fakebin/npx" "$CASE/fakebin/npx"
  cp "$BASE/fakebin/crontab" "$CASE/fakebin/crontab"
  chmod +x "$CASE/fakebin/npx" "$CASE/fakebin/crontab"
  printf 'console.log("cleanup ok");\n' > "$CASE/app/scripts/cleanup.cjs"
  printf '%s' "$2" > "$CASE/app/.env"
  printf 'DATABASE_URL=postgresql://compliance:xxx@localhost:5432/compliance\n' > "$CASE/secrets.env"
  # 路径改写到临时目录 + 关掉 root 检查(Git Bash 的 id -u 不是 0)
  sed -e "s|^APP_DIR=.*|APP_DIR=\"$CASE/app\"|" \
      -e "s|^SECRETS_BACKUP=.*|SECRETS_BACKUP=\"$CASE/secrets.env\"|" \
      -e "s|^DEMO_PW_FILE=.*|DEMO_PW_FILE=\"$CASE/demo-password\"|" \
      -e "s|/opt/compliance-saas.bak.\*|\"$CASE/bak-\"*|" \
      -e 's|.*&& err "需要 root.*|true # root check disabled|' \
      "$SRC" > "$CASE/patch.sh"
  export PATH="$CASE/fakebin:$PATH"
  OUT="$CASE/out.txt"
}

run_case() {
  bash "$CASE/patch.sh" > "$OUT" 2>&1
  RC=$?
  return 0
}

env_pw() { grep '^SEED_DEMO_PASSWORD=' "$CASE/app/.env" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^["\x27]//; s/["\x27]$//'; }
recv_pw() { cat "$CASE/fakebin/received-pw.txt" 2>/dev/null; }

echo "源脚本: $SRC"
[ -f "$SRC" ] || { echo "源脚本不存在!"; exit 1; }

# ============================================================
echo ""
echo "T1 .env 无密码 → 自动生成 22 位强密码并同步到 demo"
setup_case t1 'NODE_ENV=production
DATABASE_URL=postgresql://compliance:xxx@localhost:5432/compliance
'
run_case
assert_eq 0 "$RC" "T1.1 脚本退出码为 0"
PW=$(env_pw)
[ ${#PW} -eq 22 ] && ok "T1.2 生成密码长度 22" || bad "T1.2 生成密码长度 22" "实际=${#PW}"
echo "$PW" | grep -qE '^[A-Za-z0-9]{22}$' && ok "T1.3 密码是纯字母数字" || bad "T1.3 密码是纯字母数字" "实际=$PW"
assert_ne "" "$PW" "T1.4 .env 里已写入 SEED_DEMO_PASSWORD"
assert_eq "$PW" "$(recv_pw)" "T1.5 seed 子进程收到了同一个密码"
assert_has "$OUT" "seed 已确认" "T1.6 输出确认同步生效"
assert_has "$CASE/secrets.env" "^SEED_DEMO_PASSWORD=$PW" "T1.7 secrets 备份同步写入"
[ -f "$CASE/demo-password" ] && ok "T1.8 独立密码文件已生成" || bad "T1.8 独立密码文件已生成"
assert_eq "$PW" "$(cat "$CASE/demo-password" 2>/dev/null)" "T1.9 密码文件内容一致"

echo ""
echo "T2 .env 里密码被引号包裹 → 必须剥掉引号"
setup_case t2 'NODE_ENV=production
SEED_DEMO_PASSWORD="quotedPw123"
'
run_case
assert_eq 0 "$RC" "T2.1 脚本退出码为 0"
assert_eq "quotedPw123" "$(recv_pw)" "T2.2 seed 收到的是剥掉引号的密码"
assert_eq "quotedPw123" "$(env_pw)" "T2.3 .env 里仍是原值(不改写)"
assert_has "$OUT" "seed 已确认" "T2.4 输出确认同步生效"

echo ""
echo "T3 幂等: 第二次跑密码保持不变"
setup_case t3 'NODE_ENV=production
'
run_case
PW1=$(env_pw)
run_case
PW2=$(env_pw)
assert_eq "$PW1" "$PW2" "T3.1 两次跑密码不变"
assert_eq "$PW1" "$(recv_pw)" "T3.2 第二次仍把同一密码传给 seed"
assert_has "$OUT" "保持不变" "T3.3 输出说明保持不变"

echo ""
echo "T4 seed 失败 → 必须非 0 退出, 不得打印假成功"
setup_case t4 'NODE_ENV=production
'
touch "$CASE/fakebin/fail-seed"
run_case
if [ "$RC" -ne 0 ]; then ok "T4.1 seed 失败时脚本非 0 退出"; else bad "T4.1 seed 失败时脚本非 0 退出" "退出码=$RC"; fi
assert_hasnt "$OUT" "seed 已确认" "T4.2 没有打印假成功"
assert_has "$OUT" "demo 密码未同步" "T4.3 明确报出未同步"

echo ""
echo "T5 crontab 配置 + 去重 + cleanup 实跑"
setup_case t5 'NODE_ENV=production
'
run_case
assert_eq 0 "$RC" "T5.1 脚本退出码为 0"
STORE="$CASE/fakebin/crontab.txt"
[ -f "$STORE" ] && ok "T5.2 crontab 已写入" || bad "T5.2 crontab 已写入"
assert_eq 1 "$(grep -c 'compliance-saas-cleanup' "$STORE" 2>/dev/null)" "T5.3 第一次只有一条任务"
assert_has "$STORE" '\*/30 \* \* \* \*' "T5.4 频率是每 30 分钟"
run_case
assert_eq 1 "$(grep -c 'compliance-saas-cleanup' "$STORE" 2>/dev/null)" "T5.5 跑两次仍只有一条(去重)"
assert_has "$OUT" "cleanup.cjs 执行成功" "T5.6 cleanup.cjs 实际跑通"
assert_has "$OUT" "cleanup ok" "T5.7 cleanup.cjs 真的被执行(有输出)"

echo ""
echo "T6 缺 .env → 明确报错退出"
setup_case t6 ''
rm -f "$CASE/app/.env"
run_case
if [ "$RC" -ne 0 ]; then ok "T6.1 缺 .env 时非 0 退出"; else bad "T6.1 缺 .env 时非 0 退出" "退出码=$RC"; fi
assert_has "$OUT" "找不到" "T6.2 输出说明找不到 .env"

echo ""
echo "T7 备份目录里的合同原件必须被清掉 (商业秘密)"
setup_case t7 'NODE_ENV=production
'
mkdir -p "$CASE/bak-20260101-000000/.cache/contract-review"
printf 'x' > "$CASE/bak-20260101-000000/.cache/contract-review/old.docx"
printf 'x' > "$CASE/bak-20260101-000000/.cache/contract-review/note.txt"
run_case
assert_eq 0 "$RC" "T7.1 脚本退出码为 0"
[ ! -f "$CASE/bak-20260101-000000/.cache/contract-review/old.docx" ] \
  && ok "T7.2 备份目录里的合同原件被清掉" || bad "T7.2 备份目录里的合同原件被清掉"
[ -f "$CASE/bak-20260101-000000/.cache/contract-review/note.txt" ] \
  && ok "T7.3 备份目录里的非 docx 文件不受影响" || bad "T7.3 备份目录里的非 docx 文件不受影响"
assert_has "$OUT" "清掉合同原件 1 个" "T7.4 输出报告了清理数量"

echo ""
echo "T8 logrotate 处理必须与 deploy.sh 一致 (两处漂移过一次)"
# 为什么守这个 (2026-11-21):
#   deploy.sh 早就修好了「挪出 /etc/logrotate.d」(扩展名 .disabled-by-compliance-saas
#   不在 logrotate 的 taboo 列表里 → 留在原地照样被解析 → 照样 duplicate),
#   但 patch-post-deploy.sh 还是老写法(只加后缀、仍留在原地) →
#   两个脚本对同一件事的做法不一致, 走哪个脚本取决于你记得敲哪个。
#   这就是典型的「配了却没生效」的变体: 修了 A 没修 B。
DEPLOY_SH="$BASE/../../deploy/deploy.sh"
assert_has "$SRC" "logrotate.d.disabled-by-compliance-saas" \
  "T8.1 补丁脚本把 nginx 规则挪到 /etc/logrotate.d **外面** 的目录"
assert_hasnt "$SRC" 'mv "$f" "${f}.disabled-by-compliance-saas"' \
  "T8.2 补丁脚本不再用「只加后缀、仍留在 /etc/logrotate.d 里」的旧写法"
assert_has "$SRC" "logrotate-classify.sh" \
  "T8.3 补丁脚本用同一个分类器判干跑失败的原因"
# 两边都必须清掉「我们自己上一版留下的」旧文件(每次部署往 stash 里堆一份)
assert_has "$SRC" "compliance-saas.*)" \
  "T8.4 补丁脚本会清掉自己上一版留下的 compliance-saas* 旧文件"
assert_has "$DEPLOY_SH" "compliance-saas.*)" \
  "T8.5 deploy.sh 也会清掉自己上一版留下的旧文件"
# 分类器是单一事实源: 两边都必须调用同一个脚本, 不能各自内联一份
CLASSIFY="$BASE/../../deploy/logrotate-classify.sh"
[ -f "$CLASSIFY" ] && ok "T8.6 分类器脚本存在" || bad "T8.6 分类器脚本存在"
assert_has "$SRC" 'logrotate-classify.sh' "T8.7 补丁脚本引用分类器"
assert_has "$DEPLOY_SH" 'logrotate-classify.sh' "T8.8 deploy.sh 引用分类器"
# 两边取类别的方式都必须用 || true(不能用 || echo "追加值")
assert_has "$SRC" '|| true' "T8.9 补丁脚本取类别用 || true"
assert_has "$DEPLOY_SH" '|| true' "T8.10 deploy.sh 取类别用 || true"

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL / 共 $((PASS+FAIL))"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
