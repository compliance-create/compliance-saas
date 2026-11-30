#!/bin/bash
# ============================================================
# 交付包 · 静态守卫 (2026-11-17)
# ============================================================
# 守两件会**到服务器上才炸**的事:
#
#   1. 仓库里不能有**中文文件名**
#      bsdtar 在 Windows 上把中文名按本地代码页(GBK)写进 zip, 且不设 UTF-8 标志位
#      → Linux 上 unzip 后文件名乱码 → 服务器算出的**内容指纹**跟包里的对不上
#      → 部署在 4.5 步直接 err 停住, 而且日志里看不出是名字的问题。
#      (2026-11-17 实测: 法人待办那两个文件就这么把指纹对成了两个值)
#
#   2. 私钥/证书不能进包, 而且**打包端与指纹端规则必须一致**
#      打包端排除而指纹端不排除 → 服务器上有证书 → 指纹永远对不上。
#
# 用法: bash tests/deploy/pkg-guard.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")/../.." && pwd)"

PASS=0
FAIL=0
ok()  { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1${2:+   → $2}"; }

# ------------------------------------------------------------
echo "▶ 仓库里不能有中文文件名"
BAD=$(find "$BASE" \
  -path "$BASE/node_modules" -prune -o \
  -path "$BASE/.next" -prune -o \
  -path "$BASE/.git" -prune -o \
  -path "$BASE/.zip-stage" -prune -o \
  -path "$BASE/public/docs/generated" -prune -o \
  -type f -print 2>/dev/null | grep -P '[^\x00-\x7F]' || true)
if [ -z "$BAD" ]; then
  ok "没有中文文件名(交付包不会乱码)"
else
  bad "有中文文件名, 打包后 Linux 上会乱码" "$(echo "$BAD" | head -3 | tr '\n' ' ')"
fi

# ------------------------------------------------------------
echo "▶ 打包脚本必须有 ASCII 守卫 + 排除私钥"
MZ="$BASE/scripts/make-zip.cjs"
grep -q "非 ASCII" "$MZ" && ok "打包脚本有非 ASCII 硬守卫(发现就 exit 1)" || bad "打包脚本没有非 ASCII 守卫 —— 中文名会悄悄进包"
grep -q "'certs'" "$MZ" && ok "打包排除 certs/ 目录" || bad "打包没排除 certs/"
grep -q '/\\.pem\$/' "$MZ" && ok "打包排除 *.pem 文件" || bad "打包没排除 *.pem"

# ------------------------------------------------------------
echo "▶ 指纹脚本必须用**同一套**排除规则"
FPC="$BASE/scripts/pkg-fingerprint.cjs"
grep -q "'certs'" "$FPC" && ok "指纹排除 certs/ 目录" || bad "指纹没排除 certs/ —— 服务器上有证书, 指纹永远对不上"
grep -q '/\\.pem\$/' "$FPC" && ok "指纹排除 *.pem 文件" || bad "指纹没排除 *.pem"

# 两侧都排除才算一致
MZ_CERTS=$(grep -c "'certs'" "$MZ" || true)
FPC_CERTS=$(grep -c "'certs'" "$FPC" || true)
MZ_PEM=$(grep -c '/\\.pem\$/' "$MZ" || true)
FPC_PEM=$(grep -c '/\\.pem\$/' "$FPC" || true)
if [ "$MZ_CERTS" -gt 0 ] && [ "$FPC_CERTS" -gt 0 ] && [ "$MZ_PEM" -gt 0 ] && [ "$FPC_PEM" -gt 0 ]; then
  ok "打包端与指纹端的排除规则一致"
else
  bad "打包端与指纹端排除规则不一致(服务器侧指纹会永远对不上)"
fi

# ------------------------------------------------------------
echo "▶ 一次性明文凭据种子: 打包要送, 指纹要排除"
grep -q "admin-seed.env" "$MZ" && ok "admin-seed.env 进包(它是管理员密码的传输通道)" \
  || bad "admin-seed.env 被排除出包了 —— 用户永远建不了管理员账号"
grep -q "admin-seed.env" "$FPC" && ok "admin-seed.env 在指纹里被排除(服务器删掉它不会误报不匹配)" \
  || bad "指纹没排除 admin-seed.env"
grep -q "wechat-seed.env" "$MZ" && ok "wechat-seed.env 不进包(用户自己在服务器上按模板填)" \
  || bad "wechat-seed.env 处理不对"

# ------------------------------------------------------------
echo "▶ 交付包必须自带 PDF 中文字体(不带 → 导出的 PDF 中文全是乱码)"
# 2026-11-21: 字体改成随交付包分发(assets/fonts/), 不再依赖服务器装字体包。
# 这里守三件事: ① 字体文件在仓库里且不是空文件;
#              ② **不是字体集(.ttc)** —— 渲染器直接抛 "Font collection is not supported";
#              ③ 许可证随字体分发(SIL OFL 1.1 的硬要求)。
FONTDIR="$BASE/assets/fonts"
for f in NotoSansSC-Regular.otf NotoSansSC-Bold.otf; do
  if [ -f "$FONTDIR/$f" ]; then
    sz=$(wc -c < "$FONTDIR/$f" | tr -d ' ')
    if [ "${sz:-0}" -lt 1000000 ]; then
      bad "自带字体 assets/fonts/$f 太小(${sz:-0} 字节) —— 可能是下载失败或空文件"
    else
      ok "自带字体 assets/fonts/$f 在仓库里(${sz} 字节)"
    fi
    # 魔数: 4f54544f='OTTO'(CFF/OTF) / 00010000=TrueType; 74746366='ttcf'(字体集, 不支持)
    magic=$(head -c 4 "$FONTDIR/$f" 2>/dev/null | od -An -tx1 | tr -d ' \n')
    case "$magic" in
      4f54544f|00010000) ok "自带字体 $f 是静态字体(magic=$magic)" ;;
      74746366) bad "自带字体 $f 是字体集(.ttc) —— 渲染器不支持, 必须换静态 .ttf/.otf" ;;
      *) bad "自带字体 $f 魔数异常(magic=$magic)" ;;
    esac
  else
    bad "仓库里没有自带字体 assets/fonts/$f"
  fi
done
if [ -f "$FONTDIR/OFL.txt" ] && grep -qi "SIL OPEN FONT LICENSE" "$FONTDIR/OFL.txt"; then
  ok "字体许可证 OFL.txt 在位(OFL 要求随字体分发)"
else
  bad "缺字体许可证 assets/fonts/OFL.txt(OFL 硬要求: 字体必须随附许可证)"
fi
# 打包/指纹两端都不许把 assets 排除掉
if grep -q "'assets'" "$MZ"; then
  bad "打包脚本把 assets 目录排除了 —— 自带字体不会进包, 导出的 PDF 又会乱码"
else
  ok "打包脚本没排除 assets/(自带字体会进包)"
fi
if grep -q "'assets'" "$FPC"; then
  bad "指纹脚本把 assets 目录排除了 —— 字体字节不在内容指纹里, 被篡改也查不出来"
else
  ok "指纹脚本没排除 assets/(字体字节计入内容指纹)"
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
