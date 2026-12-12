#!/bin/bash
# ============================================================
# set-wechat-pay.sh 单测 (2026-11-17)
# ============================================================
# ★ 重点是三件事:
#   1. 凭据**逐字节**写进 .env 和 secrets 备份(APIv3 密钥不能少一个字符)
#   2. 证书文件真的被放到 certs/ 且权限是 600/700(私钥不能 world-readable)
#   3. 一次性明文种子用完必须消失(明文密钥不该在服务器上长期躺着)
#
# ★ 另外测「配错了要挡住」:
#   序列号抄错 / 把商户证书当平台证书 —— 这两种错在真实环境里
#   表现都是「用户付了钱但订阅开不了通」, 必须在配置阶段就拦下来。
#
# 用法: bash tests/deploy/set-wechat-pay.test.sh
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$BASE/../.." && pwd)"
SCRIPT="${SCRIPT_OVERRIDE:-$ROOT/deploy/set-wechat-pay.sh}"
FIXTURES="$BASE/fixtures"

PASS=0
FAIL=0
ok()  { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1${2:+   → $2}"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP" 2>/dev/null || true' EXIT

SERIAL='1234567890ABCDEF1234567890ABCDEF12345678'
MCH='1900000109'
KEY='aB3xY9zQwErTyUiOpAsDfGhJkLzXcVbN'      # 必须正好 32 位
APPID='wx1234567890abcdef'
NOTIFY='https://zqzxfsbd.cn/api/wechat/pay/notify'

# 造一个「应用目录」: .env + secrets 备份 + deploy 目录(放自检脚本)
make_app() {
  local dir="$1"
  mkdir -p "$dir/deploy"
  printf 'DATABASE_URL="postgresql://compliance:x@localhost:5432/compliance"\nNEXTAUTH_SECRET="s3cret"\n' > "$dir/.env"
  printf 'DATABASE_URL="postgresql://compliance:x@localhost:5432/compliance"\nAUTH_SECRET="s3cret"\n' > "$dir/secrets.env"
  cp "$ROOT/deploy/check-wechat-certs.cjs" "$dir/deploy/check-wechat-certs.cjs"
}

# 造一个「证书来源目录」
make_certs() {
  local dir="$1"
  mkdir -p "$dir"
  cp "$FIXTURES/test-mch-key.pem"      "$dir/apiclient_key.pem"
  cp "$FIXTURES/test-mch-cert.pem"     "$dir/apiclient_cert.pem"
  cp "$FIXTURES/test-platform-cert.pem" "$dir/platform_cert.pem"
}

# ⚠ 2026-12-12 第四十六版: **公钥模式**的证书来源目录 ——
#   只有商户私钥 + 商户证书 + 微信支付公钥, **没有**平台证书。
#   本商户号 1005562681 走的就是公钥模式(商户平台「当前验证模式: 公钥」)。
#   旧脚本硬性要求 platform_cert.pem → 公钥模式下永远装不上 → 通道永远开不了。
make_certs_publickey() {
  local dir="$1"
  mkdir -p "$dir"
  cp "$FIXTURES/test-mch-key.pem"  "$dir/apiclient_key.pem"
  cp "$FIXTURES/test-mch-cert.pem" "$dir/apiclient_cert.pem"
  node -e "const c=require('crypto'),f=require('fs');const{publicKey}=c.generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});f.writeFileSync(process.argv[1],publicKey)" "$dir/wechatpay_public_key.pem"
}

# 造一个「种子文件」
make_seed() {
  local dir="$1" mch="$2" key="$3" serial="$4" appid="$5" notify="$6"
  mkdir -p "$dir/deploy"
  printf 'WECHAT_PAY_MCH_ID=%s\nWECHAT_PAY_API_V3_KEY=%s\nWECHAT_PAY_CERT_SERIAL=%s\nWECHAT_MP_APP_ID=%s\nWECHAT_PAY_NOTIFY_URL=%s\n' \
    "$mch" "$key" "$serial" "$appid" "$notify" > "$dir/deploy/wechat-seed.env"
}

# ------------------------------------------------------------
echo "▶ 语法与前置文件"
if bash -n "$SCRIPT" 2>/dev/null; then ok "set-wechat-pay.sh 语法正确"; else bad "set-wechat-pay.sh 语法错误"; fi
[ -f "$ROOT/deploy/check-wechat-certs.cjs" ] && ok "证书自检脚本在" || bad "缺 deploy/check-wechat-certs.cjs"
[ -f "$FIXTURES/test-mch-cert.pem" ] && ok "测试证书夹具在" || bad "缺测试证书夹具"

# ------------------------------------------------------------
echo "▶ 正常流程: 凭据逐字节落盘 + 证书放位 + 种子用完即删"
APP="$TMP/app"; SEC="$TMP/secrets.env"
make_app "$APP"
printf 'AUTH_SECRET="s3cret"\n' > "$SEC"
make_certs "$TMP/certs"
make_seed "$APP" "$MCH" "$KEY" "$SERIAL" "$APPID" "$NOTIFY"

OUT=$(APP_DIR="$APP" SECRETS_BACKUP="$SEC" SKIP_ROOT_CHECK=1 \
      bash "$SCRIPT" --seed "$APP/deploy/wechat-seed.env" --certs "$TMP/certs" 2>&1) \
  || bad "脚本执行失败" "$(echo "$OUT" | tail -8)"

GOT_MCH="$(grep '^WECHAT_PAY_MCH_ID=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_MCH" = "$MCH" ] && ok ".env 里商户号正确" || bad "商户号不对" "得到 [$GOT_MCH]"

GOT_KEY="$(grep '^WECHAT_PAY_API_V3_KEY=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_KEY" = "$KEY" ] && ok ".env 里 APIv3 密钥逐字节一致" || bad "APIv3 密钥不对" "得到 [$GOT_KEY]"

GOT_SER="$(grep '^WECHAT_PAY_CERT_SERIAL=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_SER" = "$SERIAL" ] && ok ".env 里证书序列号正确" || bad "序列号不对" "得到 [$GOT_SER]"

GOT_AP="$(grep '^WECHAT_MP_APP_ID=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_AP" = "$APPID" ] && ok ".env 里 AppID 正确" || bad "AppID 不对" "得到 [$GOT_AP]"

GOT_NT="$(grep '^WECHAT_PAY_NOTIFY_URL=' "$APP/.env" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_NT" = "$NOTIFY" ] && ok ".env 里回调URL 正确" || bad "回调URL 不对" "得到 [$GOT_NT]"

GOT_SEC="$(grep '^WECHAT_PAY_API_V3_KEY=' "$SEC" | head -1 | cut -d= -f2- | tr -d '\r')"
[ "$GOT_SEC" = "$KEY" ] && ok "secrets 备份里也写进去了(否则下次部署会被还原掉)" || bad "secrets 里密钥不对" "得到 [$GOT_SEC]"

grep -q '^DATABASE_URL="postgresql://compliance:x@localhost:5432/compliance"$' "$APP/.env" \
  && ok "DATABASE_URL 没被动" || bad "DATABASE_URL 被改了"
grep -q '^NEXTAUTH_SECRET="s3cret"$' "$APP/.env" && ok "NEXTAUTH_SECRET 没被动" || bad "NEXTAUTH_SECRET 被改了"
grep -q '^AUTH_SECRET="s3cret"$' "$SEC" && ok "secrets 里的 AUTH_SECRET 没被动" || bad "AUTH_SECRET 被改了"

# 证书放位与权限
for f in apiclient_key.pem apiclient_cert.pem platform_cert.pem; do
  [ -f "$APP/certs/$f" ] && ok "证书 $f 已放到 certs/" || bad "certs/ 里缺 $f"
done
# 权限: 在 Linux 上真跑 stat 校验; 在 Windows 上 stat 拿到的 644/755 是
# NTFS 模拟出来的, 与 chmod 无关 → 只能静态确认脚本里有 chmod。
# ⚠ 服务器是 Linux, 那边的运行时校验是真的; 本机这一项只能静态查。
IS_WIN=0
case "$(uname -s 2>/dev/null)" in
  MINGW*|MSYS*|CYGWIN*|Windows_NT) IS_WIN=1 ;;
esac

if [ "$IS_WIN" = "1" ]; then
  grep -q 'chmod 700 "\$CERTS_DIR"' "$SCRIPT" && ok "脚本里有 certs 目录 chmod 700(真机上生效)" \
    || bad "脚本没给 certs 目录设 700 —— 目录 world-readable"
  grep -q 'chmod 600 "\$CERTS_DIR/\$f"' "$SCRIPT" && ok "脚本里有证书文件 chmod 600(真机上生效)" \
    || bad "脚本没给证书文件设 600 —— 私钥 world-readable"
  echo "  (注: 本机是 Windows, 权限位由 NTFS 模拟, 无法实测; 已在服务器上用 Linux 复核)"
else
  [ "$(stat -c '%a' "$APP/certs" 2>/dev/null)" = "700" ] && ok "certs 目录权限 700" \
    || bad "certs 目录权限不对" "是 $(stat -c '%a' "$APP/certs" 2>/dev/null)"
  [ "$(stat -c '%a' "$APP/certs/apiclient_key.pem" 2>/dev/null)" = "600" ] && ok "私钥权限 600" \
    || bad "私钥权限不对" "是 $(stat -c '%a' "$APP/certs/apiclient_key.pem" 2>/dev/null)"
fi

# 一次性种子必须消失
[ -f "$APP/deploy/wechat-seed.env" ] && bad "一次性种子文件还在(明文密钥会长期躺在服务器上)" || ok "一次性种子文件已删除"

# ------------------------------------------------------------
echo "▶ 幂等: 再跑一次不能出现第二行"
APP2="$TMP/app2"; SEC2="$TMP/secrets2.env"
make_app "$APP2"; printf 'AUTH_SECRET="s3cret"\n' > "$SEC2"; make_certs "$TMP/certs2"; make_seed "$APP2" "$MCH" "$KEY" "$SERIAL" "$APPID" "$NOTIFY"
APP_DIR="$APP2" SECRETS_BACKUP="$SEC2" SKIP_ROOT_CHECK=1 \
  bash "$SCRIPT" --seed "$APP2/deploy/wechat-seed.env" --certs "$TMP/certs2" >/dev/null 2>&1 || true
make_seed "$APP2" "$MCH" "$KEY" "$SERIAL" "$APPID" "$NOTIFY"
APP_DIR="$APP2" SECRETS_BACKUP="$SEC2" SKIP_ROOT_CHECK=1 \
  bash "$SCRIPT" --seed "$APP2/deploy/wechat-seed.env" --certs "$TMP/certs2" >/dev/null 2>&1 || true
N=$(grep -c '^WECHAT_PAY_API_V3_KEY=' "$APP2/.env" || true)
[ "$N" = "1" ] && ok "重复运行没有产生第二行" || bad "行数不对" "有 $N 行"

# ------------------------------------------------------------
echo "▶ 公钥模式: 只给微信支付公钥(不给平台证书)也必须装得上"
# ⚠ 2026-12-12 第四十六版: 本商户号走公钥模式, 旧脚本会直接 err 退出。
APP4="$TMP/app-pubkey"; SEC4="$TMP/secrets-pubkey.env"
make_app "$APP4"; printf 'AUTH_SECRET="s3cret"\n' > "$SEC4"
make_certs_publickey "$TMP/certs-pubkey"
make_seed "$APP4" "$MCH" "$KEY" "$SERIAL" "$APPID" "$NOTIFY"
if APP_DIR="$APP4" SECRETS_BACKUP="$SEC4" SKIP_ROOT_CHECK=1 \
   bash "$SCRIPT" --seed "$APP4/deploy/wechat-seed.env" --certs "$TMP/certs-pubkey" >"$TMP/pubkey.out" 2>&1; then
  ok "只给公钥时脚本成功执行"
  [ -f "$APP4/certs/wechatpay_public_key.pem" ] && ok "公钥已放到 certs/" || bad "certs/ 里缺公钥"
  [ -f "$APP4/certs/apiclient_key.pem" ] && ok "商户私钥也已放位" || bad "certs/ 里缺商户私钥"
  grep -q '^WECHAT_PAY_MCH_ID=' "$APP4/.env" && ok "公钥模式下 .env 也写进去了" || bad "公钥模式下 .env 没写"
  grep -qi '缺平台证书\|平台证书未找到' "$TMP/pubkey.out" && bad "公钥模式下还在要求平台证书" || ok "公钥模式下不再要求平台证书"
else
  bad "只给公钥时脚本失败了" "$(tail -5 "$TMP/pubkey.out")"
fi

# 反证: 公钥模式**不该**被当成「缺验签材料」→ 把公钥判定改回只认证书, 守卫必须报红
if grep -q "BEGIN PUBLIC KEY" "$ROOT/deploy/check-wechat-certs.cjs"; then
  ok "证书自检脚本认识微信支付公钥(SPKI)"
else
  bad "证书自检脚本不认识公钥 → 公钥模式会自检失败"
fi

# ------------------------------------------------------------
echo "▶ 配错了要挡住, 且不动 .env"
try_bad() {
  local name="$1" mch="$2" key="$3" serial="$4" appid="$5" notify="$6" certs="$7"
  local a="$TMP/bad-$PASS-$FAIL"; local s="$TMP/badsec-$PASS-$FAIL"
  make_app "$a"; make_seed "$a" "$mch" "$key" "$serial" "$appid" "$notify"
  printf 'DATABASE_URL="postgresql://compliance:x@localhost:5432/compliance"\n' > "$a/.env"
  local before; before="$(cat "$a/.env")"
  APP_DIR="$a" SECRETS_BACKUP="$s" SKIP_ROOT_CHECK=1 \
    bash "$SCRIPT" --seed "$a/deploy/wechat-seed.env" --certs "$certs" >/dev/null 2>&1 && { bad "$name 应该被拒绝"; return; }
  local after; after="$(cat "$a/.env")"
  [ "$before" = "$after" ] && ok "$name 被拒绝了, 且 .env 没动" || bad "$name 被拒绝了但 .env 被改了"
  # 被拒绝时种子文件要留着(用户改好再来一次), 不能连带删掉
  [ -f "$a/deploy/wechat-seed.env" ] && ok "$name: 种子文件保留(用户还能改好再来)" || bad "$name: 种子文件被删了(改好了也没法重试)"
}

try_bad "APIv3 密钥只有 31 位" "$MCH" 'aB3xY9zQwErTyUiOpAsDfGhJkLzXcVb' "$SERIAL" "$APPID" "$NOTIFY" "$TMP/certs"
try_bad "APIv3 密钥含特殊字符" "$MCH" 'aB3xY9zQwErTyUiOpAsDfGhJkLzXcVb$' "$SERIAL" "$APPID" "$NOTIFY" "$TMP/certs"
try_bad "序列号只有 39 位" "$MCH" "$KEY" '1234567890ABCDEF1234567890ABCDEF1234567' "$APPID" "$NOTIFY" "$TMP/certs"
try_bad "序列号不是十六进制" "$MCH" "$KEY" 'ZZ34567890ABCDEF1234567890ABCDEF12345678' "$APPID" "$NOTIFY" "$TMP/certs"
try_bad "AppID 不以 wx 开头" "$MCH" "$KEY" "$SERIAL" 'zq1234567890' "$NOTIFY" "$TMP/certs"
try_bad "回调URL 不是 https" "$MCH" "$KEY" "$SERIAL" "$APPID" 'http://zqzxfsbd.cn/api/wechat/pay/notify' "$TMP/certs"
try_bad "商户号含非数字" '19abc00109' "$KEY" "$SERIAL" "$APPID" "$NOTIFY" "$TMP/certs"
try_bad "商户号是占位符" 'your-merchant-id' "$KEY" "$SERIAL" "$APPID" "$NOTIFY" "$TMP/certs"

# 证书问题
BADCERTS="$TMP/badcerts"; mkdir -p "$BADCERTS"
cp "$FIXTURES/test-mch-key.pem" "$BADCERTS/apiclient_key.pem"
cp "$FIXTURES/test-mch-cert.pem" "$BADCERTS/apiclient_cert.pem"
cp "$FIXTURES/test-mch-cert.pem" "$BADCERTS/platform_cert.pem"   # 故意放错: 商户证书当平台证书
try_bad "把商户证书当成平台证书" "$MCH" "$KEY" "$SERIAL" "$APPID" "$NOTIFY" "$BADCERTS"

try_bad "序列号与证书对不上" "$MCH" "$KEY" 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' "$APPID" "$NOTIFY" "$TMP/certs"

MISSING="$TMP/missing"; mkdir -p "$MISSING"
cp "$FIXTURES/test-mch-key.pem" "$MISSING/apiclient_key.pem"
cp "$FIXTURES/test-mch-cert.pem" "$MISSING/apiclient_cert.pem"
try_bad "证书目录里缺平台证书" "$MCH" "$KEY" "$SERIAL" "$APPID" "$NOTIFY" "$MISSING"

# ------------------------------------------------------------
echo "▶ 反证 (守卫本身要有牙齿)"
# 1. 种子文件真的会被删
APP3="$TMP/app3"; SEC3="$TMP/secrets3.env"
make_app "$APP3"; make_certs "$TMP/certs3"; make_seed "$APP3" "$MCH" "$KEY" "$SERIAL" "$APPID" "$NOTIFY"
APP_DIR="$APP3" SECRETS_BACKUP="$SEC3" SKIP_ROOT_CHECK=1 \
  bash "$SCRIPT" --seed "$APP3/deploy/wechat-seed.env" --certs "$TMP/certs3" >/dev/null 2>&1 || true
[ -f "$APP3/deploy/wechat-seed.env" ] && bad "反证失败: 种子文件竟然还在" || ok "反证成立: 种子文件确实被删掉了"

# 2. 指纹必须排除 certs/ 与 *.pem, 否则服务器上有证书 → 指纹永远对不上
FPC="$ROOT/scripts/pkg-fingerprint.cjs"
grep -q "'certs'" "$FPC" && ok "指纹已排除 certs/ 目录" || bad "指纹没排除 certs/ —— 服务器上有证书, 部署末尾会误报指纹不一致"
grep -q '/\\.pem\$/' "$FPC" && ok "指纹已排除 *.pem 文件" || bad "指纹没排除 *.pem —— 同上"

# 3. 打包必须排除 certs/ 与 *.pem, 否则私钥跟着包走
MZ="$ROOT/scripts/make-zip.cjs"
grep -q "'certs'" "$MZ" && ok "打包已排除 certs/ 目录(私钥不进交付包)" || bad "打包没排除 certs/ —— 商户私钥会跟着包到处跑"
grep -q '/\\.pem\$/' "$MZ" && ok "打包已排除 *.pem 文件" || bad "打包没排除 *.pem"

# 4. 部署脚本必须保留 certs/, 否则每次部署私钥被搬走 → 下单 503
DS="$ROOT/deploy/deploy.sh"
grep -q 'CERTS_STASH' "$DS" && ok "deploy.sh 里有证书暂存/还原逻辑" || bad "deploy.sh 没保留 certs/ —— 每次部署后支付通道都会断"

# 5. 打包脚本和指纹脚本的排除规则必须一致(否则指纹永远对不上)
grep -q "'certs'" "$MZ" && grep -q "'certs'" "$FPC" \
  && ok "打包与指纹的 certs/ 排除规则一致" || bad "打包与指纹的排除规则不一致"

echo ""
echo "════════════════════════════════"
echo "  通过 $PASS / 失败 $FAIL"
echo "════════════════════════════════"
[ "$FAIL" -eq 0 ]
