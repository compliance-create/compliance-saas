// =====================================================
// 财务模型 · 导出 Excel (2026-11-15)
// =====================================================
// 把引擎结果导成一份**可以直接交付给客户**的 xlsx。
//
// 三条铁律(都是踩过坑换来的):
//
// 1. **金额写成数字, 不是字符串**
//    字符串在 Excel 里没法求和、没法排序、没法再算, 客户拿到还要手工改一遍。
//    数字 + numFmt 才是「能用的表」。
//
// 2. **比率写成比值 + 0.0% 格式**
//    引擎给的毛利率是 0.463, 直接写 0.463 客户看不懂, 写成 "46.3%" 字符串
//    又不能参与计算。写成数字 0.463 + numFmt "0.0%" → Excel 里显示 46.3%,
//    点进去还是 0.463, 两头都对。
//
// 3. **口径与屏幕同源**
//    取数规则只在 src/lib/finance/view.ts 写一份, 屏幕和导出都调它。
//    客户拿着文件跟页面对不上, 比没有导出更糟。
//
// ⚠ 单位口径: 引擎的数就是**用户按模型单位录入的原值**
//   (录入表「金额按『万元』录入」, 导入层「原始数值保持不变」),
//   所以导出**不做任何换算**, 只在表头写明单位。
//   以前展示层除了一次单位系数, 3400 万元会变成 0.34 万元 —— 差 1 万倍,
//   导出如果照抄, 就是把错数字盖章交给客户。
//
// 纯函数 + 不碰数据库 → 可以脱离数据库实跑验证。
// =====================================================

import {
  buildXlsx,
  colName,
  type XlsxCell,
  type XlsxRow,
  type XlsxSheet,
} from '../xlsx/write';
import {
  ACCOUNT_MAP,
  ASSET_KEYS,
  EQUITY_KEYS,
  FINANCE_ACCOUNTS,
  FINANCE_GROUP_META,
  LIABILITY_KEYS,
} from './accounts';
import type {
  Diagnostic,
  FinanceAssumptions,
  FinanceResult,
  FinanceYearRow,
} from './engine';
import {
  COMPLIANCE_TABLE_ROWS,
  DASHBOARD_METRICS,
  DASHBOARD_TABLE_ROWS,
  cashCycleOf,
  complianceRows,
  industryAdaptationView,
  pickFocusRow,
  pickIndicator,
  pickNum,
  revenueLineSummary,
  revenueLineViews,
  yearLabel,
} from './view';

// ---------------- 类型 ----------------

export interface FinanceExportModel {
  name: string;
  unit: string;
  years: string[];
  values: Record<string, Record<string, number>>;
  assumptions: FinanceAssumptions;
}

export interface FinanceExportInput {
  model: FinanceExportModel;
  result: FinanceResult;
  /** 导出时间(ISO 字符串); 不传就用当前时间 */
  exportedAt?: string;
}

// ---------------- 视觉常量 ----------------

const INK = '1A1A1A';
const BRAND_RED = 'C0395C';
const GOLD = 'D4A017';
const SUBTLE = '767676';
const HEADER_FILL = 'F2F2F2';
const SECTION_FILL = 'FAFAFA';
/** 预测列底色 —— 与屏幕上的 accent-50 对齐 */
const FORECAST_FILL = 'FEFCE8';
const BORDER = 'D9D9D9';

const NUM_AMOUNT = '#,##0.00';
const NUM_RATIO = '0.0%';
const NUM_DAYS = '0.0';
const NUM_MULT = '0.00';
const NUM_INT = '0';

// ---------------- 单元格小工具 ----------------

const TITLE_STYLE = {
  bold: true,
  size: 14,
  color: INK,
  align: 'left' as const,
  valign: 'middle' as const,
};

function titleCell(text: string): XlsxCell {
  return { value: text, style: { ...TITLE_STYLE } };
}

function noteCell(text: string): XlsxCell {
  return {
    value: text,
    style: { size: 10, color: SUBTLE, align: 'left', valign: 'middle' },
  };
}

function sectionCell(text: string): XlsxCell {
  return {
    value: text,
    style: {
      bold: true,
      size: 11,
      color: INK,
      fill: SECTION_FILL,
      align: 'left',
      valign: 'middle',
      border: true,
      borderColor: BORDER,
    },
  };
}

function headerCell(text: string, forecast = false): XlsxCell {
  return {
    value: text,
    style: {
      bold: true,
      size: 10,
      color: INK,
      fill: forecast ? FORECAST_FILL : HEADER_FILL,
      align: 'center',
      valign: 'middle',
      border: true,
      borderColor: BORDER,
    },
  };
}

function labelCell(
  text: string,
  opts?: { bold?: boolean; indent?: number; color?: string },
): XlsxCell {
  return {
    value: text,
    style: {
      bold: opts?.bold,
      size: 10,
      color: opts?.color ?? INK,
      align: 'left',
      valign: 'middle',
      indent: opts?.indent,
      border: true,
      borderColor: BORDER,
    },
  };
}

function numCell(
  v: number | null | undefined,
  numFmt: string,
  opts?: { bold?: boolean; forecast?: boolean; color?: string },
): XlsxCell {
  const has = typeof v === 'number' && Number.isFinite(v);
  return {
    value: has ? (v as number) : null,
    style: {
      numFmt,
      bold: opts?.bold,
      size: 10,
      color: opts?.color ?? INK,
      align: 'right',
      valign: 'middle',
      fill: opts?.forecast ? FORECAST_FILL : undefined,
      border: true,
      borderColor: BORDER,
    },
  };
}

function textCell(
  text: string,
  opts?: { bold?: boolean; color?: string; fill?: string },
): XlsxCell {
  return {
    value: text,
    style: {
      bold: opts?.bold,
      size: 10,
      color: opts?.color ?? INK,
      fill: opts?.fill,
      align: 'left',
      valign: 'middle',
      wrapText: true,
      border: true,
      borderColor: BORDER,
    },
  };
}

function blankCells(n: number, style?: XlsxCellStyleLike): XlsxCell[] {
  return Array.from({ length: Math.max(0, n) }, () => ({ value: null, style }));
}

/**
 * 假设值单元格: 数字写成数字(带格式), 'auto' 这种文字列出来。
 * 空值留白 —— 写 "undefined" 会让客户以为算错了。
 */
function assumptionCell(value: unknown, key: string): XlsxCell {
  const fmt = key === 'dividend_payout' ? NUM_RATIO : NUM_MULT;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return numCell(value, fmt);
  }
  if (typeof value === 'string' && value.trim()) {
    return {
      value: value.trim(),
      style: {
        size: 10,
        color: INK,
        align: 'right',
        valign: 'middle',
        border: true,
        borderColor: BORDER,
      },
    };
  }
  return numCell(null, fmt);
}

type XlsxCellStyleLike = XlsxCell['style'];

/** 一行「标题 + 若干空格子」, 配合 merge 用 */
function mergedRow(
  text: string,
  width: number,
  style: XlsxCellStyleLike,
  height?: number,
): XlsxRow {
  return {
    height,
    cells: [{ value: text, style }, ...blankCells(width - 1, style)],
  };
}

/** 键值对一行: [标签, 值, 标签, 值, ...] */
function kvRow(pairs: Array<[string, string]>): XlsxRow {
  const cells: XlsxCell[] = [];
  for (const [k, v] of pairs) {
    cells.push(labelCell(k, { bold: true, color: SUBTLE }));
    cells.push(textCell(v));
  }
  return { height: 18, cells };
}

// ---------------- 表结构定义 ----------------

interface StatementLine {
  label: string;
  pick: (r: FinanceYearRow) => number | null;
  bold?: boolean;
  numFmt?: string;
  indent?: number;
}

function statementHeader(rows: FinanceYearRow[], firstLabel = '科目'): XlsxRow {
  return {
    height: 20,
    cells: [
      headerCell(firstLabel),
      ...rows.map((r) => headerCell(yearLabel(r), r.forecast)),
    ],
  };
}

function statementBody(rows: FinanceYearRow[], lines: StatementLine[]): XlsxRow[] {
  return lines.map((line) => ({
    cells: [
      labelCell(line.label, { bold: line.bold, indent: line.indent }),
      ...rows.map((r) =>
        numCell(line.pick(r), line.numFmt ?? NUM_AMOUNT, {
          bold: line.bold,
          forecast: r.forecast,
        }),
      ),
    ],
  }));
}

/** 某段科目在某一年的合计(引擎口径: 有值才合计) */
function sumSection(
  row: FinanceYearRow,
  keys: string[],
): number | null {
  let sum = 0;
  let any = false;
  for (const k of keys) {
    const v = pickNum(row.balance, k);
    if (v != null) {
      sum += v;
      any = true;
    }
  }
  return any ? sum : null;
}

/**
 * 资产负债表科目顺序(按中国财报的阅读习惯排)。
 *
 * ⚠ 字典顺序是按「录入分组」排的(营运资金 → 长期资产 → 资本与债务),
 *   直接照搬到报表上会出现「货币资金排在最后」。这里显式排一次,
 *   排不上的兜底追加到最后 —— **保证不丢科目**(有单测守着)。
 */
const ASSET_ORDER = [
  'cash',
  'notes_receivable',
  'accounts_receivable',
  'contract_assets',
  'prepaid',
  'other_receivable',
  'other_current_assets',
  'inventory',
  'trading_financial_assets',
  'long_term_equity_investment',
  'fixed_assets',
  'construction_in_progress',
  'right_of_use_assets',
  'intangible_assets',
  'goodwill',
  'long_term_prepaid',
  'deferred_tax_asset',
  'other_non_current_assets',
  'other_assets',
];

const LIABILITY_ORDER = [
  'short_term_debt',
  'notes_payable',
  'accounts_payable',
  'contract_liability',
  'payroll_payable',
  'taxes_payable',
  'other_payables',
  'other_current_liabilities',
  'current_portion_non_current_liabilities',
  'lease_liability',
  'long_term_debt',
  'deferred_tax_liability',
  'other_non_current_liabilities',
  'other_liabilities',
];

const EQUITY_ORDER = [
  'share_capital',
  'capital_reserve',
  'surplus_reserve',
  'retained_earnings',
  'other_comprehensive_income',
  'special_reserve',
  'general_risk_reserve',
  'minority_interest',
  'other_equity',
];

/** 显式顺序 + 兜底追加(字典里新增的科目不会漏掉) */
function orderedKeys(preferred: string[], all: string[]): string[] {
  const head = preferred.filter((k) => all.includes(k));
  const tail = all.filter((k) => !head.includes(k));
  return [...head, ...tail];
}

function accountLabel(key: string, fallback: string): string {
  return ACCOUNT_MAP.get(key)?.label ?? fallback;
}

// ---------------- 各工作表 ----------------

function buildDashboardSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const rows = result.rows ?? [];
  const focus = pickFocusRow(rows);
  const width = Math.max(rows.length + 1, 6);
  const lastCol = colName(width - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  out.push(mergedRow(`经营看板 · ${model.name}`, width, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);

  out.push(
    kvRow([
      ['模型名称', model.name],
      ['金额单位', model.unit],
      ['模型模式', result.mode === 'full' ? '三表联动' : '简表分析'],
    ]),
  );
  out.push(
    kvRow([
      [
        '历史年份',
        result.historyYears?.length ? result.historyYears.join('、') : '—',
      ],
      [
        '预测年份',
        result.forecastYears?.length ? result.forecastYears.join('、') : '—',
      ],
      ['导出时间', formatStamp(input.exportedAt)],
    ]),
  );
  out.push({
    cells: [
      noteCell(
        '带「E」的年份为引擎按历史数据倒推的假设推算值, 非客户实际经营数据; 金额单位与录入一致, 未做换算。',
      ),
    ],
  });
  out.push({ cells: [] });

  if (rows.length === 0) {
    out.push({ cells: [noteCell('还没有可导出的经营数据 —— 请先录入营业收入与营业成本并计算。')] });
    return {
      name: '经营看板',
      columns: [34, 18, 12, 46],
      rows: out,
      merges,
      freezeRows: 1,
      showGridLines: false,
    };
  }

  // ---------------- 关键经营指标 ----------------
  out.push(
    mergedRow(
      `关键经营指标（取自 ${focus?.year ?? '—'}${focus?.forecast ? ' · 引擎推算' : ''}）`,
      width,
      { ...TITLE_STYLE, size: 12 },
      20,
    ),
  );
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  out.push({
    height: 20,
    cells: [
      headerCell('指标'),
      headerCell('数值'),
      headerCell('单位'),
      headerCell('口径说明'),
    ],
  });
  for (const def of DASHBOARD_METRICS) {
    const raw = focus ? def.pick(focus) : null;
    const fmt =
      def.kind === 'ratio' ? NUM_RATIO : def.kind === 'days' ? NUM_DAYS : NUM_AMOUNT;
    out.push({
      cells: [
        labelCell(def.label),
        numCell(raw, fmt),
        textCell(def.kind === 'ratio' ? '%' : def.kind === 'days' ? '天' : model.unit),
        textCell(focus ? def.sub(focus) : ''),
      ],
    });
  }
  out.push({ cells: [] });

  // ---------------- 逐年经营明细 ----------------
  out.push(
    mergedRow('逐年经营明细（与经营看板页面一致）', width, { ...TITLE_STYLE, size: 12 }, 20),
  );
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  out.push(statementHeader(rows));
  out.push(
    ...statementBody(
      rows,
      DASHBOARD_TABLE_ROWS.map((r) => ({ label: r.label, pick: r.pick })),
    ),
  );
  out.push({ cells: [] });

  // ---------------- 勾稽校验 ----------------
  out.push(
    mergedRow('勾稽校验（差额为 0 表示勾稽通过）', width, { ...TITLE_STYLE, size: 12 }, 20),
  );
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  out.push(statementHeader(rows, '校验项'));
  const balanceCheck = result.checks?.balance ?? {};
  const cashTie = result.checks?.cashTie ?? {};
  out.push({
    cells: [
      labelCell('资产 − 负债 − 所有者权益'),
      ...rows.map((r) =>
        numCell(balanceCheck[r.year] ?? null, NUM_AMOUNT, { forecast: r.forecast }),
      ),
    ],
  });
  out.push({
    cells: [
      labelCell('现金流量表推导期末现金 − 资产负债表货币资金'),
      ...rows.map((r) =>
        numCell(cashTie[r.year] ?? null, NUM_AMOUNT, { forecast: r.forecast }),
      ),
    ],
  });

  return {
    name: '经营看板',
    columns: [34, 18, 12, 46, 16, 16, 16, 16],
    rows: out,
    merges,
    freezeRows: 1,
    showGridLines: false,
  };
}

function buildIncomeSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const rows = result.rows ?? [];
  const width = rows.length + 1;
  const lastCol = colName(width - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  out.push(mergedRow(`利润表 · ${model.name}`, width, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);
  out.push(kvRow([['金额单位', model.unit], ['币种', '人民币']]));
  out.push({
    cells: [
      noteCell(
        '成本费用类按正数金额列示; 财务费用保留原符号(负数 = 利息收入多于利息支出)。',
      ),
    ],
  });
  out.push({ cells: [] });

  out.push(statementHeader(rows));
  out.push(
    ...statementBody(rows, [
      { label: '营业收入', pick: (r) => pickNum(r.income, 'revenue') },
      { label: '营业成本', pick: (r) => pickNum(r.income, 'cogs') },
      { label: '毛利', pick: (r) => pickNum(r.income, 'gross_profit'), bold: true },
      { label: '税金及附加', pick: (r) => pickNum(r.income, 'tax_surcharge') },
      { label: '销售费用', pick: (r) => pickNum(r.income, 'selling_expense') },
      { label: '管理费用', pick: (r) => pickNum(r.income, 'admin_expense') },
      { label: '研发费用', pick: (r) => pickNum(r.income, 'rd_expense') },
      { label: '财务费用', pick: (r) => pickNum(r.income, 'finance_expense') },
      { label: '其他收益', pick: (r) => pickNum(r.income, 'other_income') },
      { label: '营业利润', pick: (r) => pickNum(r.income, 'operating_profit'), bold: true },
      { label: '营业外收入', pick: (r) => pickNum(r.income, 'non_operating_income') },
      { label: '营业外支出', pick: (r) => pickNum(r.income, 'non_operating_expense') },
      { label: '利润总额', pick: (r) => pickNum(r.income, 'pretax_profit'), bold: true },
      { label: '所得税费用', pick: (r) => pickNum(r.income, 'income_tax') },
      { label: '净利润', pick: (r) => pickNum(r.income, 'net_profit'), bold: true },
      { label: 'EBITDA', pick: (r) => pickNum(r.income, 'ebitda'), bold: true },
    ]),
  );

  return {
    name: '利润表',
    columns: [30, ...rows.map(() => 16)],
    rows: out,
    merges,
    freezeRows: 5,
    showGridLines: false,
  };
}

function buildBalanceSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const rows = result.rows ?? [];
  const width = rows.length + 1;
  const lastCol = colName(width - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  const assetKeys = orderedKeys(ASSET_ORDER, ASSET_KEYS);
  const liabilityKeys = orderedKeys(LIABILITY_ORDER, LIABILITY_KEYS);
  const equityKeys = orderedKeys(EQUITY_ORDER, EQUITY_KEYS);

  out.push(mergedRow(`资产负债表 · ${model.name}`, width, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);
  out.push(kvRow([['金额单位', model.unit], ['币种', '人民币']]));
  out.push({
    cells: [
      noteCell('各科目为期末时点余额; 预测年份由引擎按勾稽关系推算。'),
    ],
  });
  out.push({ cells: [] });

  out.push(statementHeader(rows));
  out.push({ cells: [sectionCell('资产'), ...blankCells(rows.length)] });

  const sectionRows = (
    keys: string[],
    fallbackPrefix: string,
  ): XlsxRow[] =>
    keys.map((k) => ({
      cells: [
        labelCell(accountLabel(k, `${fallbackPrefix}${k}`), { indent: 1 }),
        ...rows.map((r) =>
          numCell(pickNum(r.balance, k), NUM_AMOUNT, { forecast: r.forecast }),
        ),
      ],
    }));

  out.push(...sectionRows(assetKeys, '资产'));
  out.push({
    cells: [
      labelCell('资产合计', { bold: true }),
      ...rows.map((r) =>
        numCell(sumSection(r, assetKeys), NUM_AMOUNT, {
          bold: true,
          forecast: r.forecast,
        }),
      ),
    ],
  });

  out.push({ cells: [sectionCell('负债'), ...blankCells(rows.length)] });
  out.push(...sectionRows(liabilityKeys, '负债'));
  out.push({
    cells: [
      labelCell('负债合计', { bold: true }),
      ...rows.map((r) =>
        numCell(sumSection(r, liabilityKeys), NUM_AMOUNT, {
          bold: true,
          forecast: r.forecast,
        }),
      ),
    ],
  });

  out.push({ cells: [sectionCell('所有者权益'), ...blankCells(rows.length)] });
  out.push(...sectionRows(equityKeys, '权益'));
  out.push({
    cells: [
      labelCell('所有者权益合计', { bold: true }),
      ...rows.map((r) =>
        numCell(sumSection(r, equityKeys), NUM_AMOUNT, {
          bold: true,
          forecast: r.forecast,
        }),
      ),
    ],
  });

  out.push({ cells: [] });
  const balanceCheck = result.checks?.balance ?? {};
  out.push({
    cells: [
      labelCell('校验: 资产 − 负债 − 所有者权益', { bold: true }),
      ...rows.map((r) =>
        numCell(balanceCheck[r.year] ?? null, NUM_AMOUNT, {
          bold: true,
          forecast: r.forecast,
        }),
      ),
    ],
  });

  return {
    name: '资产负债表',
    columns: [32, ...rows.map(() => 16)],
    rows: out,
    merges,
    freezeRows: 5,
    showGridLines: false,
  };
}

function buildCashflowSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const rows = result.rows ?? [];
  const width = rows.length + 1;
  const lastCol = colName(width - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  out.push(mergedRow(`现金流量表 · ${model.name}`, width, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);
  out.push(kvRow([['金额单位', model.unit], ['币种', '人民币']]));
  out.push({
    cells: [
      noteCell(
        '预测年份的经营现金流由「净利润 + 折旧 − 营运资金变动」推出; 历史年份取客户录入值。',
      ),
    ],
  });
  out.push({ cells: [] });

  out.push(statementHeader(rows));
  out.push(
    ...statementBody(rows, [
      {
        label: '经营活动产生的现金流量净额',
        pick: (r) => pickNum(r.cashflow, 'cfo'),
        bold: true,
      },
      { label: '资本开支', pick: (r) => pickNum(r.cashflow, 'capex') },
      { label: '折旧与摊销', pick: (r) => pickNum(r.cashflow, 'depreciation') },
      {
        label: '营运资金变动',
        pick: (r) => pickNum(r.cashflow, 'delta_working_capital'),
      },
      { label: '自由现金流', pick: (r) => pickNum(r.cashflow, 'fcf'), bold: true },
      { label: '期末现金余额', pick: (r) => pickNum(r.cashflow, 'cash_end'), bold: true },
    ]),
  );

  return {
    name: '现金流量表',
    columns: [34, ...rows.map(() => 16)],
    rows: out,
    merges,
    freezeRows: 5,
    showGridLines: false,
  };
}

function buildIndicatorsSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const rows = result.rows ?? [];
  const width = rows.length + 1;
  const lastCol = colName(width - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  out.push(mergedRow(`经营指标 · ${model.name}`, width, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);
  out.push(kvRow([['金额单位', model.unit]]));
  out.push({
    cells: [noteCell('比率类按比值存储并以百分比格式显示, 可直接在 Excel 里参与计算。')],
  });
  out.push({
    cells: [
      noteCell(
        '「现金循环天数」= DSO + DIO − DPO, 需要存货 / 应收账款 / 应付账款三项齐全才计算; ' +
          '缺哪一项那一行就留空(不留 0、不留负数) —— 空着比填个假天数诚实。' +
          '周转率分母口径: DIO 用营业成本, DSO / DPO 用营业收入。',
      ),
    ],
  });
  out.push({ cells: [] });

  out.push(statementHeader(rows, '指标'));
  out.push(
    ...statementBody(rows, [
      {
        label: '毛利率',
        pick: (r) => pickIndicator(r.indicators, 'gross_margin'),
        numFmt: NUM_RATIO,
      },
      {
        label: '营业利润率',
        pick: (r) => pickIndicator(r.indicators, 'operating_margin'),
        numFmt: NUM_RATIO,
      },
      {
        label: '净利率',
        pick: (r) => pickIndicator(r.indicators, 'net_margin'),
        numFmt: NUM_RATIO,
      },
      {
        label: 'EBITDA 利润率',
        pick: (r) => pickIndicator(r.indicators, 'ebitda_margin'),
        numFmt: NUM_RATIO,
      },
      {
        label: '收入增长率',
        pick: (r) => pickIndicator(r.indicators, 'revenue_growth'),
        numFmt: NUM_RATIO,
      },
      {
        label: '资产负债率',
        pick: (r) => pickIndicator(r.indicators, 'debt_ratio'),
        numFmt: NUM_RATIO,
      },
      {
        label: '净资产收益率 ROE',
        pick: (r) => pickIndicator(r.indicators, 'roe'),
        numFmt: NUM_RATIO,
      },
      {
        label: '总资产收益率 ROA',
        pick: (r) => pickIndicator(r.indicators, 'roa'),
        numFmt: NUM_RATIO,
      },
      {
        label: '应收周转天数 DSO',
        pick: (r) => pickIndicator(r.indicators, 'dso'),
        numFmt: NUM_DAYS,
      },
      {
        label: '存货周转天数 DIO',
        pick: (r) => pickIndicator(r.indicators, 'dio'),
        numFmt: NUM_DAYS,
      },
      {
        label: '应付周转天数 DPO',
        pick: (r) => pickIndicator(r.indicators, 'dpo'),
        numFmt: NUM_DAYS,
      },
      {
        label: '现金循环天数',
        // ⚠ 走共享口径 cashCycleOf(和看板同一个函数) ——
        //   直接读 cash_cycle 指标会在「引擎没给」时跟屏幕不一致。
        pick: (r) => cashCycleOf(r),
        numFmt: NUM_DAYS,
      },
      {
        label: '利息保障倍数',
        pick: (r) => pickIndicator(r.indicators, 'interest_coverage'),
        numFmt: NUM_MULT,
      },
      {
        label: '经营活动现金流净额',
        pick: (r) => pickIndicator(r.indicators, 'operating_cash_flow'),
        numFmt: NUM_AMOUNT,
      },
      {
        label: '自由现金流',
        pick: (r) => pickIndicator(r.indicators, 'free_cash_flow'),
        numFmt: NUM_AMOUNT,
      },
      {
        label: '期末货币资金',
        pick: (r) => pickIndicator(r.indicators, 'cash_balance'),
        numFmt: NUM_AMOUNT,
      },
    ]),
  );

  return {
    name: '经营指标',
    columns: [26, ...rows.map(() => 16)],
    rows: out,
    merges,
    freezeRows: 5,
    showGridLines: false,
  };
}

const ASSUMPTION_META: Array<{ key: string; label: string; note: string }> = [
  { key: 'forecast_years', label: '预测年数', note: '往未来推算的年数' },
  { key: 'window', label: '滚动窗口', note: '假设外推的窗口年数(取近 W 期均值)' },
  { key: 'revenue_growth', label: '收入增长率', note: 'auto = 按历史滚动均值回归' },
  { key: 'gross_margin', label: '毛利率', note: 'auto = 按历史滚动均值回归' },
  { key: 'tax_rate', label: '所得税率', note: '用于「利润总额 → 净利润」' },
  { key: 'depreciation_rate', label: '折旧率', note: '占期初固定资产的比例' },
  { key: 'interest_rate', label: '有息负债年利率', note: '期初余额 × 利率' },
  { key: 'dividend_payout', label: '股利支付率', note: '净利润中分出去的比例' },
  { key: 'capex_ratio', label: '资本开支占收入比', note: '不填则用历史滚动均值' },
  { key: 'discount_rate', label: '折现率', note: '现金流折现用' },
  { key: 'terminal_growth', label: '永续增长率', note: '终值计算用' },
];

const RATIO_LABELS: Record<string, string> = {
  gross_margin: '毛利率',
  revenue_growth: '收入增长率',
  tax_surcharge: '税金及附加率',
  selling_expense: '销售费用率',
  admin_expense: '管理费用率',
  rd_expense: '研发费用率',
  finance_expense: '财务费用率',
  other_income: '其他收益率',
  non_operating_income: '营业外收入率',
  non_operating_expense: '营业外支出率',
  accounts_receivable_ratio: '应收账款占收入比',
  inventory_ratio: '存货占营业成本比',
  accounts_payable_ratio: '应付账款占收入比',
  tax_rate: '所得税率',
  capex_ratio: '资本开支占收入比',
  depreciation_rate: '折旧率',
  interest_rate: '有息负债利率',
};

function buildAssumptionsSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const out: XlsxRow[] = [];
  const merges: string[] = [];
  const used = result.assumptionsUsed ?? {};
  // 假设键是动态的(要按字典逐项列出来), 这里统一转成可动态索引的形状
  const userAssumptions = (model.assumptions ?? {}) as unknown as Record<
    string,
    unknown
  >;

  out.push(mergedRow(`预测假设 · ${model.name}`, 4, TITLE_STYLE, 26));
  merges.push('A1:D1');
  out.push({
    cells: [
      noteCell(
        '「用户设定」是客户在平台里填的值;「引擎采用」是这次计算实际用的值(auto 表示按历史数据自动倒推)。',
      ),
    ],
  });
  out.push({ cells: [] });

  out.push({
    height: 20,
    cells: [
      headerCell('假设项'),
      headerCell('用户设定'),
      headerCell('引擎采用'),
      headerCell('说明'),
    ],
  });
  for (const meta of ASSUMPTION_META) {
    const user = userAssumptions[meta.key];
    const usedValue = used[meta.key];
    out.push({
      cells: [
        labelCell(meta.label),
        assumptionCell(user, meta.key),
        assumptionCell(usedValue, meta.key),
        textCell(meta.note),
      ],
    });
  }

  // 行业适配: 显示行业**名称**而不是 slug, 详见「行业适配」表
  const indView = industryAdaptationView(model.assumptions?.industry, model.values);
  if (indView.slug !== 'generic') {
    out.push({
      cells: [
        labelCell('行业适配'),
        textCell(indView.name),
        textCell(indView.name),
        textCell(
          '按方法论第六章该行业的口径检查录入完整度(关键科目); 详见「行业适配」表',
        ),
      ],
    });
  }

  // ---------------- 历史倒推比率 ----------------
  out.push({ cells: [] });
  out.push(mergedRow('历史期倒推比率（引擎从录入数据反推出来）', 4, { ...TITLE_STYLE, size: 12 }, 20));
  merges.push(`A${out.length}:D${out.length}`);
  const historyYears = result.historyYears ?? [];
  out.push({
    height: 20,
    cells: [
      headerCell('比率'),
      ...historyYears.map((y) => headerCell(y)),
    ],
  });
  const histRatios = result.historyRatios ?? {};
  for (const key of Object.keys(histRatios)) {
    out.push({
      cells: [
        labelCell(RATIO_LABELS[key] ?? key),
        ...historyYears.map((y) =>
          numCell(pickIndicator(histRatios[key], y), NUM_RATIO),
        ),
      ],
    });
  }

  // ---------------- 预测期采用比率 ----------------
  out.push({ cells: [] });
  out.push(mergedRow('预测期采用的比率', 4, { ...TITLE_STYLE, size: 12 }, 20));
  merges.push(`A${out.length}:D${out.length}`);
  const forecastYears = result.forecastYears ?? [];
  out.push({
    height: 20,
    cells: [
      headerCell('比率'),
      ...forecastYears.map((y) => headerCell(`${y}E`, true)),
    ],
  });
  const fcRatios = result.forecastRatios ?? {};
  for (const key of Object.keys(fcRatios)) {
    out.push({
      cells: [
        labelCell(RATIO_LABELS[key] ?? key),
        ...forecastYears.map((y) => numCell(pickIndicator(fcRatios[key], y), NUM_RATIO, { forecast: true })),
      ],
    });
  }

  return {
    name: '预测假设',
    columns: [26, 16, 16, 52],
    rows: out,
    merges,
    freezeRows: 1,
    showGridLines: false,
  };
}

/**
 * 合规敞口与现金流缺口(第 9 张表)
 *
 * 这张表是「风险 → 金额 → 现金流缺口」闭环的落地页:
 *   年化合规敞口(来自审核量化的年化损失) → 不整改情景下现金什么时候撑不住
 *   → 一次性整改投入 → 几年回本
 *
 * ⚠ 口径: 金额都是**模型单位下的原值**, 与其它表一致, 不做换算。
 */
function buildComplianceSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const rows = complianceRows(result.rows);
  const c = result.compliance;
  const width = Math.max(rows.length + 1, 4);
  const lastCol = colName(width - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  out.push(mergedRow(`合规敞口与现金流缺口 · ${model.name}`, width, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);

  if (!c) {
    out.push(kvRow([['金额单位', model.unit]]));
    out.push({
      cells: [
        noteCell(
          '本模型没有填「年化合规敞口」, 所以没有这一张对照表。在「预测假设」里填入敞口(可从审核报告带入)后重新计算, 这里就会出现「不整改 / 整改后」的现金流对照与回本测算。',
        ),
      ],
    });
    return {
      name: '合规敞口',
      columns: [34, 18, 18, 18],
      rows: out,
      merges,
      freezeRows: 1,
      showGridLines: false,
    };
  }

  // ⚠ 金额单元格必须是**数字**: 客户可能要拿它去算回本, 写成文本就没法参与计算。
  //   「敞口来源」「整改回本」是结论文字, 文本单元格才对。
  out.push({
    cells: [
      labelCell('金额单位', { bold: true }),
      textCell(model.unit),
      labelCell('年化合规敞口', { bold: true }),
      numCell(c.annualExposure, NUM_AMOUNT),
    ],
  });
  out.push({
    cells: [
      labelCell('敞口来源', { bold: true }),
      textCell(c.label ?? '手工填写'),
      labelCell('一次性整改投入', { bold: true }),
      c.remediation != null
        ? numCell(c.remediation, NUM_AMOUNT)
        : textCell('未填'),
    ],
  });
  out.push({
    cells: [
      labelCell('来源报告', { bold: true }),
      textCell(c.sourceReportId ?? '—'),
      labelCell('整改回本', { bold: true }),
      textCell(
        c.paybackYears != null
          ? `第 ${c.paybackYears} 个预测年`
          : c.remediation == null
            ? '未填整改投入, 无法测算'
            : '预测期内未回本',
      ),
    ],
  });
  out.push({
    cells: [
      noteCell(
        '口径: 「基准情景」是不带合规敞口的推演;「不整改」= 每个预测年都扣年化敞口;「整改后」= 第一年扣一次性整改投入, 之后不再有敞口。现金缺口 = 期末现金为负、需要外部补足的金额。',
      ),
    ],
  });
  out.push({ cells: [] });

  // ---------------- 结论 ----------------
  out.push(
    mergedRow('结论', width, { ...TITLE_STYLE, size: 12 }, 20),
  );
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  const gapYears = Object.entries(c.unmitigated.gapByYear)
    .filter(([, v]) => v > 0)
    .map(([y]) => y);
  out.push({
    cells: [
      labelCell('不整改 · 首个现金缺口年份', { bold: true }),
      textCell(c.unmitigated.firstGapYear ?? '预测期内没有出现缺口'),
      labelCell('不整改 · 最大缺口', { bold: true }),
      numCell(c.unmitigated.maxGap > 0 ? c.unmitigated.maxGap : null, NUM_AMOUNT),
    ],
  });
  out.push({
    cells: [
      labelCell('整改后 · 首个现金缺口年份', { bold: true }),
      textCell(c.mitigated.firstGapYear ?? '预测期内没有出现缺口'),
      labelCell('整改后 · 最大缺口', { bold: true }),
      numCell(c.mitigated.maxGap > 0 ? c.mitigated.maxGap : null, NUM_AMOUNT),
    ],
  });
  out.push({
    cells: [
      labelCell('预测期末 · 敞口累计侵蚀现金', { bold: true }),
      numCell(
        lastDelta(c.unmitigated.deltaByYear),
        NUM_AMOUNT,
      ),
      labelCell('预测期末 · 整改相对不整改的累计差额', { bold: true }),
      numCell(c.cumulativeSaving, NUM_AMOUNT),
    ],
  });
  out.push({ cells: [] });

  // ---------------- 逐年对照 ----------------
  out.push(
    mergedRow('逐年对照（基准 / 不整改 / 整改后）', width, { ...TITLE_STYLE, size: 12 }, 20),
  );
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  out.push({
    height: 20,
    cells: [
      headerCell('项目'),
      ...rows.map((r) => headerCell(yearLabel(r), true)),
    ],
  });
  for (const def of COMPLIANCE_TABLE_ROWS) {
    out.push({
      cells: [
        labelCell(def.label),
        ...rows.map((r) =>
          numCell(def.pick(r), NUM_AMOUNT, {
            forecast: true,
            color: def.negative(r) ? BRAND_RED : INK,
          }),
        ),
      ],
    });
  }
  // 勾稽: 敞口情景下三表仍然闭合(敞口没有把闭环打破)
  out.push({
    cells: [
      labelCell('勾稽: 情景推演下 资产 − 负债 − 所有者权益', { bold: true }),
      ...rows.map((r) =>
        numCell(c.unmitigated.balanceCheck[r.year] ?? null, NUM_AMOUNT, {
          bold: true,
          forecast: true,
        }),
      ),
    ],
  });

  if (gapYears.length) {
    out.push({ cells: [] });
    out.push({
      cells: [
        noteCell(
          `现金缺口出现在 ${gapYears.join('、')} —— 这些年份期末现金为负, 需要外部资金补足, 否则模型推不出下一步。`,
        ),
      ],
    });
  }

  return {
    name: '合规敞口',
    columns: [34, ...rows.map(() => 16)],
    rows: out,
    merges,
    freezeRows: 1,
    showGridLines: false,
  };
}

/** 一个逐年字典的最后一个值 */
function lastDelta(rec: Record<string, number>): number | null {
  const keys = Object.keys(rec ?? {});
  if (!keys.length) return null;
  return rec[keys[keys.length - 1]] ?? null;
}

/**
 * 收入驱动线(量价拆解) —— 第 7 张表
 *
 * 这张表回答客户最常问的那句:「明年凭什么能做这么多收入?」
 *
 * ⚠ 口径与屏幕同源: 量价拆解的算式只写在 view.ts 的 revenueLineViews 里,
 *   这里只调它, 不自己再算一遍。
 * ⚠ 逐年对照那两行是**勾稽**: 「驱动线合计收入」由引擎吐出来,
 *   「引擎预测营业收入」也由引擎吐出来, 两者必须逐格相等 ——
 *   相等才证明「面板上看到的量价」和「引擎实际算的收入」是同一个数。
 */
function buildRevenueLinesSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const views = revenueLineViews(model.assumptions?.revenue_lines);
  const summary = revenueLineSummary(views);
  const forecastRows = (result.rows ?? []).filter((r) => r.forecast);
  const width = Math.max(7, forecastRows.length + 1);
  const lastCol = colName(width - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  out.push(mergedRow(`收入驱动线(量价拆解) · ${model.name}`, width, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);

  const sourceText =
    result.revenueSource === 'lines'
      ? '量价拆解(全部预测年)'
      : result.revenueSource === 'mixed'
        ? '部分量价拆解 + 部分按历史增长率外推'
        : '按历史增长率外推(未启用驱动线)';

  out.push(kvRow([['金额单位', model.unit], ['预测收入口径', sourceText]]));
  out.push({
    cells: [
      noteCell(
        '基期年收入 = 基期量 × 基期价 × 期间系数; 引擎从基期起按量/价年增长率逐年外推到预测年。期间系数把「量 × 价」换算成年度: 年=1、季=4、月=12(人数 × 人均月产值也填 12)。',
      ),
    ],
  });
  out.push({ cells: [] });

  if (!views.length) {
    out.push({
      cells: [
        noteCell(
          '本模型没有填收入驱动线, 预测收入按历史增长率外推。在录入页的「收入驱动线(量价拆解)」里填入量与价后重新计算, 这里就会列出每条驱动线的量价与逐年推演结果。',
        ),
      ],
    });
    return {
      name: '收入驱动线',
      columns: [26, 14, 14, 12, 12, 12, 18],
      rows: out,
      merges,
      freezeRows: 1,
      showGridLines: false,
    };
  }

  // ---------------- 驱动线明细 ----------------
  out.push(mergedRow('驱动线明细', width, { ...TITLE_STYLE, size: 12 }, 20));
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  out.push({
    height: 20,
    cells: [
      headerCell('驱动线'),
      headerCell('基期量'),
      headerCell('基期价'),
      headerCell('期间系数'),
      headerCell('量年增长'),
      headerCell('价年增长'),
      headerCell('基期年收入'),
      ...blankCells(width - 7),
    ],
  });

  for (const v of views) {
    out.push({
      cells: [
        labelCell(v.name),
        numCell(v.baseQty, NUM_AMOUNT),
        numCell(v.basePrice, NUM_AMOUNT),
        numCell(v.periodFactor, NUM_MULT),
        numCell(v.qtyGrowth, NUM_RATIO),
        numCell(v.priceGrowth, NUM_RATIO),
        numCell(v.baseAmount, NUM_AMOUNT),
        ...blankCells(width - 7),
      ],
    });
  }

  out.push({
    cells: [
      labelCell('合计', { bold: true }),
      textCell(''),
      textCell(''),
      textCell(''),
      textCell(''),
      textCell(''),
      numCell(summary.baseTotal, NUM_AMOUNT, { bold: true }),
      ...blankCells(width - 7),
    ],
  });
  out.push({
    cells: [
      noteCell(
        `共 ${summary.count} 条驱动线, 其中 ${summary.complete} 条填全了量价。未填全的线不参与计算, 引擎会按历史增长率外推(见下面「逐年对照」的差额行)。`,
      ),
    ],
  });
  out.push({ cells: [] });

  // ---------------- 逐年对照(勾稽) ----------------
  out.push(
    mergedRow('逐年对照（驱动线合计 vs 引擎预测营业收入）', width, { ...TITLE_STYLE, size: 12 }, 20),
  );
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  out.push({
    height: 20,
    cells: [
      headerCell('项目'),
      ...forecastRows.map((r) => headerCell(yearLabel(r), true)),
      ...blankCells(Math.max(0, width - 1 - forecastRows.length)),
    ],
  });

  const byLines = result.revenueByLines ?? {};
  out.push({
    cells: [
      labelCell('驱动线合计收入'),
      ...forecastRows.map((r) => numCell(byLines[r.year] ?? null, NUM_AMOUNT, { forecast: true })),
      ...blankCells(Math.max(0, width - 1 - forecastRows.length)),
    ],
  });
  out.push({
    cells: [
      labelCell('引擎预测营业收入'),
      ...forecastRows.map((r) =>
        numCell(pickNum(r.income, 'revenue'), NUM_AMOUNT, { forecast: true }),
      ),
      ...blankCells(Math.max(0, width - 1 - forecastRows.length)),
    ],
  });
  out.push({
    cells: [
      labelCell('勾稽: 差额(应为 0)', { bold: true }),
      ...forecastRows.map((r) => {
        const a = byLines[r.year];
        const b = pickNum(r.income, 'revenue');
        const diff = a != null && b != null ? a - b : null;
        return numCell(diff, NUM_AMOUNT, {
          bold: true,
          forecast: true,
          color: diff != null && Math.abs(diff) > 0.01 ? BRAND_RED : INK,
        });
      }),
      ...blankCells(Math.max(0, width - 1 - forecastRows.length)),
    ],
  });
  out.push({
    cells: [
      noteCell(
        '差额为 0 表示「引擎预测的收入」与「按驱动线量价算出来的收入」完全一致 —— 差额不为 0 说明有预测年回落到按历史增长率外推(通常是某条驱动线没填全量价)。',
      ),
    ],
  });

  return {
    name: '收入驱动线',
    columns: [26, 14, 14, 12, 12, 12, 18, ...forecastRows.map(() => 16)].slice(0, Math.max(8, width)),
    rows: out,
    merges,
    freezeRows: 1,
    showGridLines: false,
  };
}

const MODULE_LABELS: Record<string, string> = {
  labour: '劳动用工合规',
  contract: '合同合规',
  tax: '税务合规',
};

const LEVEL_LABELS: Record<string, string> = {
  error: '错误',
  warn: '警告',
  info: '提示',
};

/**
 * 行业适配(第 11 张表)
 *
 * 把《跨行业建模方法论》第六章的「行业适配对照表」一起导出给客户:
 *   收入驱动树 → 建议驱动线 → 关键科目(含录入状态) → 特别注意
 *   → 换行业要替换的四层输入 → 移植细节
 *
 * ⚠ 口径与屏幕同源: 内容全部走 view.ts 的 industryAdaptationView,
 *   屏幕上的行业适配面板和这张表显示的是同一个内容。
 */
function buildIndustrySheet(input: FinanceExportInput): XlsxSheet {
  const { model } = input;
  const view = industryAdaptationView(model.assumptions?.industry, model.values);
  const W = 5;
  const lastCol = colName(W - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  out.push(mergedRow(`行业适配 · ${model.name}`, W, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);
  out.push(
    kvRow([
      ['金额单位', model.unit],
      ['当前行业', view.name],
      ['方法论来源', '《中国移动财务模型逻辑架构与跨行业建模方法论》第六章'],
    ]),
  );
  out.push({
    cells: [
      noteCell(
        '本表是建模口径建议, 不改变引擎算法; 关键科目「已录」状态按客户实际录入的数据判断。',
      ),
    ],
  });
  out.push({ cells: [] });

  if (view.slug === 'generic') {
    out.push(mergedRow('未指定行业(通用口径)', W, { ...TITLE_STYLE, size: 12 }, 20));
    merges.push(`A${out.length}:${lastCol}${out.length}`);
    out.push({
      cells: [
        noteCell(
          '当前是通用口径: 预测收入按历史增长率外推, 营运资金按余额 ÷ 收入(存货 ÷ 营业成本)倒推。在平台的「行业适配」面板里选一个行业, 这里会显示该行业的驱动树、关键科目与口径提醒。',
        ),
      ],
    });
    out.push({ cells: [] });
  } else {
    // ---------------- 收入驱动树 ----------------
    out.push(mergedRow('收入驱动树(方法论建议)', W, { ...TITLE_STYLE, size: 12 }, 20));
    merges.push(`A${out.length}:${lastCol}${out.length}`);
    out.push({ cells: [labelCell('收入驱动树'), textCell(view.revenueTree)] });
    out.push({
      cells: [
        noteCell(
          '以下是方法论原文的拆句结果。平台只给口径建议, 量与价由客户按自己业务填写 —— 平台不编数。',
        ),
      ],
    });
    out.push({ cells: [] });

    // ---------------- 建议驱动线 ----------------
    out.push(mergedRow('建议驱动线(可套用)', W, { ...TITLE_STYLE, size: 12 }, 20));
    merges.push(`A${out.length}:${lastCol}${out.length}`);
    out.push({
      height: 20,
      cells: [
        headerCell('建议驱动线'),
        headerCell('量填什么'),
        headerCell('价填什么'),
        headerCell('期间系数'),
        headerCell('口径说明'),
      ],
    });
    for (const d of view.drivers) {
      out.push({
        cells: [
          labelCell(d.name),
          textCell(d.qtyHint),
          textCell(d.priceHint),
          numCell(d.periodFactor, NUM_MULT),
          textCell(d.note),
        ],
      });
    }
    out.push({ cells: [] });

    // ---------------- 关键科目 ----------------
    out.push(mergedRow('该行业的关键科目', W, { ...TITLE_STYLE, size: 12 }, 20));
    merges.push(`A${out.length}:${lastCol}${out.length}`);
    out.push({
      height: 20,
      cells: [
        headerCell('科目'),
        headerCell('科目 Key'),
        headerCell('方法论说明'),
        headerCell('是否已录'),
        headerCell('是否影响预测外推'),
      ],
    });
    for (const k of view.keyAccounts) {
      out.push({
        cells: [
          labelCell(k.label),
          textCell(k.key),
          textCell(k.note),
          textCell(k.filled ? '已录' : '未录', {
            bold: !k.filled,
            color: k.filled ? INK : k.forecastInput ? BRAND_RED : GOLD,
          }),
          textCell(k.forecastInput ? '是(缺了预测会失真)' : '否(只影响资产负债勾稽)'),
        ],
      });
    }
    out.push({ cells: [] });

    // ---------------- 特别注意 ----------------
    out.push(mergedRow('特别注意', W, { ...TITLE_STYLE, size: 12 }, 20));
    merges.push(`A${out.length}:${lastCol}${out.length}`);
    for (const c of view.cautions) {
      out.push({
        cells: [
          labelCell('· ' + c),
          textCell(''),
          textCell(''),
          textCell(''),
          textCell(''),
        ],
      });
    }
    out.push({ cells: [] });
  }

  // ---------------- 四层输入替换清单 ----------------
  out.push(
    mergedRow('换行业时真正要替换的东西(四层输入清单)', W, { ...TITLE_STYLE, size: 12 }, 20),
  );
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  out.push({
    height: 20,
    cells: [
      headerCell('层'),
      headerCell('源模型里是什么'),
      headerCell('换行业时的动作'),
      headerCell('平台里对应'),
      headerCell('工作量'),
    ],
  });
  for (const l of view.layers) {
    out.push({
      cells: [
        labelCell(l.layer),
        textCell(l.content),
        textCell(l.action),
        textCell(l.platform),
        textCell(l.effort),
      ],
    });
  }
  out.push({ cells: [] });

  // ---------------- 移植细节 ----------------
  out.push(mergedRow('移植时最容易忽略的细节', W, { ...TITLE_STYLE, size: 12 }, 20));
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  out.push({
    height: 20,
    cells: [
      headerCell('细节'),
      headerCell('平台是否已处理'),
      headerCell('说明'),
      headerCell(''),
      headerCell(''),
    ],
  });
  for (const n of view.portingNotes) {
    out.push({
      cells: [
        labelCell(n.title),
        textCell(n.handled ? '平台已处理' : '需人工确认', {
          bold: !n.handled,
          color: n.handled ? INK : GOLD,
        }),
        textCell(n.detail),
        textCell(''),
        textCell(''),
      ],
    });
  }
  out.push({ cells: [] });

  // ---------------- 说明 ----------------
  out.push(mergedRow('说明', W, { ...TITLE_STYLE, size: 12 }, 20));
  merges.push(`A${out.length}:${lastCol}${out.length}`);
  for (const n of view.notes) {
    out.push({
      cells: [
        noteCell('· ' + n),
        textCell(''),
        textCell(''),
        textCell(''),
        textCell(''),
      ],
    });
  }

  return {
    name: '行业适配',
    columns: [30, 26, 30, 20, 44],
    rows: out,
    merges,
    freezeRows: 1,
    showGridLines: false,
  };
}

function buildDiagnosticsSheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const out: XlsxRow[] = [];
  const merges: string[] = [];
  const diagnostics = result.diagnostics ?? [];

  out.push(mergedRow(`风险诊断 · ${model.name}`, 5, TITLE_STYLE, 26));
  merges.push('A1:E1');
  out.push(kvRow([['金额单位', model.unit]]));
  out.push({
    cells: [
      noteCell(
        '引擎根据录入数据与推演结果自动识别, 供整改与复核使用。诊断里出现的金额单位与模型一致, 未做换算。',
      ),
    ],
  });
  out.push({ cells: [] });

  out.push({
    height: 20,
    cells: [
      headerCell('级别'),
      headerCell('编码'),
      headerCell('标题'),
      headerCell('说明'),
      headerCell('对应平台模块'),
    ],
  });

  if (diagnostics.length === 0) {
    out.push({ cells: [noteCell('引擎没有发现异常 —— 数据完整、勾稽关系正常。')] });
  } else {
    for (const d of diagnostics as Diagnostic[]) {
      const level = LEVEL_LABELS[d.level] ?? d.level;
      out.push({
        cells: [
          textCell(level, {
            bold: true,
            color: d.level === 'error' ? BRAND_RED : d.level === 'warn' ? GOLD : INK,
          }),
          textCell(d.code ?? ''),
          textCell(d.title ?? ''),
          textCell(d.detail ?? ''),
          textCell(d.module ? (MODULE_LABELS[d.module] ?? d.module) : '—'),
        ],
      });
    }
  }

  return {
    name: '风险诊断',
    columns: [10, 18, 28, 70, 18],
    rows: out,
    merges,
    freezeRows: 4,
    showGridLines: false,
  };
}

function buildEntrySheet(input: FinanceExportInput): XlsxSheet {
  const { model, result } = input;
  const years = model.years ?? [];
  const values = model.values ?? {};
  const width = years.length + 2;
  const lastCol = colName(width - 1);
  const out: XlsxRow[] = [];
  const merges: string[] = [];

  const filled = FINANCE_ACCOUNTS.filter((a) => {
    const row = values[a.key];
    return row && Object.keys(row).length > 0;
  });

  out.push(mergedRow(`录入数据 · ${model.name}`, width, TITLE_STYLE, 26));
  merges.push(`A1:${lastCol}1`);
  out.push(
    kvRow([
      ['金额单位', model.unit],
      ['已录入科目', `${filled.length} / ${FINANCE_ACCOUNTS.length}`],
      [
        '缺失关键科目',
        result.missingAccounts?.length
          ? result.missingAccounts
              .map((k) => ACCOUNT_MAP.get(k)?.label ?? k)
              .join('、')
          : '无',
      ],
    ]),
  );
  out.push({
    cells: [noteCell('这里是客户录入的原始数值, 与模型单位一致, 未做换算; 空白表示当年未录入。')],
  });
  out.push({ cells: [] });

  out.push({
    height: 20,
    cells: [
      headerCell('科目'),
      headerCell('科目 Key'),
      ...years.map((y) => headerCell(y)),
    ],
  });

  for (const meta of Object.values(FINANCE_GROUP_META)) {
    const groupAccounts = filled.filter((a) => FINANCE_GROUP_META[a.group].label === meta.label);
    if (!groupAccounts.length) continue;
    out.push({ cells: [sectionCell(meta.label), ...blankCells(width - 1)] });
    for (const acc of groupAccounts) {
      out.push({
        cells: [
          labelCell(acc.label),
          textCell(acc.key),
          ...years.map((y) => numCell(values[acc.key]?.[y] ?? null, NUM_AMOUNT)),
        ],
      });
    }
  }

  return {
    name: '录入数据',
    columns: [30, 26, ...years.map(() => 16)],
    rows: out,
    merges,
    freezeRows: 5,
    showGridLines: false,
  };
}

// ---------------- 对外入口 ----------------

/** 导出文件名: 模型名 + 时间戳(去掉文件系统不认的字符) */
export function exportFileName(modelName: string, at?: Date): string {
  const d = at ?? new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const safe = (modelName || '财务模型')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .slice(0, 40);
  return `${safe}_经营预测_${stamp}.xlsx`;
}

function formatStamp(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 生成全部工作表 */
export function buildFinanceExportSheets(input: FinanceExportInput): XlsxSheet[] {
  return [
    buildDashboardSheet(input),
    buildIncomeSheet(input),
    buildBalanceSheet(input),
    buildCashflowSheet(input),
    buildIndicatorsSheet(input),
    buildAssumptionsSheet(input),
    buildRevenueLinesSheet(input),
    buildComplianceSheet(input),
    buildDiagnosticsSheet(input),
    buildEntrySheet(input),
    buildIndustrySheet(input),
  ];
}

/** 生成 xlsx 文件字节 */
export async function buildFinanceExportBuffer(
  input: FinanceExportInput,
): Promise<Buffer> {
  return buildXlsx(buildFinanceExportSheets(input));
}
