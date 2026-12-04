// =====================================================
// AI 日配额 —— 单一事实源 (2026-12-01)
// =====================================================
// ⚠ 为什么单独抽一个文件:
//   「实现怎么扣」和「对外怎么宣传」以前各写各的 ——
//   src/lib/ai-quota.ts 里一张按套餐的日配额表, 定价页上却写着
//   「全模块无限次审核」。两边分叉的结果是: 对外承诺和实际能力对不上,
//   而**没有任何守卫**发现, 因为两处数字从没被放在一起比过。
//   现在扣减逻辑和定价页文案都从本文件取值, 物理上不可能再分叉。
//
// ⚠ 本文件刻意**不 import prisma**: 纯数据, 守卫可以直接编译后 require 真跑。
//
// 口径说明:
//   · 配额按**账号**计, 每日 0 点重置(按服务器本地日期)。
//   · 单位是「点」, 不是「次」: 一次长文分析(合同审阅 / 案件分析)比
//     一次问答贵得多, 按权重扣点 —— 所以 60 点 ≠ 能做 60 次合同审阅。
//   · 管理员 / 超级管理员不限量(见 ai-quota.ts), 不在本表内。
import type { PlanCode } from './plans';

/** 各套餐的每日 LLM 调用配额 (点), 按账号计, 每日重置 */
export const AI_DAILY_QUOTA: Record<PlanCode, number> = {
  TRIAL: 20,
  TRIAL_99: 60,
  ANNUAL_3000: 200,
  ANNUAL_5000: 500,
};

/**
 * 各类 AI 功能的权重(一次调用扣多少点)
 *
 * ⚠ key 必须与 src/app/api/** 里 consumeAiQuota(user.id, N) 的用途对应 ——
 *   守卫 tests/unit/pricing-consistency.test.cjs 会逐个 API 路由比对
 *   「实际扣的点数」与本表, 对不上就报红。
 */
export const AI_QUOTA_WEIGHTS = {
  /** AI 问答 / 审核点解读 / 报告摘要 / 实务库问答 */
  chat: 1,
  interpret: 1,
  'report-summary': 1,
  'labour-guide-answer': 1,
  /** 法律文书生成(要素式诉状填空出稿) */
  'legal-generate': 2,
  /**
   * 要素式诉状 · 上传导入(2026-12-04, 第二十七版):
   * 客户上传自己写的诉状 → 解析 → AI 抽成要素。
   * ⚠ 与 'legal-generate' 同为 2 点: 都要读整篇文书全文,
   *   抽取只是输出更短(结构化要素), 并不比出稿便宜多少。
   */
  'legal-import': 2,
  /** 合同审阅(长文批注) */
  'contract-review': 3,
  /** 案件分析(参考案例 + 策略建议) */
  'case-analysis': 3,
} as const;

export type AiQuotaWeightKey = keyof typeof AI_QUOTA_WEIGHTS;
