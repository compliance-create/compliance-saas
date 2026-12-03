// =====================================================
// 逐项「计算依据」的统一解析 (quant-basis-report.ts)
// =====================================================
//
// ⚠ 2026-12-03(第二十四版) 新增。
//
// ⚠ 为什么要单独一个文件:
//   「计算依据」要在**四个地方**出现 —— 报告页、DOCX 导出、PDF 导出、
//   审核写入(把金额落进 AuditAnswer)。四处的口径必须**完全一致**,
//   否则会出现「页面上写着公式, 导出的 docx 里没有」这种对不上。
//   这里放唯一的一份解析逻辑, 四个地方都调它。
//
// ⚠ 口径(三条):
//   ① 定性项 → 公式来自登记表(src/lib/data/quant-basis-*.ts);
//      定量项 → 公式来自 ImpactRule.formula(该规则本来就算得准)。
//   ② **只有审核判定为「不合规」的项才产生敞口**。判定为合规或未判定的,
//      公式照样印出来(客户能看到「这项我们是怎么算的」), 但金额恒为 0。
//   ③ 同一敞口(exposureKey)只有承载项计入总额, 其余项不重复计钱。
// =====================================================

import { getRule } from './impact-engine';
import { formatCents } from './utils';
import { isLegacyTerminationNarrative } from './report-estimate-basis';
import {
  buildQuantBasisText,
  evaluateQuantBasis,
  getQuantBasis,
  normalizeFormulaForDisplay,
  renderQuantFormulaTemplate,
  type QuantAssumptionInput,
  type QuantAnswerInput,
} from './quant-basis';

export type ItemQuantBasis = {
  /** 客户可见的「计算依据」文本 */
  basisText: string;
  /** 这一项按公式算出的敞口(分); 不合规/未判定/非承载项 → 0 */
  amountCents: number;
  /** 是否命中登记表(定性项) */
  hasRegistry: boolean;
  /** 命中登记表时的公式类型 */
  kind?: 'statutory' | 'self-reported' | 'recognition';
};

export type ResolveItemQuantBasisInput = {
  /** 模块 slug: labour | contract | tax */
  module: string;
  chapter: string | null | undefined;
  orderIndex: number | null | undefined;
  impactKey: string | null | undefined;
  answer: QuantAnswerInput;
  assumption: QuantAssumptionInput;
  /** 是否有行业方法论量化权限(专业年包) */
  quantified: boolean;
  /**
   * ⚠ 这一项**已经计入**报告总额的金额(分) —— 通常取 AuditAnswer.impactCents。
   *   传它是为了处理**存量报告**: 存量审核发生在本功能上线之前, 公式能算出金额,
   *   但那笔金额**没有**进过总额。此时若只印公式, 客户会以为「按公式算应该是 ¥X,
   *   为什么报告上是 —」—— 所以必须把这句话讲清楚。
   *   不传 = 不做这个提示(审核写入时用, 那时金额是现算现记的)。
   */
  recordedCents?: number | null;
  /**
   * ⚠ 这一项**存量**的 narrative(AuditAnswer.impactNarrative) —— 2026-12-04 第二十五版。
   *   劳动第9章在修复前 6 项一律按 2N 算, 存量的文案与金额都来自那条旧口径;
   *   现在「计算依据」栏印的是**现行**口径(N / 2N 分开), 两列会自相矛盾。
   *   → 认出旧口径就在这一项后面挂一句说明(**不改数**: 存量金额是用户的历史数据)。
   *   不传 = 不做这个提示(审核写入时用, 那时文案是现算现写的)。
   */
  recordedNarrative?: string | null;
};

/**
 * 逐项的旧口径说明(2026-12-04 第二十五版)。
 *
 * ⚠ 为什么挂在「计算依据」这一栏而不是别的栏:
 *   客户就是对着这一栏核数字的 —— 金额在左边、按新口径的公式在右边,
 *   不讲清楚就成了「这笔钱到底是按哪条算的」。
 *
 * ⚠ 措辞红线:
 *   · 只说事实(这笔金额按什么口径算的、现在什么口径), 不承诺修正存量数据;
 *   · 不含具体金额 —— 付费墙! (无量化权限时整条说明都不出现);
 *   · 不用 markdown 星号 —— 报告的表格单元格不解析 markdown, 星号会原样印给客户。
 */
export const LEGACY_TERMINATION_ITEM_NOTE =
  '（⚠ 本项金额按修复前口径计算 —— 修复前劳动第9章一律按 2N 算, 法定口径有误; 重新发起一次审核后按现行口径重算, 详见报告「量化金额口径说明」）';

/**
 * 解析某一项的「计算依据」。
 *
 * ⚠ 金额只在**审核判定为不合规**时产生:
 *   - 审计结论本身就是「概率」, 判了合规就不该再挂敞口;
 *   - 判定为合规还出金额 = 凭空造钱, 与上一版被删掉的兜底公式同一类错误。
 */
export function resolveItemQuantBasis(
  input: ResolveItemQuantBasisInput,
): ItemQuantBasis {
  const { module, chapter, orderIndex, impactKey, answer, assumption, quantified } = input;
  const entry = getQuantBasis(module, chapter, orderIndex);
  // ⚠ 存量口径: 修复前第9章一律按 2N 算, 存量文案带着那个标记。
  //   认出它就在这一项后面挂说明 —— **不改数**(存量金额是用户的历史数据)。
  const legacyTermination =
    quantified && isLegacyTerminationNarrative(input.recordedNarrative);

  if (!entry) {
    // 定量项: 公式用 ImpactRule.formula(它已经把法定系数和基数写全了)。
    const rule = getRule(impactKey);
    const raw = rule
      ? rule.formula
      : '本项未挂载量化规则, 金额以专项评估或实际发生额为准';
    // ⚠ 统一加「计算依据: 」前缀 —— 定量项与定性项的列里读法必须一致。
    //   公式里的 `**` 会被 normalizeFormulaForDisplay 去掉(报告单元格不解析 markdown)。
    const basisText =
      `计算依据: ${normalizeFormulaForDisplay(raw)}` +
      (legacyTermination ? LEGACY_TERMINATION_ITEM_NOTE : '');
    return { basisText, amountCents: 0, hasRegistry: false };
  }

  const compliant = answer?.compliant;
  const judgedNonCompliant = compliant === false;
  const ev = evaluateQuantBasis(entry, answer, assumption);

  // 判定为合规 / 未判定 → 不计敞口
  const amountCents =
    judgedNonCompliant && entry.carrier ? ev.amountCents : 0;

  let basisText = buildQuantBasisText(entry, answer, assumption, { quantified });
  if (quantified) {
    if (!judgedNonCompliant) {
      const reason = compliant === true ? '审核判定为合规, 不计敞口' : '审核未判定, 不计敞口';
      basisText = `计算依据: ${ev.substituted}（${reason}）`;
    } else if (!entry.carrier) {
      basisText = `计算依据: ${ev.substituted}（${ev.sourceNote}; 本项敞口并入同类的承载项, 不重复计入总额）`;
    } else if (input.recordedCents !== undefined && !input.recordedCents && ev.amountCents > 0) {
      // ⚠ 存量报告: 审核发生在本功能上线前, 这笔敞口**没有**进过总额。
      basisText = `计算依据: ${ev.substituted} = ${formatCents(ev.amountCents)}（${ev.sourceNote}; 本次审核发生在量化公式上线前, 该笔敞口**未计入**报告总额, 重新审核后按此公式计入）`;
    }
    if (legacyTermination) {
      basisText = `${basisText}${LEGACY_TERMINATION_ITEM_NOTE}`;
    }
  }

  return { basisText, amountCents, hasRegistry: true, kind: entry.kind };
}

/** 给定一个项, 返回「计算依据」的**纯结构**文本(不含任何数值) */
export function resolveItemQuantBasisTemplate(
  module: string,
  chapter: string | null | undefined,
  orderIndex: number | null | undefined,
  impactKey: string | null | undefined,
): string {
  const entry = getQuantBasis(module, chapter, orderIndex);
  if (entry) return renderQuantFormulaTemplate(entry);
  return getRule(impactKey)?.formula ?? '本项未挂载量化规则, 金额以专项评估或实际发生额为准';
}
