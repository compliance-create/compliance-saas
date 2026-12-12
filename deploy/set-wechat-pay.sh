#!/bin/bash
# =====================================================
# 配置微信支付真实收款通道 (2026-11-17)
# =====================================================
# 用法:
#   sudo bash /opt/compliance-saas/deploy/set-wechat-pay.sh
#     → 读一次性种子文件 deploy/wechat-seed.env(随包带上来), 用完即删
#
#   sudo bash /opt/compliance-saas/deploy/set-wechat-pay.sh --seed /home/ubuntu/wechat-seed.env --certs /home/ubuntu/wechat-certs
#     → 指定种子文件与证书目录
#
#   sudo bash /opt/compliance-saas/deploy/set-wechat-pay.sh --interactive
#     → 手工交互输入(APIv3 密钥不回显)
#
# 做了什么:
#   1. 把 MCH_ID / APIv3 密钥 / 证书序列号 / AppID / 回调URL 写进 .env 与 secrets 备份
#      (secrets 备份那处必须写: deploy.sh 每次部署会从它还原 .env,
#       不写的话下次部署就把支付配置抹回旧的 → 下单 503)
#   2. 把三个证书文件放进 $APP_DIR/certs/ (私钥 600, 目录 700)
#   3. 用 node 校验证书真的能用(序列号对不对、平台证书是不是拿错了)
#   4. **删掉一次性种子文件** —— 明文密钥不该在服务器上多躺一天
#
# ★ 密钥全程不经 shell 解析:
#   APIv3 密钥如果用 sed -i "s|...|$KEY|" 写入, $ 会被 shell 展开成空串, 少一截还不报错。
#   所以这里用 awk 从**文件**读值重写 .env, 写完逐字节回读比对。
#
# ★ 为什么证书要单独放、不能进交付包:
#   apiclient_key.pem 是商户 API 私钥 —— 它进了 zip 就等于跟着每个包到处跑。
#   证书由用户单独上传到服务器, 由这个脚本放位。
# =====================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/compliance-saas}"
SECRETS_BACKUP="${SECRETS_BACKUP:-/opt/.compliance-saas.secrets.env}"
ENV_FILE="$APP_DIR/.env"
SEED_FILE="$APP_DIR/deploy/wechat-seed.env"
CERTS_SRC="${CERTS_SRC:-/home/ubuntu/wechat-certs}"
CERTS_DIR="$APP_DIR/certs"
NOTIFY_URL_DEFAULT="https://zqzxfsbd.cn/api/wechat/pay/notify"
SKIP_ROOT_CHECK="${SKIP_ROOT_CHECK:-0}"

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; RED='\033[0;31m'; NC='\033[0m'
log()  { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[✗]${NC} $1"; exit 1; }

# ------------------------------------------------------------
# 0. 参数
# ------------------------------------------------------------
INTERACTIVE=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --seed)  SEED_FILE="$2"; shift 2 ;;
    --certs) CERTS_SRC="$2"; shift 2 ;;
    --interactive) INTERACTIVE=1; shift ;;
    *) err "看不懂的参数: $1" ;;
  esac
done

if [ "$SKIP_ROOT_CHECK" != "1" ]; then
  [ "$(id -u)" -eq 0 ] || err "需要 root 权限(要写 /opt 下的 .env 和证书), 用 sudo bash 跑"
fi
[ -f "$ENV_FILE" ] || err "找不到 $ENV_FILE, 没动任何文件"

# ------------------------------------------------------------
# 1. 读凭据
# ------------------------------------------------------------
# 从种子文件读值: grep | head | cut 是管道, 任何一环失败都可能让
# `set -e` + pipefail 当场中断脚本 → 取值型赋值一律加 || true。
read_seed() {
  grep "^$1=" "$SEED_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r' \
    | sed 's/^["\x27]//; s/["\x27]$//' || true
}

MCH_ID=""; API_V3_KEY=""; CERT_SERIAL=""; MP_APP_ID=""; NOTIFY_URL=""; PUBLIC_KEY_ID=""

if [ "$INTERACTIVE" = "1" ] || [ ! -f "$SEED_FILE" ]; then
  if [ ! -t 0 ]; then
    err "没有种子文件($SEED_FILE) 且没有终端可交互输入, 请用 --seed 指定种子文件"
  fi
  echo -e "${BLUE}── 交互输入微信支付凭据 ──${NC}"
  printf "商户号 MCH_ID: ";  read -r MCH_ID
  read -r -s -p "APIv3 密钥 (32位字母数字, 输入不回显): " API_V3_KEY; echo
  printf "证书序列号 (40位): "; read -r CERT_SERIAL
  printf "公众号/网站应用 AppID: "; read -r MP_APP_ID
  printf "支付回调URL [回车用默认]: "; read -r NOTIFY_URL
  [ -n "$NOTIFY_URL" ] || NOTIFY_URL="$NOTIFY_URL_DEFAULT"
  # 公钥 ID 是**可选**的(公钥模式下回调头带的就是它; 不配也能跑)
  printf "微信支付公钥ID [可留空]: "; read -r PUBLIC_KEY_ID
else
  echo -e "${BLUE}── 读一次性种子文件: $SEED_FILE ──${NC}"
  MCH_ID="$(read_seed WECHAT_PAY_MCH_ID)"
  API_V3_KEY="$(read_seed WECHAT_PAY_API_V3_KEY)"
  CERT_SERIAL="$(read_seed WECHAT_PAY_CERT_SERIAL)"
  MP_APP_ID="$(read_seed WECHAT_MP_APP_ID)"
  NOTIFY_URL="$(read_seed WECHAT_PAY_NOTIFY_URL)"
  [ -n "$NOTIFY_URL" ] || NOTIFY_URL="$NOTIFY_URL_DEFAULT"
  # 公钥 ID: 可选, 有就写, 没有就算了(不配也能跑)
  PUBLIC_KEY_ID="$(read_seed WECHAT_PAY_PUBLIC_KEY_ID)"
fi

# ------------------------------------------------------------
# 2. 校验(格式不对就别写, 免得写进去一个错的配置看起来像配好了)
# ------------------------------------------------------------
[ -n "$MCH_ID" ] || err "商户号为空, 没动任何文件"
case "$MCH_ID" in
  mock-mch-id|your-merchant-id) err "商户号还是占位符, 没动任何文件" ;;
esac
case "$MCH_ID" in
  *[!0-9]*) err "商户号应该全是数字(现在是 $MCH_ID), 没动任何文件" ;;
esac

[ -n "$API_V3_KEY" ] || err "APIv3 密钥为空, 没动任何文件"
[ "${#API_V3_KEY}" -eq 32 ] || err "APIv3 密钥必须是 32 位(现在是 ${#API_V3_KEY} 位), 没动任何文件"
case "$API_V3_KEY" in
  *[!A-Za-z0-9]*) err "APIv3 密钥里出现了非字母数字字符, 没动任何文件(避免 .env 解析时被吃掉)" ;;
esac

[ -n "$CERT_SERIAL" ] || err "证书序列号为空, 没动任何文件"
case "$CERT_SERIAL" in
  *[!0-9A-Fa-f]*) err "证书序列号必须是十六进制, 没动任何文件" ;;
esac
[ "${#CERT_SERIAL}" -eq 40 ] || err "证书序列号应该是 40 位(现在是 ${#CERT_SERIAL} 位), 没动任何文件"

[ -n "$MP_APP_ID" ] || err "AppID 为空, 没动任何文件"
case "$MP_APP_ID" in
  wx*) : ;;
  *) err "AppID 应该以 wx 开头(现在是 $MP_APP_ID), 没动任何文件" ;;
esac

case "$NOTIFY_URL" in
  https://*) : ;;
  *) err "支付回调URL 必须是 https://(现在是 $NOTIFY_URL), 没动任何文件" ;;
esac

echo "  商户号:     $MCH_ID"
echo "  APIv3 密钥: ${#API_V3_KEY} 位"
echo "  证书序列号: $CERT_SERIAL"
echo "  AppID:      $MP_APP_ID"
echo "  回调URL:    $NOTIFY_URL"

# ------------------------------------------------------------
# 3. 放证书文件
# ------------------------------------------------------------
[ -d "$CERTS_SRC" ] || err "找不到证书目录 $CERTS_SRC(先把证书上传到那里)"
for f in apiclient_key.pem apiclient_cert.pem; do
  [ -f "$CERTS_SRC/$f" ] || err "证书目录里缺 $f, 没动任何文件"
done

# ⚠ 2026-12-12 第四十六版: 验签材料有两种模式, **至少要有一个** ——
#   · 平台证书模式: platform_cert.pem      (X.509, BEGIN CERTIFICATE)
#   · 公钥模式:     wechatpay_public_key.pem (SPKI 裸公钥, BEGIN PUBLIC KEY)
#   本商户号 1005562681 走的是**公钥模式**(商户平台「当前验证模式: 公钥」)。
#   旧脚本硬性要求 platform_cert.pem → 公钥模式下永远装不上 → 通道永远开不了。
HAS_PLATFORM_CERT=0
HAS_PUBLIC_KEY=0
[ -f "$CERTS_SRC/platform_cert.pem" ] && HAS_PLATFORM_CERT=1
[ -f "$CERTS_SRC/wechatpay_public_key.pem" ] && HAS_PUBLIC_KEY=1
if [ "$HAS_PLATFORM_CERT" = "0" ] && [ "$HAS_PUBLIC_KEY" = "0" ]; then
  err "证书目录里既没有 platform_cert.pem 也没有 wechatpay_public_key.pem(验签材料至少要有一个), 没动任何文件"
fi
if [ "$HAS_PLATFORM_CERT" = "1" ] && [ "$HAS_PUBLIC_KEY" = "1" ]; then
  log "两种验签材料都在(切换期允许并存, 回调逐份试)"
fi

mkdir -p "$CERTS_DIR"
chmod 700 "$CERTS_DIR"
# 商户私钥 + 商户证书: 两种模式都要
for f in apiclient_key.pem apiclient_cert.pem; do
  cp "$CERTS_SRC/$f" "$CERTS_DIR/$f"
  chmod 600 "$CERTS_DIR/$f"
done
# 验签材料: 有哪个放哪个
for f in platform_cert.pem wechatpay_public_key.pem; do
  if [ -f "$CERTS_SRC/$f" ]; then
    cp "$CERTS_SRC/$f" "$CERTS_DIR/$f"
    chmod 600 "$CERTS_DIR/$f"
  fi
done
log "证书文件已放到 $CERTS_DIR (目录 700, 文件 600)"

# 平台证书可以有多张(轮换期并存) → certs/platform_cert/*.pem 也一并收进来
mkdir -p "$CERTS_DIR/platform_cert"
chmod 700 "$CERTS_DIR/platform_cert"
if [ -d "$CERTS_SRC/platform_cert" ]; then
  for f in "$CERTS_SRC/platform_cert"/*.pem; do
    [ -f "$f" ] || continue
    cp "$f" "$CERTS_DIR/platform_cert/$(basename "$f")"
    chmod 600 "$CERTS_DIR/platform_cert/$(basename "$f")"
  done
  log "轮换期的额外平台证书也收进来了"
fi

# ------------------------------------------------------------
# 4. 证书自检(序列号对不对 / 平台证书是不是拿错了)
# ------------------------------------------------------------
CHECKER="$APP_DIR/deploy/check-wechat-certs.cjs"
[ -f "$CHECKER" ] || err "找不到证书自检脚本 $CHECKER, 没动任何文件"
CERT_OUT="$(node "$CHECKER" "$CERTS_DIR" "$CERT_SERIAL" 2>&1)" || {
  warn "证书自检没通过:"
  echo "$CERT_OUT"
  err "证书有问题, .env 还没动 —— 请按上面的提示改好再来"
}
log "证书自检通过: $CERT_OUT"

# ------------------------------------------------------------
# 5. 写 .env + secrets 备份(从文件读值, 写完回读比对)
# ------------------------------------------------------------
TMP_DIR="$(mktemp -d)"
chmod 700 "$TMP_DIR"
trap 'rm -rf "$TMP_DIR" 2>/dev/null || true' EXIT

# 值先落临时文件, 后面所有写入都从文件取值
printf '%s' "$MCH_ID"     > "$TMP_DIR/mch"
printf '%s' "$API_V3_KEY" > "$TMP_DIR/key"
printf '%s' "$CERT_SERIAL" > "$TMP_DIR/serial"
printf '%s' "$MP_APP_ID"  > "$TMP_DIR/appid"
printf '%s' "$NOTIFY_URL" > "$TMP_DIR/notify"
printf '%s' "$PUBLIC_KEY_ID" > "$TMP_DIR/pubid"

# 用 awk 从**文件**读值, 重写某一行(没有则追加)
write_kv() {
  local target="$1" key="$2" valfile="$3" tmp
  [ -f "$target" ] || { : > "$target"; }
  tmp="$(mktemp)"
  awk -v key="$key" -v valfile="$valfile" '
    BEGIN { while ((getline line < valfile) > 0) v = line; close(valfile) }
    index($0, key "=") == 1 { print key "=" v; found = 1; next }
    { print }
    END { if (!found) print key "=" v }
  ' "$target" > "$tmp"
  cat "$tmp" > "$target"      # cat 覆盖而不是 mv, 保留原 inode/权限
  rm -f "$tmp"
}
# 回读比对: 写进去的必须和要写的一模一样(静默写错是最坏的失败方式)
verify_kv() {
  local got
  got="$(grep "^$2=" "$1" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r' || true)"
  [ "$got" = "$3" ] || err "回读比对失败: $1 里 $2 的值和要写的不一致(长度 ${#got} vs ${#3})"
  log "回读比对通过: $1 的 $2"
}

for f in "$ENV_FILE" "$SECRETS_BACKUP"; do
  if [ "$f" = "$SECRETS_BACKUP" ] && [ ! -f "$f" ]; then
    warn "secrets 备份不存在($f), 跳过 —— 下次部署还原 .env 时支付配置会回退"
    continue
  fi
  write_kv "$f" "WECHAT_PAY_MCH_ID"       "$TMP_DIR/mch";    verify_kv "$f" "WECHAT_PAY_MCH_ID"       "$MCH_ID"
  write_kv "$f" "WECHAT_PAY_API_V3_KEY"   "$TMP_DIR/key";    verify_kv "$f" "WECHAT_PAY_API_V3_KEY"   "$API_V3_KEY"
  write_kv "$f" "WECHAT_PAY_CERT_SERIAL"  "$TMP_DIR/serial"; verify_kv "$f" "WECHAT_PAY_CERT_SERIAL"  "$CERT_SERIAL"
  write_kv "$f" "WECHAT_MP_APP_ID"        "$TMP_DIR/appid";  verify_kv "$f" "WECHAT_MP_APP_ID"        "$MP_APP_ID"
  write_kv "$f" "WECHAT_PAY_NOTIFY_URL"   "$TMP_DIR/notify"; verify_kv "$f" "WECHAT_PAY_NOTIFY_URL"   "$NOTIFY_URL"
  # ⚠ 公钥 ID 是可选的 —— 只有填了才写进 .env(不填时留空, 靠签名本身验签)
  if [ -n "$PUBLIC_KEY_ID" ]; then
    write_kv "$f" "WECHAT_PAY_PUBLIC_KEY_ID" "$TMP_DIR/pubid"; verify_kv "$f" "WECHAT_PAY_PUBLIC_KEY_ID" "$PUBLIC_KEY_ID"
  fi
  chmod 600 "$f"
done

# ------------------------------------------------------------
# 6. 立刻删掉一次性种子文件
# ------------------------------------------------------------
# ★ 放在凭据**已经落盘并校验通过**之后:
#   放前面 → 写失败凭据全丢; 放最后 → 中间任何一步失败, 明文密钥就留在服务器上。
if [ -f "$SEED_FILE" ]; then
  rm -f "$SEED_FILE"
  log "已删除一次性种子文件(明文密钥不该在服务器上多躺): $SEED_FILE"
fi

# ------------------------------------------------------------
# 7. 就绪自检 + 后续步骤
# ------------------------------------------------------------
echo ""
echo -e "${BLUE}── 通道就绪状态 ──${NC}"
READY=1
grep -q "^WECHAT_PAY_MCH_ID=" "$ENV_FILE" || { warn "MCH_ID 没写进 .env"; READY=0; }
[ -f "$CERTS_DIR/apiclient_key.pem" ] || { warn "缺商户私钥"; READY=0; }
if [ ! -f "$CERTS_DIR/platform_cert.pem" ] && [ ! -f "$CERTS_DIR/wechatpay_public_key.pem" ]; then
  warn "缺验签材料(platform_cert.pem 或 wechatpay_public_key.pem 至少要有一个)"; READY=0
fi

if [ "$READY" = "1" ]; then
  log "配置齐了 —— 重启应用后即可真实收款: pm2 restart compliance-saas --update-env"
else
  warn "配置不全, 先别对外说能收款"
fi

echo ""
echo -e "${GREEN}════ 完成 ════${NC}"
echo "  商户号:     $MCH_ID"
echo "  证书目录:   $CERTS_DIR"
echo ""
echo "  ★ 还要在商户平台做两件事(代码管不了):"
echo "    1. 支付配置里把回调URL填成: $NOTIFY_URL"
echo "    2. 账户中心 → API安全 → 预留信息 填手机号和邮箱"
echo "       (不填的话结算/退款通知发不到你手上)"
echo ""
echo "  ★ 平台证书一般一年左右会轮换, 换了之后要重新下载 platform_cert.pem 放进 $CERTS_DIR"
echo "  ★ 换证书时别忘了把旧的留在 platform_cert/ 目录里(轮换期新旧并存)"
echo "  ★ 如果走的是**微信支付公钥模式**(本商户号), 公钥有效期长得多, 一般不用管轮换"
