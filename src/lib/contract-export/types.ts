// =====================================================
// 合同审核产物 — 公共类型
// =====================================================

/** 审核动作类型, 对应 Excel 的「审核状态」分组 */
export type ReviewAction = 'MODIFY' | 'ADD' | 'DELETE';

export const ACTION_LABEL: Record<ReviewAction, string> = {
  MODIFY: '修改',
  ADD: '新增',
  DELETE: '删除',
};

/** diff 片段 */
export type DiffSeg =
  | { type: 'equal'; text: string }
  | { type: 'delete'; text: string }
  | { type: 'insert'; text: string };

// ---------- 风险点结构 ----------
export type RiskPoint = {
  category: string;
  title: string;
  severity: 'HIGH' | 'MID' | 'LOW';
  description: string;
  /** 被质疑的原文; '[新增]' 表示该条款在原合同中不存在 */
  originalText: string;
  /** 改后的文本 */
  revisedText: string;
  /** 修改/新增/删除理由 */
  suggestion: string;
  /** 相关法条 */
  legalBasis?: string;
  /** 审核动作; 未提供时由 classifyAction() 推断 */
  action?: ReviewAction;
};

export type ContractExportInput = {
  contractName: string;
  contractText: string;
  reviewDate: Date;
  reviewer: string;
  risks: RiskPoint[];
  bottomLine: string;
  overallRating: 'RED' | 'YELLOW' | 'GREEN';
};

export const RISK_COLORS = { HIGH: 'C00000', MID: 'BF8F00', LOW: '548235' } as const;
export const RATING_COLORS = { RED: 'C00000', YELLOW: 'BF8F00', GREEN: '548235' } as const;

/** 批注作者 (Word 修订模式里显示) */
export const REVIEWER = '众泉AI合同审核';

// =====================================================
// 审核动作归类
// =====================================================
const NEW_MARK = '[新增]';

/**
 * 推断审核动作:
 *   原文中找不到该条款        → 新增 (ADD)
 *   AI 给了改后文本            → 修改 (MODIFY)
 *   只有原文没有改后文本      → 删除 (DELETE)
 */
export function classifyAction(risk: RiskPoint, contractText: string): ReviewAction {
  if (risk.action) return risk.action;
  const orig = (risk.originalText || '').trim();
  if (!orig || orig === NEW_MARK) return 'ADD';
  if (contractText && !contractText.includes(orig)) return 'ADD';
  if (!(risk.revisedText || '').trim()) return 'DELETE';
  return 'MODIFY';
}

/** 归一化风险项: 补默认值 + 确定 action */
export function normalizeRisks(
  raw: RiskPoint[],
  contractText: string,
): RiskPoint[] {
  return raw.map((r) => ({
    ...r,
    category: r.category || '合同条款',
    title: r.title || '未命名风险',
    severity: r.severity || 'MID',
    description: r.description || '',
    originalText: r.originalText || NEW_MARK,
    revisedText: r.revisedText || '',
    suggestion: r.suggestion || '',
    action: classifyAction(r, contractText),
  }));
}

export function splitParagraphs(text: string): string[] {
  return text.split(/\r?\n/).map((p) => p.trim()).filter((p) => p.length > 0);
}

/** 在合同段落中定位原文, 返回段落下标; 找不到返回 -1 */
export function findBestMatchIndex(paragraphs: string[], needle: string): number {
  if (!needle || needle === NEW_MARK) return -1;
  for (let i = 0; i < paragraphs.length; i++) {
    if (paragraphs[i].includes(needle)) return i;
  }
  const probe = needle.slice(0, 20);
  if (probe.length >= 5) {
    for (let i = 0; i < paragraphs.length; i++) {
      if (paragraphs[i].includes(probe)) return i;
    }
  }
  return -1;
}
