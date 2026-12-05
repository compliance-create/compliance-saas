// =====================================================
// 要素式诉状 · PDF 渲染器 (@react-pdf/renderer)
// =====================================================
//
// 这个文件干什么:
//   吃上游回填好的 `FilledStandardDoc`(有序的 RenderBlock[]),
//   渲染成《最高人民法院要素式诉状标准范例》那种版式的 PDF:
//   居中大标题 → 灰色小字说明 → 章节标题 → 左窄右宽的两列表格 → 右对齐落款。
//
// 为什么版式写死在这里(而不是让上游传样式):
//   要素式诉状的价值就来自「长得像官方范例」。栏目、字号、栏宽比例
//   一旦能被调用方随意改, 出来的东西就不是要素式诉状了。
//   → 版式是**契约的一部分**, 只有「内容」才是可变的。
//
// ⚠⚠ 三条踩过坑的铁律(改这个文件前先读):
//
//   1) **勾选框绝不能用字符画**(☑ / ☐)。
//      自带的 NotoSansSC(assets/fonts/NotoSansSC-Regular.otf, SIL OFL 1.1)
//      **没有** U+2611 / U+2610 的字形(2026-12-05 用 fontkit 实测:
//      hasGlyphForCodePoint(0x2611) === false, 0x2610 同理),
//      写进 PDF 就是一个个「豆腐块」(空白方框), 用户交材料时是事故。
//      → 所以勾选框一律用**矢量 SVG**: 未勾选 = 一个空方框(Rect),
//        已勾选 = 方框 + 两条 Line 画的对勾。
//        (2026-12-05 实测: @react-pdf/renderer 支持 Svg / Rect / Line。)
//
//   2) **字体只能来自仓库自带的字体文件**, 不能指望服务器系统字体。
//      服务器上没有系统 CJK 字体, 只用标准 14 字体(Helvetica)的话
//      编码是 WinAnsi, 中文会变成 `-‡: Æpn:1` 这种拉丁乱码
//      (见 src/lib/pdf-font.ts 顶部的实测记录)。
//      → 字体注册方式照抄 src/lib/pdf-report.tsx 的 resolvePdfFontFamily():
//        路径常量用 src/lib/pdf-font.ts 里的那套。
//
//   3) **不许丢内容**。
//      RenderBlock 里出现的每一个 text / value / option 文字都必须出现在
//      PDF 里 —— 上游回填是「有据才填」, 填了就必须看得见。
//
// 本文件刻意**不 import prisma / next**(纯函数: 输入 blocks, 输出 Buffer),
// 只在注册字体时用 fs 检查字体文件是否存在(这是唯一允许的 fs 用途)。
// =====================================================

import React from 'react';
import fs from 'fs';
import {
  Document,
  Font,
  Line,
  Page,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
  renderToBuffer,
} from '@react-pdf/renderer';
import {
  PDF_CJK_FONT_FAMILY,
  PDF_FALLBACK_FONT_FAMILY,
  getPdfCjkBoldCandidates,
  getPdfCjkFontCandidates,
  pickCjkFontPair,
} from '../pdf-font';
import type {
  FilledStandardDoc,
  RenderBlock,
  RenderLine,
  RenderRow,
  RenderToken,
} from './types';

// ------------------------------------------------------------
// 1. 字体注册
// ------------------------------------------------------------

// 进程内只注册一次(注册是全局副作用, 重复注册会让字体族里堆重复源)。
let registeredFontFamily: string | null = null;

/**
 * 解析该用哪个字体族; 有中文字体就注册并返回它, 否则返回兜底族。
 *
 * ⚠ 与 src/lib/pdf-report.tsx 的 resolvePdfFontFamily() 是同一套做法:
 *   1) 先找仓库自带的 assets/fonts/NotoSansSC-*.otf(路径常量来自 pdf-font.ts);
 *   2) 找不到再退系统字体(服务器上通常也没有);
 *   3) 再没有就退 Helvetica(至少不崩, 但中文会乱码)。
 *
 * ⚠ 必须注册**四个变体**(normal/italic × 400/700):
 *   @react-pdf/font 的 resolve() 先按 fontStyle 过滤, 只注册 normal 的话,
 *   凡是 fontStyle:'italic' 的文字会直接抛
 *   「Could not resolve font for CJK, fontWeight 400, fontStyle italic」→ 整份渲染失败。
 *   中文没有真斜体, 斜体指向常规体即可(标题只是不斜, 但绝不渲染失败)。
 */
export function resolveYaosuPdfFontFamily(): string {
  if (registeredFontFamily) return registeredFontFamily;

  const picked = pickCjkFontPair(
    getPdfCjkFontCandidates(process.env, process.cwd()),
    getPdfCjkBoldCandidates(process.env, process.cwd()),
    (p) => {
      try {
        return fs.existsSync(p);
      } catch {
        // 探测失败就当没有这个字体, 不让探测本身影响导出
        return false;
      }
    },
  );

  if (picked.regular) {
    const regular = picked.regular;
    const bold = picked.bold ?? regular;
    try {
      Font.register({
        family: PDF_CJK_FONT_FAMILY,
        fonts: [
          { src: regular, fontStyle: 'normal', fontWeight: 400 },
          { src: regular, fontStyle: 'italic', fontWeight: 400 },
          { src: bold, fontStyle: 'normal', fontWeight: 700 },
          { src: bold, fontStyle: 'italic', fontWeight: 700 },
        ],
      });
      registeredFontFamily = PDF_CJK_FONT_FAMILY;
    } catch (e) {
      console.warn(
        '[yaosu-standard] 注册中文字体失败, 退回兜底字体(导出的 PDF 里中文会乱码):',
        e instanceof Error ? e.message : e,
      );
    }
  }
  return registeredFontFamily ?? PDF_FALLBACK_FONT_FAMILY;
}

// ------------------------------------------------------------
// 2. 版式常量
// ------------------------------------------------------------

/** A4 纸宽(pt), 用来算表格左右栏的绝对宽度 */
const PAGE_CONTENT_WIDTH = 595.28 - 40 * 2;

/** 左栏(项目名)占比 —— 官方范例里左栏明显窄于右栏 */
const LEFT_COL_RATIO = 0.3;

/** 勾选框边长(pt) */
const BOX_SIZE = 9;

/** 勾选框与其后文字之间的间距(pt) */
const BOX_GAP = 3;

const styles = StyleSheet.create({
  page: {
    paddingTop: 48,
    paddingBottom: 48,
    paddingHorizontal: 40,
    fontSize: 10.5,
    color: '#000000',
    lineHeight: 1.5,
  },
  // 文书标题: 居中加粗大字
  title: {
    fontSize: 18,
    fontWeight: 700,
    textAlign: 'center',
    marginBottom: 6,
  },
  // 案由副标题: 居中, 比标题小
  subtitle: {
    fontSize: 11,
    textAlign: 'center',
    marginBottom: 14,
  },
  // 说明段: 灰色小字
  notice: {
    fontSize: 8.5,
    color: '#808080',
    lineHeight: 1.45,
  },
  noticeWrap: {
    marginBottom: 12,
  },
  // 章节标题: 加粗
  heading: {
    fontSize: 13,
    fontWeight: 700,
    marginTop: 14,
    marginBottom: 6,
  },
  // 普通段落: 首行缩进两字
  para: {
    fontSize: 10.5,
    lineHeight: 1.6,
    textIndent: 21,
    marginBottom: 4,
  },
  // 表格容器: 外框
  table: {
    marginTop: 2,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#000000',
  },
  // 表格行: 左右两栏
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#000000',
  },
  cellLeft: {
    width: LEFT_COL_RATIO * PAGE_CONTENT_WIDTH,
    padding: 4,
    borderRightWidth: 1,
    borderRightColor: '#000000',
  },
  cellRight: {
    flexGrow: 1,
    flexShrink: 1,
    padding: 4,
  },
  cellFull: {
    width: '100%',
    padding: 4,
  },
  cellLeftText: {
    fontSize: 10,
    lineHeight: 1.5,
  },
  // 行内 token 流
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginBottom: 2,
  },
  tokenText: {
    fontSize: 10.5,
  },
  // 回填进去的真实值: 加粗, 一眼能看出哪里被填了
  tokenValue: {
    fontSize: 10.5,
    fontWeight: 700,
  },
  // 勾选框 + 选项文字(固定宽度, 保证能自然流式排版)
  boxGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 6,
  },
  boxOption: {
    fontSize: 10.5,
    marginLeft: BOX_GAP,
  },
  // 落款: 右对齐
  sign: {
    fontSize: 10.5,
    textAlign: 'right',
    marginTop: 4,
  },
});

// ------------------------------------------------------------
// 3. 勾选框(矢量)
// ------------------------------------------------------------

/**
 * 画一个勾选框。
 *
 * ⚠ 为什么必须用 SVG 而不是字符:
 *   自带字体没有 ☑(U+2611) / ☐(U+2610) 的字形 → 字符版会渲染成豆腐块。
 *   SVG 是矢量路径, 跟字体无关, 任何环境下都是干净的方框/对勾。
 *
 * @param checked true = 已勾选(方框 + 对勾); false = 空方框
 */
function CheckBox({ checked }: { checked: boolean }) {
  return (
    <Svg width={BOX_SIZE} height={BOX_SIZE} viewBox="0 0 10 10">
      <Rect
        x={0.5}
        y={0.5}
        width={9}
        height={9}
        fill="none"
        stroke="#000000"
        strokeWidth={1}
      />
      {checked ? (
        <>
          {/* 对勾: 两条折线 */}
          <Line x1={2.1} y1={5.2} x2={4.1} y2={7.3} stroke="#000000" strokeWidth={1.2} />
          <Line x1={4.1} y1={7.3} x2={7.9} y2={2.8} stroke="#000000" strokeWidth={1.2} />
        </>
      ) : null}
    </Svg>
  );
}

/**
 * 把一串渲染 token 变成横向流式的节点数组。
 *
 * ⚠ 为什么把**连续的 text / value 合并成一个 Text**:
 *   react-pdf 里 Text 是一个 flex item, 多个 Text 兄弟节点各自独立成块,
 *   文字不会连成一行(「姓名:」和「王越」会各占一行)。
 *   合并成一段 Text + 嵌套 Text(嵌套的 Text 可以单独加粗),
 *   才能得到「标签和值连排、值加粗」的效果, 长文本也会自然折行。
 *   勾选框是 View 类的节点, 没法塞进 Text 里, 所以它打断文字段,
 *   前后各自成段 —— 这也正是官方范例里「□ 选项」的样子。
 */
function renderTokenItems(tokens: RenderToken[]): React.ReactNode[] {
  const items: React.ReactNode[] = [];
  let run: RenderToken[] = [];

  const flushRun = () => {
    if (run.length === 0) return;
    const runKey = `run-${items.length}`;
    items.push(
      <Text key={runKey} style={styles.tokenText}>
        {run.map((t, i) => {
          if (t.kind === 'value') {
            return (
              <Text key={i} style={styles.tokenValue}>
                {t.text}
              </Text>
            );
          }
          if (t.kind === 'text') {
            return <Text key={i}>{t.text}</Text>;
          }
          // box 不可能进 run(遇到 box 会先 flushRun) —— 真进来了也不能崩
          return null;
        })}
      </Text>,
    );
    run = [];
  };

  tokens.forEach((token) => {
    if (token.kind === 'box') {
      flushRun();
      // ⚠⚠ **这里只画方框, 不打选项文字** —— 回填层已经把选项文字
      //   拆出来放在框**后面**了(范例原文是「男□」, 官方填写实例是「☑ 男」)。
      //   两边都打 → 「☑ 男 男」, 选项文字出现两次。
      items.push(
        <View key={`box-${items.length}`} style={styles.boxGroup}>
          <CheckBox checked={token.checked} />
        </View>,
      );
      return;
    }
    run.push(token);
  });
  flushRun();

  return items;
}

/** 渲染一行(栏位级) */
function renderLine(line: RenderLine, key: number) {
  return (
    <View key={key} style={styles.line}>
      {renderTokenItems(line.tokens)}
    </View>
  );
}

// ------------------------------------------------------------
// 4. 表格
// ------------------------------------------------------------

/**
 * 渲染表格的一行。
 *
 * ⚠ fullWidth = true 的行**横跨整行**(不左右分栏), 用 100% 宽度的 View;
 *   这种行如果左栏还有文字, 不能吞掉 —— 把它作为合并单元格里的第一行输出。
 */
function renderRow(row: RenderRow, key: number, isLast: boolean) {
  // ⚠ react-pdf 的 style 数组里**不能有 null** —— 混进去就报
  //   「Type 'null' is not assignable to type 'Style'」→ 整份渲染失败。
  const rowStyle = isLast ? styles.row : [styles.row, styles.rowBorder];

  // ⚠ 左列优先用 leftTokens: 行政类范例的诉讼请求项标题是
  //   「1. □确认不履行法定职责行为违法」—— 那个框是表格里的勾选列,
  //   必须画成矢量勾选框, 不能当普通字符印出去。
  const leftContent =
    row.leftTokens && row.leftTokens.length > 0 ? (
      renderTokenItems(row.leftTokens)
    ) : row.left ? (
      <Text style={styles.cellLeftText}>{row.left}</Text>
    ) : null;

  if (row.fullWidth) {
    return (
      <View key={key} style={rowStyle}>
        <View style={styles.cellFull}>
          {leftContent}
          {row.lines.map((ln, i) => renderLine(ln, i))}
        </View>
      </View>
    );
  }

  return (
    <View key={key} style={rowStyle}>
      <View style={styles.cellLeft}>{leftContent}</View>
      <View style={styles.cellRight}>
        {row.lines.map((ln, i) => renderLine(ln, i))}
      </View>
    </View>
  );
}

/** 渲染一个表格 */
function renderTable(rows: RenderRow[]) {
  return (
    <View style={styles.table}>
      {rows.map((row, i) => renderRow(row, i, i === rows.length - 1))}
    </View>
  );
}

// ------------------------------------------------------------
// 5. 渲染块
// ------------------------------------------------------------

function renderBlock(block: RenderBlock, key: number) {
  switch (block.kind) {
    case 'title':
      return (
        <Text key={key} style={styles.title}>
          {block.text}
        </Text>
      );
    case 'subtitle':
      return (
        <Text key={key} style={styles.subtitle}>
          {block.text}
        </Text>
      );
    case 'notice':
      return (
        <View key={key} style={styles.noticeWrap}>
          {block.lines.map((line, i) => (
            <Text key={i} style={styles.notice}>
              {line}
            </Text>
          ))}
        </View>
      );
    case 'heading':
      return (
        <Text key={key} style={styles.heading}>
          {block.text}
        </Text>
      );
    case 'para':
      return (
        <Text key={key} style={styles.para}>
          {block.text}
        </Text>
      );
    case 'table':
      return <View key={key}>{renderTable(block.rows)}</View>;
    case 'sign':
      return (
        <View key={key}>
          {block.lines.map((line, i) => (
            <Text key={i} style={styles.sign}>
              {line}
            </Text>
          ))}
        </View>
      );
    default:
      return null;
  }
}

// ------------------------------------------------------------
// 6. 文档
// ------------------------------------------------------------

function YaosuStandardPdf({
  doc,
  fontFamily,
}: {
  doc: FilledStandardDoc;
  fontFamily: string;
}) {
  return (
    <Document title={doc.slug}>
      {/* ⚠ Page 默认允许跨页(wrap), 长文书会自动分页, 不会溢出裁掉 */}
      <Page size="A4" style={[styles.page, { fontFamily }]}>
        {doc.blocks.map((block, i) => renderBlock(block, i))}
      </Page>
    </Document>
  );
}

// ------------------------------------------------------------
// 7. 对外 API
// ------------------------------------------------------------

/**
 * 把回填好的要素式诉状渲染成 PDF。
 *
 * @param doc 上游回填结果(有序 RenderBlock[] + 被丢弃的内容清单)
 * @returns PDF 二进制
 */
export async function renderStandardPdf(doc: FilledStandardDoc): Promise<Buffer> {
  const family = resolveYaosuPdfFontFamily();
  return renderToBuffer(<YaosuStandardPdf doc={doc} fontFamily={family} />);
}
