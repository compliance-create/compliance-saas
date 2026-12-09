/**
 * 全站基础配置
 *
 * 单点维护备案号 / 客服微信 / 联系电话 / 域名 / ICP 链接, 部署上线时通过环境变量注入
 *
 * 用法:
 *   import { getBeian, getWechat, getPhone } from '@/lib/site-config'
 *
 * 环境变量:
 *   NEXT_PUBLIC_BEIAN           - ICP 备案号 (例: 津ICP备2026012645号-1)
 *   NEXT_PUBLIC_GONGAN          - 公安备案号 (例: 津公网安备12011602XXXXXXX号)
 *   NEXT_PUBLIC_WECHAT          - 客服微信号
 *   NEXT_PUBLIC_PHONE           - 客服联系电话
 *   NEXT_PUBLIC_ICP_LINK        - 工信部链接 (默认 https://beian.miit.gov.cn)
 *   NEXT_PUBLIC_GONGAN_LINK     - 公安部链接 (默认 https://beian.mps.gov.cn)
 *   NEXT_PUBLIC_DOMAIN          - 域名 (默认 zqzxfsbd.cn)
 *   NEXT_PUBLIC_CONTACT_EMAIL   - 对外公示的联系邮箱 (未配置则不展示邮箱, 不编造)
 *   NEXT_PUBLIC_CONTACT_PERSON  - 隐私/法务事务联系人 (未配置则展示「运营团队」)
 *   NEXT_PUBLIC_CONTACT_ADDRESS - 对外公示的办公地址 (未配置则不展示地址行)
 */

export const SITE_CONFIG = {
  /** ICP 备案号 — 工信部下发, 上线前必填 */
  beian: process.env.NEXT_PUBLIC_BEIAN || '',

  /** 公安备案号 — 备案通过 30 天内办 */
  gongan: process.env.NEXT_PUBLIC_GONGAN || '',

  /** 客服微信号 */
  wechat: process.env.NEXT_PUBLIC_WECHAT || 'zqzxfsbd',

  /** 客服联系电话 */
  phone: process.env.NEXT_PUBLIC_PHONE || '15502254830',

  /** 工信部链接 — 备案号必须链接到此地址 */
  icpLink: process.env.NEXT_PUBLIC_ICP_LINK || 'https://beian.miit.gov.cn',

  /** 公安部链接 — 公安备案号链接 */
  gonganLink: process.env.NEXT_PUBLIC_GONGAN_LINK || 'https://beian.mps.gov.cn',

  /** 域名 — 用于微信支付 return_url / SEO canonical */
  domain: process.env.NEXT_PUBLIC_DOMAIN || 'zqzxfsbd.cn',

  /**
   * 对外公示的联系邮箱
   *
   * 故意不写死默认值: 平台当前没有邮件通道, 写一个「看起来像真的」邮箱等于对外承诺一个
   * 收不到信的地址。留空时政策页直接不展示邮箱行, 只展示已验证可用的客服微信与电话。
   */
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL || '',

  /** 隐私/法务事务联系人 — 未指定具体个人时展示运营团队, 不编造人名 */
  contactPerson: process.env.NEXT_PUBLIC_CONTACT_PERSON || '',

  /** 对外公示的办公地址 — 未配置则不展示地址行, 不写「XX 区 XX 路」这类占位符 */
  contactAddress: process.env.NEXT_PUBLIC_CONTACT_ADDRESS || '',
} as const;

export const getBeian = () => SITE_CONFIG.beian;
export const getGongan = () => SITE_CONFIG.gongan;
export const getWechat = () => SITE_CONFIG.wechat;
export const getPhone = () => SITE_CONFIG.phone;
export const getIcpLink = () => SITE_CONFIG.icpLink;
export const getGonganLink = () => SITE_CONFIG.gonganLink;

/**
 * 第三方 AI 服务的「数据内容不留存」状态 (2026-12-09 第三十九版)
 *
 * ⚠ 为什么这个状态要**从 env 读**而不是写死在文案里:
 *   智谱的「数据内容不留存」是 MaaS 控制台里申请开通的**账号级能力**,
 *   不是 API 参数 —— 代码里没有任何请求能让它生效。
 *   所以「我们是否已开通」这件事**会随时间变**(申请要审核、可能失效),
 *   写死在页面上的说法迟早变成一句查无实据的承诺。
 *   页面从 env 读当前状态 → 运维改一次 env, 对外文案就跟着变一次。
 *
 * ⚠ 但也别把 env 当成事实来源: 填 no-retention 之前,
 *   必须先去控制台确认真的生效了 —— 否则只是在自己的页面上骗自己。
 */
export type LlmRetentionMode = 'no-retention' | 'platform-default';

export function getLlmRetentionMode(): LlmRetentionMode {
  return String(process.env.LLM_DATA_RETENTION_MODE ?? '').trim().toLowerCase() === 'no-retention'
    ? 'no-retention'
    : 'platform-default';
}

/** 隐私政策里对第三方留存状态的对外表述(两档都如实写, 不夸大) */
export function getLlmRetentionText(): {
  mode: LlmRetentionMode;
  status: string;
  detail: string;
} {
  if (getLlmRetentionMode() === 'no-retention') {
    return {
      mode: 'no-retention',
      status: '已开通「数据内容不留存」',
      detail:
        '我们已在 AI 服务商控制台提交申请并确认「数据内容不留存」生效。' +
        '在该状态下, 提交给模型的提示词与模型返回的结果仅在当次调用过程中临时使用, ' +
        '请求完成后不再静态存储, 也不用于模型迭代训练。' +
        '需要说明的是, 依据法律法规要求或为核查涉嫌违规、滥用服务的行为, ' +
        '服务商仍可能按有关规定留存相关数据 30 天以上。',
    };
  }
  return {
    mode: 'platform-default',
    status: '按服务商默认策略处理',
    detail:
      'AI 服务商为境内服务商, 平台提供「数据内容不留存」能力(需在控制台申请开通, ' +
      '以平台确认结果为准), 我们已提交申请。在确认生效之前, 调用内容按服务商的默认策略处理; ' +
      '依据法律法规要求或为核查涉嫌违规、滥用服务的行为, 服务商可能按有关规定' +
      '留存相关数据 30 天以上。我们会持续核验该状态并在页面更新。',
  };
}
export const getDomain = () => SITE_CONFIG.domain;
export const getContactEmail = () => SITE_CONFIG.contactEmail;
export const getContactPerson = () => SITE_CONFIG.contactPerson;
export const getContactAddress = () => SITE_CONFIG.contactAddress;

// =====================================================
// 客服联系方式的统一文案 (2026-12-08 第三十七版)
// =====================================================
// ⚠ 为什么要有这一层:
//   客服微信/电话原来在 6 个文件里**各写一遍**字面量
//   (subscribe/route.ts、wechat-jsapi/route.ts、SubscribeButton.tsx、
//    billing/page.tsx、PaymentQrCode.tsx、tools/page.tsx)。
//   改一次客服号要改 6 个文件, 漏一处就是对外留了旧号 —— 而且没人会发现。
//   现在统一走 site-config 这一个事实源。
//
// ⚠ 为什么用函数包一层, 而不是再导出个常量:
//   客服信息出现在**客户端组件**里(SubscribeButton / PaymentQrCode)。
//   客户端组件里 process.env.NEXT_PUBLIC_* 会被**编译期内联**,
//   所以值只能来自 NEXT_PUBLIC_ 前缀的变量(客户端拿得到);
//   服务端专有变量在客户端是 undefined。
//   SITE_CONFIG 本身在模块加载时求值, 语义上适合「静态站点信息」;
//   而「拼接成一句话的联系方式」属于**文案**, 单独用函数收口,
//   守卫就能检查「这 6 个地方是不是都走了这个函数」。
export type ContactText = {
  /** 客服微信号 */
  wechat: string;
  /** 客服电话(没配则为空串) */
  phone: string;
  /** 「客服微信 zqzxfsbd」 */
  wechatLabel: string;
  /** 「电话 15502254830」(没配电话则空串) */
  phoneLabel: string;
  /** 「客服微信 zqzxfsbd 或电话 15502254830」 */
  bothLabel: string;
};

/** 取客服联系方式文案(单一事实源) */
export function getContactText(): ContactText {
  const wechat = SITE_CONFIG.wechat;
  const phone = SITE_CONFIG.phone;
  const wechatLabel = `客服微信 ${wechat}`;
  const phoneLabel = phone ? `电话 ${phone}` : '';
  const bothLabel = phoneLabel ? `${wechatLabel} 或${phoneLabel}` : wechatLabel;
  return { wechat, phone, wechatLabel, phoneLabel, bothLabel };
}