// =====================================================
// 财务模型 · 数据存取层 (2026-11-14)
// =====================================================
// 把 Prisma 的 JSON 字符串字段与引擎的类型互相转换, 路由层就不用反复
// JSON.parse / JSON.stringify。
//
// 纯函数(清洗 / 摘要)拆到 serialize.ts —— 那边不依赖数据库, 可以脱离数据库实跑验证。
// =====================================================

import { prisma } from '@/lib/prisma';
import {
  runFinanceModel,
  type FinanceAssumptions,
  type FinanceInput,
  type FinanceResult,
} from './engine';
import {
  parseJson,
  sanitizeAssumptions,
  sanitizeCompliance,
  sanitizeRevenueLines,
  sanitizeValues,
  sanitizeYears,
  summarize,
  type FinanceSummary,
} from './serialize';

export {
  parseJson,
  sanitizeAssumptions,
  sanitizeCompliance,
  sanitizeRevenueLines,
  sanitizeValues,
  sanitizeYears,
  summarize,
};
export type { FinanceSummary };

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

/** Prisma 行 → 记录 */
export function toRecord(row: {
  id: string;
  name: string;
  unit: string;
  yearsJson: string;
  valuesJson: string;
  assumptionsJson: string;
  createdAt: Date;
  updatedAt: Date;
}): FinanceModelRecord {
  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    years: sanitizeYears(parseJson<unknown>(row.yearsJson, [])),
    values: sanitizeValues(parseJson<unknown>(row.valuesJson, {})),
    assumptions: sanitizeAssumptions(parseJson<unknown>(row.assumptionsJson, {})),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 跑引擎 */
export function compute(
  values: Record<string, Record<string, number>>,
  assumptions: FinanceAssumptions,
): FinanceResult {
  const input: FinanceInput = { values };
  // 收入驱动线(量价拆解)存在 assumptionsJson 里, 这里透传给引擎。
  // ⚠ 引擎只用它算**预测年**的收入; 历史年永远用用户录入的真实数。
  const lines = assumptions?.revenue_lines;
  if (lines && lines.length) input.revenueLines = lines;
  return runFinanceModel(input, assumptions);
}

/** 取用户的模型(带归属校验) */
export async function getOwnedModel(userId: string, modelId: string) {
  const row = await prisma.financeModel.findFirst({
    where: { id: modelId, userId },
  });
  return row ? toRecord(row) : null;
}
