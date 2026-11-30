// =====================================================
// 财务模型 · Excel 导入 (2026-11-14)
// =====================================================
// 客户手里的报表千奇百怪, 但**宽表**是绝对主流:
//     A: 科目名称  |  B: 2021  |  C: 2022  |  D: 2023
//     营业收入     |  1000     |  1200     |  1500
//     营业成本     |   600     |   700     |   800
// 本模块负责: 找到表头行 → 认出年份列 → 把每行标签匹配到科目字典 → 取出数值。
//
// 识别不准怎么办: 导入结果**原样返回给前端展示**, 用户可以逐行改科目归属,
// 确认后再入库。所以自动识别只是"省打字", 不需要 100% 准确。
//
// ⚠ 符号处理(与 accounts.ts 的约定一致):
//   成本费用类一律取绝对值(客户表格里经常写成负数);
//   **财务费用保留原符号** —— 负数代表净利息收入, 语义不能丢。
//
// ⚠ 预测年份(表头带 E, 如 2023E)不当作历史数据导入:
//   那是别人的预测, 不是客户的实际经营数据, 混进历史会污染引擎的比率倒推。
// =====================================================

import {
  FINANCE_ACCOUNTS,
  matchAccountByHeader,
  normalizeHeader,
  type FinanceAccount,
} from './accounts';
// 用相对路径而不是 @/ 别名: 这个模块要能在脱离 Next.js 的环境里单独编译测试。
// import type 会在编译后被擦除, 所以不会产生运行时依赖。
import type { XlsxParsed, XlsxSheetData, XlsxValue } from '../xlsx/read';

/** 成本费用类科目: 导入时取绝对值 */
const EXPENSE_KEYS = new Set([
  'cogs',
  'tax_surcharge',
  'selling_expense',
  'admin_expense',
  'rd_expense',
  'non_operating_expense',
]);

/** 允许保留原符号的科目(负数有业务含义) */
const SIGNED_KEYS = new Set(['finance_expense']);

export interface ImportedAccount {
  key: string;
  /** 字典里的标准名 */
  label: string;
  /** 客户表里的原始标签 */
  header: string;
  /** 年份 → 金额 */
  values: Record<string, number>;
}

export interface ImportResult {
  sheetName: string;
  /** 识别出的历史年份(已剔除预测年) */
  years: string[];
  /** 文件里带 E 后缀的预测年份(仅提示, 不导入) */
  forecastYearsInFile: string[];
  accounts: ImportedAccount[];
  /** 识别不出科目的行标签 */
  unmatched: string[];
  /** 从标题里猜到的单位, 例如「亿元」 */
  unitHint: string | null;
  /** 表头行在第几行(1 基) */
  headerRow: number | null;
  /** 提示信息 */
  notes: string[];
}

export interface ImportOptions {
  /** 只在这个工作表里找; 不传则自动挑命中最多的 */
  sheetName?: string;
}

/** 单元格 → 年份标签 */
function parseYearCell(v: XlsxValue): { year: string; forecast: boolean } | null {
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) return null;
    if (v >= 1900 && v <= 2100) return { year: String(v), forecast: false };
    return null;
  }
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  const m = /^(?:FY)?((?:19|20)\d{2})\s*[年]?\s*([EeAa]?)$/.exec(s);
  if (!m) return null;
  const suffix = m[2].toUpperCase();
  return { year: m[1], forecast: suffix === 'E' };
}

/** 取一行的标签文本(年份列之前的那些文本格) */
function rowLabel(grid: XlsxValue[][], rowIdx: number, firstYearCol: number): string {
  const row = grid[rowIdx] ?? [];
  const parts: string[] = [];
  for (let c = 0; c < firstYearCol; c++) {
    const cell = row[c];
    if (typeof cell === 'string') {
      const t = cell.replace(/[\s　]/g, '').replace(/[:：]$/, '');
      if (t) parts.push(t);
    }
  }
  return parts.join('');
}

/** 把单元格值转成数字; 不能转就返回 null */
function toNumber(v: XlsxValue): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const cleaned = v.replace(/[,，\s　]/g, '').replace(/[()（）]/g, '');
    if (!cleaned || cleaned === '-' || cleaned === '—') return null;
    // 去掉百分号等尾巴
    const pct = cleaned.endsWith('%');
    const n = Number(cleaned.replace(/%$/, ''));
    if (!Number.isFinite(n)) return null;
    return pct ? n / 100 : n;
  }
  return null;
}

/** 从标题行里猜单位 */
function detectUnit(grid: XlsxValue[][]): string | null {
  for (let r = 0; r < Math.min(5, grid.length); r++) {
    const row = grid[r] ?? [];
    for (const cell of row) {
      if (typeof cell !== 'string') continue;
      const m = /单位\s*[:：]?\s*(万元|亿元|千元|元)/.exec(cell);
      if (m) return m[1];
    }
  }
  return null;
}

/**
 * 在一张工作表里找表头行: 含**最多**年份状单元格的那一行
 */
function findHeaderRow(grid: XlsxValue[][]): { row: number; cols: Array<{ col: number; year: string; forecast: boolean }> } | null {
  let best: { row: number; cols: Array<{ col: number; year: string; forecast: boolean }> } | null = null;
  const limit = Math.min(grid.length, 40);
  for (let r = 0; r < limit; r++) {
    const row = grid[r] ?? [];
    const cols: Array<{ col: number; year: string; forecast: boolean }> = [];
    for (let c = 0; c < row.length; c++) {
      const y = parseYearCell(row[c]);
      if (y) cols.push({ col: c, ...y });
    }
    if (cols.length >= 2 && (!best || cols.length > best.cols.length)) {
      best = { row: r, cols };
    }
  }
  return best;
}

/** 导入单个工作表 */
export function importSheet(sheet: XlsxSheetData, opts: ImportOptions = {}): ImportResult {
  const grid = sheet.grid ?? [];
  const result: ImportResult = {
    sheetName: sheet.name,
    years: [],
    forecastYearsInFile: [],
    accounts: [],
    unmatched: [],
    unitHint: detectUnit(grid),
    headerRow: null,
    notes: [],
  };

  const header = findHeaderRow(grid);
  if (!header) {
    result.notes.push('没找到年份表头。请确认表格形如「科目名称 | 2021 | 2022 | 2023」, 且年份写在同一行。');
    return result;
  }
  result.headerRow = header.row + 1;

  const firstYearCol = header.cols[0].col;
  const yearCols = header.cols.filter((c) => !c.forecast);
  const forecastCols = header.cols.filter((c) => c.forecast);

  if (forecastCols.length) {
    result.forecastYearsInFile = forecastCols.map((c) => `${c.year}E`);
    result.notes.push(
      `文件里有 ${forecastCols.length} 个预测年份(${result.forecastYearsInFile.join('、')}), 已忽略 —— 那是原表的预测, 不是实际经营数据。`,
    );
  }
  if (yearCols.length < 2) {
    result.notes.push('只认出 1 个历史年份, 至少需要 2 年才能做趋势分析。');
  }

  const seen = new Set<string>();
  const byKey = new Map<string, ImportedAccount>();
  /** 每个科目当前是「精确匹配」还是「包含匹配」 */
  const exactness = new Map<string, boolean>();

  for (let r = header.row + 1; r < grid.length; r++) {
    const label = rowLabel(grid, r, firstYearCol);
    if (!label) continue;

    const acc = matchAccountByHeader(label);
    if (!acc) {
      if (label.length <= 40) result.unmatched.push(label);
      continue;
    }

    // 匹配精度: 表头归一后与某个别名完全相等 = 精确; 只是包含 = 模糊
    const nh = normalizeHeader(label);
    const isExact = acc.aliases.some((al) => normalizeHeader(al) === nh);

    const row = grid[r] ?? [];
    const values: Record<string, number> = {};
    let got = 0;
    for (const yc of yearCols) {
      const n = toNumber(row[yc.col]);
      if (n === null) continue;
      values[yc.year] = SIGNED_KEYS.has(acc.key) ? n : (EXPENSE_KEYS.has(acc.key) ? Math.abs(n) : n);
      got++;
    }
    if (!got) continue;

    const prevExact = exactness.get(acc.key);
    if (prevExact !== undefined) {
      // 同一个科目出现多行(常见于「营业总收入」和「营业收入」):
      //   精确匹配优先 —— 「应收票据及应收账款」(模糊) 不该盖掉「应收账款」(精确);
      //   都是精确 → 保留先出现的那行。
      if (isExact && !prevExact) {
        byKey.set(acc.key, { key: acc.key, label: acc.label, header: label, values });
        exactness.set(acc.key, true);
        result.notes.push(`「${label}」比先前的匹配更精确, 已改用它。`);
      } else {
        result.notes.push(`「${label}」与前面某行指向同一科目(${acc.label}), 已保留先出现的那行。`);
      }
      continue;
    }

    seen.add(acc.key);
    exactness.set(acc.key, isExact);
    byKey.set(acc.key, { key: acc.key, label: acc.label, header: label, values });
  }

  result.accounts = [...byKey.values()];
  result.years = [...new Set(result.accounts.flatMap((a) => Object.keys(a.values)))].sort();

  if (!result.accounts.length) {
    result.notes.push('没认出任何科目, 请检查科目名称是否与常见会计科目一致。');
  } else if (result.accounts.length < 4) {
    result.notes.push(`只认出 ${result.accounts.length} 个科目, 建议至少录入营业收入和营业成本。`);
  }
  if (result.unmatched.length > 12) {
    result.notes.push(`有 ${result.unmatched.length} 行没认出来, 已略过。`);
  }

  return result;
}

/** 选出识别效果最好的工作表 */
export function importWorkbook(parsed: XlsxParsed, opts: ImportOptions = {}): ImportResult {
  const candidates = parsed.sheets.filter((s) => (opts.sheetName ? s.name === opts.sheetName : true));
  if (!candidates.length) {
    return {
      sheetName: opts.sheetName ?? '',
      years: [],
      forecastYearsInFile: [],
      accounts: [],
      unmatched: [],
      unitHint: null,
      headerRow: null,
      notes: ['指定的工作表不存在。'],
    };
  }

  let best: ImportResult | null = null;
  for (const sheet of candidates) {
    const r = importSheet(sheet, opts);
    if (!best) { best = r; continue; }
    // 选表优先级:
    //   1) 含「营业收入 + 营业成本」的表(利润表)优先 —— 缺了这两个就没法算毛利率;
    //   2) 同优先级下比科目数。
    // 不能只看科目数: 现金流量表/自由现金流表能匹配出更多科目, 但客户真正想导入的
    // 通常是利润表, 而「表头是年份」这种长表匹配率高不代表有用。
    const bestHasCore = hasCore(best);
    const curHasCore = hasCore(r);
    if (curHasCore && !bestHasCore) { best = r; continue; }
    if (curHasCore === bestHasCore && r.accounts.length > best.accounts.length) best = r;
  }
  return best ?? importSheet(candidates[0], opts);
}

/** 是否含「营业收入 + 营业成本」这两个算毛利率的必需科目 */
function hasCore(r: ImportResult): boolean {
  const keys = new Set(r.accounts.map((a) => a.key));
  return keys.has('revenue') && keys.has('cogs');
}

/** 把导入结果转成引擎的输入结构 */
export function toFinanceValues(
  accounts: ImportedAccount[],
): Record<string, Record<string, number>> {
  const values: Record<string, Record<string, number>> = {};
  for (const a of accounts) {
    values[a.key] = { ...a.values };
  }
  return values;
}

/** 字典里所有科目(供前端渲染下拉/映射表) */
export function listAccounts(): FinanceAccount[] {
  return FINANCE_ACCOUNTS;
}

/** 归一化(导出给前端用) */
export { normalizeHeader };
