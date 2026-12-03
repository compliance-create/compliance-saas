# 接入说明: 把四大件接到劳动合规网站

> 目标读者: 改 `compliance-saas` 的开发。
> **2026-11-28 已实施路径 A + 路径 D**(新增公开页 `/labour-guide`)、
> **同日补做路径 C**(问答 API `/api/labour-guide/answer`)。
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
| **C AI 问答 API** | ✅ 已实施 | `src/app/api/labour-guide/answer/route.ts` + `ai/ports-site-answer.ts`（**基于展示层**） |
| B 补充审核清单 | ⬜ 未实施 | 会动 `riskLevel`/`impactKey`/行业分流，需单独评估 |

**已新增的公开页面**（无需登录）：

- `/labour-guide` —— 实务库首页，按 9 篇分组列出 37 个主题
- `/labour-guide/[chapterId]` —— 主题详情：关键动作 / 流程图 / 常用表单 / 风险提示 / 法律依据
- `/api/labour-guide/chart/[id]` —— 自绘流程图（**只认 `charts-redrawn/`，绝不返回书页扫描图**）

**已新增的 AI 接口**（需登录 + 有效订阅）：

- `POST /api/labour-guide/answer` —— 劳动用工问答，**基于展示层**，带法条引用（`【法律名-第x条】`）
  与可回查的来源 id；门禁顺序 = 鉴权 → 限流 → 付费墙 → **参数校验** → 日配额 → 出口断言 → 调模型 → 输出校验。
  ⚠ 参数校验排在扣配额**之前**：参数不合法**不扣配额**（那种请求一次模型都不会调）。
  ⚠ 前端入口在 `/labour-guide` 与 `/labour-guide/[chapterId]` 的「问一句」区块。

**四道版权闸门**（从数据集到页面/提示词，每一层都独立拦得住）：

1. **数据集层**：`tools/verify-site-safe.mjs`（发布前跑，8 项含 6 条反证）
2. **代码层**：`src/lib/labour-guide.ts` 的 `assertPageText()` —— **运行时**断言每个要渲染的字符串都在展示层里，
   不在就**抛错让页面 500**，而不是悄悄把出版物原文发出去。
   ⚠ 这一层是必需的：上游守卫保护的是"数据集没被污染"，但从数据集到页面之间还有一层代码，
   将来有人在那里手写文案或误 import 内部层，上游守卫**测不到**。
3. **页面层**：`tools/verify-page-boundary.mjs`（13 项，含 4 条反证）—— 扫描页面源码，
   断言没有引用内部素材层、没有出版物标识、图表只走自绘目录。
4. **AI 出站层**：`ai/outbound-guard.ts` + `tools/verify-ai-outbound.mjs`（105 项，含 28 条反证）——
   断言**即将发给第三方模型服务商的提示词**里没有书内原文。
   ⚠ 这一层管的是**出站**方向，页面层的守卫管不到：提示词一旦发出去就收不回来了。
   ⚠ 基准语料不可用时 **fail closed**（阻断 + 503），不许"告警后放行"。
   详见第 3 节。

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

⚠ 章节 id 不同源: 站点章节是 `1`~`27`(12 通用 + 15 行业), 书里是 `p1c1`~`p9c4`。
映射见第五节 —— **唯一真相**是 `src/lib/data/unified-crosswalk.json` 的项级映射,
`ai/site-mapping.ts` 只是从它派生的薄壳。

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
2. **`impactKey` 绝不能留空。** 留空不会算钱（2026-12-03 起 `impact-engine` 的兜底公式
   `fallbackByRisk` 已整体删除，金额恒为 0），但文案只会印「未配置量化公式, 不计入金额估算」——
   读起来像**漏配公式**，而不是「这项本来就是识别项」。适配器默认挂 `industry_qualitative`
   （已注册的定性规则，金额恒为 0，且 narrative 不会多出"风险系数 1 (HIGH)"这种误导描述）。
   `tools/verify-ai-ports.ts` 第 4 节**用站点真引擎**验了这条：留空算出 0、定性规则算出 0，
   同时用一条定量规则算出正数，证明引擎没坏（否则"恒为 0"会变成另一种恒绿）。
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

## 3. 路径 C: AI 问答 API (✅ 已实施)

### ⚠⚠⚠ 先说最要紧的一条: **对外接口不能用 `PORT_QA_ANSWER`**

`PORT_QA_ANSWER.buildContext()` 喂给模型的是**书内答疑原文**(`datasets/3-qa.json` 的 `item.answer`)。
本站**没有该书的展示授权**, 而提示词会**原样发给第三方模型服务商** ——
把出版物原文发出去 = 复制受保护作品, 与"页面公开可见"的口径直接冲突。

所以对外问答**单独建了一个端口**:

| 端口 | 上下文来自 | 用途 |
|---|---|---|
| `PORT_QA_ANSWER` | 内部素材层(书内原文) | **仅内部**检索与溯源, **不对外** |
| `PORT_SITE_ANSWER` | **展示层** `5-site-safe.json`(自有表述) | **对外**站点问答 API |

`PORT_SITE_ANSWER` 除了"不喂原文", 还做了三件事:

- **检索策略**: 章级召回(summary/keyActions 定位章)+ 条级排序(risk 的 topic/issue/action 排条目),
  因为自有表述的措辞与用户提问天然对不上, 纯条目打分会打不中。
- **法条只给"法名 + 条号 + 自有表述要点"**, **不给法条正文**; 输出里的法条引用用 `【法律名-第x条】`,
  站点渲染成可点击的 chip。
- **输出校验**: `sourceIds` 必须在本次依据里、`legalBasis` 必须在法条池里(不许凭空引法条)、
  不许出现书名/"本书"、不许编金额、不许整段照抄依据。

### 已实施的文件

```
src/app/api/labour-guide/answer/route.ts   ← 问答 API(鉴权/限流/付费墙/参数校验/配额/出口断言)
src/components/marketing/AskLabourGuide.tsx ← 前端「问一句」入口(公开页 + 章节页)
content/labour-guide/ai/ports-site-answer.ts ← 展示层问答端口(失效法条不进 legalBasis 池)
content/labour-guide/ai/outbound-guard.ts   ← 出口断言 + assertOutboundGate(fail closed)
content/labour-guide/ai/adapters/llm.ts     ← runPort 增加 beforeSend 前置守门钩子
content/labour-guide/tools/verify-ai-outbound.mjs ← 出口守卫(105 项 + 28 条反证)
```

### 门禁顺序

```
① 鉴权     requireUser              -> 401
② 限流     guardWrite(AI_AI_WRITE_RULE) -> 429
③ 付费墙   checkPaidAccess('labour')-> 403
④ 参数校验 zod                      -> 400  ← **先校验再扣配额**
⑤ 日配额   consumeAiQuota(user.id,1) -> 429  ← 超配额**不调模型**
⑥ 装配 → **出口断言(fail closed)** → 调模型 → 输出校验 -> 422
```

⚠ 配额**在调模型之前**扣: 超配额时直接 429, 不浪费一次 LLM 调用。
⚠⚠ **参数校验排在扣配额之前**(2026-11-28 修正): 原来 zod 在配额之后,
于是"请求体写错"这种**一次模型都不会调**的请求也先把用户配额扣掉了 —— 纯白扣。
顺序原则: **先判断这个请求值不值得花配额, 再扣**。

### 出口断言: 为什么必须在"调模型之前", 而且必须 fail closed

```ts
await runPort(PORT_SITE_ANSWER, input, {
  beforeSend: (ctx) => {
    assertOutboundGate(ctx);   // 命中书内原文 -> 抛错; 基准不可用 -> 同样抛错
  },
});
```

⚠⚠ **提示词一旦发出去就收不回来**。所以断言必须挂在 `runPort` 的 `beforeSend` 钩子上 ——
那是 `buildContext()` 之后、`chatFn()` 之前的唯一位置。
写在 `runPort` **返回之后**是假守门: 那时模型已经被调用过了, 原文已经出境。

⚠⚠ **fail closed(2026-11-28 修正)**: 基准语料不可用时**不许放行**。
以前是 `console.warn` 一下照常发出去 —— 那等于让出口断言在**最需要它的时候静默失效**
("看着在守, 其实没守"), 而版权口径下最不能接受的就是这种失效。
现在走 `assertOutboundGate()`: 基准不可用 → 抛错 → 提示词发不出去 → 模型一次都不被调用 → 路由返回 **503**。
两条错误标记分开, 便于分别归类:
`[labour-guide-unverified]` = 基准不可用(可用性问题, 503, 可重试) /
`[labour-guide]` = 命中书内原文(严重违规, 500, 必须显形)。

`assertPromptIsSiteSafe()` 拿**内部素材层**当比对基准(只比对, 不进提示词),
判定口径 = "与书内原文连续重合 ≥ 30 字"(去标点后比, 换标点也算)。
实现上用**滑窗哈希**做 O(1) 命中判定: "存在长度 30 的公共子串" 与 "最长公共子串 ≥ 30" 完全等价,
所以把提示词的每个 30 字窗口丢进语料的窗口哈希集合即可, 不用对上千段语料各跑一遍 DP。

⚠ 审计者(`outbound-guard.ts`)与装配者(`ports-site-answer.ts`)**分开**:
端口必须保持"一次都不碰内部素材层", 这样"端口只吃展示层"才能成为一条**可静态断言**的硬边界;
审计者合法地读内部层, 但只当基准, 且守卫里有一条反证专门盯它不许写 `ctx`。

### 失效法条: 不得作为依据引用(2026-11-28)

展示层 `SiteSafeLaw` 多了一个字段 `invalidArticles`(已标注失效的条号)。
端口在装配时把失效条文**从 `legalBasisPool` 里剔出去**, 单独放进 `invalidLegalBasis`,
并在 prompt 里明确标成"只能作为背景说明提及, 不得列入 legalBasis"。

`validate()` 侧:
- `legalBasis` 里出现失效 chip → **判红**(与"凭空引法条"分开报错);
- 正文里同一句话出现"法名 + 该条号"且**没有**说明它已失效 → 也判红;
- 说明"已失效"是**正确用法**, 放行(负对照)。

⚠ 判定取向是**宁可漏判, 不可误判**: 误判会让整个接口 422, 用户看到的是"服务坏了"。

### 生产实测暴露的三处问题(2026-11-28 二次修正)

第一次上线后用**真实登录态**跑了一次问答, 暴露了三处**只在真实模型输出上才会出现**的问题
(此前只验到"未登录 401" —— 那属于**假上线**: 拦截层好了, 主链路一次都没跑过):

| 现象 | 根因 | 处置 |
|---|---|---|
| 答案"试用期最长不得超过 6 个月" —— 漏了分档, 会让人以为短合同也能约 6 个月 | 展示层材料里**根本没有法定分档**(连"6个月"都没有); 端口规则写着"不许编造时间", 但 validate **只查金额** | ① 展示层补上法定分档与"三分之一"规则; ② validate 增加**期限/比例类数字白名单** |
| 模型把分档逐条列全后, 答案被判 **422** | 展示层的"照抄检测"禁止复述 ≥30 字, 与"必须逐档列出"**直接冲突** | 展示层端口**不做照抄阻断**(复述自有表述不构成侵权); 内部层端口那条**保留**(它喂的是书内原文) |
| "加班费怎么算""社保基数怎么报"直接 **422** | `legalBasis` **越界即判红**: 模型引用了真实存在、但不在本次材料里的法条(如《劳动法》) | 越界**不阻断**, 改为标记 `legalBasisUnverified`, 前端降级展示 |

⚠⚠ 通用教训: **validate 判红 = 整条回答 422 = 功能不可用**。
所以"发现可疑输出"之前必须先掂量代价 —— "422"与"多一条待用户核对的法条引用"根本不成比例。
这次三个问题里, **两个是守卫自己造成的**(照抄阻断、越界判红), 一个是材料缺口。

### 档位区间: 模型会改写区间, 也会按字面挑档(2026-11-28 三次修正)

第二次上线后, 真实登录态又问了几轮, 暴露三处**全都在"档位区间"上**的问题:

| 现象 | 根因 | 处置 |
|---|---|---|
| 答案把"三个月以上不满一年"压成"**一至三年**" —— 3 年合同(法定 6 个月)被划进 2 个月档 | ⚠ **提示词里的示例本身就是压缩写法**: 规则写「形如「…不满一年最多一个月; 一至三年最多两个月…」」, 模型**忠实照抄了错示范** | ① 规则示例改用材料原话; ② 新增"不许简写区间"硬要求; ③ 守卫断言**规则里的每一个区间说法都必须在展示层材料里有出处** |
| 问"**一年期合同**试用期最长多久"答"最长一个月"(正确是两个月) | 模型**按字面挑档**: 抓到"不满一年"那一档, 而不是"一年以上不满三年" | 新增硬要求: 问题里出现具体期限时, 答案必须**先说明落在哪一档**再给上限 |
| 问"**五年合同**试用期最长多久" → **422** | 数字白名单把答案里**回显用户问句**的"五年"当成了"从先验知识里编的" | 白名单改为**只核对"作为法律上限说出来"的数字**; 回显用户自己说的期限不再判红 |

⚠ 第三个是最典型的"**守卫自己造成的功能不可用**": 用户问合同期限是很常见的动作,
而旧白名单让这类问题**整条 422**。判红之前必须先问一句: 这个动作是不是用户的高频路径?

### 档位区间校验(端口层)

数字白名单管不了区间被改写 —— "一至三年"里的 1/2/6 个月**都在材料里**, 数字检查全绿,
但**适用范围**已经被模型改写了。所以需要一份"材料自己的档位表"当基准:

- `buildContext` 从**模型实际看到的材料**(依据材料 + 依据法条)里抽出档位表, 存进 `ctx.tierTable`:
  每档 = `{区间, 上限}`(区间统一折算成"月", 保留开闭 —— "三个月以上不满一年"是 `[3,12)`);
- 端口新增三个纯函数: `extractTierFacts` / `extractTierStatements` / `extractLimitClaims`;
- `validate` 增加三条判红:
  - **区间矛盾**: 答案某档的适用区间与材料某档**重叠但上限不同** → 判红(压缩区间会被这一步抓住);
  - **档位错配**: 问题里点了具体合同期限, 而答案给出的上限不是材料里那一档的上限 → 判红;
  - **只回一个最大值**: 档位类问题却只给了一个档的上限 → 判红。

⚠ 取向仍然是**宁可漏判, 不可误判**: 这三条都**不判"漏档"** ——
漏一个档只是答得不全, 判红会让正确答案也变 422; 只判**矛盾**。
守卫里放了 **10 条正例**(真实模型答对的形态, 必须一条都不判红)+ **6 条反例**(必须判红),
外加"去掉档位表后判红消失"(证明判红确实由档位表驱动)与"回显用户期限不判红"两条反证。

### 档位提示: 端口替模型把"问题里的期限"解析成对应档位

实测(2026-11-28): 问"**一年期合同**试用期最长多久", 模型答"最长一个月" ——
它把"一年"当成了"不满一年"(正确是"一年以上、不满三年"那一档, 两个月)。
**重试也说服不了它**: 把校验问题回喂给它, 它还是按字面挑档。

根因: 让**模型**做区间判断, 它就会按字面挑档 —— "一年"两个字出现在"不满一年"旁边。

于是改由**端口**来算: `buildContext` 从材料里抽出档位表后, 用
`extractQuestionDurations` + `pointInInterval` 确定性地算出"问题里的期限落在哪一档",
写进提示词的【档位提示】段:

```
【档位提示】
问题里提到的合同期限 12 个月, 在依据材料里对应「一年以上、不满三年」这一档,
该档的试用期上限是 2月(不是别的档的数字)。
```

⚠ 这一行**完全由材料推导**, 不引入材料以外的内容 —— 版权口径不受影响。
⚠ 只有问题里**点了具体期限**才给提示; 没点就给, 反而会误导模型(守卫有断言)。
⚠ 不落在任何档里的期限(如"一个月的合同")也不给提示 —— 证明提示确实由档位表驱动。

### 自修复重试: 把"可修复的输出"变成正确答案, 而不是 422

`validate` 判红 = 整条回答 422 = 用户什么也拿不到。
所以在**判红之前**先问一句: 这个输出是**不可用**, 还是**可修复**?

实测(2026-11-28): 模型对"试用期最多能约定多久"只答"六个月"(漏掉分档),
档位校验正确地判了红 —— 但用户看到的是"回答未通过校验", 而不是答案。
**两者都不对**: 正确答案既不是那句错的, 也不是一句报错。

于是给 `runPort` 加了 `repair` 回调:
- 校验不通过时, 把**问题原文**回喂给模型(`repairHint` 装配进 prompt), 让它**重答一次**;
- 最多重试 **1 次**(内部 `_repaired` 标记, 不会递归失控);
- 重试**不额外扣用户配额** —— 那次失败是我们的责任, 不是用户的;
- ⚠ 重试**仍然经过 `beforeSend`** —— 出口断言每次都跑, **修复不会绕过守门**;
- 重试也跑一遍完整校验 —— 还是不合格就照常 422(不放水)。

守卫(`verify-ai-outbound.mjs` 第 10 节)用**假模型**断言四件事:
坏答案后重答成功 / 模型被调两次 / 第二次请求带上了上一条的问题 /
**守门钩子两次都跑**(修复不绕过守门); 外加两条反证:
一直不合格时**只重试一次**(不无限循环)、不给 `repair` 回调时**不会偷偷重试**。

### 期限/比例类数字白名单

端口规则写着"不许编造金额、比例、时间", 但原来**只查金额**。
模型于是可以从先验知识里补出材料里没有的期限数字(实测: "试用期最长 6 个月")。

现在 `validate` 额外校验**期限/比例类数字**:
- 白名单取**命中章的全部材料**(该章所有风险条目 + 该章法条要点);
- ⚠ **不能**把**用户问句**里的数字算进去 —— 否则用户问"最长 6 个月吗", 模型答"6个月"就放行了;
- ⚠⚠ **三次修正后**: 白名单只核对**作为法律上限说出来**的数字(最多/最长/不超过…),
  **不再核对答案里所有的期限数字** —— 否则用户问"五年合同试用期最长多久",
  模型回显"五年"就被判红 → **422, 功能不可用**(实测踩到);
- 归一化后比对: 材料的"六个月"与答案的"6个月"认成同一个数; 中文分数按"分母分之分子"处理(三分之一 = 1/3);
- 序数不算数量("第一年"里的"一"跳过)。

### 前端入口: 「问一句」(2026-11-28)

⚠⚠ **API 上线 ≠ 功能上线**。问答接口上线时全站**零调用方** ——
没有页面调它, 用户摸不到, 埋点(`labour_guide_answer`)永远不触发,
连那道出口断言在生产上一次都没真跑过。

现在补上:
- `src/components/marketing/AskLabourGuide.tsx` —— 客户端组件, 打 `POST /api/labour-guide/answer`;
- 公开页 `/labour-guide` 与章节页 `/labour-guide/[chapterId]` 各挂一个(章节页带上 `chapterId`, 回答更聚焦)。

按 HTTP 状态码分流: 401 → "登录后即可提问"+去登录; 402/403 → 需要订阅+看套餐;
429 → 今日次数用完/太频繁; 400 → 问得太短太长; 422 → 输出未通过校验; 5xx → 通用文案(不抖技术细节)。

⚠ 组件**刻意**只依赖 `react` 与 `next/link`: 不 import `@/lib/*`(不把服务端口径带进客户端包),
不 import 埋点组件, 全程不往 console 写东西。

⚠ 防"假上线": `tools/verify-ai-outbound.mjs` 有一条静态断言, 检查
组件真的调了 `/api/labour-guide/answer`、用 `JSON.stringify` 构造请求体(不是 form 编码)、
且**两个页面都真的渲染了 `<AskLabourGuide />`** —— 组件写好但没挂上去, 一样会被检出。

### 五个端口

| 端口 id | 吃哪件 | 干什么 | 对外? |
|---|---|---|---|
| `PORT_SITE_ANSWER` | 展示层 `5-site-safe` | 站点问答, 带法条引用 | ✅ **对外** |
| `PORT_QA_ANSWER` | 3-问题及答疑 | 把 214 条答疑变成可回溯的单点答复 | ❌ 仅内部 |
| `PORT_SURVEY_EVAL` | 2-问卷调查 | 把 141 道题的作答变成风险画像与整改动作 | ❌ 仅内部 |
| `PORT_TOOL_PICK` | 1-图表工具 | 按场景挑该用的流程图/范本/表 | ❌ 仅内部 |
| `PORT_SOLUTION_PLAN` | 4-解决方案 | 把某章操作指引变成可执行分步方案 | ❌ 仅内部 |

### 五条硬规矩(已写进每个端口的 `rules`, 会在 system prompt 里)

1. **只能依据给定材料**。材料没覆盖的明说"依据材料未覆盖", 不许推断。
2. **法条是 advisory**: 校验器**只提示**(`⚠ 法条待核`), **不改写**输出; 认不出的法律名不许换成别的法。
3. **不许编金额**: 校验器会扫 `¥/万元/亿元/元`, 命中就判红 —— 因为数据集里根本没有金额。
4. **不许出现出版物标识**: 输出里出现书名/"本书"/出版方, 判红。
5. **不许照抄原文**: 输出与依据原文的最长公共子串 ≥ 30 字(去标点后比), 判红。
   → 这条是**版权护栏**：模型最容易干的事就是把上下文里的原文整段搬进答案。

### 校验为什么能信

- `tools/verify-ai-ports.ts`(62 项): 故意造坏输出(空 sourceIds / 越界 id / 编造金额 /
  不存在的工具 id / 逐字照抄原文 / 只换标点的照抄 / 输出含书名),
  断言 `validate()` **必须报红**; 同时造一个正例, 断言**不能报红**(否则就是恒红, 也没意义)。
- `tools/verify-ai-outbound.mjs`(105 项, 含 28 条反证): 静态断言(端口不碰内部层 / 审计者只读 ctx /
  守门钩子在调模型之前 / 路由把断言挂在 beforeSend / 配额在调模型之前)、
  运行时断言(书内原文必被拦 / 展示层自有文字不误伤 / **214 条风险全量扫描无一触发**)、
  以及**两条关键反证**:
  - 守门钩子抛错时, 假模型**一次都没被调用**(证明断言真的拦在发出去之前);
  - 不挂守门钩子时, 假模型**会被调用**(对照组, 证明上一条不是恒绿)。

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

## 5. 章节映射表(书 37 章 ⇄ 站点 27 章 / 133 项)

> ⚠⚠ **2026-12-01 起本节换口径了。**
> 原来这里是一张**手工维护**的对照表(站点 12 章 / 79 项, 含 2 个"书里没有对应章节"的缺口)。
> 清单后来长出了 15 个行业专属章(现在是 27 章 / 133 项), 那张手写表的口径和数据
> 都跟实际对不上 —— **两份真相并存**, 下一个人照着它改就会改错。
>
> 现在:
> - **唯一真相** = `src/lib/data/unified-crosswalk.json` 的 `items`
>   (哪条审核项由哪几章实务库供证 + 人工判断理由, 写在每一项的 `note` 里);
> - **章级视图** = 运行时从 `items` 派生(`src/lib/data/unified-taxonomy.ts`),
>   所以章级归属和项级对应不可能互相矛盾;
> - `ai/site-mapping.ts` 保留旧导出名(`CHAPTER_MAPPING` / `bookChaptersForSite()` /
>   `siteForBookChapter()` / `GAPS`), 但值**全部从统一层派生**, 不再手工维护;
> - 守卫 = `tests/unit/unified-layer.test.cjs`(章级汇总必须能从项级重算出来)。

下表是**通用 12 章**的汇总(数据由 `unified-crosswalk.json` 生成, 完整列表看那个文件):

| 站点章 | 审核项数 | 有供证 | 覆盖度 | 主要对应的实务库章 |
|---|---|---|---|---|
| 1 招聘与入职环节 | 7 | 7 | full | p1c1 招聘广告、p1c2 招聘主体、p1c3 背景调查、p1c4 体检与录用通知 等 8 章 |
| 2 劳动合同的订立 | 8 | 8 | full | p1c5 试用期、p2c1 劳动合同订立、p2c2 劳动合同变更、p2c3 劳动合同的续订、续延 等 6 章 |
| 3 规章制度与民主管理 | 5 | 5 | full | p1c2 招聘主体、p7c1 规章制度生效要件、p7c2 规章制度的制定、p8c6 企业单方解除的手续 |
| 4 工作时间与休息休假 | 7 | 6 | partial | p4c1 工时考勤、p4c2 加班管理、p4c3 年休假管理、p4c4 病假管理 等 5 章 |
| 5 工资与薪酬支付 | 7 | 6 | partial | p3c1 薪酬架构、p3c2 薪酬计算、p3c3 薪酬发放、p4c4 病假管理 等 5 章 |
| 6 社会保险与福利 | 5 | 4 | partial | p3c1 薪酬架构、p6c0 社会保险、p8c9 离职交接、p9c1 退休返聘用工 |
| 7 劳动安全卫生与特殊保护 | 7 | 1 | partial | p4c6 女职工三期及其他假期 |
| 8 劳动合同的履行与变更 | 5 | 5 | full | p2c2 劳动合同变更、p3c2 薪酬计算、p4c1 工时考勤、p7c2 规章制度的制定 等 6 章 |
| 9 劳动合同的解除与终止 | 10 | 9 | partial | p2c3 劳动合同的续订、续延、p3c1 薪酬架构、p4c5 医疗期管理、p4c6 女职工三期及其他假期 等 14 章 |
| 10 劳务派遣、非全日制与灵活用工 | 6 | 6 | full | p6c0 社会保险、p9c3 非全日制用工、p9c4 劳务外包与劳务派遣 |
| 11 监督检查与争议应对 | 6 | 3 | partial | p2c1 劳动合同订立、p3c3 薪酬发放、p8c3 员工被动辞职 |
| 12 个人信息保护与新型用工风险 | 6 | 5 | partial | p1c1 招聘广告、p1c2 招聘主体、p1c3 背景调查、p4c1 工时考勤 等 10 章 |

合计: 通用 12 章 **79 项**(65 项有供证)+ 行业 15 章 **54 项**(47 项有供证)
= **27 章 133 项**,其中 **112 项**有实务库供证、**21 项**确实没有对应章节
(第 7 章安全卫生 6 项、第 11 章争议应对 3 项等 —— 这是**真实空白**, 如实登记,
不要为了"看起来完整"硬套)。

⚠ 口径变化: 现在**没有整章缺口**(12 个通用章都有供证), 真实空白是**项级**的 ——
  用 `listItemsWithoutBookCoverage()`(统一层)看, 别拿旧的 `GAPS` 当依据。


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
