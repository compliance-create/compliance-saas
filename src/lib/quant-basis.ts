// =====================================================
// 逐项「计算依据（量化公式）」引擎 (quant-basis.ts)
// =====================================================
//
// ⚠ 2026-12-03(第二十四版) 新增。
//
// ⚠ 背景: 报告里每一项的「量化影响」栏印的都是
//   「合同合规风险识别项(定性), 未配置量化公式, 不计入金额估算」
//   这类文案 —— 客户看到的是「**没配公式**」。本引擎把每一项的
//   具体量化公式找出来、代入基数、算出敞口, 并供报告页/导出层渲染。
//
// ⚠ 三条纪律:
//   ① **不 eval**。表达式只允许 `tN`、数字、`+ - * ( )`,
//      用自写的递归下降解析器求值(见 evalQuantExpr)。
//   ② **缺基数就不出金额**。基数没填 → 金额 0, 并在公式里写「未填」。
//      绝不拿默认值顶替(那正是上一版「凭空造钱」的教训)。
//   ③ **同一敞口只计一次**。登记表用 exposureKey 分组, 每组恰好一个
//      carrier 计入报告总额, 其余项只给公式、不重复计钱。
//
// ⚠ 公式文本按模块分文件登记(见 src/lib/data/quant-basis-*.ts),
//   本文件只做**查询 + 求值 + 文案**。
// =====================================================

import { formatCents } from './utils';
import {
  QUANT_ASSUMPTION_TERMS,
  type QuantBasisEntry,
  type QuantEvaluation,
  type QuantTerm,
} from './quant-basis-types';
import { labourQuantBasis } from './data/quant-basis-labour';
import { contractQuantBasis } from './data/quant-basis-contract';
import { taxQuantBasis } from './data/quant-basis-tax';
import { industryQuantBasis } from './data/quant-basis-industry';

/** 全部登记条目 */
export const QUANT_BASIS_ALL: QuantBasisEntry[] = [
  ...labourQuantBasis,
  ...contractQuantBasis,
  ...taxQuantBasis,
  ...industryQuantBasis,
];

const registry = new Map<string, QuantBasisEntry>();
for (const e of QUANT_BASIS_ALL) {
  registry.set(quantBasisKey(e.module, e.chapter, e.orderIndex), e);
}

export function quantBasisKey(module: string, chapter: string, orderIndex: number): string {
  return `${module}:${chapter}:${orderIndex}`;
}

/** 取某一项的计算依据登记; 没有登记(定量项走 ImpactRule.formula)时返回 null */
export function getQuantBasis(
  module: string,
  chapter: string | null | undefined,
  orderIndex: number | null | undefined,
): QuantBasisEntry | null {
  if (!chapter || orderIndex == null) return null;
  return registry.get(quantBasisKey(module, String(chapter), Number(orderIndex))) ?? null;
}

/**
 * 取某一项**新增**的输入字段(写进 answerSchema 用)。
 * ⚠ 只返回登记表里声明的**新**字段 —— 清单里本来就有的字段不在这里,
 *   seed 合并时也只补不覆盖。
 */
export function getQuantBasisFields(
  module: string,
  chapter: string | null | undefined,
  orderIndex: number | null | undefined,
): Record<string, unknown> {
  const entry = getQuantBasis(module, chapter, orderIndex);
  return entry?.fields ?? {};
}

// =====================================================
// 受限表达式求值(不 eval)
// =====================================================

/**
 * 求值 `expr`。允许: `tN`(terms 下标) / 数字 / `+` `-` `*` `(` `)`。
 * ⚠ 不支持除法 —— 现有公式用不到, 不开的口子就不开。
 * @returns 求值结果; 语法非法或引用越界时返回 null
 */
export function evalQuantExpr(expr: string, values: number[]): number | null {
  if (!expr) return null;

  // ---- 词法 ----
  const tokens: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (c === ' ' || c === '\t' || c === '\n') {
      i += 1;
      continue;
    }
    if (c >= '0' && c <= '9') {
      let j = i;
      while (j < expr.length && expr[j] >= '0' && expr[j] <= '9') j += 1;
      // ⚠ 小数: 系数常是小数(如滞纳金日万分之五 0.0005)。
      //   只认整数的话, 「0.0005」会被词法分析切成 "0" 再撞上 "." → 整条式子作废,
      //   金额静默变成 0 —— 客户按公式复算却得不出报告里的数。
      if (j < expr.length && expr[j] === '.') {
        let k = j + 1;
        while (k < expr.length && expr[k] >= '0' && expr[k] <= '9') k += 1;
        if (k > j + 1) j = k; // 至少一位小数位
      }
      tokens.push(expr.slice(i, j));
      i = j;
      continue;
    }
    if (c === 't') {
      const m = /^t\d+/.exec(expr.slice(i));
      if (!m) return null;
      tokens.push(m[0]);
      i += m[0].length;
      continue;
    }
    if (c === '+' || c === '-' || c === '*' || c === '(' || c === ')') {
      tokens.push(c);
      i += 1;
      continue;
    }
    return null; // 出现别的字符 → 非法
  }

  // ---- 语法(递归下降) ----
  let pos = 0;
  const peek = (): string | undefined => tokens[pos];

  const parseFactor = (): number | null => {
    const tok = peek();
    if (tok === undefined) return null;
    if (tok === '(') {
      pos += 1;
      const v = parseExpr();
      if (v === null) return null;
      if (peek() !== ')') return null;
      pos += 1;
      return v;
    }
    if (tok === '-') {
      pos += 1;
      const v = parseFactor();
      return v === null ? null : -v;
    }
    if (/^t\d+$/.test(tok)) {
      pos += 1;
      const idx = Number(tok.slice(1));
      if (!Number.isInteger(idx) || idx < 0 || idx >= values.length) return null;
      return values[idx];
    }
    if (/^\d+(\.\d+)?$/.test(tok)) {
      pos += 1;
      const n = Number(tok);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (peek() === '*') {
      pos += 1;
      const right = parseFactor();
      if (right === null) return null;
      left = left * right;
    }
    return left;
  };

  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === '+' || peek() === '-') {
      const op = tokens[pos];
      pos += 1;
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  const result = parseExpr();
  if (result === null) return null;
  if (pos !== tokens.length) return null; // 尾部有垃圾
  if (!Number.isFinite(result)) return null;
  return result;
}

// =====================================================
// 基数取值与格式化
// =====================================================

export type QuantAssumptionInput = {
  headcount?: number | null;
  avgSalaryCents?: number | null;
};

export type QuantAnswerInput = Record<string, unknown> | null | undefined;

function resolveTermValue(
  term: QuantTerm,
  answer: QuantAnswerInput,
  assumption: QuantAssumptionInput,
): number | null {
  let raw: number | null = null;
  if (term.from === 'answer') {
    const v = answer ? answer[term.key] : undefined;
    raw = typeof v === 'number' && Number.isFinite(v) ? v : null;
  } else {
    const meta = QUANT_ASSUMPTION_TERMS[term.key as keyof typeof QUANT_ASSUMPTION_TERMS];
    if (!meta) return null;
    const v = assumption ? assumption[term.key as keyof QuantAssumptionInput] : undefined;
    raw = typeof v === 'number' && Number.isFinite(v) ? v : null;
  }
  if (raw === null) return null;
  return raw * (term.scale ?? 1);
}

const UNIT_SUFFIX: Record<string, string> = {
  人: '人',
  月: '个月',
  年: '年',
  小时: '小时',
  天: '天',
  日: '天',
  倍: '倍',
  份: '份',
};

export function formatQuantTermValue(term: QuantTerm, value: number): string {
  if (term.unit === '元') {
    return `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
  }
  if (term.unit === '比例') {
    return `${(value * 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}%`;
  }
  const suffix = UNIT_SUFFIX[term.unit] ?? term.unit;
  return `${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}${suffix}`;
}

/**
 * 把公式里的 `{key}` 占位替换掉。
 *
 * @param mode 'value' = 代入实际数值; 'label' = 只换成基数名称(公式结构版)
 *
 * ⚠ 替换时先吃掉「标签 + 占位符」这个组合, 免得出现「涉及人数 涉及人数」这种废话。
 * ⚠ 模板版('label')只换一次 —— 否则会印成「涉及员工数 涉及员工数」。
 */
function substitutePlaceholders(
  text: string,
  terms: QuantTerm[],
  render: (term: QuantTerm) => string | null,
  mode: 'value' | 'label',
): { text: string; missing: string[] } {
  const missing: string[] = [];
  let out = text;
  for (const term of terms) {
    const ph = `{${term.key}}`;
    if (!out.includes(ph)) continue;

    if (mode === 'label') {
      // 公式结构版: 占位符 → 基数名称(只出现一次)
      out = out.split(`${term.label} ${ph}`).join(term.label);
      out = out.split(`${term.label}${ph}`).join(term.label);
      out = out.split(ph).join(term.label);
      continue;
    }

    const rendered = render(term);
    if (rendered === null) {
      missing.push(term.key);
      out = out.split(`${term.label} ${ph}`).join(`${term.label} 未填`);
      out = out.split(`${term.label}${ph}`).join(`${term.label} 未填`);
      out = out.split(ph).join(`${term.label} 未填`);
      out = stripUnitAnnotation(out, term, '未填');
      continue;
    }
    out = out.split(`${term.label} ${ph}`).join(`${term.label} ${rendered}`);
    out = out.split(`${term.label}${ph}`).join(`${term.label} ${rendered}`);
    // ⚠ 占位符前面**没有**紧邻标签时, 代入值必须带上标签 ——
    //   「= 5人 × ¥500」客户看不懂 5 是什么、500 是什么。
    out = out.split(ph).join(`${term.label} ${rendered}`);
    out = stripUnitAnnotation(out, term, rendered);
  }
  return { text: out, missing };
}

/**
 * 去掉紧跟在代入值后面的「(单位)」注解。
 * ⚠ 公式里常写成 `{涉及合同份数}(份)` —— 代入后变成「3份(份)」, 单位出现两次。
 *   注解在**模板版**里是有用的(那时占位符还没有单位), 所以只在代入版去掉。
 */
function stripUnitAnnotation(text: string, term: QuantTerm, rendered: string): string {
  if (!term.unit) return text;
  return text.split(`${rendered}(${term.unit})`).join(rendered);
}

/**
 * 公式文本的展示归一。
 *
 * ⚠ ① `**` 必须去掉: 报告的表格单元格里 **React 不解析 markdown**,
 *   会**原样印出星号**(本仓已有守卫 jsx-whitespace.test.cjs 管 JSX 文本,
 *   这里管的是数据字符串 —— 同样会漏到客户眼前)。
 * ⚠ ② `impact = ` 改成 `敞口 = `: 报告是中文的, 英文 impact 显得像调试残留,
 *   而且登记表里的公式统一用「敞口 = 」。
 */
export function normalizeFormulaForDisplay(text: string): string {
  return String(text ?? '')
    .replace(/\*\*/g, '')
    .replace(/^impact\s*=\s*/, '敞口 = ');
}

/** 只保留公式**结构**(把占位符换回基数名称), 不含任何数值 —— 给无量化权限的人看 */
export function renderQuantFormulaTemplate(entry: QuantBasisEntry): string {
  return substitutePlaceholders(
    normalizeFormulaForDisplay(entry.formula),
    entry.terms,
    (term) => term.label,
    'label',
  ).text;
}

// =====================================================
// 求值
// =====================================================

export function evaluateQuantBasis(
  entry: QuantBasisEntry,
  answer: QuantAnswerInput,
  assumption: QuantAssumptionInput,
): QuantEvaluation {
  const values: number[] = [];
  for (const term of entry.terms) {
    const v = resolveTermValue(term, answer, assumption);
    values.push(v === null ? 0 : v);
  }

  const { text: substituted, missing } = substitutePlaceholders(
    normalizeFormulaForDisplay(entry.formula),
    entry.terms,
    (term) => {
      const raw = resolveTermValue(term, answer, assumption);
      return raw === null ? null : formatQuantTermValue(term, raw);
    },
    'value',
  );

  let amountCents = 0;
  if (entry.kind !== 'recognition' && entry.expr && missing.length === 0) {
    const yuan = evalQuantExpr(entry.expr, values);
    if (yuan !== null && yuan > 0) amountCents = Math.round(yuan * 100);
  }

  return {
    kind: entry.kind,
    formula: entry.formula,
    substituted,
    amountCents,
    missing,
    carrier: entry.carrier,
    exposureKey: entry.exposureKey,
    sourceNote: describeQuantSource(entry),
  };
}

/** 基数来源说明(客户可见) */
export function describeQuantSource(entry: QuantBasisEntry): string {
  switch (entry.kind) {
    case 'statutory':
      return '法定系数取自「法律依据」栏; 基数由企业填写';
    case 'self-reported':
      return '基数来源: 企业自报(平台不代算基准数据)';
    default:
      return '本项不折算金额, 敞口按实际发生额计量';
  }
}

/**
 * 生成客户可见的「计算依据」文案。
 * @param quantified 是否有量化权限 —— 无权限时只给**公式结构**, 不给任何数值
 */
export function buildQuantBasisText(
  entry: QuantBasisEntry,
  answer: QuantAnswerInput,
  assumption: QuantAssumptionInput,
  options: { quantified: boolean },
): string {
  if (!options.quantified) {
    return `计算依据: ${renderQuantFormulaTemplate(entry)}（代入值与金额属专业年包量化产出，未展示）`;
  }
  const ev = evaluateQuantBasis(entry, answer, assumption);
  const money = ev.amountCents > 0 ? ` = ${formatCents(ev.amountCents)}` : '';
  const carrierNote = entry.carrier
    ? ''
    : `; 本项敞口并入同类的承载项, 不重复计入总额`;
  return `计算依据: ${ev.substituted}${money}（${ev.sourceNote}${carrierNote}）`;
}
