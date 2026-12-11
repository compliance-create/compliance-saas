#!/bin/bash
# ============================================================
# 合规 SaaS 一键部署脚本
# 用法: sudo bash /opt/compliance-saas/deploy/deploy.sh
# 前提: /home/ubuntu/compliance-saas.zip 已上传
#       PostgreSQL 已就绪,库/用户已建
#       首次部署: 需先手动建 .env (后续自动保留)
# ============================================================
# set -e + pipefail: 让 pipeline 中任何命令失败立即终止 (避免 build 失败被 tail 吞掉)
set -e
set -o pipefail

# 探测 zip 路径
#
# ⚠ 2026-11-15 改: 多个候选并存时, **选最新的那个**(按 mtime), 不再取「第一个找到的」。
#   原来按固定顺序 /root/ > /home/ubuntu/ > /tmp/ 取第一个 ——
#   于是「我把新包传到 /home/ubuntu/, 部署用的却是 /root/ 里那个旧的」,
#   而脚本**只打印选中的那个**的 MD5, 看上去一切正常。
#   现在: 没给 ZIP_PATH 时选 mtime 最新的; 给了 ZIP_PATH 就用它(显式优先)。
ZIP_PATH="${ZIP_PATH:-}"
if [ -z "$ZIP_PATH" ]; then
  NEWEST_ZIP=""
  NEWEST_TS=""
  for p in /root/compliance-saas.zip /home/ubuntu/compliance-saas.zip /tmp/compliance-saas.zip; do
    if [ -f "$p" ]; then
      TS=$(stat -c %Y "$p" 2>/dev/null || echo 0)
      case "$TS" in ''|*[!0-9]*) TS=0 ;; esac
      if [ -z "$NEWEST_ZIP" ] || [ "$TS" -gt "$NEWEST_TS" ]; then
        NEWEST_ZIP="$p"
        NEWEST_TS="$TS"
      fi
    fi
  done
  ZIP_PATH="$NEWEST_ZIP"
fi
# ⚠ 必须 export: 下面第 0 步会用 zip 里的最新版脚本**重跑自己**,
#   而子进程只继承**已导出**的环境变量。
#   不 export 的话, 自动探测出来的 ZIP_PATH 在重跑时丢失,
#   重跑的那次会自己再挑一个包 —— 「同一个部署脚本用了两个不同的包」。
export ZIP_PATH

# ============================================================
# 0. 自举: 始终用 zip 里的**最新版**脚本执行自己
# ============================================================
# 为什么需要这一步 (2026-11-12 实测踩到):
#   第 3 步会 `mv "$APP_DIR" "$BACKUP_DIR"` —— 把**正在运行的这个脚本文件**
#   一起搬到备份目录去了。而第 4 步才把新 zip 解压出来。
#   结果: 本次执行的一直是**旧版**脚本,
#   新版里新增的步骤(7.5 固定 demo 密码 / 7.7 配 crontab)根本没跑,
#   要等下一次部署才生效 —— 这就是「配了却没生效」的根源之一。
#
# 解决: 一进来就从 zip 里把 deploy.sh 解出来, 用它重跑自己。
#   这样无论当前执行的是哪一版, 实际干活的永远是 zip 里的最新版。
#   用 DEPLOY_BOOTSTRAPPED 防止无限递归。
#
# ⚠⚠ 2026-11-15 晚再踩一坑: unzip 的**模式匹配是逐字的**。
#   bsdtar 打出来的 zip, 条目名带 './' 前缀 → 真实条目名是 './deploy/deploy.sh',
#   而模式 'deploy/deploy.sh' **匹配不上**, unzip 只会打一句
#   "caution: filename not matched" 然后**什么都不做**。
#   以前这里用 2>/dev/null 把那句吞了 → 外面**一点异常都看不见**,
#   脚本就那么**静默退回旧版**继续跑 —— 又一次「配了却没生效」。
#   实测(2026-11-15 本地复现):
#     模式 'deploy/deploy.sh'  -> 不匹配 ✗
#          './deploy/deploy.sh' -> 匹配 ✓
#          '*/deploy/deploy.sh' -> 匹配 ✓
#          '*deploy.sh'         -> 不匹配 ✗ (unzip 的 * 不跨目录分隔符)
#   现在: 多种写法依次尝试 + 「整包解开按文件名找」的兜底,
#   并且**不再把失败吞掉** —— 提不出来就明确告诉用户, 而不是悄悄用旧版。
bootstrap_extract() {
  # $1 = zip 路径, $2 = 目标目录
  # 成功: 把 deploy.sh 放进 $2 并返回 0; 失败: 返回 1
  local zip="$1" dest="$2" pat found
  [ -n "$zip" ] && [ -f "$zip" ] || return 1
  mkdir -p "$dest" 2>/dev/null || return 1
  for pat in './deploy/deploy.sh' '*/deploy/deploy.sh' 'deploy/deploy.sh'; do
    unzip -o -q -j "$zip" "$pat" -d "$dest" 2>/dev/null || true
    if [ -f "$dest/deploy.sh" ]; then
      echo "$pat" > "$dest/.matched-pattern"
      return 0
    fi
  done
  # 兜底: 整包解开再按文件名找(完全不依赖 unzip 的模式匹配)
  mkdir -p "$dest/tree" 2>/dev/null || true
  unzip -o -q "$zip" -d "$dest/tree" 2>/dev/null || true
  found=$(find "$dest/tree" -name deploy.sh -type f 2>/dev/null | head -1 || true)
  [ -n "$found" ] || return 1
  cp "$found" "$dest/deploy.sh" 2>/dev/null || return 1
  echo 'find' > "$dest/.matched-pattern"
  return 0
}

# 测试缝隙: 只跑自举提取, 不部署。
# 供 tests/deploy/deploy-script.test.sh **实跑**验证 ——
# 静态 grep 看不出「模式能不能匹配上」, 只有真跑一次 zip 才知道。
if [ -n "${DEPLOY_TEST_BOOTSTRAP_ONLY:-}" ]; then
  _T_DIR=$(mktemp -d)
  if bootstrap_extract "$ZIP_PATH" "$_T_DIR"; then
    echo "BOOTSTRAP_OK $_T_DIR/deploy.sh pattern=$(cat "$_T_DIR/.matched-pattern" 2>/dev/null || echo '?')"
    exit 0
  fi
  echo "BOOTSTRAP_FAIL"
  exit 1
fi

if [ -z "${DEPLOY_BOOTSTRAPPED:-}" ] && [ -n "$ZIP_PATH" ] && [ -f "$ZIP_PATH" ]; then
  BOOT_DIR=$(mktemp -d)
  if bootstrap_extract "$ZIP_PATH" "$BOOT_DIR"; then
    chmod +x "$BOOT_DIR/deploy.sh"
    export DEPLOY_BOOTSTRAPPED=1
    echo -e "\033[0;34m[i]\033[0m 使用 zip 内的最新版 deploy.sh 重跑 (匹配方式: $(cat "$BOOT_DIR/.matched-pattern" 2>/dev/null || echo '?'))"
    exec bash "$BOOT_DIR/deploy.sh" "$@"
  else
    echo -e "\033[1;33m[!]\033[0m 没能从 $ZIP_PATH 里取出 deploy.sh, 继续用当前这份脚本跑"
    rm -rf "$BOOT_DIR"
  fi
fi

if [ -z "$ZIP_PATH" ]; then
  for p in /root/compliance-saas.zip /home/ubuntu/compliance-saas.zip /tmp/compliance-saas.zip; do
    if [ -f "$p" ]; then
      ZIP_PATH="$p"
      break
    fi
  done
fi

# ============================================================
# 0.5 把「这次到底用的哪个包」打出来
# ============================================================
# 为什么加这段 (2026-11-15 实测踩到):
#   脚本按 $ZIP_PATH > /root/ > /home/ubuntu/ > /tmp/ 的顺序找包,
#   **而且完全不打印它选了哪一个** —— 于是「我明明传了新包, 部署完还是老样子」
#   这种事没有任何线索可查。
#   真实案例: 用户把新包传到 /home/ubuntu/, 但 /root/ 下还留着上一个旧包,
#   脚本优先用了 /root/ 那个 → 重新构建、PM2 重启、BUILD_ID 都变了,
#   **但代码是旧的**。只看「部署成功」和 BUILD_ID 变化, 根本发现不了。
#
# 现在每次部署都会打印: 路径 + 字节数 + MD5, 跟本地的包一对就知道有没有用错。
#
# ⚠ 2026-11-15 晚再改: **把三个候选路径上的包全列出来**, 并标出选中的那个。
#   原因: 只打印「选中的那个」时, 你看到的是一串看起来正常的数字,
#   根本意识不到**旁边还躺着一个旧包**。2026-11-15 晚这次部署就是这样:
#   站点一直活着、BUILD_ID 没变、页面没有新功能 —— 但根因就摆在候选列表里。
if [ -n "$ZIP_PATH" ] && [ -f "$ZIP_PATH" ]; then
  ZIP_SIZE=$(stat -c%s "$ZIP_PATH" 2>/dev/null || echo "?")
  ZIP_MD5=$(md5sum "$ZIP_PATH" 2>/dev/null | cut -d' ' -f1 || echo "?")
  ZIP_MTIME=$(date -r "$ZIP_PATH" '+%Y-%m-%d %H:%M:%S' 2>/dev/null || echo "?")
  echo -e "\033[1;33m[!!]\033[0m 各候选路径上的包(显式 ZIP_PATH 优先; 否则取**最新的**)"
  OTHER_MD5=""
  for p in /root/compliance-saas.zip /home/ubuntu/compliance-saas.zip /tmp/compliance-saas.zip; do
    if [ -f "$p" ]; then
      C_SIZE=$(stat -c%s "$p" 2>/dev/null || echo "?")
      C_MD5=$(md5sum "$p" 2>/dev/null | cut -d' ' -f1 || echo "?")
      C_MTIME=$(date -r "$p" '+%Y-%m-%d %H:%M:%S' 2>/dev/null || echo "?")
      MARK="   "
      [ "$p" = "$ZIP_PATH" ] && MARK=">> "
      echo -e "\033[1;33m[!!]\033[0m ${MARK}${p}  ${C_SIZE} 字节  MD5=${C_MD5}  (${C_MTIME})"
      if [ "$p" != "$ZIP_PATH" ] && [ "$C_MD5" != "$ZIP_MD5" ]; then
        OTHER_MD5="$OTHER_MD5 ${p}"
      fi
    fi
  done
  echo -e "\033[1;33m[!!]\033[0m 本次使用的包: ${ZIP_PATH}"
  echo -e "\033[1;33m[!!]\033[0m   字节: ${ZIP_SIZE}   MD5: ${ZIP_MD5}   (${ZIP_MTIME})"
  if [ -n "$OTHER_MD5" ]; then
    echo -e "\033[1;33m[!!]\033[0m ⚠ 旁边还有**内容不同**的包:${OTHER_MD5}"
    echo -e "\033[1;33m[!!]\033[0m   本次没用它们 —— 部署完请把旧的删掉, 免得下次挑错。"
  fi
  echo -e "\033[1;33m[!!]\033[0m   (这个文件全程**只读**, 脚本不会改它 → MD5 每次都应该是同一个值)"
  echo -e "\033[1;33m[!!]\033[0m    真正证明「跑的是最新代码」的是后面那行【内容指纹一致】)"
fi

APP_DIR="/opt/compliance-saas"
SECRETS_BACKUP="/opt/.compliance-saas.secrets.env"
BACKUP_DIR=""
TIMESTAMP=$(date +%Y%m%d-%H%M%S)

# 颜色
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log()   { echo -e "${GREEN}[✓]${NC} $1"; }
info()  { echo -e "${BLUE}[i]${NC} $1"; }
warn()  { echo -e "${YELLOW}[!]${NC} $1"; }
err()   { echo -e "${RED}[✗]${NC} $1"; exit 1; }
sep()   { echo -e "${BLUE}─────────────────────────────────────────${NC}"; }

sep
echo -e "${GREEN}  合规 SaaS 部署脚本${NC}"
sep

# ============================================================
# 1. 前置检查
# ============================================================
info "1/9 前置检查..."

[ "$(id -u)" -ne 0 ] && err "需要 root 权限, 用 sudo bash 跑"
[ ! -f "$ZIP_PATH" ] && err "找不到 zip 文件, 请先上传到 /root/ 或 /home/ubuntu/ 或通过 ZIP_PATH=/path/to/zip 指定"
command -v node >/dev/null 2>&1 || err "node 未安装"
command -v pm2 >/dev/null 2>&1 || err "pm2 未安装 (npm i -g pm2)"
command -v psql >/dev/null 2>&1 || warn "psql 未安装, prisma db push 可能失败"

log "前置检查通过"

# ============================================================
# 2. 备份现有 .env (含生产密钥)
# ============================================================
info "2/9 备份生产 .env..."

# 先 sanity check secrets 文件本身 (避免用 dev secrets 还原)
if [ -f "$SECRETS_BACKUP" ]; then
  SECRETS_DB_URL=$(grep '^DATABASE_URL=' "$SECRETS_BACKUP" 2>/dev/null | head -1 | cut -d= -f2- || true)
  if [[ "$SECRETS_DB_URL" != postgresql://* && "$SECRETS_DB_URL" != postgres://* ]]; then
    err "SECRETS 文件 $SECRETS_BACKUP 已被污染为 dev ($SECRETS_DB_URL), 拒绝还原, 请手动修: sed -i 's|^DATABASE_URL=.*|DATABASE_URL=postgresql://compliance:postgres@localhost:5432/compliance|' $SECRETS_BACKUP"
  fi
fi

if [ -f "$APP_DIR/.env" ]; then
  # sanity check: 备份前先确认 .env 真的是生产 (DATABASE_URL 应该是 postgresql://)
  CURRENT_DB_URL=$(grep '^DATABASE_URL=' "$APP_DIR/.env" 2>/dev/null | head -1 | cut -d= -f2- || true)
  if [[ "$CURRENT_DB_URL" == postgresql://* || "$CURRENT_DB_URL" == postgres://* ]]; then
    cp "$APP_DIR/.env" "$SECRETS_BACKUP"
    chmod 600 "$SECRETS_BACKUP"
    log "已备份到 $SECRETS_BACKUP (含生产密钥)"
  else
    # .env 是 dev (file:// 开头), 跳过备份, 否则会污染 secrets
    warn ".env 是 dev 版本 (DATABASE_URL=$CURRENT_DB_URL), 跳过备份"
    if [ -f "$SECRETS_BACKUP" ]; then
      log "继续使用已有的 $SECRETS_BACKUP (上次生产的)"
    else
      err "$SECRETS_BACKUP 不存在, 没法恢复生产密钥, 请手动建 .env"
    fi
  fi
else
  warn "未发现 $APP_DIR/.env, 首次部署请手动建"
  if [ ! -f "$APP_DIR/.env.example" ]; then
    err "也没有 .env.example, 没法继续"
  fi
  if [ -f "$SECRETS_BACKUP" ]; then
    log "用已有 $SECRETS_BACKUP 恢复生产密钥"
    cp "$SECRETS_BACKUP" "$APP_DIR/.env"
    chmod 600 "$APP_DIR/.env"
  else
    cp "$APP_DIR/.env.example" "$APP_DIR/.env"
    warn "已从 .env.example 复制, 请编辑填入生产密钥后重跑"
    err "请编辑: nano $APP_DIR/.env"
  fi
fi

# ============================================================
# 3. 备份旧代码
# ============================================================
info "3/9 备份旧代码..."
BACKUP_DIR="/opt/compliance-saas.bak.${TIMESTAMP}"

# ------------------------------------------------------------
# 3.0 先把微信支付证书**单独存一份**
# ------------------------------------------------------------
# ⚠⚠ 2026-11-17 修的真问题: 下面这行 `mv "$APP_DIR" "$BACKUP_DIR"`
#   会把**整个目录**搬走 —— 包括里面的 certs/(商户 API 私钥 + 平台证书)。
#   而新包是**不含** certs/ 的(私钥绝不进交付包), 于是:
#     每次部署 → 私钥被搬到备份目录 → 新目录里没有 certs/
#     → isPaymentConfigured() 变 false → 下单直接 503
#     → **每次部署完, 支付通道就自动断了**, 而且日志上看不出来。
#   所以这里先把 certs/ 复制到 APP_DIR 之外暂存, 解压完再放回去。
# ------------------------------------------------------------
CERTS_STASH="/opt/.compliance-saas.certs"
if [ -d "$APP_DIR/certs" ]; then
  rm -rf "$CERTS_STASH" 2>/dev/null || true
  mkdir -p "$CERTS_STASH"
  cp -a "$APP_DIR/certs/." "$CERTS_STASH/" 2>/dev/null || true
  chmod 700 "$CERTS_STASH"
  find "$CERTS_STASH" -type f -exec chmod 600 {} \; 2>/dev/null || true
  log "微信支付证书已暂存到 $CERTS_STASH (部署后原样放回)"
fi

# ------------------------------------------------------------
# 3.0b 把 storage/ (运行时用户数据) 单独存一份
# ------------------------------------------------------------
# ⚠⚠ 2026-11-19 安全整改: 和 certs/ 同一个坑, 但后果更重。
#
#   storage/reports/<userId>/*  合规报告 PDF/DOCX (含公司名、审核明细、量化金额)
#   storage/legal/<userId>/*    法律文书 docx (含姓名、身份证号、住址)
#
#   下一行 `mv "$APP_DIR" "$BACKUP_DIR"` 会把整个目录搬走 → 用户的报告和文书
#   跟着进了备份目录, 新目录里没有 storage/ → 用户在「我的文档」里点下载会 410。
#   (法律文书还能靠数据库里的 generatedText 现场重生成, 但合规报告不行。)
#
#   所以这里同样先暂存, 解压完再放回去。备份目录里的那份直接删掉 ——
#   备份目录只用来回滚**代码**, 不该留用户数据。
# ------------------------------------------------------------
STORAGE_STASH="/opt/.compliance-saas.storage"
if [ -d "$APP_DIR/storage" ]; then
  rm -rf "$STORAGE_STASH" 2>/dev/null || true
  mkdir -p "$STORAGE_STASH"
  cp -a "$APP_DIR/storage/." "$STORAGE_STASH/" 2>/dev/null || true
  chmod 700 "$STORAGE_STASH"
  find "$STORAGE_STASH" -type f -exec chmod 600 {} \; 2>/dev/null || true
  STASHED_FILE_COUNT=$(find "$STORAGE_STASH" -type f 2>/dev/null | wc -l | tr -d ' ')
  log "用户数据已暂存到 $STORAGE_STASH ($STASHED_FILE_COUNT 个文件, 部署后原样放回)"
else
  STASHED_FILE_COUNT=0
fi

# ------------------------------------------------------------
# 3.0c 把 logs/ (应用运行日志) 单独存一份
# ------------------------------------------------------------
# 为什么 (2026-11-21 修的真问题):
#   部署第 3 步 `mv "$APP_DIR" "$BACKUP_DIR"` 把**整个应用目录**搬走 ——
#   logs/ 也在里面。而 logs/ 没像 certs/ 、storage/ 那样被暂存还原,
#   于是**每次部署都把应用日志历史清空**(PM2 重启后重建空文件)。
#   于是 logrotate 里那条「应用日志保留 90 天」的规则**形同虚设**:
#   文件每次部署都被丢, 90 代历史永远攒不出来。
#   这就是典型的「配了却没生效」。
#
#   日志里有出错堆栈、请求记录, 排查线上问题时要翻跨部署的上下文 ——
#   丢了就没了。所以这里跟 storage/ 一样暂存, 解压完原样放回。
#
#   LOGS_STASH 用 ${VAR:-默认} 写法: 守卫测试要能在沙箱里把它指到临时目录,
#   才能**实跑**「暂存→搬走→还原」这条链路, 而不是只做静态匹配。
# ------------------------------------------------------------
# >>> LOGS_STASH_BEGIN
LOGS_STASH="${LOGS_STASH:-/opt/.compliance-saas.logs}"
if [ -d "$APP_DIR/logs" ]; then
  rm -rf "$LOGS_STASH" 2>/dev/null || true
  mkdir -p "$LOGS_STASH"
  cp -a "$APP_DIR/logs/." "$LOGS_STASH/" 2>/dev/null || true
  LOGS_STASHED=$(find "$LOGS_STASH" -type f 2>/dev/null | wc -l | tr -d ' ')
  log "应用日志已暂存到 $LOGS_STASH ($LOGS_STASHED 个文件, 部署后原样放回)"
else
  LOGS_STASHED=0
fi
# >>> LOGS_STASH_END

if [ -d "$APP_DIR" ]; then
  # 保留旧 node_modules (可能没意义, 但保留 .next 加速回滚)
  mv "$APP_DIR" "$BACKUP_DIR"
  log "已备份到 $BACKUP_DIR"
  # 备份目录只用来回滚**代码**, 不该留用户上传的合同原件(商业秘密)。
  # 整个 APP_DIR 被搬走后, .cache/contract-review/*.docx 会跟着进备份目录,
  # 而定时清理脚本只扫当前目录 → 备份里的合同原件**永远清不掉**(11/13 实测:
  # 11/12 部署后 cleanup 报「合同原件 0 个」, 其实是它们躲进了备份目录)。
  # ⚠ 2026-11-21 扩到整个 .cache/: 它是**运行时缓存**(合同审阅临时文件),
  #   回滚代码根本不需要, 留着就是一份合同原件的副本。
  if [ -d "$BACKUP_DIR/.cache" ]; then
    rm -rf "$BACKUP_DIR/.cache" 2>/dev/null || true
    log "已清除备份目录里的合同原件缓存(.cache/)"
  fi
  # ⚠ 2026-11-19: 备份目录里的 storage/(用户报告与文书) 同样要清掉。
  #   暂存的那份已经放在 $STORAGE_STASH, 这里删的是备份目录里的副本。
  if [ -d "$BACKUP_DIR/storage" ]; then
    rm -rf "$BACKUP_DIR/storage" 2>/dev/null || true
    log "已清除备份目录里的用户数据(storage/)"
  fi
  # ⚠ 2026-11-21: 备份目录里的 logs/ 也是副本 —— 暂存的那份已经放在 $LOGS_STASH。
  #   留着就是两份同样的日志占磁盘(备份目录保留最近 3 个)。
  if [ -d "$BACKUP_DIR/logs" ]; then
    rm -rf "$BACKUP_DIR/logs" 2>/dev/null || true
    log "已清除备份目录里的日志副本(logs/)"
  fi
  # ⚠ 2026-11-19: public/docs/generated/ 是旧实现把合规报告落地的位置,
  #   而 public/ 会被 Next.js 当静态目录**对外服务** → 任何人拿到 URL 就能
  #   匿名下载含公司名与量化金额的报告。报告已改存 storage/reports/,
  #   这个目录里的历史文件必须清干净(新部署的包里已经没有它了)。
  if [ -d "$BACKUP_DIR/public/docs/generated" ]; then
    find "$BACKUP_DIR/public/docs/generated" -maxdepth 1 -type f -delete 2>/dev/null || true
    rm -rf "$BACKUP_DIR/public/docs/generated" 2>/dev/null || true
    log "已清除备份目录里对外可下载的历史报告(public/docs/generated/)"
  fi
fi
mkdir -p "$APP_DIR"

# ============================================================
# 4. 解压新代码
# ============================================================
info "4/9 解压新代码..."
# ⚠⚠ 2026-11-15 最重要的一处修改: **绝不改用户上传的包**。
#
#   以前这段 python 归一化的结尾是 `shutil.move(out, src)` ——
#   把归一化后的 zip **覆盖回原路径**, 也就是**把你传上来的那个包换掉了**。
#
#   后果非常隐蔽:
#     - 第一次部署: 打印的 MD5 是对的(你传的那个) → 看着没问题
#     - 部署跑完: 那个文件已经不是你传的那一个了
#     - 再部署一次(不重新上传): 打印的 MD5 跟本地对不上
#       → 「包传的就是最新的, 怎么一直不对?」
#       其实代码可能完全没问题, 只是那个文件被脚本换掉了。
#       MD5 对不上会**反复出现**, 把人往「包没传对」的错误方向带。
#
#   现在: 原文件 $ZIP_PATH **全程只读**; 需要归一化就在**临时副本**上做, 解压用副本。
#   (2026-11-15 之后 make-zip.cjs 已经保证路径是正斜杠, 归一化只是兜底)
ZIP_WORK="$ZIP_PATH"
ZIP_COPY=""
if command -v python3 >/dev/null 2>&1; then
  ZIP_COPY="$(mktemp /tmp/compliance-saas.XXXXXX.zip 2>/dev/null || true)"
  if [ -n "$ZIP_COPY" ] && cp "$ZIP_PATH" "$ZIP_COPY" 2>/dev/null; then
    ZIP_WORK="$ZIP_COPY"
  else
    ZIP_COPY=""
  fi
fi

if [ -n "$ZIP_COPY" ]; then
python3 - "$ZIP_COPY" << 'PYFIX' 2>/dev/null || warn "python 归一化跳过 (可能没装 python3)"
import sys, zipfile, os, tempfile, shutil
src = sys.argv[1]
tmp = tempfile.mkdtemp()
with zipfile.ZipFile(src) as z:
    for name in z.namelist():
        #把 backslash 换成 forward slash
        fixed = name.replace(chr(92), '/')
        z.extract(name, tmp)
        old = os.path.join(tmp, name)
        if fixed != name and os.path.exists(old):
            new = os.path.join(tmp, fixed)
            os.makedirs(os.path.dirname(new), exist_ok=True)
            shutil.move(old, new)
#重新打包成规范 zip
out = src + '.fixed.zip'
zf = zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED)
for root, dirs, files in os.walk(tmp):
    for fn in files:
        full = os.path.join(root, fn)
        rel = os.path.relpath(full, tmp).replace(os.sep, '/')
        zf.write(full, rel)
zf.close()
shutil.rmtree(tmp, ignore_errors=True)
shutil.move(out, src)
print('ZIP_NORMALIZED')
PYFIX
fi

# 用工作副本解压; 原文件始终不动
(unzip -o -q "$ZIP_WORK" -d "$APP_DIR" 2>/dev/null) || true
if [ ! -f "$APP_DIR/package.json" ]; then
  err "解压失败: 找不到 $APP_DIR/package.json, 请检查 zip 文件"
fi
log "解压完成 (原包只读, 工作副本: $ZIP_WORK)"

# ------------------------------------------------------------
# 4.1 把微信支付证书放回新目录
# ------------------------------------------------------------
# 新包里**没有** certs/(私钥不进包), 但支付通道要靠它 → 必须放回去。
# 放回后再把备份目录里的那份删掉: 私钥只留一份(暂存目录), 不在备份目录里堆副本。
# ------------------------------------------------------------
if [ -d "$CERTS_STASH" ]; then
  mkdir -p "$APP_DIR/certs"
  cp -a "$CERTS_STASH/." "$APP_DIR/certs/" 2>/dev/null || true
  chmod 700 "$APP_DIR/certs"
  find "$APP_DIR/certs" -type f -exec chmod 600 {} \; 2>/dev/null || true
  CERT_COUNT=$(find "$APP_DIR/certs" -type f 2>/dev/null | wc -l | tr -d ' ')
  log "微信支付证书已还原到 $APP_DIR/certs (${CERT_COUNT} 个文件)"
  if [ -n "$BACKUP_DIR" ] && [ -d "$BACKUP_DIR/certs" ]; then
    rm -rf "$BACKUP_DIR/certs"
    log "已清除备份目录里的证书副本(私钥只保留一份)"
  fi
else
  info "没有暂存的证书目录 —— 若已开通微信支付, 请手动把证书放到 $APP_DIR/certs/"
fi

# ------------------------------------------------------------
# 4.1b 把 storage/ (运行时用户数据) 放回新目录
# ------------------------------------------------------------
# ⚠ 2026-11-19: 新包里**没有** storage/(用户数据不进交付包)。
#   但用户的合规报告与法律文书的文件在磁盘上, 必须放回去 ——
#   否则「我的文档」里的下载链接会 410, 用户的报告就算白导出了。
#
#   同时确保 public/docs/generated/ 不存在: 那个目录一旦有文件,
#   Next.js 会当静态资源对外服务 → 匿名可下载含个人信息的报告。
# ------------------------------------------------------------
mkdir -p "$APP_DIR/storage"
chmod 700 "$APP_DIR/storage"
if [ -d "$STORAGE_STASH" ]; then
  cp -a "$STORAGE_STASH/." "$APP_DIR/storage/" 2>/dev/null || true
  find "$APP_DIR/storage" -type f -exec chmod 600 {} \; 2>/dev/null || true
  RESTORED_FILE_COUNT=$(find "$APP_DIR/storage" -type f 2>/dev/null | wc -l | tr -d ' ')
  log "用户数据已还原到 $APP_DIR/storage (${RESTORED_FILE_COUNT} 个文件)"
  rm -rf "$STORAGE_STASH" 2>/dev/null || true
else
  log "没有暂存的用户数据目录 —— 首次部署或上次部署没有产生过报告文件"
fi
# 旧实现遗留: 合规报告曾落在 public/docs/generated/ 并被静态对外服务。
# 新实现已改存 storage/reports/, 这里确保旧目录不存在(空目录也要删)。
rm -rf "$APP_DIR/public/docs/generated" 2>/dev/null || true
if [ -d "$APP_DIR/public/docs" ]; then
  rmdir "$APP_DIR/public/docs" 2>/dev/null || true
fi

# ------------------------------------------------------------
# 4.1c 把 logs/ (应用运行日志) 放回新目录
# ------------------------------------------------------------
# ⚠ 2026-11-21 修的真问题: 暂存了却没还原 = 白暂存。
#   3.0c 把 logs/ 拷到 $LOGS_STASH, 第 3 步又把整个 $APP_DIR 搬进备份目录,
#   如果这里不还原, 新目录里的 logs/ 就是空的 —— 每部署一次日志历史清零,
#   logrotate 的「90 天」规则还是攒不出历史, 等于没配。
#
#   还原时机: 必须在 PM2 重启之前, 这样 PM2 继续往**原来的**日志文件里追加,
#   而不是切到一个新文件、把上下文割断。
#   含轮转出来的历史代( *.log.1 / *.log.2.gz )一起放回, 这些正是 90 天规则的产出。
# ------------------------------------------------------------
# >>> LOGS_RESTORE_BEGIN
mkdir -p "$APP_DIR/logs"
if [ -d "$LOGS_STASH" ]; then
  cp -a "$LOGS_STASH/." "$APP_DIR/logs/" 2>/dev/null || true
  RESTORED_LOG_COUNT=$(find "$APP_DIR/logs" -type f 2>/dev/null | wc -l | tr -d ' ')
  log "应用日志已还原到 $APP_DIR/logs (${RESTORED_LOG_COUNT} 个文件)"
  # 还原完就删暂存目录, 别在 /opt/ 下留一份长期副本占磁盘
  rm -rf "$LOGS_STASH" 2>/dev/null || true
else
  log "没有暂存的应用日志目录 —— 首次部署或上次部署还没产生过日志"
fi
# >>> LOGS_RESTORE_END

# 打出这一版的身份信息(什么时候打的、多少文件、多大)—— 排查「跑的是不是新代码」用
if [ -f "$APP_DIR/BUILD_INFO.txt" ]; then
  info "本次部署的版本信息:"
  sed 's/^/    /' "$APP_DIR/BUILD_INFO.txt" | head -6
fi

# =====================================================
# 4.5 内容指纹核对: 跑的就是这个包里的代码吗?
# =====================================================
# zip 的 MD5 是「传输完整性」, 指纹是「内容身份」——
# 包被重新压缩一次 MD5 就变, 指纹不变。
# 所以: 解压完在服务器上重算一次指纹, 跟包里的 BUILD_INFO.txt 对一下。
# 对不上 = 跑的不是这个包(装错了/解压坏了/被改过) → **当场停**,
# 别浪费几分钟 build 一份错代码。
if [ -f "$APP_DIR/BUILD_INFO.txt" ] && [ -f "$APP_DIR/scripts/pkg-fingerprint.cjs" ]; then
  EXPECT_FP=$(grep '^源码指纹:' "$APP_DIR/BUILD_INFO.txt" 2>/dev/null | head -1 | cut -d' ' -f2 | tr -d '\r' || true)
  if [ -n "$EXPECT_FP" ]; then
    ACTUAL_FP=$(node "$APP_DIR/scripts/pkg-fingerprint.cjs" "$APP_DIR" 2>/dev/null | head -1 | tr -d '\r' || true)
    if [ -n "$ACTUAL_FP" ] && [ "$ACTUAL_FP" = "$EXPECT_FP" ]; then
      log "★ 内容指纹一致: $ACTUAL_FP (部署的就是这个包里的代码)"
    else
      err "内容指纹不一致! 包里: ${EXPECT_FP:-?} / 部署出来的: ${ACTUAL_FP:-?} —— 跑的不是这个包, 请检查解压"
    fi
  else
    warn "包里的 BUILD_INFO.txt 没有源码指纹(旧包?), 跳过指纹核对"
  fi
else
  warn "找不到指纹脚本或 BUILD_INFO.txt, 跳过指纹核对"
fi

# 还原 .env (含生产密钥)
cp "$SECRETS_BACKUP" "$APP_DIR/.env"
chmod 600 "$APP_DIR/.env"
log ".env 已还原 (生产密钥保留)"

# 同步 .env.example 新字段到 .env (保留生产密钥)
# 背景: .env 只备份/恢复, 不会带 .env.example 的新字段
# 例: 备案号下来后 NEXT_PUBLIC_BEIAN 加到 .env.example, 但 .env 没有, 部署后 footer 还是空
if [ -f "$APP_DIR/.env.example" ]; then
  while IFS= read -r line; do
    # 跳过注释/空行
    [[ "$line" =~ ^[[:space:]]*# ]] && continue
    [[ -z "$line" ]] && continue
    key="${line%%=*}"
    # 只补 .env 里缺失的 key, 已有的不动 (避免覆盖生产密钥)
    if ! grep -q "^${key}=" "$APP_DIR/.env"; then
      echo "$line" >> "$APP_DIR/.env"
    fi
  done < "$APP_DIR/.env.example"
  log ".env 已同步 .env.example 的新字段 (生产密钥保留)"
fi

# ============================================================
# 5. 补 ecosystem.config.js + logs 目录
# ============================================================
info "5/9 写 ecosystem.config.js..."
cat > "$APP_DIR/ecosystem.config.js" <<'EOF'
module.exports = {
  apps: [{
    name: 'compliance-saas',
    script: 'node_modules/next/dist/bin/next',
    args: 'start -p 3000 -H 0.0.0.0',
    cwd: '/opt/compliance-saas',
    instances: 'max',
    exec_mode: 'cluster',
    env: { NODE_ENV: 'production' },
    max_memory_restart: '500M',
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    time: true,
  }],
};
EOF
mkdir -p "$APP_DIR/logs"
log "ecosystem.config.js 就绪"

# ============================================================
# 6. 装依赖 + 生成 prisma client
# ============================================================
info "6/9 npm ci + prisma generate..."
cd "$APP_DIR"
npm ci --silent 2>&1 | tail -3
log "依赖安装完成"

npx prisma generate 2>&1 | tail -3
log "prisma client 已生成"

# ============================================================
# 7. 同步数据库结构
# ============================================================
info "7/9 prisma db push (同步表结构)..."
# --accept-data-loss: schema 字段比数据库多时, 接受丢失
# --skip-generate: 已 generate 过
npx prisma db push --accept-data-loss --skip-generate 2>&1 | tail -5
log "数据库结构同步完成"

# ============================================================
# 7.5 固定 demo 账号密码 (2026-11-08, 问题 #6)
# ============================================================
# ⚠ 必须在「跑 seed」**之前**执行! 否则 seed 先跑完(密码还是旧的),
#   生成的密码要等下一次部署才生效 —— 那等于没修。
#
# 背景: demo 账号带**完整专业年包权限**(含 AI 案件分析 + 行业方法论量化),
#       等于一个全功能账号。而 SEED_DEMO_PASSWORD 之前一直留空,
#       导致 seed 每次都「不改动」旧密码 —— 那个旧密码已经在别处泄露过。
#
# 这里做两件事:
#   1. 生产 .env 里 SEED_DEMO_PASSWORD 为空 → 自动生成一个强密码写进去
#   2. 同步写进 secrets 备份, 保证下次部署还原 .env 时不会被抹掉
# 之后每次 seed 都会把这个密码强制同步到 demo 账号 → 密码固定且可控。
info "7.5/9 固定 demo 账号密码..."
# ⚠⚠ 2026-12-09 第三十九版: demo 密码的**唯一存放点**改成独立密码文件。
#
#   原来放在 .env 的 SEED_DEMO_PASSWORD 有三条泄漏路径(都真实发生过):
#     ① .env 会被 Next.js 加载成运行时环境变量 → PM2 继承 → `pm2 save` 写进
#        /root/.pm2/dump.pm2(权限 **644**) —— 一份躺在磁盘上的明文副本;
#     ② .env 每次部署都会被复制成 secrets 备份 + 随 APP_DIR 搬进 .bak 目录
#        → 一次部署多出**两份**明文副本(线上曾有 3 个 .bak 各带一份);
#     ③ 运维手工 `sed -i` 改密码时, 密码值直接出现在命令行 → 落进 root 的
#        .bash_history(线上第 990 行实测命中)。
#
#   现在: 密码只存在 /opt/.compliance-saas.demo-password(root:root 600),
#   **不写 .env / secrets / 部署备份**(它在 /opt 根目录, 不会被搬进 .bak)。
#   seed 需要的 SEED_DEMO_PASSWORD 由本脚本**临时 export**, seed 跑完立刻 unset。
DEMO_PW_FILE="${DEMO_PW_FILE:-/opt/.compliance-saas.demo-password}"
DEMO_PW=$(cat "$DEMO_PW_FILE" 2>/dev/null | tr -d '\r\n' || true)
if [ -z "$DEMO_PW" ]; then
  # 22 位字母数字(去掉容易在 shell/URL 里出问题的 = + /)
  NEW_DEMO_PW=$(head -c 33 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-22 || true)
  if [ -z "$NEW_DEMO_PW" ]; then
    err "生成 demo 密码失败 (base64/urandom 异常), 请手工写入 $DEMO_PW_FILE 后重跑"
  fi
  printf '%s\n' "$NEW_DEMO_PW" > "$DEMO_PW_FILE"
  chmod 600 "$DEMO_PW_FILE"
  DEMO_PW="$NEW_DEMO_PW"
  log "已生成并固定 demo 密码 (仅存于 $DEMO_PW_FILE)"
  echo -e "  ${YELLOW}demo 密码已生成, 存于 ${BLUE}${DEMO_PW_FILE}${NC}"
  echo -e "  ${YELLOW}(仅 root 可读; demo 账号带完整专业年包权限, 请勿外传)${NC}"
else
  log "demo 密码已在独立密码文件中固定, 保持不变"
fi

# ⚠ 兼容旧部署: .env / secrets 里若还留着 SEED_DEMO_PASSWORD, **删掉** ——
#   留着它就等于把上面的三条泄漏路径又打开一遍。
sed -i '/^SEED_DEMO_PASSWORD=/d' "$APP_DIR/.env" 2>/dev/null || true
if [ -f "$SECRETS_BACKUP" ]; then
  sed -i '/^SEED_DEMO_PASSWORD=/d' "$SECRETS_BACKUP" 2>/dev/null || true
  chmod 600 "$SECRETS_BACKUP"
fi

# ============================================================
# 7.6 跑 seed (同步模块清单: 启用新模块/更新 description/插入 ChecklistItem)
# ============================================================
info "7.6/9 跑 prisma db seed (同步模块清单)..."
# 显式导出 SEED_DEMO_PASSWORD: prisma db seed 会跑子进程, 子进程只继承
# **已导出**的环境变量, 不读 .env 文件。之前「配了 env 却没生效」就是这个坑。
#
# ⚠ 2026-12-09 第三十九版: 值从**独立密码文件**读, 不再从 .env 读 ——
#   .env 里的那份明文就是 PM2 dump.pm2 泄漏的源头(见 7.5 步的说明)。
#
# 不用 `set -a; . .env` 的原因: source 会**执行** .env 里的每一行,
# 万一某行格式异常(带空格/特殊字符)就会中断整个部署, 风险太大。
# 这里只精确提取需要的那一个变量。
SEED_DEMO_PASSWORD=$(cat "$DEMO_PW_FILE" 2>/dev/null | tr -d '\r\n' || true)
if [ -n "$SEED_DEMO_PASSWORD" ]; then
  export SEED_DEMO_PASSWORD
  log "已导出 SEED_DEMO_PASSWORD 给 seed (demo 账号密码本次同步生效)"
else
  warn "demo 密码文件为空, demo 账号密码本次不会变更"
fi
# seed 失败**不阻断部署**: seed 只负责同步模块清单 + demo 密码,
# 不影响站点对外服务。若让它中断, 会卡在 build 之前, 网站直接挂掉。
# 这里改成 warn + 打印输出, 让部署继续走到 build 和 PM2 重启。
SEED_LOG=$(npx prisma db seed 2>&1) || warn "prisma db seed 执行失败(不阻断部署), 下面是其输出:"
echo "$SEED_LOG" | tail -8
# ⚠⚠⚠ **立刻 unset**(2026-12-09 第三十九版, 线上真实泄漏路径):
#   同一个 shell 后面还要跑 `pm2 start ecosystem.config.js`。
#   PM2 会把**当前 shell 的环境变量**继承进应用进程, 随后的 `pm2 save` 再写进
#   /root/.pm2/dump.pm2 —— 而那个文件权限是 **644**。
#   也就是说: 不 unset 的话, seed 用的那份明文密码会变成一份
#   「躺在磁盘上、任何本地用户可读」的进程快照。线上实测确实发生过。
unset SEED_DEMO_PASSWORD
# ⚠ 必须**单独**把「审核点同步」那几行打出来(2026-11-21 加):
#   上面 tail -8 只剩最后 8 行, 而「✓ labour: 79 items (新增 0 / 更新 79)」在更早的位置,
#   正好被截掉了 —— 而这几行是**用户作答会不会丢**的唯一现场证据:
#   「新增 0 / 更新 N」= 走的是幂等更新(没有 deleteMany 重建审核点),
#   用户已有的 AuditAnswer 引用仍然有效; 如果显示「新增 79」, 说明审核点被重建了,
#   **所有用户作答都已经级联删光**(2026-11-21 线上真实发生过)。
echo "$SEED_LOG" | grep -E 'items \(新增|有作答引用' \
  || warn "seed 输出里没有审核点同步行 —— 无法确认审核点是否被重建(用户作答可能已被级联删除)"
if echo "$SEED_LOG" | grep -qE 'items \(新增 [1-9][0-9]* / 更新 0'; then
  # ⚠⚠ 2026-11-27 改判据(行业风险类型化改造带来 54 条新审核项之后):
  #   原来只要看到「新增 N>0」就 warn「审核点被重建过, 用户作答可能已被级联删除」。
  #   但「**新增 54 / 更新 79**」正是本次改造的**预期结果** ——
  #     · 通用 79 条走幂等更新(**id 不变** → 用户已有作答的外键依然有效)
  #     · 行业专属 54 条是**首次创建**(本来就不存在, 不可能挂到旧作答上)
  #   真正危险的信号是「**更新 0 且 新增 > 0**」(全部重建 → 旧 id 全丢 → 级联删除)。
  warn "seed 里某个模块的审核点「新增>0 且 更新=0」—— 全部重建了; 请核对 AuditAnswer 计数(首次部署属正常)"
elif echo "$SEED_LOG" | grep -qE 'items \(新增 [1-9][0-9]*'; then
  log "seed 有新增审核点, 同时也有更新条目(幂等更新路径) —— 用户已有作答的外键不受影响"
fi
if echo "$SEED_LOG" | grep -q "密码已按 SEED_DEMO_PASSWORD 同步"; then
  log "seed 已确认: demo 密码同步生效"
elif echo "$SEED_LOG" | grep -q "密码未改动"; then
  warn "seed 没拿到 SEED_DEMO_PASSWORD (显示「密码未改动」) —— demo 密码本次未变更"
fi
log "seed 完成"

# ============================================================
# 7.7 定时清理 (2026-11-08, 问题 #4/#5)
# ============================================================
# 用 crontab 而不是在应用里挂 setInterval。
# 原因: Next 的 instrumentation.ts 会被编到 edge runtime,
#       里面一旦 import node:fs / node:zlib, webpack 直接构建失败
#       (UnhandledSchemeError: Reading from "node:fs" is not handled by plugins)。
#       独立 Node 脚本不经过 Next 打包, 稳。
#
# 清理内容(期限全部来自 scripts/retention-policy.cjs, 改口径只改那一个文件):
#   - .cache/contract-review/ 里超过 24 小时的合同原件 (用户上传的合同是商业秘密)
#   - storage/reports/ + storage/legal/ 里超过 90 天的合规报告与法律文书
#   - **备份目录**(/opt/compliance-saas.bak.*)里的同一批数据 ——
#     部署第 3 步 `mv "$APP_DIR" "$BACKUP_DIR"` 会把用户数据整目录带走,
#     只扫当前目录的话备份目录里的用户数据永远清不掉(2026-11-19 修)
#   - 数据库里过期的限流计数 / 验证码 / AI 日配额 / 埋点事件
#   ⚠ 核心业务数据(审核记录/表单/案件/财务模型)**不自动删**: 那是付费交付物,
#     用户的生命周期是「可主动导出 / 注销即删」
info "7.7/9 配置定时清理任务..."
CRON_LINE="*/30 * * * * cd $APP_DIR && /usr/bin/env node scripts/cleanup.cjs >> $APP_DIR/logs/cleanup.log 2>&1"
# 先删掉旧条目(按标记匹配), 再加新的 —— 保证重复部署不会堆积
#
# ⚠ 坑 (2026-11-13 实测): 不能写成
#   ( crontab -l 2>/dev/null | grep -v 'compliance-saas-cleanup' ; echo "$CRON_LINE ..." ) | crontab -
#   服务器上 root 往往**一个 crontab 都没有** → `crontab -l` 退出码非 0;
#   就算 crontab 存在但为空, `grep -v` 无输出也退出 1。
#   配合本脚本的 `set -o pipefail` + `set -e`, 整个部署会被**中断在 7.7 步**
#   (此时 .next 已经 rm 掉了, build 还没跑) —— 部署直接失败, 应用起不来。
#   正确写法: 旧内容取不出来就当空, 用 awk 过滤, 再拼上新行。
OLD_CRON=$(crontab -l 2>/dev/null || true)
{ printf '%s\n' "$OLD_CRON" | awk 'NF && !/compliance-saas-cleanup/'; echo "$CRON_LINE # compliance-saas-cleanup"; } | crontab -

# 装完必须回读确认 —— 静默失败过一次, 不回读就等于没配
CRON_COUNT=$(crontab -l 2>/dev/null | grep -c 'compliance-saas-cleanup' || true)
if [ "${CRON_COUNT:-0}" -lt 1 ]; then
  err "crontab 配置失败(回读不到条目), 请手动检查: crontab -l"
fi
log "crontab 已配置: 每 30 分钟清理一次 (日志: $APP_DIR/logs/cleanup.log)"

# ============================================================
# 7.8 保留期策略表自检 + 日志轮转 (2026-11-19, 风险 #7 / #8)
# ============================================================
# 为什么放在这里:
#   保留期口径以前散在好几个文件里各写各的 —— 备份脚本留 7 天、
#   隐私政策对外承诺 30 天、清理脚本里又是另一套。散着写必然漂。
#   现在口径只有一个来源(scripts/retention-policy.cjs), 部署时**当场自检**:
#   口径坏了还上线, 等于上线了一个「说一套、做另一套」的版本。
info "7.8/9 保留期策略表自检 + 日志轮转..."

# --- 7.8a 策略表自检: 有问题当场停, 不带着坏口径上线 ---
# 用 err (退出码非 0) 而不是 warn: 部署脚本是唯一能保证「口径只有一个来源」
# 的地方, 这里放过一次, 线上就会按错的口径删数据。
if [ ! -f "$APP_DIR/scripts/retention-policy.cjs" ]; then
  err "包里缺少 scripts/retention-policy.cjs —— 保留期口径无处可读, 拒绝部署"
fi
if node "$APP_DIR/scripts/retention-policy.cjs" --check; then
  log "保留期策略表自检通过"
else
  err "保留期策略表自检失败 —— 口径有问题, 拒绝部署(详见上面的报错)"
fi

# --- 7.8b 日志轮转: 应用日志 + nginx 日志, 保留 90 天 ---
# 以前这两个地方都没有轮转规则: /opt/compliance-saas/logs/ 一直涨,
# 哪天磁盘满了, 整台机器上的服务(数据库/PM2/nginx)一起半夜挂。
# 90 天与隐私政策「日志信息保留 90 天」一致。
LOGROTATE_SRC="$APP_DIR/deploy/logrotate-compliance-saas.conf"
LOGROTATE_DST="/etc/logrotate.d/compliance-saas"
if [ ! -f "$LOGROTATE_SRC" ]; then
  warn "包里没有 deploy/logrotate-compliance-saas.conf —— 日志不会轮转, 请手动补"
elif ! command -v logrotate >/dev/null 2>&1; then
  warn "系统没装 logrotate, 跳过(装上后重跑本步: apt-get install -y logrotate)"
else
  mkdir -p /etc/logrotate.d
  # nginx 日志: 系统自带规则的话**不能两个配置同时管同一个文件** ——
  # logrotate 会报 "duplicate log entry" 然后**整轮轮转都不做**
  # (不只是 nginx 不转, 是所有服务的日志都不转)。所以先把占着的挪开。
  #
  # ⚠ 挪开的**目录**必须在 /etc/logrotate.d 外面 (2026-11-19 修的真问题):
  #   logrotate 会解析该目录下**所有**文件, 只有扩展名落在 taboo 列表里的才跳过
  #   (.disabled / .rpmsave / .dpkg-old / ~ …)。
  #   原来只是给文件名加后缀 `.disabled-by-compliance-saas` ——
  #   那个扩展名**不在** taboo 列表里 → logrotate 照样解析它 →
  #   "duplicate log entry" → **整轮轮转都不做**。
  #   2026-11-19 线上部署日志里那句
  #   「logrotate -d /etc/logrotate.d 没跑通」就是它造成的, 不是噪音。
  #   而且每次部署都会再挪一次, 后缀越加越长
  #   (nginx.disabled-by-compliance-saas.disabled-by-compliance-saas)。
  NGINX_STASH_DIR="/etc/logrotate.d.disabled-by-compliance-saas"
  mkdir -p "$NGINX_STASH_DIR"
  NGINX_MOVED=""
  for f in /etc/logrotate.d/*; do
    [ -f "$f" ] || continue
    base=$(basename "$f")
    dest="$NGINX_STASH_DIR/$base"
    # ⚠ 我们自己上一版留下的: **纯垃圾**, 直接删 (2026-11-19 修)。
    #   我们的规则自己也含 /var/log/nginx → 所以这个循环每次部署都会扫到它。
    #   原来把它也挪进 stash 目录, 于是**每次部署都往 stash 里堆一份**
    #   (2026-11-20 实测: stash 里躺着一份 compliance-saas.disabled-by-compliance-saas)。
    #   正确做法: 删掉旧的 —— 马上会从包里重装一份新的, stash 目录只留
    #   「系统 nginx 规则」那一份(那才是想恢复时才需要的东西)。
    case "$base" in
      compliance-saas|compliance-saas.*)
        rm -f "$f" 2>/dev/null || true
        continue
        ;;
    esac
    # 之前版本用「加后缀」方式挪开、仍留在 /etc/logrotate.d 里的文件 ——
    # 也要挪出去, 否则 logrotate 照样解析它(照样 duplicate)。
    case "$base" in
      *disabled-by-compliance-saas*)
        # stash 里已有同名就覆盖, 不加时间戳后缀 —— 免得每次部署堆一份
        rm -f "$dest" 2>/dev/null || true
        mv "$f" "$dest" 2>/dev/null || true
        NGINX_MOVED="${NGINX_MOVED} $base"
        continue
        ;;
    esac
    if grep -q '/var/log/nginx' "$f" 2>/dev/null; then
      rm -f "$dest" 2>/dev/null || true
      mv "$f" "$dest" 2>/dev/null || true
      NGINX_MOVED="${NGINX_MOVED} $base"
    fi
  done
  if [ -n "$NGINX_MOVED" ]; then
    log "已把系统自带的 nginx 轮转规则挪出 /etc/logrotate.d:${NGINX_MOVED} → $NGINX_STASH_DIR(挪回去即可恢复)"
  fi
  # 主配置文件(/etc/logrotate.conf)里写着 nginx 的话不敢动 —— 那是系统文件,
  # 动坏了整机日志都不转。这种情况下只装应用日志那一段, nginx 沿用系统配置。
  if grep -q '/var/log/nginx' /etc/logrotate.conf 2>/dev/null; then
    sed '/# --- BEGIN nginx ---/,/# --- END nginx ---/d' "$LOGROTATE_SRC" \
      | sed "s#/opt/compliance-saas#${APP_DIR}#g" > "$LOGROTATE_DST"
    warn "/etc/logrotate.conf 里已包含 nginx 规则 —— 只安装了应用日志的轮转, nginx 日志沿用系统配置"
  else
    sed "s#/opt/compliance-saas#${APP_DIR}#g" "$LOGROTATE_SRC" > "$LOGROTATE_DST"
    log "已安装 nginx 日志的轮转规则(90 天)"
  fi
  chmod 644 "$LOGROTATE_DST"
  # 语法错的配置会让 logrotate 整轮报错 → 所有服务的日志都不转, 必须当场验
  if logrotate -d "$LOGROTATE_DST" >/dev/null 2>&1; then
    log "logrotate 配置语法校验通过"
  else
    warn "logrotate -d 校验报错, 请手动查: logrotate -d $LOGROTATE_DST"
  fi
  # 整目录的重复登记检查 (2026-11-21 加):
  #   ⚠ 不用 `logrotate -d /etc/logrotate.d` 当**唯一**判据 ——
  #     线上那条命令跑不起来(见下面的提示), 而且部分 logrotate 版本不接受
  #     目录参数, 拿它当唯一判据 = 把检查交给运气。
  #   自己解析配置找重复: 结论稳定、可离线测试
  #   (见 deploy/check-logrotate-dups.cjs + tests/unit/logrotate-dups.test.cjs)。
  LOGROTATE_DUP_LOG="/tmp/logrotate-dups.log"
  if ! command -v node >/dev/null 2>&1; then
    warn "系统没有 node, 跳过 logrotate 重复登记检查(定时轮转可能因此失效)"
  elif node "$APP_DIR/deploy/check-logrotate-dups.cjs" /etc/logrotate.d >"$LOGROTATE_DUP_LOG" 2>&1; then
    log "logrotate 规则无重复登记"
  else
    warn "logrotate 规则有**重复登记**(两个规则管同一个日志文件) —— 这会让整轮轮转都不做, 请立刻处理: cat $LOGROTATE_DUP_LOG"
  fi

  # logrotate 自己的整目录干跑(信息性):
  #   定时轮转走的是 /etc/logrotate.conf, 而它 include /etc/logrotate.d ——
  #   所以这条没过, 意味着**定时轮转本身也可能失败**, 不只是这条命令的脾气。
  #
  # ⚠ 2026-11-21 修: 干跑非零退出有三种**完全不同的**原因, 必须分开说,
  #   否则每次部署都刷同一条「请手动查」, 根本看不出该管哪个:
  #     ① duplicate log entry → 真问题(两个规则管同一个文件)→ 整轮轮转都不做
  #     ② insecure permissions → 父目录(如 /var/log)**组可写**, logrotate 拒绝
  #        轮转**直接位于该目录下**的文件。
  #        这是服务器既有状态, 与本平台配置无关 ——
  #        我们的两个 pattern 都在**子目录**里(/opt/compliance-saas/logs、
  #        /var/log/nginx), 父目录权限正常, 不受影响。
  #        但后果是真的: auth.log / wtmp 这类**登录审计日志**永不轮转, 无限增长。
  #     ③ 其它 error → 真问题, 需要人工看
  #   判断依据用**输出内容**, 不是退出码: ②③混在一起时退出码都非零。
  #
  #   分类逻辑放在 deploy/logrotate-classify.sh 里(不是内联在这),
  #   原因: 内联的分类逻辑**没法离线验证** —— 本机没 logrotate,
  #   只能靠肉眼看服务器上的输出。而分类结论直接决定「要不要动系统权限」,
  #   判错就会误导运维。所以做成独立脚本, 用夹具日志实跑, 见
  #   tests/deploy/logrotate-classify.test.sh。
  LOGROTATE_DIR_LOG="/tmp/logrotate-dir-check.log"
  LOGROTATE_CLASSIFY="$APP_DIR/deploy/logrotate-classify.sh"
  if logrotate -d /etc/logrotate.d >"$LOGROTATE_DIR_LOG" 2>&1; then
    log "logrotate 整目录干跑通过"
  elif [ -f "$LOGROTATE_CLASSIFY" ]; then
    # ⚠ --category 模式在「有问题」时退出码是 1, 所以这里必须用 `|| true` 而不是
    #   `|| echo "OTHER"` —— 后者会把 "OTHER" 追加到 stdout 后面, 变量变成两行
    #   ("SYSTEM_PERM\nOTHER"), 比较时永远不相等, 走错分支。
    ROTATE_CATEGORY=$(bash "$LOGROTATE_CLASSIFY" "$LOGROTATE_DIR_LOG" --category 2>/dev/null) || true
    if [ -z "$ROTATE_CATEGORY" ]; then
      ROTATE_CATEGORY="OTHER"
    fi
    if [ "$ROTATE_CATEGORY" = "OK" ]; then
      log "logrotate 整目录干跑通过"
    else
      bash "$LOGROTATE_CLASSIFY" "$LOGROTATE_DIR_LOG" --message 2>/dev/null \
        | while IFS= read -r LINE; do warn "$LINE"; done
    fi
  else
    warn "logrotate -d /etc/logrotate.d 没跑通 —— 定时轮转走 /etc/logrotate.conf(它 include 这个目录), 所以定时轮转可能同样失败, 请查: cat $LOGROTATE_DIR_LOG"
  fi
  # 回读确认装上了 —— 静默失败过一次, 不回读就等于没配
  if grep -q 'logs/\*\.log' "$LOGROTATE_DST" 2>/dev/null; then
    log "已回读确认: 日志轮转规则在位 ($LOGROTATE_DST)"
  else
    warn "回读不到日志轮转规则, 请手动检查 $LOGROTATE_DST"
  fi
fi

# ============================================================
# 7.9 数据库每日备份 cron (2026-11-19)
# ============================================================
# 为什么加这一段:
#   隐私政策对外承诺「备份保留 30 天」(src/app/marketing/privacy/page.tsx),
#   而 backup-db.sh 的 cron **以前只写在 docs/LIGHTHOUSE_DEPLOY.md 的手工步骤里**,
#   deploy.sh 从来不装它 —— 于是「备份保留 30 天」是一句**没有备份支撑**的空承诺:
#   磁盘一坏, 全库(用户的合规底稿)就没了, 连回滚代码用的备份目录都救不了数据。
#   这里让部署**自动装上**这条 cron, 并回读确认(装完不确认 = 没装, 之前踩过)。
info "7.9/9 配置数据库每日备份任务..."
mkdir -p "$APP_DIR/logs"
BACKUP_CRON_LINE="0 3 * * * cd $APP_DIR && /usr/bin/env bash deploy/backup-db.sh >> $APP_DIR/logs/backup-db.log 2>&1"
# ⚠ 变量名必须叫 OLD_CRON_BACKUP, 不能复用 OLD_CRON ——
#   tests/deploy/crontab.test.sh 用 `sed -n '/^OLD_CRON=/p; /^OLD_CRON=.*/{n;p;}'`
#   从 deploy.sh 里抽「清理任务那两行」, 再跟 patch-post-deploy.sh 的片段逐字比对。
#   复用同名变量 → 抽出来变成 4 行 → 两边不一致 → 回归直接红。
#   同样的坑(awk 过滤 vs grep -v): crontab 可能一个条目都没有, 旧内容取不出来就当空。
OLD_CRON_BACKUP=$(crontab -l 2>/dev/null || true)
{ printf '%s\n' "$OLD_CRON_BACKUP" | awk 'NF && !/compliance-saas-backup/'; echo "$BACKUP_CRON_LINE # compliance-saas-backup"; } | crontab -
BACKUP_CRON_COUNT=$(crontab -l 2>/dev/null | grep -c 'compliance-saas-backup' || true)
if [ "${BACKUP_CRON_COUNT:-0}" -lt 1 ]; then
  err "数据库备份 cron 配置失败(回读不到条目), 请手动检查: crontab -l"
else
  log "crontab 已配置: 每日 03:00 数据库备份 (日志: $APP_DIR/logs/backup-db.log)"
fi
# pg_dump 来自 postgresql-client, 不一定装了(装了 server 不代表装了 client)。
# 没有它这条 cron 每天都会失败 —— 提前提醒, 别等出事才发现没有备份。
if ! command -v pg_dump >/dev/null 2>&1; then
  warn "系统没有 pg_dump, 备份任务会失败 —— 请执行: sudo apt-get install -y postgresql-client"
fi

# =====================================================
# 7.9b 支付对账定时任务 (2026-12-08 第三十七版)
# =====================================================
# 为什么加这一段:
#   微信的支付回调不是 100% 送达的(nginx 抖动 / 服务器正好在重启 / 微信重试耗尽)。
#   之前只有用户**主动打开账单页**时才会查一次单 —— 用户不打开, 那笔钱就永远对不上账;
#   而用户不打开账单页往往正是因为「付了钱没开通」, 他等的是开通不是账单。
#   所以必须有个**自己会跑**的对账任务。
#
# ⚠ 通道没开通时这个任务是**安静的**:
#   scripts/payment-reconcile.cjs 检测到通道没就绪就直接退出(不是错误)。
#   装了也不会刷屏, 通道一开通就自动开始工作。
info "7.9b/9 配置支付对账定时任务..."
RECONCILE_CRON_LINE="*/10 * * * * cd $APP_DIR && /usr/bin/env node scripts/payment-reconcile.cjs >> $APP_DIR/logs/payment-reconcile.log 2>&1"
# ⚠ 变量名必须独立(OLD_CRON_RECONCILE), 不能复用 OLD_CRON / OLD_CRON_BACKUP ——
#   tests/deploy/crontab.test.sh 按变量名精确抽取片段, 复用会让抽出来的东西对不上。
#   同样的坑(awk 过滤 vs grep -v): crontab 可能一个条目都没有, 旧内容取不出来就当空。
OLD_CRON_RECONCILE=$(crontab -l 2>/dev/null || true)
{ printf '%s\n' "$OLD_CRON_RECONCILE" | awk 'NF && !/compliance-saas-reconcile/'; echo "$RECONCILE_CRON_LINE # compliance-saas-reconcile"; } | crontab -
RECONCILE_CRON_COUNT=$(crontab -l 2>/dev/null | grep -c 'compliance-saas-reconcile' || true)
if [ "${RECONCILE_CRON_COUNT:-0}" -lt 1 ]; then
  err "支付对账 cron 配置失败(回读不到条目), 请手动检查: crontab -l"
else
  log "crontab 已配置: 每 10 分钟支付对账一次 (日志: $APP_DIR/logs/payment-reconcile.log)"
fi
# 脚本本身必须在包里 —— 少文件的话 cron 每 10 分钟都会失败一次, 刷满日志
if [ ! -f "$APP_DIR/scripts/payment-reconcile.cjs" ]; then
  err "包里缺少 scripts/payment-reconcile.cjs —— 支付对账任务装上也是空转, 拒绝部署"
fi

# ============================================================
# 7.10 导出 PDF 的中文字体 (2026-11-21)
# ============================================================
# 为什么加这一段:
#   @react-pdf/renderer 不注册字体时只用标准 14 字体(Helvetica), 那是 WinAnsi 编码,
#   **没有汉字字形** → 导出的 PDF 里所有中文都是乱码(不是空白, 是一串拉丁乱码;
#   2026-11-21 本机实测确认)。
#
# ⚠ 2026-11-21 改版: 字体已经**随交付包自带**(assets/fonts/NotoSansSC-*.otf,
#   SIL OFL 1.1 授权, 许可证 OFL.txt 一并带上), 不再依赖服务器装字体。
#   所以这里的顺序是: 自带字体 → 系统字体(兜底) → 都没有才 warn。
#   ⚠ 系统字体那一支仍然留着: 万一有人手工删了 assets/fonts, 还能用系统那份。
# ⚠ fonts-noto-cjk 只有 .ttc 字体集, 渲染器不支持 —— 装了也没用;
#   必须装纯 .ttf 的那套: fonts-droid-fallback。
info "7.10/9 检查导出 PDF 的中文字体..."
PDF_CJK_FONT=""
PDF_CJK_BOLD_FONT=""
if [ -f "$APP_DIR/assets/fonts/NotoSansSC-Regular.otf" ]; then
  PDF_CJK_FONT="$APP_DIR/assets/fonts/NotoSansSC-Regular.otf"
  [ -f "$APP_DIR/assets/fonts/NotoSansSC-Bold.otf" ] && PDF_CJK_BOLD_FONT="$APP_DIR/assets/fonts/NotoSansSC-Bold.otf"
  log "已找到交付包自带的中文字体: $PDF_CJK_FONT (导出的 PDF 中文正常, 不依赖服务器系统字体)"
  if [ -z "$PDF_CJK_BOLD_FONT" ]; then
    warn "自带字体里没有粗体(assets/fonts/NotoSansSC-Bold.otf 缺失) —— PDF 标题不会加粗, 但不影响正常导出"
  fi
else
  for PDF_CJK_CANDIDATE in \
    /usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf \
    /usr/share/fonts/truetype/arphic-gbsn00lp.ttf; do
    if [ -f "$PDF_CJK_CANDIDATE" ]; then
      PDF_CJK_FONT="$PDF_CJK_CANDIDATE"
      break
    fi
  done
  if [ -n "$PDF_CJK_FONT" ]; then
    warn "交付包里没有自带字体(assets/fonts/NotoSansSC-Regular.otf 缺失) —— 退回用系统字体: $PDF_CJK_FONT"
  else
    warn "既没有自带字体也没有系统字体(.ttf) —— 导出的 PDF 里中文会是乱码, 请执行: sudo apt-get install -y fonts-droid-fallback"
  fi
fi

# ============================================================
# 8. build + PM2 重启
# ============================================================
info "8/9 next build..."
rm -rf "$APP_DIR/.next"
# build 失败时不要让 pipefail 直接把脚本打断 —— 交给下面的 BUILD_ID 检查报错,
# 报错信息更清楚(否则 npm 的报错被 tail 吞掉, 只剩一句莫名其妙的退出码)
SKIP_STATIC_GEN=1 npm run build 2>&1 | tail -20 || true

# 验证 build 真的成功 (.next/BUILD_ID 必须存在)
if [ ! -f "$APP_DIR/.next/BUILD_ID" ]; then
  err "next build 失败: 找不到 .next/BUILD_ID, 请检查上方 build 输出"
fi
log "build 完成 (BUILD_ID: $(cat $APP_DIR/.next/BUILD_ID))"

info "PM2 重启..."
pm2 delete all 2>&1 | tail -1 || true
pm2 start ecosystem.config.js
pm2 save 2>&1 | tail -1 || true
sleep 5
pm2 list

# ============================================================
# 9. 验证
# ============================================================
info "9/9 验证..."

PASS=0
FAIL=0

# 路由验证放在独立脚本里(deploy/verify-routes.sh):
#   - 能脱离服务器单独跑: VERIFY_BASE_URL=https://zqzxfsbd.cn bash deploy/verify-routes.sh
#   - 新增页面只要在那一个文件里登记, 不会漏
if [ -f "$APP_DIR/deploy/verify-routes.sh" ]; then
  VERIFY_RC=0
  VERIFY_OUT=$(bash "$APP_DIR/deploy/verify-routes.sh" 2>&1) || VERIFY_RC=$?
  echo "$VERIFY_OUT"
  if [ "$VERIFY_RC" -eq 0 ]; then
    PASS=1
  else
    FAIL=1
  fi
else
  echo -e "  ${RED}✗${NC} 找不到 deploy/verify-routes.sh, 跳过路由验证"
  FAIL=1
fi

# 清理旧备份 (保留最近 3 个)
#
# ⚠ 2026-11-21 补的真问题:
#   第 3 步只清理**本次**备份目录里的 storage/ 与 logs/ ——
#   但「保留最近 3 个」的那几个**历史**备份目录, 是旧版本部署时留下的,
#   里面照样躺着用户数据(合规报告/法律文书, 含姓名与身份证号)和日志副本。
#   只在第 3 步清, 治不了历史残留 → 淘汰旧备份时必须**先清内容再删目录**。
#   为什么不能只 `rm -rf "$old"`: 删目录本身确实会带走里面的一切,
#   但**保留**的 3 个目录不在删除范围内 —— 它们里的 storage/ 仍会占磁盘、
#   且是平台没声明过的 PII 副本。所以这里对**所有**备份目录(含保留的)都清一遍。
info "清理旧备份 (保留最近 3 个)..."
# ⚠⚠ 安全阀: 这段会删数据(storage/ 里有用户报告与文书), 所以必须先确认
#   **当前**目录下的用户数据是完好的 —— 否则删了备份里的、当前的又缺, 就两头都没了。
#
# ⚠⚠ 2026-11-21 修正: 原判据只看「$APP_DIR/storage 目录存在」——
#   **不够**! 目录在但里面是空的(还原失败/本来就没文件)时也会判成「完好」,
#   于是把备份里**唯一一份**用户数据删掉 —— 删完两边都是空的, 数据真没了。
#   现在改成**比对文件数**:
#     当前 storage 的文件数 >= 备份 storage 的文件数 → 当前是超集, 删备份安全
#     当前 < 备份 → 当前缺东西(或本来就没有), **不删**该备份的 storage
#   判据用数量而不是存在性: 数量可以比较, 存在性不能。
USER_DATA_SAFE=1
CURRENT_STORAGE_COUNT=0
if [ -d "$APP_DIR/storage" ]; then
  CURRENT_STORAGE_COUNT=$(find "$APP_DIR/storage" -type f 2>/dev/null | wc -l | tr -d ' ')
else
  USER_DATA_SAFE=0
  warn "当前没有 $APP_DIR/storage 目录 —— **跳过**清理备份目录里的 storage/"
fi
# 先把所有备份目录里的 storage/(用户 PII) 与 logs/(日志副本) 清掉 ——
# 包括**保留**的那 3 个: 备份目录的用途是回滚**代码**, 不该存用户数据。
for d in /opt/compliance-saas.bak.*; do
  [ -d "$d" ] || continue
  if [ -d "$d/logs" ]; then
    rm -rf "$d/logs" 2>/dev/null || true
    log "已清除备份目录里的日志副本: $d/logs"
  fi
  if [ -d "$d/certs" ]; then
    rm -rf "$d/certs" 2>/dev/null || true
    log "已清除备份目录里的证书副本: $d/certs"
  fi
  # ⚠ 2026-11-21 线上实测发现: **历史**备份目录里还留着 .cache/ ——
  #   那是合同审阅的运行时缓存, 里面是**用户上传的合同原件**(商业秘密)。
  #   第 3 步只清**本次**备份目录里的 .cache, 「保留最近 3 个」的那几个旧目录
  #   不在删除范围内 → 合同原件副本一直躺在磁盘上(本次实测: 3 个备份里 2 个有 .cache)。
  #   .cache 是缓存不是回滚源码 → 备份目录里不需要, 一律清掉。
  if [ -d "$d/.cache" ]; then
    CACHE_DOCX=$(find "$d/.cache" -type f -name '*.docx' 2>/dev/null | wc -l | tr -d ' ')
    rm -rf "$d/.cache" 2>/dev/null || true
    if [ -d "$d/.cache" ]; then
      warn "删不掉 $d/.cache (权限不足?) —— 合同原件副本可能还在"
    else
      log "已清除备份目录里的合同原件缓存: $d/.cache (含 $CACHE_DOCX 个 .docx)"
    fi
  fi
  # ⚠ 同理: public/docs/generated/ 是旧实现把合规报告落地成**对外可下载**文件的位置
  #   (public/ 被 Next.js 当静态目录服务)。备份目录不会被服务, 但里面仍是
  #   含公司名与量化金额的报告副本 —— 一并清掉。
  if [ -d "$d/public/docs/generated" ]; then
    rm -rf "$d/public/docs/generated" 2>/dev/null || true
    log "已清除备份目录里的对外可下载历史报告: $d/public/docs/generated"
  fi
  # ⚠ storage/ 里是用户报告与法律文书(含姓名/身份证号/公司名) —— 只在
  #   确认当前用户数据**不少于**备份里的时候才清, 否则宁可留着(占用磁盘)也不能丢数据。
  if [ -d "$d/storage" ]; then
    BACKUP_STORAGE_COUNT=$(find "$d/storage" -type f 2>/dev/null | wc -l | tr -d ' ')
    if [ "$CURRENT_STORAGE_COUNT" -ge "$BACKUP_STORAGE_COUNT" ]; then
      rm -rf "$d/storage" 2>/dev/null || true
      log "已清除备份目录里的用户数据: $d/storage (备份 $BACKUP_STORAGE_COUNT 个 <= 当前 $CURRENT_STORAGE_COUNT 个)"
    else
      warn "保留 $d/storage (备份里 $BACKUP_STORAGE_COUNT 个文件 > 当前 $CURRENT_STORAGE_COUNT 个, 当前数据可能不完整, 不敢删)"
    fi
  fi
  # ⚠ 2026-11-21 用户拍板: 备份目录里**不留 node_modules**。
  #   保留的 3 个备份目录加起来约 3 GB, 绝大部分就是 node_modules + .next。
  #   备份的用途是回滚**源码**: 依赖回滚时重跑一次 `npm ci` 就行(几十秒, 服务器有网),
  #   而留着几百 MB 的 node_modules 只是白占磁盘。
  #   ⚠ 只删 node_modules —— 源码、配置、prisma/ 迁移文件全部保留, 回滚能力不受影响。
  #   ⚠ .next 也**不删**: 它是旧版本的构建产物, 回滚时直接用不用重新 build, 更安全。
  if [ -d "$d/node_modules" ]; then
    NM_SIZE=$(du -sh "$d/node_modules" 2>/dev/null | cut -f1)
    rm -rf "$d/node_modules" 2>/dev/null || true
    if [ -d "$d/node_modules" ]; then
      warn "删不掉 $d/node_modules (权限不足?), 磁盘可能仍然紧张"
    else
      log "已清除备份目录里的 node_modules: $d/node_modules (释放约 ${NM_SIZE:-?})"
    fi
  fi
done
ls -dt /opt/compliance-saas.bak.* 2>/dev/null | tail -n +4 | while read old; do
  echo "  删: $old"
  rm -rf "$old"
done || true

# ============================================================
# 8.9 清理密钥副本(每部署一次都必须做)
# ============================================================
# ⚠⚠ 2026-12-11 第四十二版修的真问题:
#   第 3 步 `mv "$APP_DIR" "$BACKUP_DIR"` 会把 **.env 一起搬进备份目录**
#   → 备份目录里躺着一份完整的生产密钥明文。备份保留最近 3 个 → 磁盘上同时有 4 份明文。
#   /opt 根目录还会攒下历史版本脚本留下的 .env.bak* / .secrets.env.bak*
#   (线上实测: 3 个备份目录 + 3 个历史文件 = 6 份多余的密钥副本)。
#   → **每部署一次就多一份密钥副本**; 就算轮换了密钥, 旧明文还躺在磁盘上。
#
#   这里调 deploy/clean-secret-copies.sh 统一清, 它的契约是:
#     · 只删「副本」(键都在正本里 / 是旧配置表的死值), 永不删正本;
#     · 正本不可信(线上 .env 是 dev / secrets 备份缺失)时直接拒绝动手;
#     · 有任何东西被安全阀保留 → 退出码 1 → **部署记为有失败项**, 必须人工看。
#   判据是退出码, 不是脚本自己打印了什么 —— 只调用不判退出码等于没做。
info "8.9/9 清理密钥副本..."
CLEAN_SCRIPT="$APP_DIR/deploy/clean-secret-copies.sh"
if [ ! -f "$CLEAN_SCRIPT" ]; then
  warn "包里缺少 deploy/clean-secret-copies.sh —— 密钥副本无法自动清理, 请人工处理"
  FAIL=$((FAIL+1))
else
  # set -e 下, 命令替换里的非零退出会直接终止整个部署 → 这里显式接住
  set +e
  CLEAN_OUT=$(bash "$CLEAN_SCRIPT" --app-dir "$APP_DIR" --secrets-backup "$SECRETS_BACKUP" --opt-root /opt 2>&1)
  CLEAN_RC=$?
  set -e
  while IFS= read -r CLEAN_LINE; do
    # ⚠ 这里必须用 if, 不能写 `[ -n "$X" ] && log ...`:
    #   set -e 下, AND 列表失败会让 while 循环整体返回非零 → 整个部署在末尾莫名中止。
    #   而「输出最后一行必非空」是个隐含不变量, 清理脚本一改输出格式就会踩中。
    if [ -n "$CLEAN_LINE" ]; then
      log "  $CLEAN_LINE"
    fi
  done <<EOF
$CLEAN_OUT
EOF
  if [ "$CLEAN_RC" -ne 0 ]; then
    warn "密钥副本未完全清理 (清理脚本退出码 $CLEAN_RC) —— 磁盘上可能仍有密钥副本, 需人工处理"
    FAIL=$((FAIL+1))
  else
    log "密钥副本已清理干净 (正本只剩 $APP_DIR/.env 与 $SECRETS_BACKUP 各一份)"
  fi
fi

# =====================================================
# 收尾: 证明「你的原包没被动过」+ 清理临时副本
# =====================================================
# 2026-11-15: 以前脚本会把归一化后的 zip 覆盖回你的原文件, 于是同一个文件
#   每次部署后 MD5 就变一次 → 「跟本地对不上」反复出现, 像在闹鬼。
#   现在原文件全程只读, 所以这里能**当场自证**: 部署前后 MD5 必须一样。
if [ -n "${ZIP_MD5:-}" ] && [ -f "$ZIP_PATH" ]; then
  ZIP_MD5_AFTER=$(md5sum "$ZIP_PATH" 2>/dev/null | cut -d' ' -f1 || echo "?")
  if [ "$ZIP_MD5_AFTER" = "$ZIP_MD5" ]; then
    log "原包未被改动 (部署前后 MD5 一致: $ZIP_MD5)"
  else
    warn "原包 MD5 变了: 部署前 $ZIP_MD5 → 部署后 $ZIP_MD5 —— 脚本不该改你的文件, 请查"
  fi
fi
if [ -n "${ZIP_COPY:-}" ] && [ -f "$ZIP_COPY" ]; then
  rm -f "$ZIP_COPY" "$ZIP_COPY.norm.zip" "$ZIP_COPY.fixed.zip" 2>/dev/null || true
fi

sep
if [ $FAIL -eq 0 ]; then
  echo -e "${GREEN}✅ 部署成功!${NC}"
  echo -e "  公网: ${BLUE}https://zqzxfsbd.cn${NC}  (裸 IP ${BLUE}http://152.136.101.56${NC} 仅作兜底)"
  echo -e "  当前: $APP_DIR"
  echo -e "  备份: $BACKUP_DIR"
  echo -e "  密钥: $SECRETS_BACKUP (妥善保管, 不进 git)"
else
  echo -e "${YELLOW}⚠ 部署完成, 但 ${FAIL} 个页面返回非 200${NC}"
  echo -e "  查看: ${BLUE}tail -50 $APP_DIR/logs/err-0.log${NC}"
fi
sep
