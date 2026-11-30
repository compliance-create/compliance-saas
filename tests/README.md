# 回归测试集

> 这套测试是 2026-11-08 ~ 11-14 那轮安全加固里长出来的。
> 起因是几个 bug **读代码完全看不出来**，全靠「假二进制 + 实跑」才复现：
> `export VAR` 不带值导出的是空变量、`grep -v` 空输入退出 1 配合 `set -e` 直接
> 中断部署脚本、`crontab -l` 没有 crontab 时退出码非 0。
> 所以这里的写法一律是**真跑**，不 mock 被测对象。

## 一键跑

```bash
bash tests/run-all.sh
```

需要 Windows 上的 Git Bash（本机在 `C:\Program Files\Git\bin\bash.exe`），
不需要 python / PostgreSQL / 服务器。用例目录都落在临时目录，不往项目里写垃圾。

## 各组说明

| 脚本 | 项数 | 测什么 | 要点 |
|---|---|---|---|
| `unit/citation-check.test.js` | 26 | 法条校验器 | 劳动法系别名归一、法条库索引（原正则要空格，劳动法系一条没入库）、667/677 不符检出、相邻条文不误伤 |
| `unit/legal-engine-sanitize.test.js` | 17 | 参考案例脱敏 | 真实案号（`(2023)京0105民初12345号`）必须被挡成 `（20XX）某民初某号`、具体法院名必须脱敏 |
| `unit/cleanup.test.cjs` | 11 | 定时清理脚本 | 当前目录按 24h TTL 清、**备份目录里的合同原件全清**、非 docx 不动、幂等 |
| `unit/finance-engine.test.cjs` | 110 | 财务模型引擎 | 基准值取自《中国移动财务模型》原始 xlsx 的 **Excel 缓存值**：P3 比率倒推、P2 滚动窗口、P4 收入×费率 逐格 1e-12 一致；历史年份用录入值不被重算；三表闭环；净利息收入不误判 |
| `unit/xlsx-io.test.cjs` | 35 | xlsx 读写器 | 替代 exceljs 的零依赖实现：生成→解析往返、富文本 runs、合并单元格、XML 转义、数字 0 不被当空值 |
| `unit/finance-import.test.cjs` | 21 | 财务模型导入 | 表头行定位、年份列识别、负数费用归一、**带 E 的预测年份剔除**、精确匹配优先、自动选表优先利润表 |
| `unit/foreign-import.test.cjs` | 16 | 手写 xlsx 导入 | 用 `e2e/lib/foreign-xlsx.cjs` 裸拼一份**格式与自家写入器无关**的 xlsx，验证解析器面对客户真实 Excel 也认得出（自家产物能读懂不算数） |
| `unit/finance-ui-render.test.cjs` | 46 | 财务工作台 + 侧边栏 + 登录页 UI 渲染 | 本机没有 PostgreSQL, 用 react-dom/server 把工作台首屏渲染成 HTML, 抓「客户端组件首屏就崩」这类 tsc/build 都查不出的问题 |
| `unit/login-error.test.cjs` | 30 | 登录限流提示 | code 的构造/解析/文案；限流文案不能出现「密码错误」（否则用户会反复重试越试越锁） |
| `unit/finance-format.test.cjs` | 32 | 图表 Y 轴刻度格式化 | 护栏**直接从组件源码解析**轴宽与左边距算字符预算 —— 刻度太长会被 `svg{overflow:hidden}` 裁掉；比率轴要 ×100 |
| `unit/track-events.test.cjs` | 71 | 转化漏斗埋点 | 事件字典是唯一数据源（漏斗不能引用字典外的事件）；UTM 解析抗脏输入；**首次来源优先**的归因口径；props 清洗挡住嵌套对象（防 PII 混入）；**报表脚本与字典必须一致**（防漏改漂移） |
| `unit/track-report-core.test.cjs` | 67 | 漏斗聚合核心与报表渲染 | 访客去重口径；漏斗各级转化率；**报表渲染出来的数 == 核心算出来的数**（后台看板与命令行报表同源）；**不需要数据库**（核心是纯 JS、渲染器是纯函数） |
| `unit/track-admin-render.test.cjs` | 26 | 转化漏斗看板渲染 | 本机没有 PostgreSQL，用 prisma 打桩 + react-dom/server 渲染 `/admin/track`；空数据/有数据都不崩；非法 days 被夹住 |
| `unit/channels.test.cjs` | 43 | 渠道链接规范 | channels.json / 脚本 / 文档三处逐条一致；**utm 值只编码一次**（解一次得原值、解两次会坏）；链接稳定可复用；落地页必须真实存在 |
| `deploy/patch-post-deploy.test.sh` | 32 | 部署补丁脚本 | 用**假 npx** 断言 seed 真的收到了 `SEED_DEMO_PASSWORD`、引号剥离、幂等、seed 失败不报假成功 |
| `deploy/crontab.test.sh` | 10 | crontab 写入 | 用**假 crontab** 覆盖「没有 crontab / 空 crontab / 有其它任务 / 重复执行」四种状态；并用旧写法复现失败 |
| `deploy/one-liner.test.sh` | 8 | 一行清理命令 | 备份目录里的 docx 全删、txt 保留、无匹配不报错 |
| `deploy/verify-routes.test.sh` | 6 | 部署后路由验证（反向） | 起**假服务器**让 `/cases` 返回 500，断言 `deploy/verify-routes.sh` 会 exit 1 并点名坏掉的路径 —— 恒真的验证脚本等于没有验证 |

`deploy/fakebin/` 里是**假 `npx` 和假 `crontab`**，靠改 `PATH` 生效。
它们模拟了真实行为的关键退出码（比如真 `crontab -l` 在没有 crontab 时退出 1），
这正是原来那两个 bug 的触发条件。

## 手工验证（要 Excel COM，单独跑，不进一键脚本）

`manual/` 里是**人眼 + 真实 Excel** 的端到端核对，用来回答「我手写的 xlsx
Excel 打开会不会报修复？富文本三色到底生效没有？」——这种问题单测答不了。

```bash
# 1. 编译被测模块 (输出目录随意)
./node_modules/.bin/tsc --outDir "$TMP/out" --module commonjs --target es2020 \
  --moduleResolution node --skipLibCheck --esModuleInterop \
  src/lib/contract-export/excel.ts src/lib/xlsx/write.ts

# 2. 生成一份合同审核报告样例
node tests/manual/gen-contract-report.cjs "$TMP/out" "$TMP/report.xlsx"

# 3. 用 Excel 打开, 读回格式, 并另存一份供第 4 步比对
powershell -ExecutionPolicy Bypass -File tests/manual/excel-verify.ps1 \
  -Path "$TMP/report.xlsx" -JsonOut "$TMP/report.json" -ResavedPath "$TMP/resaved.xlsx"

# 4. 检查 Excel 另存后的富文本三色 / 合并单元格 / 冻结行是否都还在
node tests/manual/check-resaved.cjs "$TMP/out" "$TMP/resaved.xlsx"
```

第 3 步的 `.ps1` **必须存成 UTF-8 with BOM**，否则 PowerShell 5.1 按 ANSI 解析，
中文注释里的字节会把语法带崩（报 `Unexpected token ')'`）。

## 公网 E2（要 demo 密码，单独跑）

```bash
node tests/e2e/verify-online.cjs <demo密码>
```

带 cookie jar 真登录，真调接口，覆盖：登录会话、未登录 401、验证码 JSON、
注册缺验证码 400 且中文提示、定价页文案、案件分析返回 `citationChecks`、
参考案例案号/法院脱敏。

### 财务模块 + Excel 导出复测

```bash
node tests/e2e/verify-finance.cjs <demo密码> [基准URL] [xlsx落地路径]
```

覆盖 7 组、46 项：登录会话、`/dashboard/finance` 页面、模型 CRUD 与计算
（毛利率倒推 / P2 滚动均值 / 历史净利润取录入值 / P2+P1 预测收入链路 / 计算留痕）、
**Excel 导入识别**（上传一份手写 xlsx，验表头行、年份列、预测年剔除、科目匹配、
负数费用归一、财务费用保留符号、损坏文件被拒）、**合同审核 Excel 导出**
（exceljs → 自写实现后必须线上不 500，验 Content-Type、PK 魔数、zip 目录）、
未登录 401 门禁、测试数据清理。

第三个参数会把导出的 xlsx 落到本地，再用 Excel COM 打开核对：

```bash
powershell -ExecutionPolicy Bypass -File tests/manual/excel-verify-generic.ps1 \
  -Path "<落地路径>" -JsonOut info.json -ResavedPath resaved.xlsx -DumpOut dump.txt
```

> ⚠ 验富文本三色要看 **另存后** 的 `xl/sharedStrings.xml`：Excel 会把内联 `<is><r>`
> 规范化成 sharedStrings 里的 `<si><r>`，只看原文件的 `sheet1.xml` 会误判。

## 服务器侧一次性验证脚本（在生产机上跑，会自动删掉测试账号）

```bash
cd /opt/compliance-saas && node scripts/verify-expired-access.cjs
```

现造一个订阅已过期的账号 → 登录 → 调 AI 接口 → 期望 403 → 跑完自动删号。
**不要**拿 demo 账号改过期来测，万一忘了恢复演示账号就废了。

## 埋点与漏斗（2026-11-14 新增）

埋点这条链路分两半，各有各的验证方式：

| 环节 | 怎么验 | 在哪跑 |
|---|---|---|
| 纯函数（事件字典 / UTM 解析 / 归因合并 / props 清洗） | `unit/track-events.test.cjs`（71 项） | 本地一键回归 |
| 聚合与报表（看板和命令行报表同源） | `unit/track-report-core.test.cjs`（67 项） | 本地一键回归 |
| 看板页面渲染（prisma 打桩） | `unit/track-admin-render.test.cjs`（26 项） | 本地一键回归 |
| 接收端 → 写表 → 字段对不对 | `scripts/verify-track.cjs`（服务器端，能直接查库） | 服务器上跑 |

```bash
# 公网黑盒: 接口层对不对(合法事件/非法事件名/坏 body/极端输入/匿名可打)
node tests/e2e/verify-track-online.cjs

# 服务器上: 打几个事件, 直接查库确认落库, 并检查表里没有 IP/邮箱字段
cd /opt/compliance-saas && node scripts/verify-track.cjs

# 服务器上: 看漏斗报表(获客→注册→激活→付费意图)
cd /opt/compliance-saas && node scripts/track-report.cjs 30
```

**为什么要分两半**：本机没有 PostgreSQL，接收端那条链路（限流 → 白名单 → Prisma 写表）
本地根本跑不起来，只能上服务器实跑。单测只管纯函数那一半 —— 不用 mock 被测对象，
但也不会假装覆盖了覆盖不到的部分。

## 渠道链接（2026-11-15 新增）

```bash
# 看渠道清单和带 utm 的投放链接
node scripts/gen-channel-links.cjs
node scripts/gen-channel-links.cjs --md          # markdown 表格, 可直接贴进运营手册
node scripts/gen-channel-links.cjs --channel wechat_moments

# 改了 src/lib/channels.json 之后, 同步 docs/CHANNELS.md 的两张表
node scripts/sync-channel-docs.cjs
node scripts/sync-channel-docs.cjs --check       # 只检查是否已同步(不一致 exit 1)
```

| 环节 | 怎么验 | 在哪跑 |
|---|---|---|
| 数据 / 脚本 / 文档三处一致 + 只编码一次 | `unit/channels.test.cjs`（43 项） | 本地一键回归 |

改渠道的顺序：**先建落地页 → 在 `src/lib/channels.ts` 的 `LANDING_PATHS` 登记 → 改 `channels.json` →
跑 `sync-channel-docs.cjs`**。顺序反了就是投放出去点进去 404。