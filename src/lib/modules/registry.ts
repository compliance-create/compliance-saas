// 模块注册中心 - 后期加税法/数据合规/财务模块,只在这里 push
//
// ⚠ 分类说明(2026-11-14):
//   labour / contract / tax 是**审核清单形态**的合规模块 —— 有审核点、能生成报告。
//   finance 是**独立工具**: 录入或导入经营数据 → 引擎算出经营状况,
//   它在侧边栏是一级入口, 不出现在「合规模块」列表里, 也不走审核清单流程。
//   Module 表里仍保留这条记录(管理后台要能统一开关), 但面向用户的合规模块页会排除它。
import type { ModuleDefinition } from './base';

export const modules: ModuleDefinition[] = [
  {
    slug: 'labour',
    name: '劳动用工合规',
    category: 'labour',
    description: '基于《劳动法》《劳动合同法》,按用工全生命周期 12 章 79 项审核点,识别高风险事项并量化对营收/利润的影响。',
    iconName: 'Users',
    orderIndex: 1,
    enabled: true,
  },
  {
    slug: 'contract',
    name: '合同合规审核',
    category: 'contract',
    description: '基于《民法典》《民事诉讼法》,覆盖合同主体、形式、条款、效力、违约、争议六大维度,生成高管级审核摘要。',
    iconName: 'FileSignature',
    orderIndex: 2,
    enabled: true,
  },
  {
    slug: 'tax',
    name: '税务合规',
    category: 'tax',
    description: '5 章 20 项审核点 + 3 个计算器 (增值税免征 / 小型微利企业 / 印花税)。覆盖小微企业最关心的"月销 10 万免征""小微利 5% 实际税率""印花税 5 类合同"。',
    iconName: 'Landmark',
    orderIndex: 3,
    enabled: true,
  },
  {
    slug: 'finance',
    name: '财务模型',
    category: 'finance',
    description: '独立工具 · 两种取数方式(Excel 导入 / 手动录入数字), 自动算出毛利率、现金流、偿债能力与未来三年经营推演 —— 把合规风险折算成营收和利润的视角。',
    iconName: 'TrendingUp',
    orderIndex: 4,
    enabled: true,
  },
];
