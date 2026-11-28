#!/usr/bin/env node
/**
 * =====================================================
 * 流程图重绘器 —— 自有版式
 *
 * ⚠⚠ 为什么要重绘而不是直接用书里的扫描图:
 *    书里的 33 张流程图是**作者的原创图示作品**(著作权法保护的作品)。
 *    在**没有授权**且**有公开可见页面**的前提下, 直接放扫描图 = 直接复制受保护作品。
 *    所以站内只放**我们自己画的**版本:
 *      · 形状 / 配色 / 字体 / 箭头样式 / 版式 —— 全部自研, 不沿用书的任何视觉元素
 *      · 节点措辞 —— 用标准劳动法术语的**自有表述**
 *      · 只保留流程的**逻辑骨架**(步骤与顺序), 那是法律程序的客观要求
 *      · 标"依据《X法》第Y条等规定整理", **不出现书名**
 *    详见 docs/COPYRIGHT.md 第三节。
 *
 * 用法: node tools/render-redrawn-charts.mjs
 * 输入: data/charts-redrawn.json   输出: assets/charts-redrawn/*.svg
 * =====================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const IN = path.join(ROOT, 'data', 'charts-redrawn.json');
const OUT = path.join(ROOT, 'assets', 'charts-redrawn');

// ---------- 视觉常量(全部自定, 与书的版式无关) ----------
const BRAND = '#c0395c';   // 品牌红(站点既有品牌色)
const INK = '#1a1a1a';     // 品牌黑
const GOLD = '#d4a017';    // 品牌金
const MUTED = '#6b7280';
const LINE = '#d7d9de';
const TINT = '#f7eef1';    // 品牌红淡底(表头用)
const FONT = "'Microsoft YaHei','PingFang SC','Hiragino Sans GB','Source Han Sans SC',sans-serif";

const W = 960;             // 画布宽
const PAD = 48;
const NODE_W = 430;
const NODE_H = 58;         // 单行节点高
const GAP = 26;            // 节点间距
const BRANCH_X = PAD + NODE_W + 56;
const BRANCH_W = W - BRANCH_X - PAD;
const HEAD_H = 104;
const FOOT_H = 66;

// 节点内部排版
const NODE_TX = 52;        // 文本左内边距(避开序号圆点)
const NOTE_MAX_PX = NODE_W - NODE_TX - 14; // 备注文本可用宽度
const LINE_H = 17;         // 备注文本行距
const TITLE_BASELINE = 30; // 标题基线(相对节点顶)
const FIRST_CONTENT_BASELINE = 52; // 首行备注文本基线
const BOTTOM_PAD = 16;

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** 估算一段文字的像素宽度: 中日韩字符按 1 em, 拉丁/数字按 0.55 em */
function textPx(text, fs) {
  let w = 0;
  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0);
    const wide = (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xff00 && c <= 0xff60) || (c >= 0x3000 && c <= 0x303f);
    w += wide ? fs : fs * 0.55;
  }
  return w;
}

/** 按像素宽度切行(中文无空格, 只能按字切); 收尾标点允许悬挂, 不另起一行 */
function wrapPx(text, maxPx, fs) {
  const t = String(text ?? '');
  if (!t) return [''];
  const lines = [];
  let cur = '';
  let curW = 0;
  const NO_LEAD = '，。、；：）」』》】〕％%!?？！)';
  for (const ch of t) {
    const cw = textPx(ch, fs);
    if (curW + cw > maxPx && cur) {
      lines.push(cur);
      cur = '';
      curW = 0;
    }
    cur += ch;
    curW += cw;
    if (curW > maxPx && cur.length > 1 && NO_LEAD.includes(cur[cur.length - 1])) {
      const last = cur[cur.length - 1];
      cur = cur.slice(0, -1);
      curW -= textPx(last, fs);
      if (lines.length) lines[lines.length - 1] += last;
      else { cur = last + cur; curW += textPx(last, fs); }
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

/** 头部: 品牌红短杠 + 标题 + 副标题 */
function head(out, chart) {
  out.push(`<rect x="${PAD}" y="34" width="46" height="4" fill="${BRAND}"/>`);
  out.push(`<text x="${PAD}" y="72" font-family="${FONT}" font-size="25" font-weight="700" fill="${INK}">${esc(chart.title)}</text>`);
  if (chart.subtitle) {
    out.push(`<text x="${PAD}" y="96" font-family="${FONT}" font-size="13" fill="${MUTED}">${esc(chart.subtitle)}</text>`);
  }
}

/** 底部: 自有来源标注(不出现书名) */
function foot(out, chart, H) {
  const lineY = H - FOOT_H + 10;
  out.push(`<line x1="${PAD}" y1="${lineY}" x2="${W - PAD}" y2="${lineY}" stroke="${LINE}" stroke-width="1"/>`);
  const src = chart.sourceNote || '依据《中华人民共和国劳动合同法》等现行规定整理';
  out.push(`<text x="${PAD}" y="${lineY + 24}" font-family="${FONT}" font-size="12" fill="${MUTED}">${esc(src)}</text>`);
  if (chart.legalBasis && chart.legalBasis.length) {
    const basis = chart.legalBasis.join(' / ');
    const lines = wrapPx(basis, W - PAD * 2, 11.5);
    lines.slice(0, 2).forEach((ln, k) => {
      out.push(`<text x="${PAD}" y="${lineY + 42 + k * 15}" font-family="${FONT}" font-size="11.5" fill="${MUTED}">${esc(ln)}</text>`);
    });
  }
}

/** 流程图(竖向主链 + 右侧分支卡片) */
function renderFlowChart(chart) {
  const steps = chart.steps || [];
  const branches = chart.branches || [];
  const branchByAfter = new Map();
  for (const b of branches) {
    const arr = branchByAfter.get(b.after) || [];
    arr.push(b);
    branchByAfter.set(b.after, arr);
  }

  // ---- 先量算每个节点的高度(备注文本折行数决定) ----
  const laid = steps.map((s) => {
    const lines = [];
    if (s.basis) for (const ln of wrapPx(s.basis, NOTE_MAX_PX, 11.5)) lines.push({ t: ln, fs: 11.5, fill: MUTED });
    if (s.note) for (const ln of wrapPx(s.note, NOTE_MAX_PX, 12)) lines.push({ t: ln, fs: 12, fill: MUTED });
    const h = lines.length
      ? Math.max(NODE_H, FIRST_CONTENT_BASELINE + (lines.length - 1) * LINE_H + BOTTOM_PAD)
      : NODE_H;
    return { s, lines, h };
  });

  const bodyH = laid.reduce((sum, l) => sum + l.h, 0) + GAP * Math.max(0, laid.length - 1);
  const H = HEAD_H + bodyH + FOOT_H;

  const out = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(chart.title)}">`,
  );
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  out.push(`<defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${INK}"/></marker></defs>`);
  head(out, chart);

  // ---- 主体: 垂直主链 ----
  let y = HEAD_H;
  const tops = [];
  laid.forEach((l, i) => {
    const isDecision = l.s.kind === 'decision';
    const accent = isDecision ? GOLD : BRAND;
    const x = PAD;
    out.push(`<rect x="${x}" y="${y}" width="${NODE_W}" height="${l.h}" rx="6" fill="#fbfbfc" stroke="${LINE}" stroke-width="1.2"/>`);
    out.push(`<rect x="${x}" y="${y}" width="4" height="${l.h}" rx="2" fill="${accent}"/>`);
    out.push(`<circle cx="${x + 30}" cy="${y + 26}" r="12" fill="#ffffff" stroke="${accent}" stroke-width="1.6"/>`);
    out.push(`<text x="${x + 30}" y="${y + 31}" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="700" fill="${accent}">${i + 1}</text>`);
    out.push(`<text x="${x + NODE_TX}" y="${y + TITLE_BASELINE}" font-family="${FONT}" font-size="15.5" font-weight="600" fill="${INK}">${esc(l.s.label)}</text>`);
    l.lines.forEach((ln, k) => {
      out.push(
        `<text x="${x + NODE_TX}" y="${y + FIRST_CONTENT_BASELINE + k * LINE_H}" font-family="${FONT}" font-size="${ln.fs}" fill="${ln.fill}">${esc(ln.t)}</text>`,
      );
    });
    tops.push(y);
    y += l.h + GAP;
  });

  // 箭头(主链)
  for (let i = 0; i < laid.length - 1; i++) {
    const top = tops[i] + laid[i].h;
    const bottom = tops[i + 1];
    out.push(
      `<line x1="${PAD + 30}" y1="${top + 4}" x2="${PAD + 30}" y2="${bottom - 8}" stroke="${INK}" stroke-width="1.4" marker-end="url(#ar)"/>`,
    );
  }

  // 分支: 右侧卡片 + 虚线连接(不是菱形判断框); 整组与节点垂直居中对齐
  const BRANCH_GAP = 12;
  for (const [after, list] of branchByAfter) {
    const i = after - 1;
    if (i < 0 || i >= laid.length) continue;
    const hs = list.map(
      (b) => 26 + (b.question ? 18 : 0) + (b.yes ? 18 : 0) + (b.no ? 18 : 0),
    );
    const total = hs.reduce((a, b) => a + b, 0) + BRANCH_GAP * Math.max(0, list.length - 1);
    const nodeCenter = tops[i] + laid[i].h / 2;
    let by = Math.max(HEAD_H, nodeCenter - total / 2);
    for (let k = 0; k < list.length; k++) {
      const b = list[k];
      const h = hs[k];
      out.push(`<rect x="${BRANCH_X}" y="${by}" width="${BRANCH_W}" height="${h}" rx="5" fill="#fffdf5" stroke="${GOLD}" stroke-width="1.2"/>`);
      let ty = by + 19;
      if (b.question) {
        out.push(`<text x="${BRANCH_X + 14}" y="${ty}" font-family="${FONT}" font-size="12.5" font-weight="600" fill="${INK}">${esc(b.question)}</text>`);
        ty += 18;
      }
      if (b.yes) {
        out.push(`<text x="${BRANCH_X + 14}" y="${ty}" font-family="${FONT}" font-size="12" fill="${BRAND}">是 · ${esc(b.yes)}</text>`);
        ty += 18;
      }
      if (b.no) {
        out.push(`<text x="${BRANCH_X + 14}" y="${ty}" font-family="${FONT}" font-size="12" fill="${MUTED}">否 · ${esc(b.no)}</text>`);
        ty += 18;
      }
      const midY = by + h / 2;
      out.push(
        `<path d="M${PAD + NODE_W} ${midY} H${BRANCH_X - 12}" stroke="${GOLD}" stroke-width="1.2" stroke-dasharray="4 4" fill="none" marker-end="url(#ar)"/>`,
      );
      by += h + BRANCH_GAP;
    }
  }

  foot(out, chart, H);
  out.push('</svg>');
  return out.join('\n');
}

/**
 * 操作表(把书里的"表格型"图示重做成自有版式表格)
 * 约定: headers 的长度 = 表格列数; 若某行元素多于列数, 多出来的按"依据"金色标签处理。
 */
function renderTableChart(chart) {
  const headers = chart.headers || [];
  const rows = chart.rows || [];
  const nCols = headers.length;
  const inner = W - PAD * 2;
  const FS = 12;
  const LH = 17;
  const PADY = 11;

  // 列宽: 按各列最长内容分配, 至少 88px
  const colMax = [];
  for (let i = 0; i < nCols; i++) {
    let mx = textPx(headers[i], 12.5);
    for (const r of rows) mx = Math.max(mx, textPx(r[i] ?? '', FS));
    colMax.push(Math.min(Math.max(mx, 40), 560));
  }
  let widths = colMax.map((v) => Math.max(88, v + 22));
  const sum = widths.reduce((a, b) => a + b, 0);
  if (sum > inner) {
    const k = inner / sum;
    widths = widths.map((v) => v * k);
  } else {
    const i = widths.indexOf(Math.max(...widths));
    widths[i] += inner - sum;
  }
  const xs = [];
  let acc = PAD;
  for (const w of widths) {
    xs.push(acc);
    acc += w;
  }

  // 行高: 取该行最高单元格
  const layout = rows.map((r) => {
    const cells = r.slice(0, nCols);
    const extra = r.slice(nCols);
    const lines = cells.map((c, i) => wrapPx(c, widths[i] - 20, FS));
    const maxLines = Math.max(1, ...lines.map((l) => l.length));
    const h = maxLines * LH + PADY * 2 + (extra.length ? 20 : 0);
    return { lines, extra, h };
  });

  const headerH = 40;
  const tableH = headerH + layout.reduce((s, r) => s + r.h, 0);
  const H = HEAD_H + tableH + FOOT_H;

  const out = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(chart.title)}">`,
  );
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  out.push(`<defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${INK}"/></marker></defs>`);
  head(out, chart);

  // 表头
  const ty = HEAD_H;
  out.push(`<rect x="${PAD}" y="${ty}" width="${inner}" height="${headerH}" fill="${TINT}" stroke="none"/>`);
  out.push(`<rect x="${PAD}" y="${ty}" width="4" height="${headerH}" fill="${BRAND}"/>`);
  headers.forEach((h, i) => {
    out.push(
      `<text x="${xs[i] + 12}" y="${ty + 25}" font-family="${FONT}" font-size="12.5" font-weight="700" fill="${BRAND}">${esc(h)}</text>`,
    );
  });
  out.push(`<line x1="${PAD}" y1="${ty + headerH}" x2="${W - PAD}" y2="${ty + headerH}" stroke="${BRAND}" stroke-width="1.6"/>`);

  // 数据行
  let ry = ty + headerH;
  for (const row of layout) {
    out.push(`<rect x="${PAD}" y="${ry}" width="${inner}" height="${row.h}" fill="#fbfbfc" stroke="none"/>`);
    out.push(`<rect x="${PAD}" y="${ry}" width="4" height="${row.h}" fill="${BRAND}"/>`);
    row.lines.forEach((cellLines, i) => {
      cellLines.forEach((ln, k) => {
        out.push(
          `<text x="${xs[i] + 12}" y="${ry + PADY + 12 + k * LH}" font-family="${FONT}" font-size="${FS}" fill="${INK}">${esc(ln)}</text>`,
        );
      });
    });
    if (row.extra.length) {
      const by = ry + row.h - 20 + 12;
      let bx = xs[nCols - 1] + 12;
      for (const e of row.extra) {
        out.push(`<circle cx="${bx + 3}" cy="${by - 4}" r="3" fill="${GOLD}"/>`);
        out.push(`<text x="${bx + 12}" y="${by}" font-family="${FONT}" font-size="11" fill="${MUTED}">${esc(e)}</text>`);
        bx += 12 + textPx(e, 11) + 16;
      }
    }
    out.push(`<line x1="${PAD}" y1="${ry + row.h}" x2="${W - PAD}" y2="${ry + row.h}" stroke="${LINE}" stroke-width="1"/>`);
    ry += row.h;
  }
  out.push(`<rect x="${PAD}" y="${ty}" width="${inner}" height="${tableH}" fill="none" stroke="${LINE}" stroke-width="1.2"/>`);

  foot(out, chart, H);
  out.push('</svg>');
  return out.join('\n');
}

function render(chart) {
  return chart.kind === 'table' ? renderTableChart(chart) : renderFlowChart(chart);
}

if (!fs.existsSync(IN)) {
  console.error(`找不到 ${IN}`);
  process.exit(1);
}
const charts = JSON.parse(fs.readFileSync(IN, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });

const manifest = [];
for (const c of charts) {
  const svg = render(c);
  const file = `${c.id}.svg`;
  fs.writeFileSync(path.join(OUT, file), svg, 'utf8');
  manifest.push({
    id: c.id,
    title: c.title,
    file,
    bytes: Buffer.byteLength(svg, 'utf8'),
    kind: c.kind === 'table' ? 'table' : 'flow',
    steps: (c.steps || []).length,
    rows: (c.rows || []).length,
    legalBasis: c.legalBasis || [],
  });
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log(`✓ 重绘 ${manifest.length} 张图 -> assets/charts-redrawn/`);
console.log(`  流程图 ${manifest.filter((m) => m.kind === 'flow').length} 张 / 表格 ${manifest.filter((m) => m.kind === 'table').length} 张`);
console.log(`  总大小 ${(manifest.reduce((s, m) => s + m.bytes, 0) / 1024).toFixed(1)} KB`);
