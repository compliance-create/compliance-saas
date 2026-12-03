// =====================================================
// 站点适配层: **展示层**数据集 → 站点的 `ChecklistItemSeed`
//
// 这层是**纯转换**, 不调模型、不改文字。
// 输出严格满足 src/lib/modules/base.ts 的 ChecklistItemSeed 契约,
// 所以可以直接喂给站点的审核流程(src/lib/data/labour-items.ts 是同一种形状)。
//
// ⚠⚠⚠ **为什么只从展示层取, 不从内部素材层取**
//   内部素材层(datasets/1..4)里存的是**书内原文**。
//   审核项的 title / keyPoints 是会**出现在用户页面上的**文字 ——
//   直接拿书里的问句和答疑正文去填, 等于把第三方出版物的原文公开出去。
//   所以这里只读 `datasets/5-site-safe.json`: 那里每一句都是
//   "回到法律依据重新组织"的自有表述, 且过 tools/verify-site-safe.mjs。
//   详见 docs/COPYRIGHT.md。
//
// ⚠ 三条"不许编"的纪律, 都在这层落地:
//   1. **riskLevel**: 数据集里没有风险等级 -> 只能由调用方显式给映射表;
//      没给时用 'MID' 并在 provenance 里标 riskLevelSource='default'。
//      站点自己的 79 项也是人工标的, 不该由数据集"推断"出来。
//   2. **impactKey**: 数据集里**没有任何量化公式** -> 默认挂站已注册的定性规则
//      'industry_qualitative'(impactCents 恒为 0)。
//      ⚠⚠ 绝不能留空: 空值现在虽已不算钱(2026-12-03 起兜底公式 fallbackByRisk
//      整体删除, 金额恒为 0), 但文案只会印「未配置量化公式」——
//      读起来像漏配公式, 而不是「这项本来就是识别项」。
//   3. **金额**: 本适配器不产出任何金额字段。
// =====================================================

import type { ChecklistItemSeed } from '../../../../src/lib/modules/base';

import { getSiteSafeIndex, loadSiteSafe } from '../datasets';
import type { SiteSafeChapter, SiteSafeRisk } from '../schema';

/**
 * 站点的定性规则 key: src/lib/impact-engine.ts 里已注册,
 * `qualitative: true` -> computeImpact 返回 impactCents = 0 且不加风险系数。
 */
export const QUALITATIVE_IMPACT_KEY = 'industry_qualitative';

export type SeedOptions = {
  /** 章 id(p1c1 …)→ 风险等级。没给 = 用 'MID' */
  riskLevelByChapter?: Record<string, 'HIGH' | 'MID' | 'LOW'>;
  /** 章 id(p1c1 …)→ impactKey。没给 = QUALITATIVE_IMPACT_KEY(金额恒为 0) */
  impactKeyByChapter?: Record<string, string>;
  /** keyPoints 的拼装方式: 'issue+action'(默认) | 'issue' | 'action' */
  keyPointsMode?: 'issue+action' | 'issue' | 'action';
  /** 答案字段模板, 默认与站点现有 79 项一致(布尔 + 备注) */
  answerSchema?: Record<string, unknown>;
};

export type SeedProvenance = {
  /** 对应的数据集条目 id —— 出问题能回查 */
  sourceId: string;
  chapterId: string;
  chapterNo: number;
  chapterName: string;
  partNo: number;
  partName: string;
  legalBasis: string[];
  riskLevelSource: 'map' | 'default';
  impactKeySource: 'map' | 'qualitative-default';
  /** 文字来源: 恒为 'site-safe' —— 页面上的文字只能来自展示层 */
  textSource: 'site-safe';
};

export type SeedResult = {
  seed: ChecklistItemSeed;
  provenance: SeedProvenance;
};

const DEFAULT_ANSWER_SCHEMA: Record<string, unknown> = {
  compliant: { type: 'boolean', label: '是否合规' },
  note: { type: 'text', label: '现场情况/备注' },
};

function keyPointsOf(risk: SiteSafeRisk, mode: NonNullable<SeedOptions['keyPointsMode']>): string {
  if (mode === 'issue') return risk.issue;
  if (mode === 'action') return risk.action;
  return `${risk.issue}${risk.action}`;
}

/**
 * 把展示层的风险条目转成审核项。
 * 一条风险 = 一条审核项(214 条), 章节沿用书里的 37 章。
 */
export function toChecklistSeeds(opts: SeedOptions = {}): SeedResult[] {
  const site = loadSiteSafe();
  const idx = getSiteSafeIndex();
  const mode = opts.keyPointsMode ?? 'issue+action';
  const schema = opts.answerSchema ?? DEFAULT_ANSWER_SCHEMA;
  const results: SeedResult[] = [];

  // 章序号: 按展示层 chapters 的顺序编 1..37
  const chapterOrder = new Map<string, number>();
  site.chapters.forEach((c, i) => chapterOrder.set(c.chapterId, i + 1));

  const risksByChapter = new Map<string, SiteSafeRisk[]>();
  for (const r of site.risks) {
    const list = risksByChapter.get(r.chapterId) ?? [];
    list.push(r);
    risksByChapter.set(r.chapterId, list);
  }

  for (const chapter of site.chapters as SiteSafeChapter[]) {
    const items = risksByChapter.get(chapter.chapterId) ?? [];
    const riskLevel = opts.riskLevelByChapter?.[chapter.chapterId] ?? 'MID';
    const riskLevelSource: 'map' | 'default' = opts.riskLevelByChapter?.[chapter.chapterId]
      ? 'map'
      : 'default';
    const impactKey = opts.impactKeyByChapter?.[chapter.chapterId] ?? QUALITATIVE_IMPACT_KEY;
    const impactKeySource: 'map' | 'qualitative-default' = opts.impactKeyByChapter?.[chapter.chapterId]
      ? 'map'
      : 'qualitative-default';

    items.forEach((risk, i) => {
      results.push({
        seed: {
          chapter: String(chapterOrder.get(chapter.chapterId) ?? chapter.chapterId),
          chapterTitle: chapter.chapterTitle ?? chapter.title,
          orderIndex: i + 1,
          title: risk.topic,
          keyPoints: keyPointsOf(risk, mode),
          legalBasis: risk.legalBasis ?? [],
          riskLevel,
          impactKey,
          answerSchema: schema,
        },
        provenance: {
          sourceId: risk.id,
          chapterId: chapter.chapterId,
          chapterNo: chapter.chapterNo,
          chapterName: chapter.chapterName,
          partNo: chapter.partNo,
          partName: chapter.partName,
          legalBasis: risk.legalBasis ?? [],
          riskLevelSource,
          impactKeySource,
          textSource: 'site-safe',
        },
      });
    });
  }

  return results;
}

/** 只要 seed(给站点的 seed 数组用) */
export function toChecklistSeedArray(opts: SeedOptions = {}): ChecklistItemSeed[] {
  return toChecklistSeeds(opts).map((r) => r.seed);
}

/**
 * 自检: 确认所有 seed 的文字都来自展示层, 且没有把书内原文漏进来。
 * 供 tools/run-ai-guard.mjs 断言"页面文字来源可追"。
 */
export function assertSeedsAreSiteSafe(results: SeedResult[]): void {
  const idx = getSiteSafeIndex();
  const allowed = new Set<string>();
  for (const c of idx.chapters.values()) allowed.add(c.summary);
  for (const t of idx.tools.values()) {
    allowed.add(t.name);
    allowed.add(t.purpose);
    allowed.add(t.usage);
    for (const f of t.fields) {
      allowed.add(f.label);
      allowed.add(f.hint);
    }
    for (const f of t.redFlags) allowed.add(f);
  }
  for (const r of idx.risks.values()) {
    allowed.add(r.topic);
    allowed.add(r.issue);
    allowed.add(r.action);
    // keyPoints 的三种拼装方式都要在白名单里, 否则拼接结果会被误判成"外部文字"
    allowed.add(`${r.issue}${r.action}`);
    // legalBasis 直接来自展示层的引用字段
    for (const b of r.legalBasis ?? []) allowed.add(b);
  }
  for (const l of idx.laws.values()) allowed.add(l.point);

  for (const r of results) {
    const texts = [r.seed.title, r.seed.keyPoints, ...(r.seed.legalBasis ?? [])];
    for (const t of texts) {
      if (!t) continue;
      if (!allowed.has(t)) {
        throw new Error(`seed 文字不在展示层里(可能是书内原文漏进来了): ${r.provenance.sourceId} -> ${t.slice(0, 30)}`);
      }
    }
  }
}
