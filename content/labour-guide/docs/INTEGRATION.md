# 接入说明: 把四大件接到劳动合规网站

> 目标读者: 改 `compliance-saas` 的开发。
> **2026-11-28 已实施路径 A + 路径 D**(新增公开页 `/labour-guide`)。
> 本文件其余路径仍未实施; 下面每条路径都写清了"要改哪些文件"。
>
> ⚠⚠ **先读 `docs/COPYRIGHT.md`**：本书**没有展示授权**且页面公开可见，
> 所以"页面上能出现什么"不是技术问题，是版权问题。本文件里的每条路径都按那一套口径写。

---

## 0. 已实施部分速览 (2026-11-28)

| 路径 | 状态 | 落点 |
|---|---|---|
| **A 内容增强层** | ✅ 已实施 | `src/lib/labour-guide.ts`（服务端封装）+ `src/lib/labour-guide-source.ts`（路径适配） |
| **D 自绘图对外可见** | ✅ 已实施 | `src/app/api/labour-guide/chart/[id]/route.ts`（流式返回，不进 public/） |
| B 补充审核清单 | ⬜ 未实施 | 会动 `riskLevel`/`impactKey`/行业分流，需单独评估 |
| C AI 端口 API | ⬜ 未实施 | 需要 AI 配额门禁 |

**已新增的公开页面**（无需登录）：

- `/labour-guide` —— 实务库首页，按 9 篇分组列出 37 个主题
- `/labour-guide/[chapterId]` —— 主题详情：关键动作 / 流程图 / 常用表单 / 风险提示 / 法律依据
- `/api/labour-guide/chart/[id]` —— 自绘流程图（**只认 `charts-redrawn/`，绝不返回书页扫描图**）

**三道版权闸门**（从数据集到页面，每一层都独立拦得住）：

1. **数据集层**：`tools/verify-site-safe.mjs`（发布前跑，8 项含 6 条反证）
2. **代码层**：`src/lib/labour-guide.ts` 的 `assertPageText()` —— **运行时**断言每个要渲染的字符串都在展示层里，
   不在就**抛错让页面 500**，而不是悄悄把出版物原文发出去。
   ⚠ 这一层是必需的：上游守卫保护的是"数据集没被污染"，但从数据集到页面之间还有一层代码，
   将来有人在那里手写文案或误 import 内部层，上游守卫**测不到**。
3. **页面层**：`tools/verify-page-boundary.mjs`（13 项，含 4 条反证）—— 扫描页面源码，
   断言没有引用内部素材层、没有出版物标识、图表只走自绘目录。

**路径适配说明**：`content/labour-guide/ai/` 在 `src/` 外面，而 tsconfig 的 `@/*` 只映射到 `./src/*`，
所以 `@/content/labour-guide/ai` 解析不到。**没有改 tsconfig 的 paths**（会影响全仓库解析行为），
而是在 `src/lib/labour-guide-source.ts` 里用相对路径集中引入 —— 将来若挪目录，只改这一个文件。

---

## 0. 先理解定位

书里是一套**按知识点组织的实务体系**(9篇/37章/6节), 站点是一套**按审核流程组织的清单**(12章/79项)。
两者**不是一一对应**(见第五节映射表), 所以正确的接法是:

```
现有 79 项审核清单(不动)          ← 风险等级 / 量化口径 / 行业分流都在这里
        ↑ 引用
展示层 5-site-safe.json(新增, 只读) ← 页面能显示的文字全在这里(自有表述)
        ↑ 被 AI 端口消费
AI 端口(新增, 可选)               ← 答疑、测评解读、工具推荐、操作方案
        ↑ 检索
内部素材层 datasets/1..4(不公开)    ← 书内原文, 只供检索与溯源, 不得进页面
```

**三条不能违反的边界**：

1. **不要**用书里的 214 条答疑正文去替换站点的 79 项 —— 站点的 79 项带 `riskLevel` / `impactKey` / `industryScope`,
   那是量化引擎和行业分流的锚点; 书里没有这些字段, 换过去等于把已经算准的东西打回原形。
   （补充清单的做法见路径 B，用的是**展示层**的 `risks`，不是内部层的原文。）
2. **页面上的文字只能来自 `datasets/5-site-safe.json`**。`site-seed.ts` 已经强制这一点
   （`assertSeedsAreSiteSafe()` 会把不在展示层里的文字直接抛错）。
3. **不要把 `assets/charts/*.png` 发布出去** —— 那是书页扫描渲染, 有版权。
   对外只能用 `assets/charts-redrawn/*.svg`（自绘）。

---

## 1. 路径 A: 内容增强层(✅ 已实施)

把展示层接到**独立公开页**(2026-11-28)或现有模块详情页 / AI 报告里, 作为"依据与要点"的附加信息。

### 已实施的文件

```
src/lib/labour-guide-source.ts    ← 新增: content 层的路径适配(相对路径引入)
src/lib/labour-guide.ts           ← 新增: 服务端读展示层的薄封装 + 运行时护栏
src/app/(marketing)/labour-guide/page.tsx           ← 新增: 实务库首页
src/app/(marketing)/labour-guide/[chapterId]/page.tsx ← 新增: 主题详情
```

### 怎么用

```ts
// src/lib/labour-guide.ts
// ⚠ 用相对路径适配层, **不要**写 '@/content/labour-guide/ai'
//   (tsconfig 的 @/* 只映射到 ./src/*, content/ 在 src/ 外面, 解析不到)
import { getSiteSafeChapter } from './labour-guide-source';

export function chapterMaterial(chapterId: string) {
  const cc = getSiteSafeChapter(chapterId);   // 章节摘要/要点/范本/图/风险 一次拿全
  if (!cc) return null;
  return {
    summary: cc.chapter.summary,
    keyActions: cc.chapter.keyActions,
    legalBasis: cc.chapter.legalBasis,
    charts: cc.charts.map((c) => ({ id: c.id, title: c.title, svg: c.svg, note: c.sourceNote })),
    tools: cc.tools.map((t) => ({ id: t.id, name: t.name, fields: t.fields, redFlags: t.redFlags })),
    risks: cc.risks.map((r) => ({ id: r.id, topic: r.topic, issue: r.issue, action: r.action })),
  };
}
```

⚠ `ai/datasets.ts` 用了 `node:fs`, **只能放服务端**(Server Component / Route Handler)。
客户端要数据就走 API 路由, 别把 JSON import 进 bundle。

⚠ 章节 id 不同源: 站点现有章节是 `1`~`12`, 书里是 `p1c1`~`p9c4`。
映射表在 `ai/site-mapping.ts`, 见第五节。

⚠ 如果你还需要**内部素材层**(比如给内部检索/AI 用), 用 `getChapterContext()`，
它返回的是书内原文 —— **只允许喂给模型, 不允许直接渲染到页面**。

---

## 2. 路径 B: 把 214 条风险做成"补充审核清单"

`ai/adapters/site-seed.ts` 已经把**展示层**的 `risks` 转成了站点的 `ChecklistItemSeed` 契约, 输出 214 条。

### 要改的文件

```
src/lib/data/labour-guide-items.ts   ← 新增: 由 seed 适配器生成的结果落在这里
src/lib/modules/registry.ts           ← 新增一个模块(或者并进 labour 的第二份清单)
prisma/seed.ts                        ← 如果要入库
```

### 关键点(都在 `site-seed.ts` 里实现了, 这里只说为什么)

1. **文字只能来自展示层。** 适配器读的是 `datasets/5-site-safe.json`, 不是 `datasets/3-qa.json`。
   因为 `title` / `keyPoints` 会**出现在用户页面上** —— 直接填书里的问句和答疑正文,
   等于把第三方出版物的原文公开出去。
   `assertSeedsAreSiteSafe()` 会把不在展示层里的文字直接抛错（守卫里已断言）。
2. **`impactKey` 绝不能留空。** 留空会走 `impact-engine` 的 `fallbackByRisk`(净利 × 0.5%/0.1%/0.02%),
   凭空算出金额 —— 项目踩过的坑。适配器默认挂 `industry_qualitative`(已注册的定性规则, 金额恒为 0,
   且 narrative 不会多出"风险系数 1 (HIGH)"这种误导描述)。
   `tools/verify-ai-ports.ts` 第 4 节**用站点真引擎**验了这条: 空值算出钱、定性规则算出 0。
3. **`riskLevel` 书里没有。** 只能由调用方显式给映射表; 没给时用 `MID` 并在 `provenance.riskLevelSource`
   标成 `default` —— 不假装是书里标的。
4. **法律名称不许偷偷换。** `legalBasis` 直接来自展示层, 不做归一化。
5. **`keyPoints` 是自有表述**, 由 `risk.issue` + `risk.action` 拼成（`keyPointsMode` 可切换）。

### 用法

```ts
import { toChecklistSeeds } from '@/content/labour-guide/ai';

const { seed, provenance } = toChecklistSeeds({
  riskLevelByChapter: { p8c4: 'HIGH' },   // 只有你确认过的章才覆盖
  keyPointsMode: 'issue+action',
})[0];
// seed 就是标准的 ChecklistItemSeed, provenance.sourceId 能回查数据集
```

---

## 3. 路径 C: AI 端口包成 API

四个端口在 `ai/ports.ts`, LLM 适配在 `ai/adapters/llm.ts`。接一个 API 路由只要三步。

### 要改的文件

```
src/app/api/labour-guide/answer/route.ts   ← 新增(示例)
src/lib/ai-quota.ts                          ← 复用现有的配额门禁, 不要另造
```

### 用法

```ts
import { runPort, QA_ANSWER_PORT } from '@/content/labour-guide/ai';

export async function POST(req: Request) {
  const { question } = await req.json();
  const r = await runPort(QA_ANSWER_PORT, { question, topK: 4 });
  if (!r.ok) return Response.json({ error: 'AI 输出未通过校验', problems: r.problems }, { status: 422 });
  return Response.json(r.output);
}
```

### 四个端口

| 端口 id | 吃哪件 | 干什么 | 产出契约 |
|---|---|---|---|
| `PORT_QA_ANSWER` | 3-问题及答疑 | 把 214 条答疑变成可回溯的单点答复 | `{ answer, sourceIds, citations, legalBasis, relatedToolIds, relatedChartIds, disclaimer }` |
| `PORT_SURVEY_EVAL` | 2-问卷调查 | 把 141 道题的作答变成风险画像与整改动作 | `{ findings[], summary, nextSteps, sourceIds, citations, disclaimer }` |
| `PORT_TOOL_PICK` | 1-图表工具 | 按场景挑该用的流程图/范本/表 | `{ picks[], guidance, sourceIds, citations, disclaimer }` |
| `PORT_SOLUTION_PLAN` | 4-解决方案 | 把某章操作指引变成可执行分步方案 | `{ steps[], legalBasis, toolIds, chartIds, tableIds, sourceIds, citations, disclaimer }` |

### 五条硬规矩(已写进每个端口的 `rules`, 会在 system prompt 里)

1. **只能依据给定材料**。材料没覆盖的明说"依据材料未覆盖", 不许推断。
2. **法条是 advisory**: 校验器**只提示**(`⚠ 法条待核`), **不改写**输出; 认不出的法律名不许换成别的法。
3. **不许编金额**: 校验器会扫 `¥/万元/亿元/元`, 命中就判红 —— 因为数据集里根本没有金额。
4. **不许出现出版物标识**: 输出里出现书名/"本书"/出版方, 判红。
5. **不许照抄原文**: 输出与依据原文的最长公共子串 ≥ 30 字(去标点后比), 判红。
   → 这条是**版权护栏**：模型最容易干的事就是把上下文里的原文整段搬进答案。

### 校验为什么能信

`tools/verify-ai-ports.ts` 里有**反证**：故意造坏输出(空 sourceIds / 越界 id / 编造金额 /
不存在的工具 id / 逐字照抄原文 / 只换标点的照抄 / 输出含书名),
断言 `validate()` **必须报红**; 同时造一个正例, 断言**不能报红**(否则就是恒红, 也没意义)。

---

## 4. 路径 D: 让自绘流程图对外可见

Next.js 只服务**仓库根目录**的 `public/`。本目录的图在 `content/labour-guide/assets/`, 默认不对外。

> ⚠⚠ **只发布 `assets/charts-redrawn/*.svg`**。
> `assets/charts/*.png` 是从书里渲染出来的扫描图, 是作者的原创图示作品, 不能对外。

### 两条路

**A. 复制到根 public/(一行命令)**

```powershell
node content/labour-guide/tools/publish-charts.mjs           # 真复制(自绘 SVG)
node content/labour-guide/tools/publish-charts.mjs --dry-run # 只看会复制什么
```

复制后 URL = `/charts/chart-01.svg`。

⚠ 代价: `public/` 里除了 `public/docs` 之外的内容**都会进交付包**, 这次会多约 **0.34MB**。
如果不希望它进包, 要把 `content/labour-guide/assets` 加进 `scripts/make-zip.cjs` 的排除名单 ——
⚠⚠ **打包端和 `scripts/pkg-fingerprint.cjs` 必须同步改**, 否则内容指纹永远对不上, 部署在第 4.5 步直接 err 停。

**B. 用 API 路由流式返回(不进包, 不加体积)**

```ts
// src/app/api/labour-guide/chart/[id]/route.ts
import fs from 'node:fs';
import path from 'node:path';

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  // ⚠ id 必须白名单校验: 绝不能把用户输入直接拼进路径
  if (!/^chart-\d{2}$/.test(params.id)) return new Response('bad id', { status: 400 });
  const file = path.join(process.cwd(), 'content/labour-guide/assets/charts-redrawn', `${params.id}.svg`);
  if (!fs.existsSync(file)) return new Response('not found', { status: 404 });
  return new Response(fs.readFileSync(file), { headers: { 'content-type': 'image/svg+xml' } });
}
```

---

## 5. 章节映射表(书 37 章 ⇄ 站点 12 章)

机器可读版: `ai/site-mapping.ts`(`CHAPTER_MAPPING` / `bookChaptersForSite()` / `siteForBookChapter()` / `GAPS`)。

| 站点章 | 现有项数 | 书里对应的章 | 缺口 |
|---|---|---|---|
| 1 招聘与入职环节 | 7 | p1c1 招聘广告、p1c2 招聘主体、p1c3 背景调查、p1c4 体检与录用通知、p1c6 入职资料 | — |
| 2 劳动合同的订立 | 8 | p2c1 劳动合同订立、p1c5 试用期、p5c2 竞业限制、p5c3 专项培训与服务期 | — |
| 3 规章制度与民主管理 | 5 | p7c1 规章制度生效要件、p7c2 规章制度的制定 | — |
| 4 工作时间与休息休假 | 7 | p4c1 工时考勤 … p4c6 女职工三期及其他假期(6 章) | — |
| 5 工资与薪酬支付 | 7 | p3c1 薪酬架构、p3c2 薪酬计算、p3c3 薪酬发放 | — |
| 6 社会保险与福利 | 5 | p6c0 社会保险(书里整篇即一章) | — |
| 7 劳动安全卫生与特殊保护 | 7 | **无对应章节** | ⚠ 继续用现有 79 项, 别硬套 |
| 8 劳动合同的履行与变更 | 5 | p2c2 劳动合同变更、p2c3 劳动合同的续订、续延 | — |
| 9 劳动合同的解除与终止 | 10 | p8c1 … p8c9(9 章, 流程图最密) | — |
| 10 劳务派遣、非全日制与灵活用工 | 6 | p9c1 退休返聘用工、p9c2 在校实习生用工、p9c3 非全日制用工、p9c4 劳务外包与劳务派遣 | — |
| 11 监督检查与争议应对 | 6 | **无对应章节** | ⚠ 建议挂自有的案例库, 不当章节 |
| 12 个人信息保护与新型用工风险 | 6 | p5c1 商业秘密保护、p1c3 背景调查、p5c2 竞业限制 | — |

合计: 站点 12 章 79 项 → 书里 **34 章**有内容对应, **2 章**(7、11)是缺口。

---

## 6. 部署注意

| 事项 | 说明 |
|---|---|
| **文件名必须 ASCII** | `scripts/make-zip.cjs` 打完包会硬守卫"条目名必须全是 ASCII"(bsdtar 在 Windows 上按 GBK 写中文名且不设 UTF-8 标志位, Linux 上 unzip 后乱码 → 内容指纹对不上 → 部署直接失败)。图名一律 `chart-01.png` / `chart-01.svg`; 中文标题在 JSON 里。 |
| **包体积** | 本目录约 **14.8MB**。其中**书页扫描图 9.8MB 已排除出交付包** —— 见下一行。 |
| **扫描图已排除(已执行)** | `content/labour-guide/assets/charts/`(33 张书页渲染 PNG, 9.8MB)是出版物的原创图示作品, 本站无授权 → **既不对外服务, 也不进交付包**。已在 `scripts/make-zip.cjs` 的 `EXCLUDE_REL_DIRS` 与 `scripts/pkg-fingerprint.cjs` 的 `SKIP_REL_DIRS` **两处同步**加了 `'content/labour-guide/assets/charts'`(2026-11-28 已改并实测)。<br>⚠ **必须用相对路径, 不能用裸目录名 assets** —— 仓库根 `assets/fonts/` 是自带字体(导出 PDF 的中文全靠它), 按目录名排除会把字体踢出包, `tests/deploy/pkg-guard.test.sh` 会判红。<br>✅ `assets/charts-redrawn/`(自绘 SVG, 站点真正在用的)**不排除**。<br>实测: zip 内扫描图 0 个 / 自绘 34 / 字体 4; 部署端用包内那份 `pkg-fingerprint.cjs` 重算指纹与 `BUILD_INFO.txt` **逐字节一致**(438 文件)。 |
| **新增公开页面** | 如果你按路径 D 开了 `/api/labour-guide/...` 路由, 要在 `deploy/verify-routes.sh` 登记一行(项目硬约束第 29 条)。 |
| **提交前门禁** | `npx tsc --noEmit` 必须过。本目录的 `.ts` 会被 tsconfig 的 `include: ["**/*.ts"]` 纳入, 已验通过。 |
| **页面文字边界** | 渲染页面的数据只能来自 `datasets/5-site-safe.json`。内部素材层(`datasets/1..4`)不进页面。 |

---

## 7. 建议加进门禁(可选)

本目录自带 6 个守卫。想让它们每次提交都跑, 在 `tests/run-all.sh` 里加一行即可
(`tests/` 本身不进交付包):

```bash
node content/labour-guide/tools/verify.mjs
node content/labour-guide/tools/check-charts.mjs
node content/labour-guide/tools/check-tools.mjs
node content/labour-guide/tools/verify-datasets.mjs
node content/labour-guide/tools/verify-site-safe.mjs   # ★发布前必跑
node content/labour-guide/tools/run-ai-guard.mjs
```

`verify-assessment.mjs` 需要原书 PDF 路径, 适合放在本机校验流程里, 不进 CI。

---

## 8. 一句话总结

**先做路径 A**(内容增强层, 零风险, 且文字全部来自展示层), 确认用户要"这套内容"之后再上路径 C(AI 端口);
路径 B 会动审核清单, 涉及 `riskLevel`/`impactKey`/行业分流, 要单独评估;
路径 D 只是要不要让**自绘图**能被浏览器看到 —— 但注意别发原图。
