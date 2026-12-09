#!/usr/bin/env bash
# ============================================================
#  lighthouse.sh  -  腾讯云轻量应用服务器一键部署
#  适用: Ubuntu 22.04 LTS, 2C2G 起步
#  用法:  ssh root@<你的服务器IP>
#         curl -fsSL https://raw.githubusercontent.com/compliance-create/compliance-saas/main/deploy/lighthouse.sh | bash
#  或本地:  scp deploy/lighthouse.sh root@<IP>:/root/  然后 ssh 上去 bash /root/lighthouse.sh
# ============================================================
set -euo pipefail

# ---------- 0. 颜色 + 工具 ----------
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'
log()  { echo -e "${GREEN}[$(date +%H:%M:%S)]${NC} $*"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()  { echo -e "${RED}[ERR ]${NC} $*"; exit 1; }

# 检查 root
[ "$(id -u)" = 0 ] || err "请用 root 运行: sudo bash $0"

# ---------- 1. 收集配置 ----------
log "=== 1/8 收集配置 ==="
read -rp "GitHub 仓库 (默认: compliance-create/compliance-saas): " REPO
REPO=${REPO:-compliance-create/compliance-saas}

read -rp "部署分支 (默认: main): " BRANCH
BRANCH=${BRANCH:-main}

read -rp "应用目录 (默认: /opt/compliance-saas): " APP_DIR
APP_DIR=${APP_DIR:-/opt/compliance-saas}

# 生成随机密钥
NEXTAUTH_SECRET=$(openssl rand -base64 32 | tr -d '\n')
DB_PASSWORD=$(openssl rand -base64 24 | tr -d '\n' | tr '/' '_' | tr '+' '-')
log "已生成 NEXTAUTH_SECRET + DB_PASSWORD (随机 32/24 字节)"

# ⚠⚠ 模型服务商的 API Key **绝不能硬编码在本脚本里** (2026-11-30 修正)
#   本脚本会随部署包上传、并被公开仓库收录 → 硬编码 = 把生产密钥发到 GitHub。
#   (实测: 这里曾写着真实的 GLM_API_KEY, 是靠「拿生产 .env 的真值逐文件反查」才抓到的;
#    一般的 grep 'GLM_API_KEY=' 扫描只会看到一个正常赋值, 根本发现不了。)
#   正确口径: 密钥由**使用者**在部署时提供, 脚本只负责接收和写进 .env。
#   留空 = 不启用 AI 问答功能(其余功能不受影响)。
read -rp "GLM_API_KEY (可留空; 留空则不启用 AI 问答): " GLM_API_KEY
GLM_API_KEY=${GLM_API_KEY:-}
[ -n "$GLM_API_KEY" ] && log "GLM_API_KEY 已提供" || warn "GLM_API_KEY 留空 → AI 问答功能不启用"

# ---------- 2. 安装基础依赖 ----------
log "=== 2/8 安装 Node 20 + PostgreSQL + nginx + PM2 ==="
export DEBIAN_FRONTEND=noninteractive
apt update -y
apt install -y curl git postgresql postgresql-contrib nginx ufw

# Node 20
if ! command -v node &> /dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt install -y nodejs
fi
log "Node: $(node -v)  npm: $(npm -v)"

# PM2
npm install -g pm2

# ---------- 3. 初始化 PostgreSQL ----------
log "=== 3/8 初始化 PostgreSQL ==="
# 启动并设开机自启
systemctl enable --now postgresql

# 创建数据库 + 用户
sudo -u postgres psql <<EOF
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'compliance') THEN
    CREATE ROLE compliance WITH LOGIN PASSWORD '${DB_PASSWORD}';
  END IF;
END\$\$;

SELECT 'CREATE DATABASE compliance OWNER compliance'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'compliance')\gexec

GRANT ALL PRIVILEGES ON DATABASE compliance TO compliance;
\c compliance
GRANT ALL ON SCHEMA public TO compliance;
EOF
log "DB: compliance / user: compliance / pass: ${DB_PASSWORD:0:4}***"

# ---------- 4. 拉代码 ----------
log "=== 4/8 拉代码 ${REPO}@${BRANCH} ==="
if [ -d "$APP_DIR" ]; then
  cd "$APP_DIR"
  git fetch origin "$BRANCH"
  git reset --hard "origin/$BRANCH"
else
  git clone "https://github.com/${REPO}.git" "$APP_DIR"
  cd "$APP_DIR"
  git checkout "$BRANCH"
fi
log "已拉取到 $APP_DIR"

# ---------- 5. 装依赖 + build ----------
log "=== 5/8 npm install + prisma generate + build (约 2-3 分钟) ==="
cd "$APP_DIR"
npm ci --no-audit --no-fund

# 写 .env (生产)
cat > .env <<EOF
NODE_ENV=production
NEXTAUTH_URL=https://REPLACE_WITH_YOUR_DOMAIN
NEXTAUTH_SECRET=${NEXTAUTH_SECRET}
DATABASE_URL=postgresql://compliance:${DB_PASSWORD}@localhost:5432/compliance?schema=public
NEXT_TELEMETRY_DISABLED=1
GLM_API_KEY=${GLM_API_KEY}
GLM_MODEL=glm-4-flash
GLM_BASE_URL=https://open.bigmodel.cn/api/paas/v4
LLM_PROVIDER=glm
PRICE_CURRENCY=CNY
PRICE_TRIAL_99_CNY=39900
PRICE_ANNUAL_3000_CNY=298000
PRICE_ANNUAL_5000_CNY=498000
TRIAL_DAYS=7
WECHAT_PAY_NOTIFY_URL=https://REPLACE_WITH_YOUR_DOMAIN/api/wechat/pay/notify
EOF
warn "⚠️  .env 已生成, 但 NEXTAUTH_URL/WECHAT_PAY_NOTIFY_URL 是占位符, 拿到域名后要改"

# prisma 推 schema + 灌种子
npx prisma db push --skip-generate --accept-data-loss
npx tsx prisma/seed.ts

# build (standalone 模式, Docker 友好)
DOCKER_BUILD=1 npm run build

# 复制 standalone 必需资源
mkdir -p public/.next
cp -r .next/standalone/* . 2>/dev/null || true
cp -r .next/static .next/standalone/.next/ 2>/dev/null || true
cp -r public/* .next/standalone/public/ 2>/dev/null || true
cp -r prisma .next/standalone/ 2>/dev/null || true

# ---------- 6. PM2 启动 ----------
log "=== 6/8 PM2 守护进程 ==="
cd "$APP_DIR"
cat > ecosystem.config.js <<'EOF'
module.exports = {
  apps: [{
    name: 'compliance-saas',
    script: './.next/standalone/server.js',
    instances: 'max',
    exec_mode: 'cluster',
    env: {
      NODE_ENV: 'production',
      PORT: 3000,
      HOSTNAME: '0.0.0.0',
    },
    max_memory_restart: '500M',
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    time: true,
  }],
};
EOF
mkdir -p logs
pm2 start ecosystem.config.js
pm2 save
pm2 startup systemd -u root --hp /root > /dev/null 2>&1 || true
log "PM2 已启动, status:"
pm2 status

# ---------- 7. nginx 反代 ----------
log "=== 7/8 nginx 反向代理 ==="
cat > /etc/nginx/sites-available/compliance-saas <<'EOF'
server {
    listen 80;
    server_name REPLACE_WITH_YOUR_DOMAIN;

    client_max_body_size 10M;

    # 安全头
    add_header X-Content-Type-Options nosniff;
    add_header X-Frame-Options DENY;
    add_header Referrer-Policy strict-origin-when-cross-origin;

    # 反代到 Next.js
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }

    # 静态资源缓存
    location /_next/static {
        proxy_pass http://127.0.0.1:3000;
        proxy_cache_valid 200 365d;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
}
EOF
ln -sf /etc/nginx/sites-available/compliance-saas /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx

# 防火墙
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
echo "y" | ufw enable || true

# ---------- 8. 完成 ----------
log "=== 8/8 部署完成 ==="
echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  部署成功! 接下来:${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo "1. 拿到 ICP 备案域名后, 编辑 .env 把 NEXTAUTH_URL 改成 https://你的域名"
echo "2. 编辑 /etc/nginx/sites-available/compliance-saas 把 server_name 改成你的域名"
echo "3. 跑 certbot 装 SSL:"
echo "   apt install certbot python3-certbot-nginx -y"
echo "   certbot --nginx -d 你的域名"
echo "4. 重启 app:  pm2 restart compliance-saas"
echo ""
echo "测试访问: curl http://localhost:3000/api/auth/session"
echo ""
# ⚠⚠ 2026-12-09 第三十九版: 这里原来打印的是**固定弱口令**
#   (demo 账号与 admin 账号各一个众所周知的默认弱口令, 不复述原值)。
#   本仓库是 **public** 的 —— 照抄这份脚本部署的人, 拿到的就是一个可被公开猜到的口令。
#   现在 seed 必须显式配置 SEED_ADMIN_PASSWORD 才建管理员, demo 密码由部署时随机生成
#   并只存在 /opt/.compliance-saas.demo-password (root 600)。
echo "账号: demo 密码见 /opt/.compliance-saas.demo-password (root 600, 不在任何文档里)"
echo "管理员: 见 SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD (弱口令会被拒绝)"
echo ""
echo "========================================"
echo "关键信息备份 (写到 /root/deploy-info.txt):"
echo "DB password:  $DB_PASSWORD" > /root/deploy-info.txt
echo "NEXTAUTH_SECRET:  $NEXTAUTH_SECRET" >> /root/deploy-info.txt
echo "App dir:  $APP_DIR" >> /root/deploy-info.txt
chmod 600 /root/deploy-info.txt
# ⚠ 脱敏: 原来用的是 `sed 's/=.*$/=***/'` —— 那是按 `=` 分割的,
#   而上面三行是「键:  值」格式, **根本没有 `=`** → 正则不匹配 → 原样输出!
#   于是 DB 密码与 NEXTAUTH_SECRET 会**明文打到终端**(进而进终端回滚缓冲/CI 日志)。
#   现在按「键: 值」的真实格式来遮: 只留键名, 值一律替换成 ***。
sed -E 's/^([^:]+):.*$/\1: ***/' /root/deploy-info.txt
