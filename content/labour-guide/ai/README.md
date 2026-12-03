# AI 端口: 四大件怎么和模型接

> 端口 = **能力层**。数据集是知识层, 端口是"吃什么 / 吐什么 / 凭什么 / 怎么验"的声明。
> 详细接入方式见 `../docs/INTEGRATION.md`, 这里只讲端口本身。
>
> ⚠⚠ **模型也会照抄**。本站没有这本书的展示授权, 页面又是公开的 ——
> 所以每个端口的 `validate()` 都多跑两条**版权护栏**: 输出不得出现出版物标识, 也不得整段搬运依据原文。
> 详见第 4 节。

---

## 1. 一个端口长什么样

```ts
export type PortDefinition<I, O> = {
  id: string;                    // PORT_QA_ANSWER
  title: string;                 // 问题及答疑
  purpose: string;               // 它解决什么问题
  dataset: DatasetId;            // 它吃四大件里的哪一件
  buildContext: (input: I) => PortPromptContext;   // 装配 prompt(纯函数)
  rules: string[];               // 进 system prompt 的硬规矩
  validate: (output: O, ctx: PortPromptContext) => string[];  // 校验(纯函数)
};
```

`buildContext` 产出的 `PortPromptContext` 里除了 system/user, 还带三样关键东西:

- `sources` —— 这次用到的**依据条目**, 供审计与引用;
- `allowedSourceIds` —— **id 白名单**。模型给的 sourceId 必须在这个集合里, 否则判红;
- `sourceTexts` —— id → 原文文本。**不进 prompt**, 只用来在 `validate` 里比对"模型是不是照抄了"。

---

## 2. 为什么 validate 要独立于 buildContext

因为「**纯逻辑 ≠ 有人调用**」。

`buildContext` 和 `validate` 都是纯函数, 谁都能写出来就算数 —— 但只有 `runPort()` 真正把两者串起来:

```ts
const r = await runPort(QA_ANSWER_PORT, { question });
if (!r.ok) return Response.json({ problems: r.problems }, { status: 422 });
```

所以守卫必须验的是**跑起来的那条链路**, 而不是"函数存在":

```
tools/verify-ai-ports.ts
  ├── 装配: 每个端口 buildContext 能产出 sources / allowedSourceIds
  ├── 反证: 造坏输出 -> validate 必须报红
  │     · 空 sourceIds
  │     · 越界 sourceId (qa-p9c9-99)
  │     · 编造金额 ("建议赔偿 10万元")
  │     · 不存在的工具 id
  │     · 空的 steps
  │     · ★ 逐字照抄依据原文
  │     · ★ 只换标点的照抄(半角逗号 -> 全角)
  │     · ★ 输出里出现书名/"本书"
  ├── 正证: 造一个好输出 -> validate **不能**报红 (否则是恒红, 也没意义)
  │     · ★ 自有表述不该被照抄检测误伤
  ├── 展示层边界: 214 条审核项的文字必须全部来自 5-site-safe.json
  └── 站点适配: impactKey 默认值(用站点真 impact-engine 验)
```

跑法:

```powershell
node content/labour-guide/tools/run-ai-guard.mjs
```

> ⚠ 本机 `tsx` 的 esbuild 二进制平台不匹配, 跑不起来; 这个守卫走的是
> 「tsc 单独编译到临时目录 + 裸 node 跑」的路子(项目 AGENTS.md 第 13 条)。

---

## 3. 五个端口

### PORT_SITE_ANSWER · 站点问答(★唯一对外)

| | |
|---|---|
| 吃 | **展示层** `5-site-safe.json`(自有表述), **不碰内部素材层** |
| 检索 | `searchSiteSafeRisks()` —— 章级召回(summary/keyActions 定位章)+ 条级排序(risk 的 topic/issue/action) |
| 吐 | `{ answer, sourceIds, legalBasis[], chapterIds[], relatedToolIds[], relatedChartIds[], disclaimer }` |
| 法条 | 只给"法名 + 条号 + 自有表述要点", **不给法条正文**; 输出用 `【法律名-第x条】`, 站点渲染成 chip |
| 规矩 | 只依据材料; 不许凭空引法条; 不许编金额; 不许出现出版物名称; 每条结论带可回查的来源 id |

⚠⚠ **对外接口只能用这个端口**。`PORT_QA_ANSWER` 喂的是书内答疑原文,
提示词会原样发给第三方模型服务商 —— 那等于把受保护作品复制出境。
守卫里有一条静态断言专门盯着: `ports-site-answer.ts` **不许出现任何内部层读取入口**。

### PORT_QA_ANSWER · 问题及答疑(仅内部)

| | |
|---|---|
| 吃 | `3-qa.json` 的 214 条答疑 + 命中章节的法条 + 关联工具/流程图 |
| 检索 | `searchQa()` —— 字符二元组重叠度(不引依赖) |
| 吐 | `{ answer, sourceIds, citations, legalBasis, relatedToolIds, relatedChartIds, disclaimer }` |
| 规矩 | 只依据材料; 法条用【法名-第X条】; **认不出的法名不许换成别的法**; 不许编金额; 每条结论带来源标记; **不许出现出版物名称** |

### PORT_SURVEY_EVAL · 问卷调查

| | |
|---|---|
| 吃 | `2-surveys.json` 的 141 道题; 章节测评题另带【问题设计目的】+【法律分析】 |
| 吐 | `{ findings[], summary, nextSteps[], sourceIds[], citations[], disclaimer }` |
| 规矩 | **材料里没有标准答案** -> 只指出"这一项对应哪个关注点", **不判定选项对错**; 风险等级不由模型定; 建议动作要指向材料里的工具 id; **【法律分析】要用自己的话概括, 不许整段照抄** |

### PORT_TOOL_PICK · 图表工具

| | |
|---|---|
| 吃 | `1-charts-tools.json` 的 33 图 + 55 范本 + 16 表 |
| 吐 | `{ picks[{id, kind, title, why, image}], guidance, sourceIds[], citations[], disclaimer }` |
| 规矩 | 只推荐清单里真实存在的条目; **流程图只能"指出该看哪张图", 不许描述图里内容**(模型没见过图); 范本是模板, 不许替客户填好当结论; **范本说明文字只能概括, 不许照抄** |

### PORT_SOLUTION_PLAN · 解决方案

| | |
|---|---|
| 吃 | `4-solutions.json` 某章的操作指引原文 + 该章法条 + 可配工具/图/表 |
| 吐 | `{ steps[{text, sourceId}], legalBasis[], toolIds[], chartIds[], tableIds[], sourceIds[], citations[], disclaimer }` |
| 规矩 | 步骤必须来自指引, 不许自己发明流程; 每步带 sourceId; **金额留给 impact-engine, 一个数字都不许编**; **步骤要用自己的话写清楚, 不许整段照抄** |

---

## 4. 五条全局纪律

写进每个端口的 `rules`, 并且都有对应的 `validate` 判据:

| 纪律 | 判据 |
|---|---|
| 法条校验是 **advisory** | `validate` 只产出 `⚠ 法条待核: 【xxx】未在本次原文依据里出现`, **不改写输出**; 认不出的法律名留着让人看 |
| **不许编造金额** | 扫 `¥/￥/万元/亿元/元`; 命中即判红(数据集里根本没有金额) |
| **结论必须可回溯** | `sourceIds` 不能空, 且每个 id 必须在 `allowedSourceIds` 里 |
| **不许出现出版物标识** | 扫书名 / "本书" / 腰封 / 书签指引 / 出版方 / 出版社 / ISBN; 命中即判红 |
| **不许照抄原文** | 输出与该条依据原文的最长公共子串 ≥ **30 字**(去标点后比)即判红 |

### 4.1 版权护栏为什么长这样

**问题**：模型最容易干的事，是把上下文里的原文整段搬进答案。
那等于在自家页面上展示了第三方出版物的原文 —— 哪怕模型只是"顺手"。

**做法**：

```ts
// 归一化后比较 —— 换标点不算"重写"
function normalizeCn(s) { return s.replace(/[\s\u3000-\u303f\uff00-\uffef]/g, '')
                              .replace(/[!-/:-@[-`{-~]/g, ''); }
```

`longestCommonSubstring(out, src)` ≥ 30 → 判红。

**阈值是怎么定的**：用本方自有文字做正样本（最高 32 字，且那一段是《劳动合同法》第8条的法定列举），
用书内原文做反证样本（逐字复制 141 字 / 只换标点 135 字）—— 详见 `../docs/COPYRIGHT.md` 第四节。

**它测不出什么**：换词式改写（"不具备法律约束力" → "不产生合同约束力"）长度不够 30 字就测不出来，
而这种写法在法律上**仍然**构成实质性相似。所以真正的防线是**写作规范 + 人工复核**，不是这个校验器。

### 4.2 附带改掉的两处泄漏

1. `BASE_DISCLAIMER` 原本写着"以上内容依据《AAA企业劳动用工风险管理实操指南》整理" ——
   这是**会显示给用户**的免责语，等于在页面上给第三方出版物打广告。已改成
   "以上内容依据现行劳动法律法规整理, 不构成个案法律意见。"
2. prompt 里的标签从`【书中依据】`改成`【依据材料】` —— 否则模型会顺着标签写
   "书中未覆盖"，把书的存在说给用户听。

### 4.3 出口断言: 提示词发出前的最后一道闸

`outbound-guard.ts` 的 `assertPromptIsSiteSafe(ctx)` —— 在**调模型之前**断言
"即将发给第三方模型服务商的提示词"里没有书内原文。

**为什么上游守卫测不到**: `verify-site-safe.mjs` 保护的是"数据集没被污染";
但从数据集到"发出去那一刻"之间还隔着装配代码。将来有人把端口改成读内部素材层,
上游守卫照样绿, 而原文已经出境了。所以要**在出站那一刻再卡一次**。

**判定口径**: 与书内原文连续重合 ≥ **30 字**(去标点后比, 换标点也算) → 抛错 → 路由返回 500。

**实现**: 用**滑窗哈希**做 O(1) 命中判定。
"存在长度 30 的公共子串" 与 "最长公共子串 ≥ 30" **完全等价** ——
一段公共子串长 30, 取它任意 30 个连续字符仍是公共子串; 反之亦然。
所以把提示词的每个 30 字窗口丢进语料的窗口哈希集合即可,
不用对上千段语料各跑一遍 O(n×m) 的 DP。哈希命中后再用真正的子串包含复核一次, 排除碰撞误拦。

**语料只取 prose(作者自己的文字)**, 不取 statute(法条正文):
法条属 A 类(不受著作权保护), 合理引用不侵权; 真正受保护的是作者的解释与评析。
展示层"大段照抄法条正文"的风险由上游 `verify-site-safe.mjs` 的 statute 检查把关。

**审计者与装配者分开**:
`ports-site-answer.ts` 必须保持"一次都不碰内部素材层", 这样"端口只吃展示层"
才能成为一条**可静态断言**的硬边界; `outbound-guard.ts` 合法地读内部层,
但只拿它当比对基准, 守卫里有一条反证专门盯它不许写 `ctx`。

**守卫**: `tools/verify-ai-outbound.mjs`(60 项 + 16 条反证)。

---

## 5. 站点适配层

### `adapters/site-seed.ts` —— 转成站点的 `ChecklistItemSeed`

**214 条风险 → 214 条审核项**，章节沿用书里的 37 章。

⚠⚠ **文字只从展示层取**（`datasets/5-site-safe.json`），不从内部素材层取。
因为 `title` / `keyPoints` 是**会出现在用户页面上的**文字 ——
直接填书里的问句和答疑正文，等于把第三方出版物的原文公开出去。

四条"不许编"在这一层落地：

1. **文字必须来自展示层。** `assertSeedsAreSiteSafe()` 会把不在展示层里的文字直接抛错；
   守卫里已断言这一点。
2. **`impactKey` 绝不能留空。** 留空不会算钱（2026-12-03 起 `impact-engine` 的兜底公式
   `fallbackByRisk` 已整体删除，金额恒为 0），但文案只会印「未配置量化公式, 不计入金额估算」——
   读起来像**漏配公式**，而不是「这项本来就是识别项」。默认挂 `industry_qualitative`
   （已注册的定性规则，金额恒为 0，narrative 也不会多出"风险系数 1 (HIGH)"这种误导描述）。
   守卫第 4 节用**站点真引擎**验了：留空算出 0、定性规则算出 0，
   并用一条定量规则算出正数，证明引擎没坏。
3. **`riskLevel` 书里没有。** 只能由调用方显式给映射表; 没给时 `MID` + `provenance.riskLevelSource='default'`。
4. **不产出任何金额字段。**

`provenance` 里保留了 `sourceId` / `chapterId` / `legalBasis` / `textSource`，
出问题能一路回查回数据集条目。

### `adapters/llm.ts` —— 接站点的 LLM

只做三件事: 装配 prompt → 调 `src/lib/llm.ts` → 校验。
模型输出**一律当不可信输入**: JSON 解析失败就抛错, 不"猜"一个结构出来。

`chat` 函数可注入(`opts.chat`), 便于测试用假模型, 也便于换供应商时只改一处。

#### `beforeSend` —— 调模型**之前**的守门钩子

```ts
await runPort(PORT_SITE_ANSWER, input, {
  beforeSend: (ctx) => { assertOutboundGate(ctx); },  // 抛错 = 模型一次都不被调用
});
```

⚠⚠ **顺序是这条钩子存在的全部理由**。
提示词一旦发给模型服务商就**收不回来** —— 断言必须落在
`buildContext()` 之后、`chatFn()` 之前的那个位置。
写在 `runPort` **返回之后**是假守门: 那时模型已经被调用过了, 原文已经出境。

⚠⚠ **调 `assertOutboundGate()`, 不要直接调 `assertPromptIsSiteSafe()`**:
前者是 **fail closed** 的放行判定 —— 基准语料不可用时**抛错阻断**(503),
而不是"告警一下照常发出去"。后者只做判定、不阻断, 直接用它等于给出口断言开了后门。

`tools/verify-ai-outbound.mjs` 里有配套反证:
守门钩子抛错时假模型**一次都没被调用**; 不挂钩子时假模型**会被调用**(对照组);
fail closed 触发时模型同样一次都没被调用, 放行时对照组会被调用。

---

## 6. 加一个新端口

1. 在 `schema.ts` 里加输入/输出类型;
2. 在 `ports.ts` 里写 `buildContext`(纯函数) / `rules` / `validate`;
3. 在 `AI_PORTS` 注册;
4. 在 `tools/verify-ai-ports.ts` 里加**反证**(造坏输出, 断言 validate 报红) + 正证;
5. 跑 `node content/labour-guide/tools/run-ai-guard.mjs`。

⚠ 第 4 步不能省。没有反证的 validate 就是恒绿 —— 端口看着有护栏, 实际上模型乱输出也能过。

⚠ 新端口如果也会把**依据材料**放进 prompt, 记得在 `buildContext` 里填 `sourceTexts`,
否则照抄检测对它无效。

⚠⚠ **新端口如果会对外**(挂在 API 路由上), 还要多做三件事:
① 上下文只从展示层取 —— **绝不**把 `item.answer` 这类内部原文放进 prompt;
② 在 `runPort` 的 `beforeSend` 里挂 `assertOutboundGate(ctx)`;
③ 在 `tools/verify-ai-outbound.mjs` 里加一条断言: 这个端口的源码不许出现内部层读取入口。

---

## 7. 换掉检索实现

`datasets.ts` 的 `searchQa()` 用的是**字符二元组重叠度**, 刻意不引依赖(省一份 embedding 成本)。
站点已经有 `src/lib/embeddings.ts` 和 `src/lib/legal-corpus.ts`,
要上向量检索时把 `searchQa()` 换掉即可 —— **接口不变**(返回带 `score` 的条目列表), 端口不用动。
