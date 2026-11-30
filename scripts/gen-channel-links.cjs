#!/usr/bin/env node
// =====================================================
// 渠道链接生成器 (2026-11-15)
// =====================================================
// 用法:
//   node scripts/gen-channel-links.cjs                       打印表格
//   node scripts/gen-channel-links.cjs --md                  打印 markdown 表格
//   node scripts/gen-channel-links.cjs --channel wechat_moments   只出某一条
//
// 输出的链接 = 运营真正拿去投放的链接, 别手拼:
//   手拼的链接参数顺序和写法五花八门, 报表里的来源列就乱了。
//
// 数据来源: src/lib/channels.json —— **不在这个脚本里另抄一份**
//   抄了就等于开了第二个"唯一数据源": 运营拿着旧链接投放,
//   程序按新来源认领, 报表里同一个渠道被拆成两行。
//   (事件字典 track-events.ts 那次踩过同样的坑, 不再来一次。)
//
// 这个脚本跑在**裸 node** 里(服务器上 cron 也能跑), 所以:
//   - 只能用 node 内置能力, 不引任何依赖
//   - import 不了 TS, 所以拼链接的规则和 src/lib/channels.ts 里保持一致,
//     两边的输出由 tests/unit/channels.test.cjs 逐条比对, 对不上直接变红
//
// 退出码: 0 = 正常, 1 = 参数不对 / 渠道 id 不存在
// =====================================================
// 数据: 跟 TS 侧共用同一份 JSON
const { baseUrl, channels } = require('../src/lib/channels.json');

/**
 * 生成带 utm 的完整链接。
 *
 * ⚠ 铁律: 每个值**只编码一次**。
 *   拼好 query 之后再对整串 encodeURIComponent = 编码两次,
 *   解出来是 %253A 这种形式, 埋点读到的来源整个是乱的, 归因静默失效。
 *   这个坑项目里踩过一次(cookie 双重编码), 别再踩第二次。
 *
 * 与 src/lib/channels.ts 的 buildTrackedUrl() 规则完全一致。
 */
function buildTrackedUrl(channel, opts = {}) {
  const base = String(opts.baseUrl || baseUrl).replace(/\/+$/, '');
  const landing = String(channel.landing).startsWith('/') ? channel.landing : '/' + channel.landing;
  const params = [
    ['utm_source', channel.id],
    ['utm_medium', channel.medium],
    ['utm_campaign', opts.campaign || channel.campaign],
  ];
  if (opts.term) params.push(['utm_term', opts.term]);
  if (opts.content) params.push(['utm_content', opts.content]);
  const query = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return base + landing + '?' + query;
}

/**
 * 终端显示宽度 —— 中文是全角, 占 2 列。
 * 不算宽度的话表格会歪, 中文列名全叠在一起根本看不清。
 */
function displayWidth(str) {
  let w = 0;
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    const wide =
      (c >= 0x1100 && c <= 0x115f) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6);
    w += wide ? 2 : 1;
  }
  return w;
}

function padEndWide(str, width) {
  const s = String(str);
  return s + ' '.repeat(Math.max(0, width - displayWidth(s)));
}

/** 默认表格: 渠道名 | utm_source | utm_medium | utm_campaign | 完整链接 */
function renderTable(list) {
  const headers = ['渠道名', 'utm_source', 'utm_medium', 'utm_campaign', '完整链接'];
  const rows = list.map((c) => [
    c.name,
    c.id,
    c.medium,
    c.campaign,
    buildTrackedUrl(c),
  ]);
  const widths = headers.map((h, i) =>
    Math.max(displayWidth(h), ...rows.map((r) => displayWidth(r[i]))),
  );
  const line = (cells) => cells.map((c, i) => padEndWide(c, widths[i])).join('  ').trimEnd();
  const out = [];
  out.push(line(headers));
  out.push(widths.map((w) => '-'.repeat(w)).join('  '));
  for (const r of rows) out.push(line(r));
  return out.join('\n');
}

/** markdown 表格: 多带一列落地页, 直接贴进运营手册 */
function renderMarkdown(list) {
  const headers = ['渠道名', 'utm_source', 'utm_medium', 'utm_campaign', '落地页', '完整链接'];
  const rows = list.map((c) => [
    c.name,
    c.id,
    c.medium,
    c.campaign,
    c.landing,
    buildTrackedUrl(c),
  ]);
  const out = [];
  out.push('| ' + headers.join(' | ') + ' |');
  out.push('| ' + headers.map(() => '---').join(' | ') + ' |');
  for (const r of rows) out.push('| ' + r.join(' | ') + ' |');
  return out.join('\n');
}

/** 单条渠道: 细节 + 一行能直接复制的链接 */
function renderOne(c) {
  return [
    `渠道: ${c.name} (${c.id})`,
    `utm_medium: ${c.medium}    utm_campaign: ${c.campaign}    落地页: ${c.landing}    负责人: ${c.owner}`,
    `说明: ${c.note}`,
    `链接: ${buildTrackedUrl(c)}`,
  ].join('\n');
}

function findChannel(id) {
  return channels.find((c) => c.id === id);
}

function parseArgs(argv) {
  const opts = { md: false, channel: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--md') opts.md = true;
    else if (a === '--channel') {
      opts.channel = argv[i + 1] || null;
      i++;
    } else if (a.startsWith('--channel=')) {
      opts.channel = a.slice('--channel='.length);
    } else if (a === '--help' || a === '-h') {
      opts.help = true;
    } else {
      opts.unknown = a;
    }
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.help) {
    console.log('用法:');
    console.log('  node scripts/gen-channel-links.cjs');
    console.log('  node scripts/gen-channel-links.cjs --md');
    console.log('  node scripts/gen-channel-links.cjs --channel <id>');
    return 0;
  }

  if (opts.unknown) {
    console.error('未知参数: ' + opts.unknown);
    console.error('用法: node scripts/gen-channel-links.cjs [--md] [--channel <id>]');
    return 1;
  }

  if (opts.channel) {
    const c = findChannel(opts.channel);
    if (!c) {
      console.error(`找不到渠道: ${opts.channel}`);
      console.error('可用 id: ' + channels.map((x) => x.id).join(', '));
      return 1;
    }
    console.log(renderOne(c));
    return 0;
  }

  console.log('渠道链接生成器');
  console.log('基准域名: ' + baseUrl);
  console.log('链接里的 utm 参数**只编码一次**, 直接复制, 不要手改。');
  console.log('');
  console.log(opts.md ? renderMarkdown(channels) : renderTable(channels));
  console.log('');
  console.log('共 ' + channels.length + ' 个渠道。改渠道请改 src/lib/channels.json, 别改这个脚本。');
  return 0;
}

// 被单测 require 时只导出定义, 不跑命令
if (require.main === module) {
  process.exit(main());
}

module.exports = { buildTrackedUrl, renderTable, renderMarkdown, renderOne, findChannel, channels, baseUrl };
