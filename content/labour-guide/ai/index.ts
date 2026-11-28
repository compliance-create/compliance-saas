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
