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
export const getDomain = () => SITE_CONFIG.domain;
export const getContactEmail = () => SITE_CONFIG.contactEmail;
export const getContactPerson = () => SITE_CONFIG.contactPerson;
export const getContactAddress = () => SITE_CONFIG.contactAddress;