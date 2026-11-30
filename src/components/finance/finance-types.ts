// =====================================================
// 财务模型 · 前端共享类型 (2026-11-14)
// =====================================================
// 这里只放「后端 /api/finance/* 的返回结构」对应的类型, 以及几个 UI 内部用的
// 结构。引擎相关的类型用 `export type` 从 @/lib/finance/engine 引入 ——
// 引擎是纯函数模块, 类型导出在编译期就被擦除, 不会进客户端包。
// =====================================================

import type {
  Diagnostic,
  FinanceAssumptions,
  FinanceResult,
  FinanceRevenueLine,
  FinanceYearRow,
} from '@/lib/finance/engine';

export type {
  Diagnostic,
  FinanceAssumptions,
  FinanceResult,
  FinanceRevenueLine,
  FinanceYearRow,
};

/** 左侧模型清单里的精简条目(服务端只传这些) */
export interface FinanceModelSummary {
  id: string;
  name: string;
  unit: string;
  years: string[];
  updatedAt: string;
}

/** 单个模型的完整记录(GET /api/finance/models/:id 返回) */
export interface FinanceModelRecord {
  id: string;
  name: string;
  unit: string;
  years: string[];
  values: Record<string, Record<string, number>>;
  assumptions: FinanceAssumptions;
  createdAt: string;
  updatedAt: string;
}

/** 录入草稿: 科目 → 年份 → 原始文本
 *
 * 刻意存**文本**而不是数字: 受控的 number 输入在输入「1.」「-」这类中间态时
 * 会被浏览器判为非法值而清空, 出现输入抖动。存文本、提交时再转数字即可根治。
 */
export type Draft = Record<string, Record<string, string>>;

/** POST /api/finance/models/:id/run 的返回 */
export interface FinanceRunResponse {
  runId: string;
  mode: 'light' | 'full';
  summary: Record<string, unknown>;
  result: FinanceResult;
  diagnostics: Diagnostic[];
  balanceOk: boolean;
  createdAt: string;
}

/** GET /api/finance/models/:id 的返回 */
export interface FinanceModelDetailResponse {
  model: FinanceModelRecord;
  lastRun: {
    id: string;
    mode: string;
    summary: Record<string, unknown>;
    result: FinanceResult;
    diagnostics: Diagnostic[];
    balanceOk: boolean;
    createdAt: string;
  } | null;
}

/** GET /api/finance/models 的返回 */
export interface FinanceModelListResponse {
  models: FinanceModelSummary[];
}

/**
 * 可带入财务模型的合规敞口来源(= 一份已完成的审核报告)
 *
 * 审核引擎给出的年化影响是**分**(totalImpactCents), 带入时换算成模型单位。
 */
export interface ComplianceSource {
  id: string;
  /** 展示名(如「劳动用工合规 · 2026-03-01」) */
  label: string;
  /** 年化影响(分) */
  totalImpactCents: number;
  /** 评级 RED / YELLOW / GREEN */
  rating: string;
  /** 生成时间(ISO) */
  generatedAt: string;
}

/** 导入时识别到的一行科目 */
export interface ImportAccount {
  key: string;
  label: string;
  header: string;
  values: Record<string, number>;
}

/** 单个工作表的识别结果 */
export interface SheetResult {
  sheetName: string;
  rowCount: number;
  colCount: number;
  years: string[];
  forecastYearsInFile: string[];
  accounts: ImportAccount[];
  unmatched: string[];
  unmatchedTotal: number;
  unitHint: string | null;
  headerRow: number | null;
  notes: string[];
}

/** 科目字典条目(导入结果里带回, 供「改归属」下拉用) */
export interface AccountDictEntry {
  key: string;
  label: string;
  group: string;
  section: string;
  kind: string;
}

/** POST /api/finance/import 的返回 */
export interface ImportResponse {
  fileName: string;
  sheetNames: string[];
  bestSheetName: string;
  result: SheetResult;
  sheets: SheetResult[];
  accountDict: AccountDictEntry[];
}
