// =====================================================
// 劳动用工实务库 —— 自绘流程图 API (2026-11-28)
//
// 路径 D: 让**自绘**流程图能被浏览器看到, 但**不进 public/**, 也不加交付包体积。
//
// 为什么走 API 而不是复制到 public/:
//   复制到 public/ 会让这 33 张图进交付包(+0.34MB), 而且 public/ 里
//   堆东西会让"哪些是对外资产"变得不清楚。走 API 路由则:
//     · 图留在 content/labour-guide/assets/charts-redrawn/ 里, 由本路由流式返回;
//     · 顺带避免误把 assets/charts/ 里的**书页扫描图**发出去 ——
//       本路由**只认 charts-redrawn 目录**, 且 id 必须过白名单。
//
// ⚠⚠ 版权边界(最重要的一条):
//   assets/charts/*.png 是从出版物页面直接渲染出来的扫描图, 是出版物的原创图示作品,
//   本站没有该书的授权, **绝对不能对外提供**。
//   本路由因此:
//     ① 目录写死为 charts-redrawn(自绘版式), 不是参数;
//     ② id 必须匹配 /^chart-\d{2}$/, 且要能在展示层图表清单里查到;
//     ③ 找不到就 404 —— 绝不回退到任何其它路径。
//
//   配套: content/labour-guide/tools/publish-charts.mjs 也只允许发自绘目录,
//        两条路互为冗余, 都不可能误发扫描图。
// =====================================================

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { getSiteSafeIndex } from '@/lib/labour-guide-source';

export const dynamic = 'force-static';
export const revalidate = false;

// ⚠ Next.js 15 的 Route Handler 约定: params 是 Promise
type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: RouteContext): Promise<Response> {
  const { id } = await ctx.params;

  // ---------- ① id 白名单 ----------
  // 绝不能把用户输入直接拼进文件路径(目录穿越)。
  if (!/^chart-\d{2}$/.test(id)) {
    return new Response('bad chart id', { status: 400 });
  }

  // ---------- ② 必须在展示层图表清单里 ----------
  // 这一步同时挡住"文件名对了但不是本站自绘图"的情况。
  const idx = getSiteSafeIndex();
  const chart = idx.charts.get(id);
  if (!chart) {
    return new Response('not found', { status: 404 });
  }
  // 展示层只允许指向自绘目录 —— 双保险
  if (!chart.svg.startsWith('assets/charts-redrawn/')) {
    return new Response('forbidden', { status: 403 });
  }

  // ---------- ③ 取文件 ----------
  // ⚠ 目录写死, 不接受任何外部输入拼接目录名。
  const dir = path.join(process.cwd(), 'content', 'labour-guide', 'assets', 'charts-redrawn');
  const file = path.join(dir, `${id}.svg`);

  if (!existsSync(file)) {
    return new Response('not found', { status: 404 });
  }

  const svg = readFileSync(file);

  return new Response(svg, {
    status: 200,
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'public, max-age=86400, immutable',
      // SVG 内联到页面时可能带脚本, 这里明确禁止脚本执行(本站 SVG 是自己生成的, 无脚本)
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'x-content-type-options': 'nosniff',
    },
  });
}
