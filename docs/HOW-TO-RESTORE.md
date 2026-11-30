# HOW-TO-RESTORE — 在新电脑恢复众泉咨询法商宝典工作环境

> 适用: 在其他电脑上继续开发/部署/运营
> 备份日期: 2026-09-23
> 备份内容: 全部代码 + 文档 + 部署脚本 + 运营方案 (180 个文件, 0.71 MB)

---

## 一、3 步在新电脑恢复 (5 分钟)

### Step 1 · 安装基础环境 (10 分钟, 一次性)

**必须安装**:
- ✅ **Node.js 18+** → https://nodejs.org (LTS 版)
- ✅ **Git for Windows** (含 Git Bash) → https://git-scm.com
- ✅ **PowerShell 5.1+** (Win10/11 自带)

**可选**:
- ✅ **Microsoft Edge** (用于本地 PDF 渲染 + 部署后访问站点)
- ✅ **PuTTY** (Windows 远程登录工具, 备用)

验证安装:
```powershell
node --version    # 应 >= v18
npm --version
git --version
```

### Step 2 · 解压备份到 workspace (1 分钟)

1. 在新电脑打开 minimax (或文件管理器)
2. 找到 `workspace-backup\compliance-saas-backup-2026-09-23.zip`
3. 解压到 `C:\Users\你的用户名\.minimax-agent-cn\projects\`
4. 解压后目录结构:
```
C:\Users\你的用户名\.minimax-agent-cn\projects\
├── compliance-saas\         # 主项目 (Next.js 14 + Prisma + PostgreSQL)
├── compliance-mini\         # 辅助项目 (备份)
├── compliance-saas-backup-2026-09-23.zip   # 这个 zip
└── compliance-mini-backup-2026-09-23.zip
```

### Step 3 · 恢复项目依赖 + 配置 (3 分钟)

```powershell
cd C:\Users\你的用户名\.minimax-agent-cn\projects\compliance-saas

# 1. 装依赖 (npm ci 比 npm install 更快, 严格按 lock 文件)
npm ci

# 2. 生成 prisma client
npx prisma generate

# 3. 建数据库 (本地 SQLite 模式, 用于开发测试)
npx prisma db push

# 4. 跑 seed (初始化模块/模板数据)
npm run db:seed

# 5. 启动开发服务器
npm run dev
# → 浏览器打开 http://localhost:3000
```

如果一切正常, 看到首页 = ✅ 恢复成功。

---

## 二、恢复到能部署 (生产环境)

部署需要:
- 服务器公网 IP: `152.136.101.56` (腾讯云北京)
- 服务器账号: `root`
- SSH key (新电脑要重新配, 见下)

### 步骤 1 · 配置 SSH key (新电脑, 5 分钟)

打开 **Git Bash**:
```bash
# 1. 生成新 key (一路回车, 不设密码)
ssh-keygen -t ed25519 -f ~/.ssh/id_rsa -N ""

# 2. 上传到服务器 (输服务器密码, 仅 1 次)
ssh-copy-id -i ~/.ssh/id_rsa.pub root@152.136.101.56

# 3. 验证免密登录
ssh root@152.136.101.56 "echo 登录成功"
```

> ⚠️ 如果服务器是用密钥对登录 (没密码), 用腾讯云控制台 → SSH 密钥 → 导入本地公钥。

### 步骤 2 · 配置环境变量 (.env)

```powershell
# .env 文件不存在, 从 .env.example 复制
cd C:\Users\你的用户名\.minimax-agent-cn\projects\compliance-saas
copy .env.example .env
notepad .env   # 填生产密钥:
```

必填项:
```bash
DATABASE_URL="postgresql://compliance:你的密码@localhost:5432/compliance"
NEXTAUTH_SECRET=<32字节随机字符串>
WECHAT_PAY_MCH_ID=...
WECHAT_PAY_API_V3_KEY=...
WECHAT_PAY_NOTIFY_URL=https://zqzxf sbd.cn/api/wechat/pay/notify
NEXT_PUBLIC_BEIAN=津ICP备2026XXXXXXX号-1
NEXT_PUBLIC_WECHAT=zqzfbd-kefu
```

### 步骤 3 · 跑一键部署脚本

```powershell
# 备案号没下来时
node scripts/p0-go-live.cjs --skip-beian --wechat=zqzfbd-kefu

# 备案号下来后
node scripts/update-beian.cjs --beian="津ICP备2026XXXXXXX号-1"
```

---

## 三、关键文件快速导航

| 你想做... | 看这个文件 |
|---|---|
| 看产品功能 | `README.md` |
| 看部署步骤 | `docs/LIGHTHOUSE_DEPLOY.md` |
| 看备案流程 | `docs/ICP_FILING_GUIDE.md` |
| 看支付配置 | `docs/WECHAT_PAY_SETUP.md` |
| **看当前未完成工作** | **告诉 minimax: "总结目前未完成的工作"** |
| **看运营方案** | **docs/operations-plan/plan.pdf** (如不在, 重新跑 `node docs/operations-plan/render.cjs`) |
| **看 P0 上线 checklist** | **docs/manual-steps.md** |
| 看模板数据 | `src/lib/data/legal-templates.ts` (610KB) |
| 看 prisma schema | `prisma/schema.prisma` |
| 看部署脚本 | `deploy/deploy.sh` |

---

## 四、minimax 命令速查

在新电脑上打开 minimax 后, 直接对 minimax 说:

| 你想做什么 | 对 minimax 说 |
|---|---|
| 总结当前进度 | "总结目前未完成的工作" |
| 重新生成运营方案 PDF | "重新生成运营宣传方案 PDF" |
| 看上线 checklist | "给我 P0 上线脚本" |
| 部署代码 | "跑 p0-go-live 部署" |
| 加新功能 | "加 [功能名] 模块" |
| 看部署日志 | "查看服务器最近部署日志" |
| 找 bug | "检查 [功能] 是否有问题" |

---

## 五、备份策略 (在新电脑上继续维护)

每次大改动后, 都重新备份一次:

```powershell
cd C:\Users\你的用户名\.minimax-agent-cn\projects\compliance-saas
node scripts/backup-to-cloud.cjs
```

会自动:
1. 复制整个项目 (排除 node_modules / .next / logs)
2. 打 zip (主项目 + 辅助项目)
3. 上传到 `D:\minimax\.minimax\workspace-backup\`
4. 上传到 `C:\Users\你的用户名\.minimax-agent-cn\projects\`

**保留最近 5 个备份**, 更早的会自动清理。

---

## 六、注意事项

| ⚠️ 注意 |
|---|
| 备份**不含** `node_modules` (大且可重建), **不含** `.env` (含生产密钥, 安全考虑) |
| 服务器的 `.env` 在 `/opt/.compliance-saas.secrets.env` (部署脚本会自动管理) |
| 微信支付 / 数据库 / 微信 / 腾讯云 等生产密钥**不要**放进备份 zip |
| 备案号下来后, 跑 `node scripts/update-beian.cjs` 一行命令更新 |
| 任何修改后, 重新跑 `backup-to-cloud.cjs` 上传 |

---

## 七、紧急恢复 (服务器挂了怎么办)

如果服务器完全挂了 (重装系统):

1. 重新买腾讯云轻量服务器 (同样配置: 北京机房, 2核4G, Ubuntu 22.04)
2. 用腾讯云 Lighthouse 部署脚本 (见 `docs/LIGHTHOUSE_DEPLOY.md`)
3. 部署完成后, 跑 `node scripts/p0-go-live.cjs` 把代码部署上去
4. 数据库恢复: 从腾讯云 PostgreSQL 控制台备份还原

预计时间: **1-2 小时** 全栈恢复。

---

## 八、联系支持

- minimax 用法问题: 在 minimax 里直接说"help"或"?"
- 项目问题: 在 minimax 里说"检查 [具体问题]"
- 紧急情况: minimax 紧急通道

---

**祝你新电脑工作顺利!** 🚀

如有问题, 在新电脑打开 minimax, 描述你的需求, 我会基于本次备份的代码 + 文档继续帮你。