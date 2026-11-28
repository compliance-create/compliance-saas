// =====================================================
// 《AAA企业劳动用工风险管理实操指南》四大件 —— 对外入口
//
// 用法:
//   import { QA_ANSWER_PORT, runPort, toChecklistSeedArray } from '@/content/labour-guide/ai';
//
// ⚠ `datasets.ts` 用了 node:fs, **服务端专用**。
//    客户端要数据请走 API 路由, 别把 1.1MB JSON import 进 bundle。
// =====================================================

export * from './schema';
export * from './datasets';
export * from './ports';
export * from './site-mapping';
// ⚠ 展示层问答端口(2026-11-28): 上下文只来自展示层, **不喂书内原文**。
//   对外 API 用它; PORT_QA_ANSWER 吃内部原文, 只供内部检索与溯源。
export {
  PORT_SITE_ANSWER,
  searchSiteSafeRisks,
  type SiteAnswerInput,
  type SiteAnswerOutput,
  type SiteSafeHit,
} from './ports-site-answer';
// ⚠ 出口守卫(2026-11-28): 提示词**发出前**比对书内原文, 命中就阻断、不调模型。
//   与端口分开: 端口只吃展示层, 审计者才读内部素材层(且只当比对基准)。
export {
  assertPromptIsSiteSafe,
  outboundCorpusStats,
  resetOutboundCorpus,
  OVERLAP_THRESHOLD,
  type OutboundCheck,
} from './outbound-guard';
export { runPort, type PortRunResult, type ChatFn } from './adapters/llm';
export {
  toChecklistSeeds,
  toChecklistSeedArray,
  assertSeedsAreSiteSafe,
  QUALITATIVE_IMPACT_KEY,
  type SeedOptions,
  type SeedProvenance,
  type SeedResult,
} from './adapters/site-seed';
