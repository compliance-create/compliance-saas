# 2026-11-08 安全加固说明

> 本轮修复了 6 个问题, 按紧迫程度排序。这份文档说明每个问题的根因、改法和运维要点,
> 方便以后调参数或回滚。

---

## #1 [最高] 订阅过期/未付费账号仍可用全部 AI 功能

### 根因
9 个 `/api/ai/*` 接口只调 `requireUser()`, 而 `requireUser()` 只验证「有会话、用户行存在」,
**不验证「有没有订阅」**。结果: 任何注册过的账号(哪怕订阅早已过期)都能无限调用
AI 审阅 / 聊天 / 条款解读 / 报告摘要, 直接白烧 LLM 额度。

另外 `/api/legal/generate` (生成诉状正文) 也调 LLM, 但连 `checkPaidAccess` 都没有 ——
是本轮排查中补上的最后一个漏项。

### 改法
新增 `src/lib/auth-helpers.ts` 里的统一门禁, 各路由两行即可:

```ts
const denied = await checkPaidAccess(user.id, 'contract'); // 有 slug = 按模块判定
if (denied) return NextResponse.json(denied.body, { status: denied.status });

// 专业年包专属功能 (AI 案件分析) 用另一个
const denied2 = await checkAiCaseAnalysisAccess(user.id);
```

已接入的接口:

| 接口 | 门禁 | 权重 |
|---|---|---|
| `POST /api/ai/chat` | `checkPaidAccess` | 1 |
| `POST /api/ai/interpret` | `checkPaidAccess` | 1 |
| `POST /api/ai/report-summary` | `checkPaidAccess` | 1 |
| `POST /api/ai/contract-review` | `checkPaidAccess('contract')` | 3 |
| `POST /api/ai/contract-review/file` | `checkPaidAccess('contract')` | 3 |
| `POST /api/legal/case-analysis` | `checkAiCaseAnalysisAccess` | 3 |
| `POST /api/legal/generate` | `checkPaidAccess` | 2 |

**故意不加门禁的**: `GET /api/ai/chat/list`、`GET /api/ai/chat/[id]`、
`GET /api/ai/contract-review/list` —— 这三个是纯读接口, 不调 LLM。
拦了只会让过期用户连历史记录都看不到, 却一点额度都没保护。

### 前端
`src/app/ai/layout.tsx` 在**服务端渲染前**就挡住:
未登录 → 跳 `/login`; 无有效订阅 → 显示升级引导页(带「前往订阅管理」CTA)。
不再让用户填完一整页合同才收到 403。

### 运维
管理员 / 超级管理员**始终放行**, 不受订阅和配额限制。

---

## #2 [高] 法条条号无校验 (实测 667 被写成 677)

### 根因
AI 生成的法条引用没有校验, 实测出现过「《民法典》第六百七十七条」的内容其实是第六百六十七条
(借款合同定义) —— **内容对、条号错一位**。

只做「条号是否被平台法条库收录」的机械检查抓不到: 677 恰好落在库内 668-680 的区间里。

### 改法
新建 `src/lib/legal-citation-check.ts`:
- **26 条人工校对过的基准条文**(民法典 30 条 / 民诉法 6 条 / 仲裁法 3 条), 存条文正文
- `checkCitation()` 输出四档状态:
  - `verified` —— 条号与内容对照基准条文核验一致
  - `mismatch` —— **条号与内容不符, 并直接给出正确条号**
  - `in_library` —— 已收录于平台法条库, 但不在条文基准表内
  - `unverified` —— 无法判断, 需人工核对
- `legal-engine.ts` 的 `analyzeCase()` 在返回前调 `checkCitations()`, 结果挂在 `citationChecks` 字段
- UI 在「法律依据」每条旁边显示四档徽标

### 判定算法说明
用**字符集合 Dice 系数**而不是前缀匹配。原因是 AI 输出的是**复述**条文,
措辞常与原文不同(多「的」「应当」、换成白话), 前缀匹配会漏掉一大半。
相似度阈值 0.55 是实测校准的: 同一条条文的不同复述都在 0.6 以上,
不同条文之间一般在 0.4 以下。

### 定位
`src/components/modules/CaseAnalysisClient.tsx`(案件分析结果页)
和 `src/app/(dashboard)/dashboard/legal/documents/[id]/page.tsx`(文书详情页)两处都已接入。

### 边界
这是 **advisory, 不阻断、不自动改写 AI 输出** —— 宁可多提醒, 不可给错法条。
基准表只覆盖高频条款, **不是法条全文库**, 不要对外宣称「已全面校验」。

---

## #3 [高] 「类案检索」是虚假承诺

### 根因
`legal-engine.ts` 的 prompt 第 111 行原文是「可以参考你训练数据中的**真实判例**」——
但平台根本没有判例库。实际产出的是 LLM 凭训练数据生成的虚构案例,
虽然案号和法院已脱敏(「某市人民法院」「（2020）某民初某号」, 不会误导去查不存在的文书),
但**宣传口径把它说成「检索」是误导**。

定价页 ¥5000 档原本宣传「AI 案件分析 + 类案检索」。

### 改法
- prompt 改为: 生成**示意性参考案例**, 明确要求「不得编造可被检索的具体案号」,
  案号用「（20XX）某民初某号」占位, 法院用「某市某区人民法院」脱敏形式,
  并在案例列表末尾统一加免责句
- 全站文案「类案检索 / 类似判例 / 判例检索」→ 「参考案例」
- 结果页加**黄色免责横幅**: 明确说明是 AI 生成的示意案例、非真实判例,
  实际类案以中国裁判文书网为准
- 每条案例标题加「参考案例 · 」前缀
- 定价页 ¥5000 档改为「AI 案件分析 + 参考案例」

### 后续
真要做类案检索, 需要拿到裁判文书网的合法数据接口 —— 那是产品级投入, 不是改文案能解决的。

---

## #4 [中] 合同原件缓存清理不彻底

### 根因
`contract-source-cache.ts` 的 `sweep()` 只在 `saveSourceDocx()` 里被调用,
也就是「**下次有人上传新合同**才会顺带清理上一批」。生产上如果没人再上传,
用户上传的合同原件就无限期留在磁盘上(实测线上 `.cache/contract-review/` 里有
10/25 上传的粽子合同, 到 11/8 还没清 —— **14 天**)。

合同原件是用户商业秘密, 不能这样。

### 改法
- 新建 `scripts/cleanup.cjs` —— **独立 Node 脚本**, 由 crontab 每 30 分钟调用一次
- `deploy/deploy.sh` 第 7.7 步自动写 crontab 条目(按标记去重, 重复部署不会堆积):
  ```
  */30 * * * * cd /opt/compliance-saas && /usr/bin/env node scripts/cleanup.cjs >> /opt/compliance-saas/logs/cleanup.log 2>&1
  ```
- 脚本里手动加载 `.env`(crontab 环境变量很干净, 否则 Prisma 连不上库)
- `sweep()` 加**文件锁**(`.sweep.lock`): 生产是 PM2 cluster 多实例,
  每个 worker 都会跑上传兜底清理, 没有锁会同时删同一批文件
- 锁超过 15 分钟视为僵尸锁, 强制接管

> **踩过的坑: 为什么不用 Next 的 `instrumentation.ts`**
> 最初用 `src/instrumentation.ts` + `experimental.instrumentationHook` 挂 `setInterval`,
> 但 Next 14.2 会把 instrumentation 编到 **edge runtime**,
> 一旦里面 `import ... from 'node:fs'`, webpack 直接报:
> ```
> Module build failed: UnhandledSchemeError: Reading from "node:fs" is not handled by plugins
> ```
> **构建失败**。独立 Node 脚本不经过 Next 打包, 稳。
> `next.config.mjs` 里因此**没有**开 `instrumentationHook`。

### 运维
清理只影响 `.cache/contract-review/` 目录, TTL 仍是 24 小时。
`.cache` 已在打包脚本的排除列表里, **绝不会进 zip、不会随部署传到生产**。
手动触发一次:

```bash
cd /opt/compliance-saas && node scripts/cleanup.cjs
```

---

## #5 [中] 全站无频率限制 + 注册无验证

### 根因
- 全站没有任何频率限制 → 撞库、密码爆破、批量注册薅试用、接口刷量全无阻挡
- 注册只要邮箱+密码, 脚本可以无限造号
- 订阅门禁(#1)解决了「过期账号能不能用」, 但**解决不了「有效账号能不能无限刷」** ——
  一个付费账号被脚本化调用, 一样能把 LLM 额度烧穿

### 改法

#### (a) AI 日配额(账号级)—— `src/lib/ai-quota.ts`
| 套餐 | 每日额度 |
|---|---|
| 免费试用 TRIAL | 20 次 |
| 体验包 TRIAL_99 | 60 次 |
| 标准年包 ANNUAL_3000 | 200 次 |
| 专业年包 ANNUAL_5000 | 500 次 |
| 管理员 / 超管 | 不限 |

消耗按**权重**扣减: 问答类 = 1, 文书生成 = 2, 合同审阅/案件分析 = 3。
超限时**把本次扣掉的还回去**, 避免一次超量把额度打穿。

#### (b) IP 频率限制 —— `src/lib/rate-limit.ts`
| 场景 | 限制 |
|---|---|
| 注册 | 同 IP 1 小时内 5 次 |
| 登录失败 | 同 IP 15 分钟内 10 次(猜对则清零) |
| 获取验证码 | 同 IP 1 分钟内 20 次 |

**为什么用数据库不用内存**: 生产是 PM2 cluster (`instances: max`), 每个 worker 各有一份内存,
内存计数会被放大 N 倍 —— 限流形同虚设。数据库才是跨进程一致的。

#### (c) 图形验证码 —— `src/lib/captcha.ts`
- 手写 PNG 编码器(Node 内置 zlib), **零第三方依赖**
  —— 引入 canvas/sharp 要在轻量服务器装系统包, 不值得
- 4 位数字, 5x7 点阵字体, 加噪点/干扰线/字符抖动
- 答案只存 SHA-256 哈希; 校验通过即**删除该条记录** → 天然一次性, 跨进程安全
- 有效期 5 分钟
- 接口: `GET /api/auth/captcha` → `{ id, imageDataUrl }`

**为什么是图形码而不是邮件码**: 邮件验证码要先打通邮件服务(SMTP/第三方),
当前腾讯云轻量服务器没配邮件通道, 备案/域名邮箱这些前置条件也还没齐。
图形码零依赖、零外部服务、立刻能用。
**后续要换邮件码**: 只需把 `verifyCaptcha()` 改成验邮件 token, 前端结构不变。

#### (d) 定期清理 —— `scripts/cleanup.cjs`
每 30 小时清理(与 #4 的合同原件清理同一个脚本):
AI 日配额记录(保留 7 天)、限流计数(保留 2 小时)、过期验证码。
这三张表每条都随请求增长, 不清会无限膨胀。

### 运维
- 配额档位在 `src/lib/ai-quota.ts` 的 `QUOTA_BY_PLAN` 里改, 改完重新部署即可
- `/ai` 页面顶部会显示「今日 AI 额度已用 X / Y 次」, 用户不会突然撞 429

---

## #6 [低] SEED_DEMO_PASSWORD 写进生产 .env

### 根因
demo 账号带**完整专业年包权限**(含 AI 案件分析 + 行业方法论量化), 等于一个全功能账号。
而 `SEED_DEMO_PASSWORD` 一直留空 → seed 每次都「不改动」旧密码 → 那个旧密码可能已泄露。

### 改法
**不再依赖人工操作**, 改为部署脚本自动处理。`deploy/deploy.sh` 第 7.6 步:
1. 检测生产 `.env` 里 `SEED_DEMO_PASSWORD` 是否为空
2. 为空 → 自动生成 22 位强密码写进 `.env`
3. **同步写进 secrets 备份**(`/opt/.compliance-saas.secrets.env`),
   否则下次部署还原 `.env` 时会丢失
4. 额外存一份到 `/opt/.compliance-saas.demo-password`(权限 600, 仅 root 可读)

之后每次 seed 都会把这个密码强制同步到 demo 账号 → 密码固定且可控。

### 查看当前密码
```bash
sudo cat /opt/.compliance-saas.demo-password
```

---

## 部署后自检清单

```bash
# 1. 新表已建
sudo -u postgres psql -d compliance -c "\dt" | grep -E "AiUsageDaily|RateLimit|Captcha"

# 2. 定时清理任务已配置
crontab -l | grep compliance-saas-cleanup
tail -5 /opt/compliance-saas/logs/cleanup.log

# 3. 验证码接口可用
curl -s https://zqzxfsbd.cn/api/auth/captcha | head -c 200

# 4. 注册必须带验证码(不带 → 400)
curl -s -X POST https://zqzxfsbd.cn/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"x@y.com","password":"12345678"}' | head -c 200

# 5. 过期账号被拦(带自己的过期账号 cookie)
curl -s -X POST https://zqzxfsbd.cn/api/ai/chat \
  -H 'Content-Type: application/json' -b 'cookie' \
  -d '{"question":"test"}' | head -c 200
```

---

## 仍未解决(需要法人在场)

这三项代码侧推不动, 全部卡在法人身份验证:

| 事项 | 状态 | 期限 |
|---|---|---|
| 公安备案 | **逾期 31 天**(9/8 起算 30 天, 10/8 到期) | 罚款项 |
| 经营增项「第二类增值电信业务」 | 未办(营业执照缺此项即属无资质经营) | 需法人签字 |
| 微信支付商户认证 | 未完成(无法真实收款, `return_url` 也无法改 HTTPS) | 需法人刷脸 |

**在这些落地前不要对外放量收费。**
