#!/usr/bin/env bash
# ============================================================
# 部署脚本 · 静态守卫 (2026-11-15 晚)
# ============================================================
# 守什么:
#   2026-11-15 晚实测踩到: 站点一直活着、BUILD_ID 没变、页面没有新功能,
#   但部署脚本打印的是「✅ 部署成功」。根因是**用了另一个位置的旧包**,
#   而脚本当时**只打印选中的那个包** —— 你看到的是一串看着正常的数字,
#   根本意识不到旁边还躺着一个旧包。
#
#   现在脚本会把**三个候选路径上的包全列出来**并标出选中的那个。
#   这个测试守住这条, 以及另外几条「部署脚本必须自证」的要求。
#
# 反证: 把这些特征从副本里删掉, 守卫必须红 —— 恒真的守卫等于没有守卫。
#
# 用法: bash tests/deploy/deploy-script.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$BASE/deploy/deploy.sh"

PASS=0
FAIL=0
pass() { PASS=$((PASS+1)); echo "  ✓ $1"; }
fail() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

if [ ! -f "$SCRIPT" ]; then
  echo "找不到 $SCRIPT"
  exit 1
fi

echo "▶ 语法"
if bash -n "$SCRIPT" 2>/dev/null; then pass "deploy.sh 语法正确"; else fail "deploy.sh 有语法错误"; fi

echo ""
echo "▶ 部署脚本必须自证"
SRC=$(cat "$SCRIPT")

# 1. 三个候选路径都要被列出来(只打印选中的那个 = 2026-11-15 那个坑)
if echo "$SRC" | grep -q '/root/compliance-saas.zip /home/ubuntu/compliance-saas.zip /tmp/compliance-saas.zip'; then
  pass "三个候选路径一起扫(不是只看选中的那个)"
else
  fail "没有把三个候选路径一起列出来 —— 旧包会藏在旁边看不见"
fi

# 2. 要打印字节数和 MD5
echo "$SRC" | grep -q 'md5sum' && pass "打印包的 MD5" || fail "没打印包的 MD5"
echo "$SRC" | grep -q 'stat -c%s' && pass "打印包的字节数" || fail "没打印包的字节数"

# 3. 选中的那个要打标记
echo "$SRC" | grep -q '本次使用的包' && pass "打印本次选中的包" || fail "没打印本次选中的包"

# 4. 版本信息(BUILD_INFO)要打出来 —— 判「线上跑的是哪一版」
echo "$SRC" | grep -q 'BUILD_INFO.txt' && pass "打印包里的 BUILD_INFO(线上跑的是哪一版)" || fail "没打印 BUILD_INFO"

# 5. build 失败必须报错退出(不能只看「✅ 部署成功」)
echo "$SRC" | grep -q 'next build 失败' && pass "build 失败会报错退出" || fail "build 失败没有报错退出"

# 6. 自举: 用 zip 里的最新版脚本执行自己
echo "$SRC" | grep -q 'DEPLOY_BOOTSTRAPPED' && pass "自举: 用 zip 里的最新版 deploy.sh 重跑" || fail "没有自举逻辑"

# 7. 路由验证要跑, 而且失败要算失败
echo "$SRC" | grep -q 'verify-routes.sh' && pass "部署末尾跑路由验证" || fail "部署末尾没跑路由验证"

# 8. ⚠ 2026-11-15 晚: **绝不能改用户上传的包**
#    以前 python 归一化的结尾是 shutil.move(out, src) —— 把你传的包覆盖回原路径,
#    于是同一个文件每次部署后 MD5 就变一次 → 「跟本地对不上」反复出现,
#    让人以为包没传对, 其实代码可能完全没问题。
#    现在: 归一化只跑在**临时副本**上, 原文件全程只读。
#    所以检查点不是「有没有 shutil.move」, 而是「python 块被喂的是不是副本」。
echo "$SRC" | grep -q 'python3 - "\$ZIP_PATH"' && fail "归一化还在动用户上传的原文件" || pass "归一化不再作用于用户上传的原文件"
echo "$SRC" | grep -q 'python3 - "\$ZIP_COPY"' && pass "归一化只作用于临时副本" || fail "没有把归一化改到副本上"
echo "$SRC" | grep -q 'ZIP_WORK' && pass "解压用的是工作副本" || fail "没有用工作副本, 归一化会动原文件"
echo "$SRC" | grep -q '原包未被改动' && pass "部署末尾自证原包 MD5 没变" || fail "没有校验原包是否被改动"
echo "$SRC" | grep -q 'unzip -o -q "\$ZIP_WORK"' && pass "解压用的是工作副本" || fail "解压还在用原文件"

# 9. 内容指纹核对: 证明「跑的就是这个包里的代码」
echo "$SRC" | grep -q 'pkg-fingerprint.cjs' && pass "部署后核对源码内容指纹" || fail "没有指纹核对"
echo "$SRC" | grep -q '内容指纹一致' && pass "指纹一致时打印结论" || fail "没有指纹结论输出"
echo "$SRC" | grep -q '内容指纹不一致' && pass "指纹不一致时当场报错退出" || fail "指纹不一致没有报错"

# 10. 多个候选包时选最新的(旧包留在 /root/ 不该被优先选中)
echo "$SRC" | grep -q 'stat -c %Y' && pass "按 mtime 选最新的候选包" || fail "没有按 mtime 选最新包"

echo ""
echo "▶ 反证: 把特征从副本里删掉, 守卫必须红"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# 去掉「三个候选路径一起扫」这一行
sed 's#/root/compliance-saas.zip /home/ubuntu/compliance-saas.zip /tmp/compliance-saas.zip#/root/compliance-saas.zip#' \
  "$SCRIPT" > "$TMP/deploy-nocandidates.sh"

if bash -n "$TMP/deploy-nocandidates.sh" 2>/dev/null; then
  # 把改坏的副本喂给同一套检查, 必须抓出来
  BROKEN=$(cat "$TMP/deploy-nocandidates.sh")
  if echo "$BROKEN" | grep -q '/root/compliance-saas.zip /home/ubuntu/compliance-saas.zip /tmp/compliance-saas.zip'; then
    fail "改坏的副本居然还能过检查(守卫恒真了)"
  else
    pass "改坏的副本被抓出来了(守卫不是恒真的)"
  fi
else
  pass "改坏的副本语法就坏了(也算抓出来)"
fi

# 反证二: 把「归一化只作用于副本」改回「作用于原文件」→ 守卫必须红
sed 's#python3 - "\$ZIP_COPY"#python3 - "\$ZIP_PATH"#' "$SCRIPT" > "$TMP/deploy-mutating.sh"
BROKEN2=$(cat "$TMP/deploy-mutating.sh")
if echo "$BROKEN2" | grep -q 'python3 - "\$ZIP_PATH"'; then
  pass "把归一化改回动原文件后, 守卫抓出来了"
else
  fail "改坏的副本居然还能过检查(守卫恒真了)"
fi

echo ""
echo "▶ 指纹实现: 两边必须用同一个脚本"
FP="$BASE/scripts/pkg-fingerprint.cjs"
if [ -f "$FP" ]; then
  pass "指纹脚本存在(pkg-fingerprint.cjs)"
  if node "$FP" "$BASE" >/dev/null 2>&1; then
    pass "指纹脚本能跑"
  else
    fail "指纹脚本跑不起来"
  fi
  if grep -q 'BUILD_INFO.txt' "$FP"; then
    pass "指纹排除了 BUILD_INFO.txt(它自己装着指纹, 不排会自相矛盾)"
  else
    fail "指纹没有排除 BUILD_INFO.txt —— 会自相矛盾"
  fi
else
  fail "缺少 scripts/pkg-fingerprint.cjs —— 打包端和部署端必须用同一个实现"
fi
if grep -q 'pkg-fingerprint.cjs' "$BASE/scripts/make-zip.cjs"; then
  pass "打包时把指纹写进 BUILD_INFO.txt"
else
  fail "make-zip.cjs 没算指纹 —— 包里不会有指纹, 服务器端无从核对"
fi

echo ""
echo "▶ 自举提取: 必须能从各种条目名的包里找到 deploy.sh (实跑)"
# 背景(2026-11-15 晚): unzip 的**模式匹配是逐字的**。
#   bsdtar 的条目名带 './' 前缀 → 真实名是 './deploy/deploy.sh',
#   模式 'deploy/deploy.sh' 匹配不上, unzip 只打一句 "filename not matched"
#   就什么都不做 —— 以前 stderr 还被 2>/dev/null 吞了 → **静默退回旧脚本**。
#   静态 grep 看不出这个, 必须**真跑一次 zip**。
if echo "$SRC" | grep -q 'bootstrap_extract'; then
  pass "自举逻辑抽成了 bootstrap_extract(可实跑验证)"
else
  fail "自举逻辑没有抽成函数 —— 没法实跑验证"
fi
for PAT in './deploy/deploy.sh' '*/deploy/deploy.sh'; do
  echo "$SRC" | grep -q -- "$PAT" && pass "自举模式包含 '$PAT'(能匹配上带 './' 前缀的条目)" \
    || fail "自举模式里没有 '$PAT' —— 遇到 bsdtar 打的包会提取失败"
done

FIX="$BASE/tests/deploy/make-fixture-zip.cjs"
if [ -f "$FIX" ]; then
  for style in dot plain; do
    FZ="$TMP/fixture-$style.zip"
    if node "$FIX" "$FZ" "$style" >/dev/null 2>&1; then
      if unzip -l "$FZ" 2>/dev/null | grep -q 'deploy/deploy\.sh'; then
        OUT=$(DEPLOY_TEST_BOOTSTRAP_ONLY=1 ZIP_PATH="$FZ" bash "$SCRIPT" 2>/dev/null || true)
        if echo "$OUT" | grep -q 'BOOTSTRAP_OK'; then
          pass "实跑: 自举能从 '$style' 条目名的包里提取到 deploy.sh ($(echo "$OUT" | grep -o 'pattern=[^ ]*' | head -1))"
        else
          fail "实跑失败: 自举在 '$style' 条目名的包上没提到 deploy.sh → 会静默退回旧脚本"
        fi
      else
        fail "夹具 '$style' 里没有 deploy.sh —— 测不到东西"
      fi
    else
      fail "造 '$style' 夹具失败"
    fi
  done

  # 反证: 包里**没有** deploy.sh → 必须如实报失败(守卫不能恒真)
  if node "$FIX" "$TMP/fixture-none.zip" none >/dev/null 2>&1; then
    OUT2=$(DEPLOY_TEST_BOOTSTRAP_ONLY=1 ZIP_PATH="$TMP/fixture-none.zip" bash "$SCRIPT" 2>/dev/null || true)
    if echo "$OUT2" | grep -q 'BOOTSTRAP_OK'; then
      fail "包里没有 deploy.sh 却报成功 —— 自举逻辑恒真了"
    else
      pass "包里没有 deploy.sh 时如实报失败(不是恒真)"
    fi
  else
    fail "造 'none' 夹具失败"
  fi
else
  fail "缺少 tests/deploy/make-fixture-zip.cjs —— 没法实跑验证自举"
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
