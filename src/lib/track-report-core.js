// =====================================================
// 转化漏斗报表 · 聚合核心 (2026-11-15)
// =====================================================
// 为什么这个文件是 .js 不是 .ts:
//
//   这段逻辑有**两个消费者**:
//     1. 后台看板 /admin/track (Next.js, TypeScript)
//     2. 服务器上的报表脚本 scripts/track-report.cjs (裸 node)
//
//   报表脚本跑在裸 node 里, import 不了 TS;
//   而 TS 侧 tsconfig 开了 allowJs + resolveJsonModule, 可以直接 import .js。
//   所以把「纯计算」放这里, 两边共用 ——
//   **看板上的数 和 命令行报表里的数, 永远是同一套算法算出来的**。
//
//   如果各写一份, 迟早会算出两个不一样的数, 然后没人知道该信哪个。
//
// 本文件是**纯函数**: 不碰数据库、不碰 Next.js、不碰 request。
// 入参是事件行数组, 出参是聚合结果。数据库查询在各自那一侧做。
// =====================================================

/**
 * 一条埋点事件的最小字段集(数据库查询时只 select 这些)
 * @typedef {Object} TrackRow
 * @property {string} event
 * @property {string} day            YYYY-MM-DD 桶
 * @property {string|null} visitorId
 * @property {string|null} userId
 * @property {string|null} slug      模块入口的 slug
 * @property {string|null} source    utm_source
 * @property {string|null} medium    utm_medium
 * @property {string|null} campaign  utm_campaign
 * @property {string|null} referrer
 */

/**
 * @typedef {Object} FunnelStageDef
 * @property {string} key
 * @property {string} label
 * @property {string[]} events
 */

/**
 * 访客身份 —— 全站统一的去重口径
 *
 *   - 优先用 visitorId(匿名访客, 写在 zq_vid cookie 里)
 *   - 登录过的事件只有 userId, 补成 'u:<userId>' 前缀, 免得和 visitorId 撞上
 *   - 两个都没有(理论上不该有)返回 null, 不计入任何统计
 *
 * ⚠ 口径变了, 报表数字就不可比了 —— 改这里之前先想清楚。
 *
 * @param {TrackRow} r
 * @returns {string|null}
 */
function visitorKey(r) {
  if (r.visitorId) return r.visitorId;
  if (r.userId) return 'u:' + r.userId;
  return null;
}

/**
 * 访客去重口径(见 visitorKey)
 *
 * @param {TrackRow[]} rows
 * @returns {number} 去重后的访客数
 */
function uniqueVisitors(rows) {
  const set = new Set();
  for (const r of rows) {
    const key = visitorKey(r);
    if (key) set.add(key);
  }
  return set.size;
}

/**
 * 站内主机名 —— 用来识别「站内跳转」而不是外部渠道
 *
 * ⚠ 为什么必须识别:
 *   同站跳转时 document.referrer = 本站上一个页面
 *   (zqzxfsbd.cn/ → zqzxfsbd.cn/login)。不识别的话,
 *   「渠道流量」里会出现一堆 referrer:https://zqzxfsbd.cn/ 这种假渠道,
 *   运营会以为"自己给自己导流"也算渠道, 报表就没法看了。
 *   2026-11-15 第一次跑服务器报表: 4 条 referrer 行**全是**自引用,
 *   真实外部渠道是 0 条。
 *
 * ⚠ 改域名/IP 时这里要跟着改。tests/unit/track-report-core.test.cjs
 *   会拿 src/lib/channels.json 的 baseUrl 来核对, 对不上直接变红。
 */
const SELF_HOSTS = ['zqzxfsbd.cn', '152.136.101.56', 'localhost', '127.0.0.1'];

/**
 * 取 URL 的 host(小写)。不是合法 URL 就返回空串。
 * @param {string|null|undefined} url
 * @returns {string}
 */
function hostOf(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * 这个 referrer 是不是「站内跳转」(自己点自己)
 * @param {string|null|undefined} referrer
 * @returns {boolean}
 */
function isSelfReferrer(referrer) {
  const host = hostOf(referrer);
  if (!host) return false;
  const bare = host.replace(/^www\./, '');
  return SELF_HOSTS.some((s) => bare === s || bare.endsWith('.' + s));
}

/**
 * 一条事件的「来源桶」—— 看板和报表共用的唯一口径
 *
 *   1. 有 utm_source          → 渠道 id(如 xiaohongshu)
 *   2. 只有 referrer 且是站内  → '(站内跳转)'   ← 不是渠道
 *   3. 只有 referrer 且是站外  → 'referrer:<host>'(按 host 归并, 不按完整 URL)
 *   4. 什么都没有             → '(直接访问)'
 *
 * ⚠ 第 3 条为什么按 host 而不是完整 URL:
 *   原来截前 40 字, 于是 zqzxfsbd.cn/ 和 zqzxfsbd.cn/login 会变成两行,
 *   同一个站点被拆成好几行, 渠道报表没法看。
 *
 * @param {TrackRow} r
 * @returns {string}
 */
function sourceBucket(r) {
  if (r.source) return r.source;
  if (r.referrer) {
    if (isSelfReferrer(r.referrer)) return '(站内跳转)';
    const host = hostOf(r.referrer);
    return host ? 'referrer:' + host : 'referrer:' + String(r.referrer).slice(0, 40);
  }
  return '(直接访问)';
}

/**
 * 漏斗各级: 事件数 + 去重访客数 + 相对上一级的转化率
 *
 * ⚠ 口径(2026-11-15 改): **真漏斗, 逐级取交集**
 *
 *   以前是「本级做过任一事件的访客 ÷ 上一级访客」, 两个集合互不包含,
 *   于是会出现「激活 200%」这种看着像 bug 的数字 —— 实际是
 *   「没注册就登录的老用户」把激活级撑大了。
 *   运营看漏斗是要判断「该投哪个渠道」, 数字不可信就没法判断。
 *
 *   现在: 第 N 级的访客 = 本级事件访客 ∩ 上一级访客。
 *   → 逐级不增, 转化率永远 ≤ 100%
 *   → raw_visitors / raw_events 保留未取交集的原始数, 信息不丢
 *
 * @param {TrackRow[]} rows
 * @param {FunnelStageDef[]} funnel
 * @returns {Array<{key:string,label:string,events:number,visitors:number,raw_events:number,raw_visitors:number,rate:number|null}>}
 */
function aggregateFunnel(rows, funnel) {
  const out = [];
  let prevKeys = null; // 上一级的访客 key 集合(null = 第一级)
  for (const stage of funnel) {
    const stageRows = rows.filter((r) => stage.events.indexOf(r.event) !== -1);
    const rawKeys = new Set();
    for (const r of stageRows) {
      const k = visitorKey(r);
      if (k) rawKeys.add(k);
    }
    // 第 2 级起只保留「也完成了上一级」的访客 —— 真漏斗
    const keys =
      prevKeys === null ? rawKeys : new Set(Array.from(rawKeys).filter((k) => prevKeys.has(k)));
    // 事件数与访客数口径保持一致: 只数漏斗里那部分访客产生的事件
    const events =
      prevKeys === null ? stageRows.length : stageRows.filter((r) => keys.has(visitorKey(r))).length;
    const visitors = keys.size;
    const rate =
      prevKeys === null ? null : prevKeys.size === 0 ? null : visitors / prevKeys.size;
    out.push({
      key: stage.key,
      label: stage.label,
      events: events,
      visitors: visitors,
      raw_events: stageRows.length,
      raw_visitors: rawKeys.size,
      rate: rate,
    });
    prevKeys = keys;
  }
  return out;
}

/**
 * 事件明细: 每个事件的总次数 + 去重访客数(按 labels 的顺序输出)
 *
 * @param {TrackRow[]} rows
 * @param {Record<string,string>} labels 事件名 → 中文说明
 * @returns {Array<{event:string,label:string,events:number,visitors:number}>}
 */
function aggregateEvents(rows, labels) {
  const byEvent = new Map();
  for (const r of rows) {
    if (!byEvent.has(r.event)) byEvent.set(r.event, []);
    byEvent.get(r.event).push(r);
  }
  const out = [];
  for (const name of Object.keys(labels)) {
    const eventRows = byEvent.get(name) || [];
    out.push({
      event: name,
      label: labels[name],
      events: eventRows.length,
      visitors: uniqueVisitors(eventRows),
    });
  }
  return out;
}

/**
 * 按天统计事件总数
 * @param {TrackRow[]} rows
 * @returns {Array<{day:string,count:number}>}
 */
function dailySeries(rows) {
  const byDay = new Map();
  for (const r of rows) {
    const d = r.day || '';
    byDay.set(d, (byDay.get(d) || 0) + 1);
  }
  return Array.from(byDay.entries())
    .map(([day, count]) => ({ day: day, count: count }))
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/**
 * 来源归因: 注册成功按渠道分组
 *
 * key 规则见 sourceBucket(): 有 source 用 source; 没有 source 但有 referrer
 * 按 referrer 的 host 归并(站内的归到「站内跳转」); 都没有算 '(直接访问)'。
 *
 * @param {TrackRow[]} rows
 * @param {string} [signupEvent] 默认 'signup_completed'
 * @returns {Array<{source:string,signups:number,users:number}>}
 */
function sourceAttribution(rows, signupEvent) {
  const event = signupEvent || 'signup_completed';
  const bySource = new Map();
  for (const r of rows) {
    if (r.event !== event) continue;
    const key = sourceBucket(r);
    if (!bySource.has(key)) bySource.set(key, { signups: 0, users: new Set() });
    const bucket = bySource.get(key);
    bucket.signups += 1;
    if (r.userId) bucket.users.add(r.userId);
  }
  return Array.from(bySource.entries())
    .map(([source, v]) => ({ source: source, signups: v.signups, users: v.users.size }))
    .sort((a, b) => b.signups - a.signups);
}

/**
 * 渠道流量分布: 所有事件的来源分布(不限注册)
 *   —— 运营更关心「哪个渠道带来了人」, 而不是只看到注册。
 *
 * ⚠ 站内跳转单独归一类, 不混进渠道里(见 sourceBucket)。
 *
 * @param {TrackRow[]} rows
 * @returns {Array<{source:string,events:number,visitors:number}>}
 */
function trafficBySource(rows) {
  const bySource = new Map();
  for (const r of rows) {
    const key = sourceBucket(r);
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(r);
  }
  return Array.from(bySource.entries())
    .map(([source, list]) => ({
      source: source,
      events: list.length,
      visitors: uniqueVisitors(list),
    }))
    .sort((a, b) => b.events - a.events);
}

/**
 * 模块入口分布(module_view 事件按 slug 统计)
 * @param {TrackRow[]} rows
 * @returns {Array<{slug:string,events:number,visitors:number}>}
 */
function moduleDistribution(rows) {
  const bySlug = new Map();
  for (const r of rows) {
    if (r.event !== 'module_view') continue;
    const key = r.slug || '(未标 slug)';
    if (!bySlug.has(key)) bySlug.set(key, []);
    bySlug.get(key).push(r);
  }
  return Array.from(bySlug.entries())
    .map(([slug, list]) => ({
      slug: slug,
      events: list.length,
      visitors: uniqueVisitors(list),
    }))
    .sort((a, b) => b.events - a.events);
}

module.exports = {
  visitorKey: visitorKey,
  uniqueVisitors: uniqueVisitors,
  aggregateFunnel: aggregateFunnel,
  aggregateEvents: aggregateEvents,
  dailySeries: dailySeries,
  sourceAttribution: sourceAttribution,
  trafficBySource: trafficBySource,
  moduleDistribution: moduleDistribution,
  // 下面三个是「来源桶」口径的零件, 单独导出是为了能单独测
  sourceBucket: sourceBucket,
  isSelfReferrer: isSelfReferrer,
  hostOf: hostOf,
  SELF_HOSTS: SELF_HOSTS,
};
