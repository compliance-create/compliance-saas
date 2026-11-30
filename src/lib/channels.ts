// =====================================================
// 渠道链接规范 · TS 包装层 (2026-11-15)
// =====================================================
// 为什么要有这个文件:
//   渠道链接以前是运营各写各的 —— 同一个渠道能出现四个来源
//   (weixin / WeChat / wechat / 微信), 报表的"来源"列全是散的,
//   根本没法回答"哪个渠道真的带来了注册"。
//   现在把「渠道 → 落地页 → utm 参数」定成一份数据:
//     - 运营拿 scripts/gen-channel-links.cjs 生成的链接投放
//     - 程序用同一份数据认来源(KNOWN_UTM_SOURCES)
//   两边永远一致。
//
// 为什么数据在 JSON 而不是直接写在这个 TS 文件里:
//   生成器 scripts/gen-channel-links.cjs 跑在**裸 node** 里, import 不了 TS;
//   而 tsconfig.json 已开 resolveJsonModule, TS 侧能直接 import JSON。
//   于是 TS 和脚本共用**同一份** channels.json, 不会两边漂移。
//   ⚠ 不要在脚本里再抄一份数据 —— 抄了就等于又开一个"唯一数据源",
//      和事件字典(track-events.ts)那次教训一样: 抄的那份迟早忘了同步。
//
// 归因口径(重要, 见 docs/CHANNELS.md):
//   站内是**首次来源优先** —— 访客第一次带 utm 的访问就把来源写进 cookie,
//   之后 30 天内的所有事件都归到这一个来源。
//   所以同一个渠道的链接必须**固定复用**: 链接一变, 老访客的归因就断档了。
// =====================================================
import channelsData from './channels.json';

// ------------------------------------------------------------
// 类型与白名单
// ------------------------------------------------------------

/** utm_medium 只允许这 6 个值 —— 多了报表没法归类 */
export const ALLOWED_MEDIUMS = ['social', 'content', 'cpc', 'seo', 'partner', 'offline'] as const;
export type ChannelMedium = (typeof ALLOWED_MEDIUMS)[number];

/**
 * 线上**已经存在**的落地页 —— 渠道只允许指到这些, 否则点进去就是 404。
 * 新增落地页时: 先把页面建出来, 再来这里登记, 最后才写进 channels.json。
 *
 * 2026-11-15: 行业落地页(/industries/<slug>)、典型场景页(/cases)、对方背景核查
 * (/partner-check)都已上线, 一并登记进来。
 *
 * ⚠ '/about' 是个**登录+订阅墙**(方法论示例页, 未登录直接跳 /login)。
 *   它虽然存在, 但**不能**做投放落地页 —— 渠道指过去等于让冷流量撞墙, 100% 流失。
 *   2026-11-15 已把 3 条 partner_* 渠道从 /about 改到公开的 /method。
 *   tests/unit/channel-landing-guard.test.cjs 会挡住再犯。
 */
export const LANDING_PATHS = [
  '/',
  '/pricing',
  '/method',
  '/cases',
  '/about',
  '/register',
  '/industries',
  '/industries/catering',
  '/industries/retail',
  '/industries/service',
  '/industries/tech',
  '/industries/construction',
  '/industries/manufacturing',
  '/partner-check',
] as const;

/**
 * 规划中、页面还没上线的落地页。
 * 现在**不许**用(点进去是 404), 等页面上线后:
 *   1. 页面建出来
 *   2. 把路径挪进 LANDING_PATHS
 *   3. 在 channels.json 加对应的渠道行
 * 脚本和单测都不用改。
 */
export const PENDING_LANDING_PATHS = [] as readonly string[];

export type Channel = {
  /** utm_source 的值: 小写英文 + 下划线, 不能有中文和空格 */
  id: string;
  /** 中文渠道名(报表和文档里给人看的) */
  name: string;
  /** utm_medium 的值 */
  medium: ChannelMedium;
  /** 谁负责这个渠道 */
  owner: string;
  /** 站内落地页路径 */
  landing: string;
  /** utm_campaign 的值 */
  campaign: string;
  /** 投放说明 */
  note: string;
};

/** 站点基准域名(链接生成时的默认 host) */
export const BASE_URL: string = channelsData.baseUrl;

type RawChannel = {
  id: string;
  name: string;
  medium: string;
  owner: string;
  landing: string;
  campaign: string;
  note: string;
};

function isChannelMedium(v: string): v is ChannelMedium {
  return (ALLOWED_MEDIUMS as readonly string[]).includes(v);
}

/**
 * 把 JSON 原始数据收窄成 Channel。
 * medium 非法直接抛错 —— 数据错了要当场炸, 不能悄悄降级成别的 medium,
 * 否则报表里的来源分类会悄悄错掉, 没人查得出来。
 */
function toChannel(raw: RawChannel): Channel {
  if (!isChannelMedium(raw.medium)) {
    throw new Error(
      `[channels] 渠道 ${raw.id} 的 medium 非法: ${raw.medium}` +
        `(允许值: ${ALLOWED_MEDIUMS.join(' / ')})`,
    );
  }
  return { ...raw, medium: raw.medium };
}

// ------------------------------------------------------------
// 渠道清单
// ------------------------------------------------------------

/** 全部渠道(按 channels.json 里的顺序, 顺序稳定 → 生成的表格稳定) */
export const CHANNELS: Channel[] = (channelsData.channels as RawChannel[]).map(toChannel);

/**
 * 已知 utm_source 名单 —— 后台看板用它把"认识的渠道"和"野来源"分开。
 * 野来源(直接输网址、外部乱写、参数拼错)会单独归成一类, 不污染渠道报表。
 */
export const KNOWN_UTM_SOURCES: string[] = CHANNELS.map((c) => c.id);

/** 渠道清单(返回副本, 防止外部改到内部数组) */
export function listChannels(): Channel[] {
  return CHANNELS.slice();
}

/** 按 id 取一个渠道; 找不到返回 undefined */
export function getChannel(id: string): Channel | undefined {
  return CHANNELS.find((c) => c.id === id);
}

// ------------------------------------------------------------
// 链接生成
// ------------------------------------------------------------

export type TrackedUrlOptions = {
  /** 覆盖基准域名(默认用 channels.json 的 baseUrl) */
  baseUrl?: string;
  /**
   * 覆盖 utm_campaign。
   * ⚠ 常规投放**不要**用这个 —— 渠道的 campaign 必须固定, 见 docs/CHANNELS.md。
   *   留这个口子是给临时活动和单测探针用的。
   */
  campaign?: string;
  /** 可选的 utm_term(精确匹配词) */
  term?: string;
  /** 可选的 utm_content(广告创意编号) */
  content?: string;
};

/**
 * 生成带 utm 的完整落地链接。
 *
 * ⚠ 铁律: **每个值只编码一次**。
 *   正确: `utm_source=${encodeURIComponent(v)}` 逐个编码, 然后直接拼。
 *   错误: 拼好 query 之后再对整串 encodeURIComponent —— 那是编码了两次,
 *         解出来是 %253A 这种形式, 埋点读到的来源整个是乱的,
 *         归因静默失效(事件照发, 但 source 全是 null)。
 *   这个坑项目里已经踩过一次(cookie 双重编码), 别再踩第二次。
 *
 * 链接必须**稳定**: 同一个渠道两次生成的字符串必须完全一样,
 * 因为访客的来源 cookie 靠 URL 里的 utm_source 认领。
 */
export function buildTrackedUrl(channel: Channel, opts: TrackedUrlOptions = {}): string {
  const base = (opts.baseUrl || BASE_URL).replace(/\/+$/, '');
  const landing = channel.landing.startsWith('/') ? channel.landing : `/${channel.landing}`;
  const params: Array<[string, string]> = [
    ['utm_source', channel.id],
    ['utm_medium', channel.medium],
    ['utm_campaign', opts.campaign || channel.campaign],
  ];
  if (opts.term) params.push(['utm_term', opts.term]);
  if (opts.content) params.push(['utm_content', opts.content]);
  // 只在拼之前逐个值编码一次, 拼好之后不再编码
  const query = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return `${base}${landing}?${query}`;
}
