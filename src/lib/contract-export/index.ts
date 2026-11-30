export {
  ACTION_LABEL,
  RISK_COLORS,
  RATING_COLORS,
  REVIEWER,
  classifyAction,
  normalizeRisks,
  splitParagraphs,
  findBestMatchIndex,
  type ReviewAction,
  type RiskPoint,
  type ContractExportInput,
  type DiffSeg,
} from './types';

export { diffSegments, riskToDiffSegs, summarizeSegs } from './diff';

// 注意: generateRevisedContractDocx 已于 2026-10-16 停止使用, 且**故意不再导出**。
// 它会改写原合同正文(删除打删除线 / 新增内联标红), 而用户明确要求:
// 「不应删除原合同的内容, 而应在不删除原合同条款的基础上在右侧增加批注」。
// 现在统一走 docx-inject 的「原文保留 + 批注」路径。
export { generateCleanContractDocx, generateContractReviewReportDocx } from './word';

export { generateReviewReportXlsx, generateBatchReviewXlsx, safeSheetName } from './excel';
