// =====================================================
// labour-guide 展示层 —— 路径适配 (2026-11-28)
//
// ⚠ 为什么单独一个文件:
//   `content/labour-guide/ai/` 在 `src/` **外面**, 而 tsconfig 的
//   `@/*` 只映射到 `./src/*` —— 所以 `@/content/labour-guide/ai` 解析不到。
//   改 tsconfig 的 paths 会影响整个仓库(所有模块的解析行为), 代价太大;
//   所以这里用**相对路径**引入, 并把这一处集中起来。
//
//   → 将来若要动路径(比如把 labour-guide 挪进 src/), 只改这个文件。
//
// ⚠ 本模块是**服务端专用**: 底层 ai/datasets.ts 用 node:fs 读 JSON。
//   客户端组件不要 import 它 —— 要数据请走 /api/labour-guide/* 路由。
// =====================================================

export {
  getSiteSafeChapter,
  getSiteSafeIndex,
  loadSiteSafe,
} from '../../content/labour-guide/ai';

export {
  PORT_SITE_ANSWER,
  searchSiteSafeRisks,
  splitLegalBasis,
  buildRepairHint,
  type SiteAnswerInput,
  type SiteAnswerOutput,
  type SiteSafeHit,
} from '../../content/labour-guide/ai/ports-site-answer';

// ⚠ 出口守卫: 提示词**发出前**比对书内原文。
//   独立成模块, 端口本身保持"只吃展示层"的纯净性。
// ⚠ 路由应该调 `assertOutboundGate`(fail closed): 比不了就抛错, 不放行。
export {
  assertOutboundGate,
  assertPromptIsSiteSafe,
  outboundCorpusStats,
  type OutboundCheck,
} from '../../content/labour-guide/ai/outbound-guard';

export { runPort, type PortRunResult, type ChatFn } from '../../content/labour-guide/ai/adapters/llm';

export type {
  SiteSafeChart,
  SiteSafeChapter,
  SiteSafeDataset,
  SiteSafeLaw,
  SiteSafeRisk,
  SiteSafeTool,
} from '../../content/labour-guide/ai';
