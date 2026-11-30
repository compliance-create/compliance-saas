// =====================================================
// 转化漏斗 · 事件字典 (2026-11-14)
// =====================================================
// 为什么要这份字典:
//   埋点最大的坑是「同一个动作被记成两个名字」—— 前端叫 module_view,
//   后端叫 module_entered, 报表上一半对不上, 转化率算不出来。
//   所以事件名必须**只有这一处**定义, 前后端都从这里取。
//
// 漏斗设计 (对应「引流获客 → 注册 → 激活 → 付费」):
//
//   获客     landing_view / pricing_view / cta_click
//            └ 有人从渠道进了站, 或者看了价格, 或者点了行动按钮
//   注册     signup_view / signup_completed / signup_failed
//   激活     login_success / dashboard_view / module_view
//            audit_started / audit_completed / contract_reviewed
//            finance_imported / finance_run / export_clicked
//            └ 注册了不等于用了。真正用起来才算激活
//   付费意图 paywall_hit / upgrade_clicked / checkout_started
//
// ⚠ 口径约定:
//   - 所有事件都**不含 PII**(邮箱/公司名/手机号一律不进 props)
//   - 事件表示「发生了什么」, 不表示「谁做了什么」(用户身份靠 userId)
// =====================================================

/** 全部事件名(带中文说明, 报表脚本直接读这个) */
export const TRACK_EVENTS = {
  // ---------- 获客 ----------
  landing_view: '落地页浏览',
  pricing_view: '查看定价',
  cta_click: '点击行动按钮',
  industry_index_view: '行业总览页浏览',
  industry_view: '行业落地页浏览',
  case_view: '案例页浏览',
  // ⚠ 方法论页和背景核查页各自成事件, 不并进 landing_view:
  //   这两个页面都是渠道链接的落地页(method 2 条 / partner-check 2 条),
  //   合并统计的话, 运营看不出「哪个落地页更招人」。
  method_view: '方法论页浏览',
  partner_check_view: '背景核查页浏览',

  // ---------- 注册 ----------
  signup_view: '打开注册页',
  signup_completed: '注册成功',
  signup_failed: '注册失败',

  // ---------- 登录 ----------
  login_success: '登录成功',
  login_failed: '登录失败',

  // ---------- 激活 ----------
  dashboard_view: '进入工作台',
  module_view: '进入模块',
  audit_started: '开始一次审核',
  audit_completed: '完成一次审核',
  contract_reviewed: 'AI 合同审阅',
  finance_imported: 'Excel 导入财务数据',
  finance_run: '运行财务模型',
  export_clicked: '导出文件',

  // ---------- 付费意图 ----------
  paywall_hit: '撞到付费门禁',
  upgrade_clicked: '点击升级',
  checkout_started: '发起支付',

  // ---------- 劳动用工实务库 (2026-11-28) ----------
  // ⚠ 事件名必须登记在这里, 否则 trackEvent 会**静默丢弃**(isTrackEventName 拦下就 return false)。
  labour_guide_view: '劳动用工实务库浏览',
  labour_guide_answer: '实务库 AI 问答',
  // ⚠ 诊断用事件, 不进漏斗阶段: 回答没通过内容校验, 说明提示词或端口有问题。
  labour_guide_answer_invalid: '实务库 AI 问答未通过校验',
  // ⚠ 诊断用事件(2026-11-30): **触发了自修复重试**。
  //   没有它就看不出"软检查在生产上到底触发过没有" ——
  //   重试成功和没重试, 返回值长得一模一样(都是 ok=true + 有答案)。
  labour_guide_answer_repaired: '实务库 AI 问答触发自修复重试',
} as const;

export type TrackEventName = keyof typeof TRACK_EVENTS;

/** 全部事件名清单(校验白名单用) */
export const TRACK_EVENT_NAMES = Object.keys(TRACK_EVENTS) as TrackEventName[];

/** 判断一个字符串是不是合法事件名 */
export function isTrackEventName(v: unknown): v is TrackEventName {
  return typeof v === 'string' && (TRACK_EVENT_NAMES as string[]).includes(v);
}

/**
 * 漏斗阶段定义
 *
 * 每级用「该级最关键的事件」做代表, 报表按代表事件算阶段转化率;
 * events 列出该级所有事件, 报表按需展开。
 */
export const FUNNEL_STAGES = [
  {
    key: 'acquire',
    label: '获客',
    events: [
      'landing_view',
      'pricing_view',
      'cta_click',
      'industry_index_view',
      'industry_view',
      'case_view',
      'method_view',
      'partner_check_view',
      // ⚠ 实务库是公开可读的获客页, 放在获客级。
      //   不动 key_event(仍是 landing_view), 所以阶段转化率口径不变。
      'labour_guide_view',
      // ⚠ 为什么 signup_view 也算「获客」:
      //   有人从渠道链接**直接进注册页**(比如线下扫码那条链��), 从没看过落地页。
      //   不把这类人算进获客, 他们注册成功时就算不进获客→注册这一级,
      //   转化率会失真(甚至出现 >100%)。
      //   「到达过注册页」本身就是一种到达。
      'signup_view',
    ] as TrackEventName[],
    key_event: 'landing_view' as TrackEventName,
  },
  {
    key: 'signup',
    label: '注册',
    events: ['signup_view', 'signup_completed', 'signup_failed'] as TrackEventName[],
    key_event: 'signup_completed' as TrackEventName,
  },
  {
    key: 'activate',
    label: '激活',
    events: [
      'login_success',
      'dashboard_view',
      'module_view',
      'audit_completed',
      'contract_reviewed',
      'finance_run',
      'export_clicked',
      // ⚠ 实务库 AI 问答: 要有有效订阅才能用, 属于深度使用 -> 激活级。
      //   key_event 仍是 login_success, 不影响阶段转化率口径。
      'labour_guide_answer',
    ] as TrackEventName[],
    key_event: 'login_success' as TrackEventName,
  },
  {
    key: 'pay',
    label: '付费意图',
    events: ['paywall_hit', 'upgrade_clicked', 'checkout_started'] as TrackEventName[],
    key_event: 'checkout_started' as TrackEventName,
  },
] as const;

export type FunnelStageKey = (typeof FUNNEL_STAGES)[number]['key'];

/** 漏斗里被当成「模块入口」的事件所对应的模块 slug */
export const MODULE_SLUGS = ['labour', 'contract', 'tax', 'finance', 'legal'] as const;
export type ModuleSlug = (typeof MODULE_SLUGS)[number];
