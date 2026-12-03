/**
 * AI 端口守卫 —— 证明"端口声明"和"端口真能跑"是一回事。
 *
 * ⚠ 这条守卫的重点不是"跑通", 是**反证**:
 *    每个端口的 validate() 都必须**能判红**。
 *    一个恒绿的 validate 等于没有护栏 —— 模型乱输出也能过。
 *    (项目 AGENTS.md 的老教训: "别写恒真的断言"、"纯逻辑 ≠ 有人调用")
 *
 * 另外用站点的**真 impact-engine**证明 impactKey 挂错的代价:
 *   ⚠ 2026-12-03 起, impact-engine 的兜底公式(净利 × 0.5%/0.1%/0.02%)**已整体删除** ——
 *     impactKey 留空 → 金额恒为 0, 文案「未配置量化公式, 不计入金额估算」。
 *     所以这里第 4 节的断言方向变了: 现在要证明的是
 *     ① 留空**不再**凭空造钱; ② 定性规则恒为 0;
 *     ③ **但引擎本身仍能算出钱**(否则「恒为 0」也可能只是引擎坏了)。
 *     ③ 是关键的反证: 没有它, 整节守卫就变成"永远绿"。
 *
 * 跑法: npx tsx content/labour-guide/tools/verify-ai-ports.mts
 */
import { computeImpact, deriveAssumptions } from '../../../src/lib/impact-engine';

import {
  AI_PORTS,
  QA_ANSWER_PORT,
  SURVEY_EVAL_PORT,
  SOLUTION_PLAN_PORT,
  TOOL_PICK_PORT,
  BASE_DISCLAIMER,
} from '../ai/ports';
import { getChapterContext, getIndex, loadDatasets, loadSiteSafe, searchQa } from '../ai/datasets';
import { assertSeedsAreSiteSafe, QUALITATIVE_IMPACT_KEY, toChecklistSeeds } from '../ai/adapters/site-seed';

let pass = 0;
const fails: string[] = [];

function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fails.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

console.log('=== 0. 数据集加载 ===');
const d = loadDatasets();
check('四大件都能加载', !!d['charts-tools'] && !!d.surveys && !!d.qa && !!d.solutions);
check('问答 214 条', d.qa.qa.length === 214, `实际 ${d.qa.qa.length}`);
check('案例 55 个', d.qa.cases.length === 55, `实际 ${d.qa.cases.length}`);
check('问卷 141 题', d.surveys.surveys.reduce((s, x) => s + x.questionCount, 0) === 141);
check('解决方案 37 章', d.solutions.solutions.length === 37, `实际 ${d.solutions.solutions.length}`);
check('法条 102 条', d.solutions.laws.length === 102, `实际 ${d.solutions.laws.length}`);
check('流程图 33 张', d['charts-tools'].charts.length === 33);
check('实用工具 55 套', d['charts-tools'].tools.length === 55);

console.log('\n=== 1. 端口装配(纯函数, 不调模型) ===');
const qaCtx = QA_ANSWER_PORT.buildContext({ question: '招聘广告是否具有法律效力' });
check('QA 端口能装配出依据', qaCtx.sources.length > 0, `sources=${qaCtx.sources.length}`);
check('QA 端口的 system 含硬规矩', qaCtx.system.includes('硬规矩'));
check('QA 端口的 user 含【依据材料】', qaCtx.user.includes('【依据材料】'));
check(
  'QA 端口的 id 都能在数据集里找到',
  qaCtx.allowedSourceIds.every(
    (id) =>
      getIndex().qa.has(id) ||
      getIndex().laws.has(id) ||
      getIndex().tools.has(id) ||
      getIndex().charts.has(id),
  ),
);

const survey = d.surveys.surveys.find((s) => s.id === 'chapter-assessment')!;
const firstQ = survey.questions[0];
const surveyCtx = SURVEY_EVAL_PORT.buildContext({
  surveyId: 'chapter-assessment',
  answers: { [firstQ.id]: (firstQ as { options: Array<{ key: string }> }).options[0].key },
});
check('问卷端口能装配出题目', surveyCtx.sources.length > 0);
check('问卷端口带【法律分析】上下文', surveyCtx.user.includes('【题目'));

const toolCtx = TOOL_PICK_PORT.buildContext({ scenario: '员工离职交接' });
check('工具端口能装配出可选清单', toolCtx.sources.length > 0);

const solCtx = SOLUTION_PLAN_PORT.buildContext({ chapterId: 'p8c2' });
check('解决方案端口能装配出操作指引', solCtx.user.includes('【操作指引原文】'));
check('解决方案端口带可配工具', solCtx.user.includes('【可配工具】'));

console.log('\n=== 2. 反证: validate 必须能判红 ===');
// 2.1 QA: 空 sourceIds
{
  const problems = QA_ANSWER_PORT.validate(
    { answer: '这是一段看起来合理的答复', sourceIds: [], citations: [], legalBasis: [], relatedToolIds: [], relatedChartIds: [], disclaimer: '' },
    qaCtx,
  );
  check('QA: 空 sourceIds 判红', problems.length > 0, problems.join('; '));
}
// 2.2 QA: 越界的 sourceId
{
  const problems = QA_ANSWER_PORT.validate(
    { answer: '这是一段看起来合理的答复', sourceIds: ['qa-p9c9-99'], citations: [], legalBasis: [], relatedToolIds: [], relatedChartIds: [], disclaimer: '' },
    qaCtx,
  );
  check('QA: 越界 sourceId 判红', problems.some((p) => p.includes('qa-p9c9-99')));
}
// 2.3 QA: 编造金额
{
  const problems = QA_ANSWER_PORT.validate(
    { answer: '建议赔偿 10万元', sourceIds: [qaCtx.allowedSourceIds[0]], citations: [], legalBasis: [], relatedToolIds: [], relatedChartIds: [], disclaimer: '' },
    qaCtx,
  );
  check('QA: 编造金额判红', problems.some((p) => p.includes('金额')));
}
// 2.4 QA: 正例不该判红(否则就是恒红, 也没意义)
{
  const problems = QA_ANSWER_PORT.validate(
    {
      answer: '招聘广告通常被视为要约邀请,本身不具有法律约束力;但不得发布虚假或歧视性内容。',
      sourceIds: [qaCtx.allowedSourceIds[0]],
      citations: [],
      legalBasis: ['《就业促进法》第27条'],
      relatedToolIds: [],
      relatedChartIds: [],
      disclaimer: '不构成个案法律意见',
    },
    qaCtx,
  );
  const hard = problems.filter((p) => !p.startsWith('⚠'));
  check('QA: 正例不判红', hard.length === 0, hard.join('; '));
}
// 2.5 问卷: 越界 questionId
{
  const problems = SURVEY_EVAL_PORT.validate(
    {
      findings: [{ questionId: 'sq-p9c9-99', question: 'x', chosen: 'A', focus: '', analysis: '', legalBasis: [], sourceIds: [], recommendation: '' }],
      summary: 's',
      nextSteps: [],
      sourceIds: [],
      citations: [],
      disclaimer: '',
    },
    surveyCtx,
  );
  check('问卷: 越界 questionId 判红', problems.length > 0);
}
// 2.6 工具: 不存在的 id
{
  const problems = TOOL_PICK_PORT.validate(
    { picks: [{ id: 'tool-p9c9-99', kind: 'template', title: 'x', why: 'y' }], guidance: '', sourceIds: [], citations: [], disclaimer: '' },
    toolCtx,
  );
  check('工具: 不存在的 id 判红', problems.length > 0);
}
// 2.7 解决方案: 空 steps
{
  const problems = SOLUTION_PLAN_PORT.validate(
    { steps: [], legalBasis: [], toolIds: [], chartIds: [], tableIds: [], sourceIds: [], citations: [], disclaimer: '' },
    solCtx,
  );
  check('解决方案: 空 steps 判红', problems.length > 0);
}

console.log('\n=== 2b. 反证: 照抄原文 / 出版物标识 必须判红 ===');
{
  // 2b.1 逐字照抄依据原文 -> 判红
  const raw = d.qa.qa.find((q) => q.id === qaCtx.allowedSourceIds.find((id) => id.startsWith('qa-')))!;
  const problems = QA_ANSWER_PORT.validate(
    { answer: raw.answer.slice(0, 160), sourceIds: [raw.id], citations: [], legalBasis: [], relatedToolIds: [], relatedChartIds: [], disclaimer: '' },
    qaCtx,
  );
  check(
    'QA: 逐字照抄依据原文判红',
    problems.some((p) => p.includes('照抄')),
    problems.join('; '),
  );
  // 2b.2 只换标点的照抄 -> 仍判红(归一化生效)
  const problems2 = QA_ANSWER_PORT.validate(
    { answer: raw.answer.replace(/,/g, '，').slice(0, 160), sourceIds: [raw.id], citations: [], legalBasis: [], relatedToolIds: [], relatedChartIds: [], disclaimer: '' },
    qaCtx,
  );
  check('QA: 换标点的照抄也判红', problems2.some((p) => p.includes('照抄')), problems2.join('; '));
  // 2b.3 输出里出现书名 -> 判红
  const problems3 = QA_ANSWER_PORT.validate(
    { answer: '本书提示，用人单位应当规范招聘广告的表述，避免夸大宣传。', sourceIds: [qaCtx.allowedSourceIds[0]], citations: [], legalBasis: [], relatedToolIds: [], relatedChartIds: [], disclaimer: '' },
    qaCtx,
  );
  check('QA: 输出含书名判红', problems3.some((p) => p.includes('出版物')), problems3.join('; '));
  // 2b.4 免责声明本身不能带书名
  check('BASE_DISCLAIMER 不含书名', !BASE_DISCLAIMER.includes('AAA企业劳动用工'));
  check('BASE_DISCLAIMER 保留免责语义', BASE_DISCLAIMER.includes('不构成个案法律意见'));
  // 2b.5 负对照: 自己写的说明不该被误判
  const neg = QA_ANSWER_PORT.validate(
    {
      answer: '招聘广告属于要约邀请, 本身不产生合同约束力; 但若内容虚假或带有歧视性表述, 用人单位仍需承担相应责任。',
      sourceIds: [qaCtx.allowedSourceIds[0]],
      citations: [],
      legalBasis: ['《就业促进法》第27条'],
      relatedToolIds: [],
      relatedChartIds: [],
      disclaimer: BASE_DISCLAIMER,
    },
    qaCtx,
  );
  const hard = neg.filter((p) => !p.startsWith('⚠'));
  check('QA: 自有表述不被误判', hard.length === 0, hard.join('; '));
}

console.log('\n=== 3. 站点适配层 ===');
const seeds = toChecklistSeeds();
check('审核项数 = 214 条风险答疑', seeds.length === 214, `实际 ${seeds.length}`);
check('每条都有 sourceId', seeds.every((s) => s.provenance.sourceId.startsWith('qa-')));
check(
  'sourceId 都能在数据集里找到',
  seeds.every((s) => getIndex().qa.has(s.provenance.sourceId)),
);
check('impactKey 永不为空', seeds.every((s) => !!s.seed.impactKey));
check(
  '默认 impactKey 是定性规则',
  seeds.every((s) => s.seed.impactKey === QUALITATIVE_IMPACT_KEY),
);
check('riskLevel 默认时标记为 default', seeds.every((s) => s.provenance.riskLevelSource === 'default'));
check(
  '有法条的章才给 legalBasis',
  seeds.every((s) => Array.isArray(s.seed.legalBasis)),
);
const noLaw = seeds.filter((s) => s.seed.legalBasis.length === 0);
check('有 legalBasis 的条目数 > 150', seeds.length - noLaw.length > 150, `有法条 ${seeds.length - noLaw.length}`);

console.log('\n=== 3b. 展示层边界: 页面文字只能来自展示层 ===');
{
  check(
    '审核项文字全部来自展示层(没有书内原文漏进来)',
    (() => { try { assertSeedsAreSiteSafe(seeds); return true; } catch (e) { console.log('    ' + (e as Error).message); return false; } })(),
  );
  const site = loadSiteSafe();
  check('展示层章数 = 37', site.chapters.length === 37, `实际 ${site.chapters.length}`);
  check('展示层风险数 = 214', site.risks.length === 214, `实际 ${site.risks.length}`);
  check('展示层范本数 = 55', site.tools.length === 55, `实际 ${site.tools.length}`);
  check('展示层不含案例', !('cases' in site));
  check(
    '展示层每条文字都不含书名',
    !JSON.stringify(site).includes('AAA企业劳动用工风险管理实操指南'),
  );
  check(
    '展示层只引用自绘 SVG',
    site.charts.every((c) => c.svg.startsWith('assets/charts-redrawn/')),
  );
}

console.log('\n=== 4. 反证: impactKey 挂错/留空都不会凭空造钱(用站点真引擎验) ===');
{
  const assumption = deriveAssumptions({
    revenueCents: 100_000_000, // 100 万营收
    grossMargin: 0.4,
    headcount: 50,
    avgSalaryCents: 800_000,
    industryCode: 'general',
  });
  const empty = computeImpact(null, 'HIGH', assumption, {});
  const qualitative = computeImpact(QUALITATIVE_IMPACT_KEY, 'HIGH', assumption, {});
  check(
    'impactKey 留空不再凭空算出金额(兜底公式已删除)',
    empty.impactCents === 0,
    `impactCents=${empty.impactCents}`,
  );
  check(
    'impactKey 留空时文案如实说明未挂载量化规则',
    empty.narrative.includes('未挂载量化规则'),
    empty.narrative,
  );
  check(
    '定性规则金额恒为 0',
    qualitative.impactCents === 0,
    `impactCents=${qualitative.impactCents}`,
  );
  check(
    '定性规则的 narrative 不带风险系数(不会让人误以为算过)',
    !qualitative.narrative.includes('风险系数'),
    qualitative.narrative,
  );
  // ⚠⚠⚠ 关键反证: 如果引擎对任何输入都返回 0, 上面几条就会**恒绿**。
  //   所以必须有一条**能算出钱**的正证 —— 证明引擎活着, 0 是真的 0。
  // ⚠ 2026-12-03: 劳动规则的基数输入缺省为 0(不替客户编人数),
  //   所以「未签合同月数」和「涉及人数」**两个都得给**, 否则算出 0。
  const quantitative = computeImpact(
    'no_written_contract',
    'HIGH',
    assumption,
    { monthsWithoutContract: 3, affectedHeadcount: 50 },
  );
  check(
    '定量规则在有真实输入时确实算出钱(证明引擎没坏, 0 是真的 0)',
    quantitative.impactCents > 0,
    `impactCents=${quantitative.impactCents}`,
  );
  check(
    '定量规则零输入时不造金额',
    computeImpact('no_written_contract', 'HIGH', assumption, {}).impactCents === 0,
  );
}

console.log('\n=== 5. 章节上下文装配 ===');
{
  const cc = getChapterContext('p1c3');
  check('p1c3 上下文存在', !!cc);
  check('p1c3 有问答', (cc?.qa.length ?? 0) > 0);
  check('p1c3 有法条', (cc?.laws.length ?? 0) > 0);
  check('p1c3 有工具', (cc?.tools.length ?? 0) > 0);
  const hits = searchQa('背景调查 个人信息 授权');
  check('检索能命中相关问答', hits.length > 0, `命中 ${hits.length}`);
}

console.log('\n=== 6. 端口注册表 ===');
check('注册了 4 个 LLM 端口', Object.keys(AI_PORTS).length === 4);
for (const [id, p] of Object.entries(AI_PORTS)) {
  check(`${id} 有 rules`, p.rules.length >= 3);
  check(`${id} 有 validate`, typeof p.validate === 'function');
}

console.log(`\n通过 ${pass} 项`);
if (fails.length) {
  console.log(`失败 ${fails.length} 项:`);
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('✅ 全部通过');
