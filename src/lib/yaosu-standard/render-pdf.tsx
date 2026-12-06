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
// ⚠⚠ 四条踩过坑的铁律(改这个文件前先读):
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
//   4) ⚠⚠ **长段落必须自己断行**(2026-12-05 第三十版新增)。
//      react-pdf 底层的 textkit 只会按**空格**切词
//      (@react-pdf/textkit/lib/textkit.js:143 的 wrapWords),
//      一整段没有空格的中文被当成**一个词** → 折不了行 →
//      整段撑出版心, 右边的字**直接被裁掉**(客户拿到的是一份缺字的诉状)。
//      → 所以这里用 react-pdf **自己的字体对象**精确测宽,
//        在 pdf-layout.ts 里按中文禁则自己算断点, 再逐行输出。
//        (试过 react-pdf 的 hyphenationCallback: 它在每个断点插一个 '-',
//         内容被污染 → 不可用。)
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
import {
  BOX_RIGHT_GAP,
  BOX_SIZE,
  CELL_PADDING,
  CELL_PADDING_Y,
  DIVIDER_X,
  FONT_BODY,
  FONT_LEFT_CLAIM,
  FONT_LEFT_PARTY,
  FONT_NOTICE,
  FONT_SECTION,
  FONT_SUBTITLE,
  FONT_TITLE,
  FULL_CONTENT_WIDTH,
  LEFT_CELL_WIDTH,
  LEFT_CONTENT_WIDTH,
  LINE_GAP,
  LINE_H_CELL,
  LINE_H_HINT,
  LINE_H_NOTICE,
  LINE_H_PARA,
  LINE_H_SECTION,
  LINE_H_SUBTITLE,
  LINE_H_TITLE,
  NOTICE_INDENT,
  PAGE_CONTENT_HEIGHT,
  PAGE_CONTENT_WIDTH,
  PAGE_FONT_SIZE,
  PAGE_HEIGHT,
  PAGE_LINE_HEIGHT_MULT,
  PAGE_MARGIN_X,
  PAGE_MARGIN_Y,
  PAGE_SAFETY_GAP,
  PARA_FONT_SIZE,
  PARA_INDENT,
  PARA_LINE_HEIGHT_MULT,
  RIGHT_CELL_PAD_LEFT,
  RIGHT_CELL_WIDTH,
  RIGHT_CONTENT_WIDTH,
  TABLE_BORDER_WIDTH,
  packAtoms,
  tokensToAtoms,
  wrapSpan,
  type MeasureFn,
  type PdfAtom,
  type PdfLine,
} from './pdf-layout';
import type {
  FilledStandardDoc,
  RenderBlock,
  RenderLine,
  RenderRow,
  RenderToken,
} from './types';

// ------------------------------------------------------------
// 1. 字体注册与测宽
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

/**
 * 字体度量对象 —— 就是 react-pdf 内部用的那一份 fontkit 字体。
 *
 * ⚠⚠ **必须用 react-pdf 自己的字体对象测宽**:
 *   自己解析字体文件算出来的宽度与 react-pdf 实际排版用的宽度可能有出入,
 *   差一点点就会在版心边缘被裁掉半个字。
 *   (2026-12-05 实测: Font.getFont(...).data.layout(s).advanceWidth / unitsPerEm
 *    × fontSize 与「渲染后从 PDF 反读的字宽」差 0.000pt。)
 */
type FontMetric = {
  layout(s: string): { advanceWidth: number };
  unitsPerEm: number;
};

type FontMetrics = { regular: FontMetric; bold: FontMetric };

let metricsCache: FontMetrics | null = null;

/**
 * 拿到(并缓存)字体度量。
 *
 * ⚠ Font.load 是异步的 —— react-pdf 渲染前会自己 load, 但**我们测宽要提前用**,
 *   所以这里显式 await 一次。
 */
async function ensureFontMetrics(family: string): Promise<FontMetrics | null> {
  if (metricsCache) return metricsCache;
  try {
    await Font.load({ fontFamily: family, fontStyle: 'normal', fontWeight: 400 });
    await Font.load({ fontFamily: family, fontStyle: 'normal', fontWeight: 700 });
    const regular = Font.getFont({
      fontFamily: family,
      fontStyle: 'normal',
      fontWeight: 400,
    });
    const bold = Font.getFont({
      fontFamily: family,
      fontStyle: 'normal',
      fontWeight: 700,
    });
    if (!regular?.data || !bold?.data) return null;
    metricsCache = {
      regular: regular.data as unknown as FontMetric,
      bold: bold.data as unknown as FontMetric,
    };
    return metricsCache;
  } catch {
    // 拿不到度量就退化成「按经验估算」, 至少不会崩
    return null;
  }
}

/**
 * 断行安全余量(pt)。
 *
 * ⚠ 逐字宽度相加 与 整串 advanceWidth 之间可能有零点几 pt 的差
 *   (字距调整 kerning), 差一点点就在版心边缘被裁掉半个字。
 *   → 每行都留 1.5pt 余量。
 */
const WRAP_SAFETY = 1.5;

/**
 * 生成测宽函数。
 *
 * ⚠⚠ **整串用 fontkit 的整串 advance, 单字才用单字 advance**:
 *   字体里有字距调整(kerning: 「A」「C」「t」「—」等), 逐字相加会比整串量**偏大或偏小**
 *   零点几 pt —— 差一点点, 栏边上的字就会压到分隔线上。
 *   2026-12-05 实测: 逐字累加与整串 advance 在 1016 个字符里有 5 个不一致
 *   (最大差 0.112 em ≈ 1.2pt)。
 *   → 整串量用 layout(str).advanceWidth(与 react-pdf 自己排版时**完全同一个算法**)。
 *
 * @param metrics 字体度量(拿不到时用经验估算兜底)
 */
function makeMeasure(metrics: FontMetrics | null): MeasureFn {
  // 单字 em 宽度缓存(bold + 字符 → em 宽度)
  const cache = new Map<string, number>();
  const emWidth = (ch: string, bold: boolean): number => {
    const key = `${bold ? 'b' : 'r'}${ch}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let w = 1;
    if (metrics) {
      try {
        const f = bold ? metrics.bold : metrics.regular;
        w = f.layout(ch).advanceWidth / f.unitsPerEm;
      } catch {
        w = 1;
      }
    } else {
      // 兜底估算: 汉字/全角按 1em, ASCII 按 0.5em
      w = ch.codePointAt(0)! > 0x2e80 ? 1 : 0.5;
    }
    cache.set(key, w);
    return w;
  };

  return (text: string, bold: boolean, fontSize: number): number => {
    if (!text) return 0;
    const chars = Array.from(text);
    if (chars.length === 1) return emWidth(chars[0], bold) * fontSize;
    if (metrics) {
      try {
        const f = bold ? metrics.bold : metrics.regular;
        return (f.layout(text).advanceWidth / f.unitsPerEm) * fontSize;
      } catch {
        /* 落到下面的兜底 */
      }
    }
    let em = 0;
    for (const ch of chars) em += emWidth(ch, bold);
    return em * fontSize;
  };
}

// ------------------------------------------------------------
// 2. 版式常量
// ------------------------------------------------------------

/** 勾选框与其后文字之间的间距(pt) —— 与 BOX_RIGHT_GAP 一致 */
const BOX_GAP = BOX_RIGHT_GAP;

const styles = StyleSheet.create({
  page: {
    paddingTop: PAGE_MARGIN_Y,
    paddingBottom: PAGE_MARGIN_Y,
    paddingLeft: PAGE_MARGIN_X,
    paddingRight: PAGE_MARGIN_X,
    // ⚠⚠⚠ **minHeight 必须有**(2026-12-06 实测):
    //   react-pdf v4.6.1 里 `size="A4"` + `wrap={false}` 会把页面高度
    //   **塌缩成内容高度**(实测 MediaBox 只有 147.80, 每页还不一样) ——
    //   成稿就不是 A4 了。
    //   `style.height` 无效; **只有 `style.minHeight` 有效**
    //   (实测 MediaBox 恢复 841.89, 首项 y=761.69)。
    minHeight: PAGE_HEIGHT,
    // ⚠⚠ 字号与行高**必须**与 pdf-layout.ts 里的行高模型同源:
    //   react-pdf 的 lineHeight 是「倍数 × 该元素自己的 fontSize」,
    //   页面这一层算出绝对值 15.6 后被所有后代继承 → 表里 9pt 的字行高也是 15.6。
    //   改这里的数字 → 必须同步改 pdf-layout.ts 的 PAGE_FONT_SIZE / PAGE_LINE_HEIGHT_MULT。
    fontSize: PAGE_FONT_SIZE,
    color: '#000000',
    lineHeight: PAGE_LINE_HEIGHT_MULT,
  },
  // 文书标题: 居中加粗大字(官方 22pt)
  // ⚠ marginBottom **不在这里**: 标题可能折成两行, 段后距要算**一次**,
  //   放在外层容器上(见 styles.titleWrap)。
  title: {
    fontSize: FONT_TITLE,
    fontWeight: 700,
    textAlign: 'center',
    lineHeight: LINE_H_TITLE / FONT_TITLE,
  },
  titleWrap: {
    marginBottom: 2,
  },
  // 案由副标题: 居中(官方 20pt)
  subtitle: {
    fontSize: FONT_SUBTITLE,
    textAlign: 'center',
    lineHeight: LINE_H_SUBTITLE / FONT_SUBTITLE,
  },
  subtitleWrap: {
    marginBottom: 6,
  },
  // 说明段(灰字, 官方 10pt)
  notice: {
    fontSize: FONT_NOTICE,
    color: '#808080',
    lineHeight: LINE_H_NOTICE / FONT_NOTICE,
  },
  noticeWrap: {
    marginBottom: 12,
  },
  // 章节标题: 加粗(官方 14pt) —— 现在**在表内**做通栏行
  heading: {
    fontSize: FONT_SECTION,
    fontWeight: 700,
    lineHeight: LINE_H_SECTION / FONT_SECTION,
    marginTop: 14,
    marginBottom: 6,
  },
  // 普通段落: 首行缩进两字(缩进由渲染时逐行控制, 不写在样式里)
  para: {
    fontSize: PARA_FONT_SIZE,
    lineHeight: PARA_LINE_HEIGHT_MULT,
  },
  paraIndent: {
    textIndent: PARA_INDENT,
  },
  paraWrap: {
    marginBottom: 4,
  },
  // 表格容器: 外框
  // ⚠⚠ **外框就是「有框」的来源** —— 官方范例整篇正文是一张连续的带框表格。
  //   去掉 borderWidth → 成稿里的框线就没了(用户投诉的正是这个)。
  table: {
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
    width: LEFT_CELL_WIDTH,
    paddingTop: CELL_PADDING_Y,
    paddingBottom: CELL_PADDING_Y,
    paddingLeft: CELL_PADDING,
    paddingRight: CELL_PADDING,
    borderRightWidth: 1,
    borderRightColor: '#000000',
  },
  cellRight: {
    width: RIGHT_CELL_WIDTH,
    paddingTop: CELL_PADDING_Y,
    paddingBottom: CELL_PADDING_Y,
    paddingLeft: RIGHT_CELL_PAD_LEFT,
    paddingRight: CELL_PADDING,
  },
  cellFull: {
    width: '100%',
    paddingTop: CELL_PADDING_Y,
    paddingBottom: CELL_PADDING_Y,
    paddingLeft: CELL_PADDING,
    paddingRight: CELL_PADDING,
  },
  // 行内 token 流 —— 一个视觉行
  line: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    // ⚠⚠ **必须 flexShrink: 0**:
    //   react-pdf 跨页拆分时会把单元格「压」到当前页剩下的高度,
    //   Yoga 默认 flexShrink=1 → 行高被压塌 → 里面的文字互相叠在一起
    //   (2026-12-05 实测: 页面底部出现一行糊成一团的字)。
    //   我们自己算好了每行的宽度, 不需要任何收缩。
    flexShrink: 0,
  },
  // 一个 RenderLine 拆成多个视觉行时, 只有最后一行留段后距
  lineLast: {
    marginBottom: LINE_GAP,
  },
  tokenText: {
    fontSize: FONT_BODY,
    flexShrink: 0,
  },
  // 回填进去的真实值: 加粗, 一眼能看出哪里被填了
  tokenValue: {
    fontSize: FONT_BODY,
    fontWeight: 700,
    flexShrink: 0,
  },
  // 章节标题(表内通栏行, 居中加粗)
  sectionText: {
    fontSize: FONT_SECTION,
    fontWeight: 700,
    lineHeight: LINE_H_SECTION / FONT_SECTION,
  },
  // 章节引言(表内通栏行, 居中)
  hintText: {
    fontSize: FONT_BODY,
    lineHeight: LINE_H_HINT / FONT_BODY,
  },
  // 通栏正文(表内通栏行, 左对齐, 不首行缩进)
  proseText: {
    fontSize: FONT_BODY,
    lineHeight: LINE_H_CELL / FONT_BODY,
  },
  // 说明段(表内通栏行, 左对齐)
  noticeCellText: {
    fontSize: FONT_NOTICE,
    lineHeight: LINE_H_NOTICE / FONT_NOTICE,
  },
  // 勾选框 + 选项文字(固定宽度, 保证能自然流式排版)
  boxGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: BOX_GAP,
  },
  // 落款: 右对齐
  sign: {
    marginTop: 4,
  },
  signText: {
    fontSize: FONT_BODY,
    textAlign: 'right',
  },
});

/**
 * 左栏文字的样式(字号按行给: 当事人信息 10.5pt, 诉讼请求等 9pt)。
 *
 * ⚠ 为什么不用 StyleSheet: 左栏字号**逐行不同**, 样式表里写不出来。
 */
function leftTextStyle(bold: boolean, fontSize: number) {
  return { fontSize, fontWeight: bold ? 700 : 400, flexShrink: 0 } as const;
}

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

// ------------------------------------------------------------
// 4. 视觉行渲染
// ------------------------------------------------------------

/**
 * 把一个排好的一行渲染成节点。
 *
 * ⚠ 为什么每个片段是一个**独立的 Text 节点**而不是嵌套 Text:
 *   我们自己算好了断点, 一行里的每个片段都短于版心,
 *   独立的 Text 节点不会被 flex 拉伸/挤压, 位置完全可控。
 *
 * @param variant 'token' = 右栏/正文(10.5pt); 'left' = 左栏(9 / 10.5pt)
 * @param leftFontSize 左栏字号(官方: 当事人信息 10.5, 诉讼请求等 9)
 */
function renderVisualLine(
  line: PdfLine,
  key: string | number,
  last: boolean,
  variant: 'token' | 'left' = 'token',
  leftFontSize?: number,
) {
  return (
    <View key={key} style={last ? [styles.line, styles.lineLast] : styles.line}>
      {line.atoms.map((a: PdfAtom, j: number) =>
        a.kind === 'box' ? (
          <View key={j} style={styles.boxGroup}>
            <CheckBox checked={a.checked} />
          </View>
        ) : (
          <Text
            key={j}
            style={
              variant === 'left'
                ? leftTextStyle(a.bold, leftFontSize ?? FONT_LEFT_CLAIM)
                : a.bold
                  ? styles.tokenValue
                  : styles.tokenText
            }
          >
            {a.text}
          </Text>
        ),
      )}
    </View>
  );
}

/**
 * 一栏排好之后的行。
 *
 * ⚠ 用**扁平**的一串视觉行(而不是「栏位 → 视觉行」两层):
 *   分页时要在任意一行处断开, 扁平结构才好切。
 */
type PackedColumn = {
  rows: { line: PdfLine; margin: number }[];
  height: number;
  /** 这一栏的行高(pt) —— 不同角色不同(章节标题 21 / 引言 31.2 / 正文 15.6) */
  lineHeight: number;
};

/**
 * 把一栏的原子排好, 并算出它的高度(pt)。
 *
 * ⚠⚠ **高度必须是精确值**, 不是估算:
 *   分页是我们自己算的; 算少一点点, react-pdf 就会以为「这一行放不下」→
 *   它自己去把这一行**拆开**, 而 react-pdf 拆行时会把行压到当前页剩下的高度 →
 *   行里的字互相叠在一起(2026-12-05 实测: 页面底部出现一坨糊在一起的字)。
 *   → 行高用**实测标定**的常数(见 pdf-layout.ts 的 LINE_H_CELL)。
 *
 * @param atomsPerLine 每个逻辑行(一个 RenderLine)对应的原子
 * @param maxWidth     该栏文字可用宽度(pt)
 * @param fontSize     字号(左栏 9 / 10.5, 右栏 10.5)—— 只用于宽度计算, 行高是继承来的绝对值
 * @param opts.lineHeight 该栏的行高(pt)
 * @param opts.gap      每个逻辑行后面的段后距(pt)
 */
function packColumn(
  atomsPerLine: PdfAtom[][],
  maxWidth: number,
  fontSize: number,
  measure: MeasureFn,
  opts?: { lineHeight?: number; gap?: number },
): PackedColumn {
  const lineHeight = opts?.lineHeight ?? LINE_H_CELL;
  const gap = opts?.gap ?? LINE_GAP;
  const rows: { line: PdfLine; margin: number }[] = [];
  for (const atoms of atomsPerLine) {
    const packed = packAtoms(atoms, maxWidth, fontSize, measure);
    packed.forEach((line, j) => {
      // 段后距只加在「这一逻辑行的最后一行」后面
      rows.push({ line, margin: j === packed.length - 1 ? gap : 0 });
    });
  }
  const height = rows.reduce((sum, r) => sum + lineHeight + r.margin, 0);
  return { rows, height, lineHeight };
}

/**
 * 把一栏按「还剩多少空间」切成两段(切点在行与行之间, 不切开一行)。
 *
 * ⚠ Word 式的行内分页: 一行放不下时, 前半段留在本页,
 *   后半段作为**续行**排到下一页(左栏标题只出现在前一段)。
 *
 * @param budget 本段最多能占的高度(pt)
 * @returns head = 放得下的前段; tail = 剩下的(没有则 null)
 */
function sliceColumn(
  col: PackedColumn,
  budget: number,
): { head: PackedColumn; tail: PackedColumn | null } {
  let h = 0;
  let i = 0;
  for (; i < col.rows.length; i++) {
    const need = col.lineHeight + col.rows[i].margin;
    if (h + need > budget + 0.001) break;
    h += need;
  }
  if (i >= col.rows.length) return { head: col, tail: null };
  if (i === 0) return { head: { rows: [], height: 0, lineHeight: col.lineHeight }, tail: col };
  return {
    head: { rows: col.rows.slice(0, i), height: h, lineHeight: col.lineHeight },
    tail: { rows: col.rows.slice(i), height: col.height - h, lineHeight: col.lineHeight },
  };
}

/** 把排好的一栏渲染成节点 */
function renderPackedColumn(
  col: PackedColumn,
  keyBase: string,
  variant: 'token' | 'left' = 'token',
  fontSize?: number,
) {
  return col.rows.map((r, i) =>
    renderVisualLine(r.line, `${keyBase}-${i}`, r.margin > 0, variant, fontSize),
  );
}

// ------------------------------------------------------------
// 5. 表格
// ------------------------------------------------------------

// ------------------------------------------------------------
// 5. 表格 + 预分页
// ------------------------------------------------------------

/**
 * 排版追踪(只在 YAOSU_PDF_DEBUG=1 时打印)。
 *
 * ⚠ 用途: 我们的分页是**自己算**的, 必须能对照 PDF 实际分页核对 ——
 *   模型算多了 → 页底留白; 算少了 → react-pdf 自己去拆 → 行被压扁 → 叠字。
 */
function tracePlan(msg: string): void {
  if (process.env.YAOSU_PDF_DEBUG === '1') {
    // eslint-disable-next-line no-console
    console.log(`[yaosu-pdf] ${msg}`);
  }
}

// ------------------------------------------------------------
// 5a. 通栏行(章节标题 / 章节引言 / 正文 / 说明段)
// ------------------------------------------------------------
//
// ⚠⚠⚠ **这是第 32 版最核心的改动**:
//   官方《王越要素式诉状》的**整篇正文就是一张连续的带框表格**,
//   章节标题(当事人信息 / 诉讼请求和依据 / …)、章节引言、正文叙事段
//   全都是这张表里的**通栏合并行** —— 所以它们**也在框里**。
//   第 31 版把它们输出成表格**外面**的独立块 → 成稿里「诉讼请求」那块没有框,
//   用户投诉「网站生成的内容没有框, 立即整改」。
//
//   官方实测的通栏行样式:
//     · 章节标题  14pt 加粗、**居中**、行高 21
//     · 章节引言  10.5pt、**居中**、行高 31.2(双倍行距)
//     · 正文      10.5pt、左对齐、**无首行缩进**、行高 15.6
//     · 说明段    10pt、左对齐、首行不缩进其余缩进 20、行高 18

/** 通栏行里的一个视觉行 */
type FullUnit = {
  line: PdfLine;
  align: 'left' | 'center';
  /** 左缩进(pt) */
  indent: number;
  kind: 'section' | 'hint' | 'prose' | 'notice';
  lineHeight: number;
};

/** 各种通栏内容的文字样式 */
const FULL_TEXT_STYLE = {
  section: styles.sectionText,
  hint: styles.hintText,
  prose: styles.proseText,
  notice: styles.noticeCellText,
} as const;

/**
 * 把一个通栏行排好(拆成若干视觉行)。
 *
 * @param row    这一行(role 决定它是章节标题/引言/正文/说明段)
 * @param measure 测宽函数
 */
function planFullRow(row: RenderRow, measure: MeasureFn): FullUnit[] {
  const units: FullUnit[] = [];
  const lines = row.lines ?? [];

  const pushPara = (
    tokens: RenderToken[],
    kind: FullUnit['kind'],
    align: 'left' | 'center',
    indent: number,
    lineHeight: number,
    fontSize: number,
  ) => {
    const atoms = tokensToAtoms(tokens);
    if (!atoms.length) return;
    const packed = packAtoms(atoms, FULL_CONTENT_WIDTH - indent, fontSize, measure);
    for (const line of packed) units.push({ line, align, indent, kind, lineHeight });
  };

  const role = row.role ?? 'data';
  if (role === 'section') {
    // ⚠ 官方: 章节标题与它的引言在**同一个通栏行**里(官方表格里它们之间没有横线)
    const title = lines[0];
    if (title) pushPara(title.tokens, 'section', 'center', 0, LINE_H_SECTION, FONT_SECTION);
    for (const l of lines.slice(1)) {
      pushPara(l.tokens, 'hint', 'center', 0, LINE_H_HINT, FONT_BODY);
    }
    return units;
  }
  if (role === 'hint') {
    for (const l of lines) pushPara(l.tokens, 'hint', 'center', 0, LINE_H_HINT, FONT_BODY);
    return units;
  }
  if (role === 'prose') {
    // ⚠ 官方正文是**左对齐、没有首行缩进**(实测正文首行 x=90.0)
    for (const l of lines) pushPara(l.tokens, 'prose', 'left', 0, LINE_H_CELL, FONT_BODY);
    return units;
  }
  // 'notice': 首行(「说明：」)不缩进, 其余各行缩进 20pt(官方实测 90.0 → 110.0)
  lines.forEach((l, i) => {
    pushPara(
      l.tokens,
      'notice',
      'left',
      i === 0 ? 0 : NOTICE_INDENT,
      LINE_H_NOTICE,
      FONT_NOTICE,
    );
  });
  return units;
}

/**
 * 渲染一个通栏视觉行。
 *
 * ⚠ 居中怎么实现: react-pdf 里一行由多个 Text 节点组成,
 *   `textAlign: 'center'` 会让**每个节点各自居中**(行就散了)。
 *   → 改成**整行偏移**: 左边距 = (可用宽度 - 这一行的实际宽度) / 2。
 *   这一行的实际宽度 packAtoms 已经算好了 ✓。
 */
function renderFullUnit(unit: FullUnit, key: string | number) {
  const offset =
    unit.align === 'center'
      ? Math.max(0, (FULL_CONTENT_WIDTH - unit.line.width) / 2)
      : unit.indent;
  return (
    <View key={key} style={[styles.line, { marginLeft: offset }]}>
      {unit.line.atoms.map((a: PdfAtom, j: number) =>
        a.kind === 'box' ? (
          <View key={j} style={styles.boxGroup}>
            <CheckBox checked={a.checked} />
          </View>
        ) : (
          <Text key={j} style={FULL_TEXT_STYLE[unit.kind]}>
            {a.text}
          </Text>
        ),
      )}
    </View>
  );
}

/** 一行的排版计划 */
type RowPlan =
  | {
      kind: 'split';
      leftCol: PackedColumn;
      rightCol: PackedColumn;
      height: number;
      /** true = 这是原始行的最后一段(决定要不要画下边框) */
      isLast: boolean;
      leftFontSize: number;
    }
  | {
      kind: 'full';
      units: FullUnit[];
      height: number;
      isLast: boolean;
    };

/**
 * 渲染表格的一行。
 *
 * ⚠ fullWidth = true 的行**横跨整行**(不左右分栏), 用 100% 宽度的 View;
 *   这种行如果左栏还有文字, 不能吞掉 —— 把它作为合并单元格里的第一行输出。
 */
function renderRow(plan: RowPlan, key: string | number, isLast: boolean) {
  // ⚠ react-pdf 的 style 数组里**不能有 null** —— 混进去就报
  //   「Type 'null' is not assignable to type 'Style'」→ 整份渲染失败。
  const rowStyle = isLast ? styles.row : [styles.row, styles.rowBorder];

  if (plan.kind === 'full') {
    return (
      <View key={key} style={rowStyle}>
        <View style={styles.cellFull}>
          {plan.units.map((u, i) => renderFullUnit(u, `${key}-u${i}`))}
        </View>
      </View>
    );
  }

  return (
    <View key={key} style={rowStyle}>
      <View style={styles.cellLeft}>
        {renderPackedColumn(plan.leftCol, `l-${key}`, 'left', plan.leftFontSize)}
      </View>
      <View style={styles.cellRight}>
        {renderPackedColumn(plan.rightCol, `r-${key}`)}
      </View>
    </View>
  );
}

/** 一段表格行(可能是一整行, 也可能是某一行被切开的一部分) */
type RowPiece =
  | {
      kind: 'split';
      row: RenderRow;
      leftCol: PackedColumn;
      rightCol: PackedColumn;
      leftFontSize: number;
    }
  | {
      kind: 'full';
      row: RenderRow;
      units: FullUnit[];
    };

/** 一页里放得下的一段表格 */
type TableChunk = {
  rows: RowPiece[];
  /** 这段表格行(不含表格外框与外边距)占多高 */
  contentHeight: number;
  /** true = 这一段要**另起一页**(前面那段已经把本页占满了) */
  newPage: boolean;
};

/**
 * 一段表格额外占的高度(pt):
 *   表格自身的上下框线(1+1)。
 * ⚠ 每段表格都是独立的 View, 所以**每段**都要算这一份。
 */
const TABLE_CHUNK_OVERHEAD = 2;

/**
 * 本页(当前这一段表格)还能放多少**行内容**高度(pt)。
 *
 * ⚠⚠ **这个式子必须只出现一次**: 守卫的反证⑪ 就是把这里的
 *   `PAGE_CONTENT_HEIGHT` 改成 `PAGE_CONTENT_HEIGHT * 2`(人为算错高度),
 *   然后要求「掉出版心」判据必须报红。
 *   如果这个式子在文件里出现两次, `String.replace` 只改第一处 →
 *   变异没生效 → 反证会变成「判据没反应」的假绿。
 */
function availForRow(used: number, curH: number): number {
  return PAGE_CONTENT_HEIGHT - used - TABLE_CHUNK_OVERHEAD - curH - PAGE_SAFETY_GAP;
}

/**
 * 把表格排好, 并按页切成若干段。
 *
 * ⚠⚠ **分页规则**(全部由我们说了算, react-pdf 一个表格都不用拆):
 *   ① 一行放得下 → 整行排在当前页;
 *   ② 一行放不下但还塞得下一行文字 → **行内断开**: 前半段留在本页,
 *      后半段作为续行排到下一页(Word 就是这么做的, 左右两栏在同一横线上切);
 *   ③ 连一行文字都塞不下 → 封口本页, 整段表格挪到下一页。
 *
 * @param startUsed 本页在表格之前已经用掉多高
 */
function layoutTable(
  rows: RenderRow[],
  measure: MeasureFn,
  startUsed: number,
): TableChunk[] {
  const chunks: TableChunk[] = [];
  let cur: RowPiece[] = [];
  let curH = 0;
  /** 当前页已用高度(表格之前的内容 + 已排好的表格段) */
  let used = startUsed;
  /** true = 下一段表格要另起一页 */
  let pendingNewPage = false;

  /**
   * 一行占多高(不含行分隔线)。
   *
   * ⚠⚠ **左栏比右栏多一条 1pt 的右边框**(那条分栏线),
   *   而边框在 react-pdf 里是 border-box —— 算在单元格里。
   *   少算这 1pt → 每行矮 1pt → 十来行就少十几 pt →
   *   **整页内容撑破 A4**(实测 execution-0 那套: 页面被撑到 854.80pt 高)。
   */
  const rowContent = (p: RowPiece) =>
    p.kind === 'full'
      ? p.units.reduce((sum, u) => sum + u.lineHeight, 0) + CELL_PADDING_Y * 2
      : Math.max(
          p.leftCol.height + CELL_PADDING_Y * 2 + TABLE_BORDER_WIDTH,
          p.rightCol.height + CELL_PADDING_Y * 2,
        );

  /** 封口当前这一段表格 */
  const closeChunk = (toNewPage: boolean) => {
    if (cur.length > 0) {
      // ⚠ 每行都带一条 1pt 的下边框, **最后一行没有**(表格的外框代替它)
      //   → 总高 = 各行内容高 + (行数 - 1) 条分隔线
      chunks.push({
        rows: cur,
        contentHeight: Math.max(0, curH - 1),
        newPage: pendingNewPage,
      });
      pendingNewPage = false;
      cur = [];
      curH = 0;
    }
    if (toNewPage) {
      used = 0;
      // ⚠ 下一段表格另起一页
      pendingNewPage = true;
    }
  };

  rows.forEach((row) => {
    // ⚠⚠ **通栏行**(章节标题 / 章节引言 / 正文 / 说明段):
    //   它们**在表格里**, 横跨左右两栏 —— 官方范例就是这么排的。
    const role = row.role ?? 'data';
    if (role !== 'data' || row.fullWidth) {
      let units = planFullRow(row, measure);
      if (units.length === 0) {
        const empty: RowPiece = { kind: 'full', row, units: [] };
        cur.push(empty);
        curH += rowContent(empty) + 1;
        return;
      }
      for (;;) {
        const avail = availForRow(used, curH);
        const budget = avail - CELL_PADDING_Y * 2;
        if (budget < LINE_H_CELL) {
          closeChunk(true);
          continue;
        }
        let h = 0;
        let i = 0;
        for (; i < units.length; i++) {
          if (h + units[i].lineHeight > budget + 0.001) break;
          h += units[i].lineHeight;
        }
        if (i === 0) {
          // 连一个视觉行都放不下 → 封口, 另起一页
          closeChunk(true);
          continue;
        }
        const piece: RowPiece = { kind: 'full', row, units: units.slice(0, i) };
        cur.push(piece);
        curH += rowContent(piece) + 1;
        units = units.slice(i);
        if (units.length === 0) return;
        closeChunk(true);
      }
    }

    // ⚠ 左列优先用 leftTokens: 行政类范例的诉讼请求项标题是
    //   「1. □确认不履行法定职责行为违法」—— 那个框是表格里的勾选列,
    //   必须画成矢量勾选框, 不能当普通字符印出去。
    const leftAtoms: PdfAtom[] =
      row.leftTokens && row.leftTokens.length > 0
        ? tokensToAtoms(row.leftTokens)
        : row.left
          ? [{ kind: 'text', text: row.left, bold: false }]
          : [];

    const leftFontSize = row.leftFontSize ?? FONT_LEFT_CLAIM;
    const leftCol = packColumn(
      [leftAtoms],
      LEFT_CONTENT_WIDTH - WRAP_SAFETY,
      leftFontSize,
      measure,
    );
    const rightCol = packColumn(
      row.lines.map((ln) => tokensToAtoms(ln.tokens as RenderToken[])),
      RIGHT_CONTENT_WIDTH - WRAP_SAFETY,
      FONT_BODY,
      measure,
    );

    let l = leftCol;
    let r = rightCol;
    for (;;) {
      // ⚠ 空行(左右都没内容): 直接放进去, 不进下面的切分逻辑 ——
      //   否则「切不出内容」会一直循环(2026-12-05 实测卡死在这里)。
      if (l.rows.length === 0 && r.rows.length === 0) {
        const empty: RowPiece = { kind: 'split', row, leftCol: l, rightCol: r, leftFontSize };
        cur.push(empty);
        curH += rowContent(empty) + 1;
        return;
      }
      // 本页(当前这一段表格)还能放多少**行内容**高度
      // ⚠ PAGE_SAFETY_GAP: 宁可少放一点点, 也不许把内容顶到纸外面。
      const avail = availForRow(used, curH);
      // 留给这一行的内容高度(去掉上下内边距)
      const budget = avail - CELL_PADDING_Y * 2;
      if (budget < LINE_H_CELL) {
        // 本页连一行文字都放不下 → 封口, 另起一页
        closeChunk(true);
        continue;
      }
      const lh = sliceColumn(l, budget);
      const rh = sliceColumn(r, budget);
      if (lh.head.rows.length === 0 && rh.head.rows.length === 0) {
        // 这一行的第一行都放不下 → 封口, 另起一页
        closeChunk(true);
        continue;
      }
      const piece: RowPiece = {
        kind: 'split',
        row,
        leftCol: lh.head,
        rightCol: rh.head,
        leftFontSize,
      };
      cur.push(piece);
      // 行与行之间还有一条分隔线(1pt)
      curH += rowContent(piece) + 1;
      l = lh.tail ?? { rows: [], height: 0, lineHeight: LINE_H_CELL };
      r = rh.tail ?? { rows: [], height: 0, lineHeight: LINE_H_CELL };
      if (l.rows.length === 0 && r.rows.length === 0) return; // 这一行排完了
      // 还有剩余 → 必须换页(否则会超页)
      closeChunk(true);
    }
  });

  closeChunk(false);
  return chunks;
}

/**
 * 把排好的一段表格渲染成节点。
 *
 * @param keyBase key 前缀(每段表格都要唯一)
 */
function renderTableChunk(chunk: TableChunk, keyBase: string) {
  return (
    <View key={keyBase} style={styles.table}>
      {chunk.rows.map((p, i) => {
        const isLast = i === chunk.rows.length - 1;
        const plan: RowPlan =
          p.kind === 'full'
            ? {
                kind: 'full',
                units: p.units,
                height: p.units.reduce((sum, u) => sum + u.lineHeight, 0),
                isLast,
              }
            : {
                kind: 'split',
                leftCol: p.leftCol,
                rightCol: p.rightCol,
                height: Math.max(p.leftCol.height, p.rightCol.height),
                isLast,
                leftFontSize: p.leftFontSize,
              };
        return renderRow(plan, `${keyBase}-r${i}`, isLast);
      })}
    </View>
  );
}

// ------------------------------------------------------------
// 6. 渲染块
// ------------------------------------------------------------

/**
 * 把一段文字断成若干行(只断行, 不改一个字)。
 *
 * ⚠ 首行缩进: react-pdf 的 `textIndent` 会对**每一段**生效,
 *   而我们是自己断行、每行一个 Text 节点 —— 所以缩进只加在**第一行**上,
 *   否则整段都会缩进(版式就废了)。
 */
function wrapLines(
  text: string,
  fontSize: number,
  width: number,
  measure: MeasureFn,
  opts?: { indent?: number; bold?: boolean },
): string[] {
  const indent = opts?.indent ?? 0;
  return wrapSpan(text, width - WRAP_SAFETY, fontSize, !!opts?.bold, measure, {
    firstLimit: width - WRAP_SAFETY - indent,
  });
}

/**
 * 渲染一个块, 并返回它占多高。
 *
 * ⚠⚠ **分页全部由我们自己做**(见 layoutDocument):
 *   react-pdf 自己的分页有两个坑:
 *   ① 拆表格 → 把行压扁 → 字叠在一起;
 *   ② `break` 属性只在「子节点没被判定为超出页面」时才生效,
 *      超出时它会把 break 原样带到下一页 → 下一页又 break 一次 → **多出一个空白页**
 *      (2026-12-05 实测: 事实与理由标题后面多了一整页空白)。
 *   → 所以: **一页一个 `<Page>`, 页与页的切分由我们算, react-pdf 一个字都不用拆。**
 *
 * @returns { node: 节点; height: 这一块占多高(pt) }
 */
function renderBlock(
  block: RenderBlock,
  key: number,
  measure: MeasureFn,
): { node: React.ReactNode; height: number } {
  switch (block.kind) {
    case 'title': {
      // ⚠ 行高是**继承来的绝对值**(页面 10.5 × 1.4857 = 15.6), 不是 22 × 1.4857
      // ⚠⚠ **标题必须能折行**: 执行类文书标题有 20 多字(「申请不予执行仲裁裁决、
      //   调解书或公证债权文书用」), 一行排不下就会**出版心**(实测越界 21 字)。
      const lines = wrapLines(block.text, FONT_TITLE, PAGE_CONTENT_WIDTH, measure);
      return {
        node: (
          <View key={key} style={styles.titleWrap}>
            {lines.map((t, i) => (
              <Text key={i} style={styles.title}>
                {t}
              </Text>
            ))}
          </View>
        ),
        height: lines.length * LINE_H_TITLE + 2,
      };
    }
    case 'subtitle': {
      const lines = wrapLines(block.text, FONT_SUBTITLE, PAGE_CONTENT_WIDTH, measure);
      return {
        node: (
          <View key={key} style={styles.subtitleWrap}>
            {lines.map((t, i) => (
              <Text key={i} style={styles.subtitle}>
                {t}
              </Text>
            ))}
          </View>
        ),
        height: lines.length * LINE_H_SUBTITLE + 6,
      };
    }
    case 'notice': {
      const count = block.lines.reduce(
        (sum, l) => sum + wrapLines(l, FONT_NOTICE, FULL_CONTENT_WIDTH, measure).length,
        0,
      );
      return {
        node: (
          <View key={key} style={styles.noticeWrap}>
            {block.lines.map((line, i) =>
              wrapLines(line, FONT_NOTICE, FULL_CONTENT_WIDTH, measure).map((t, j) => (
                <Text key={`${i}-${j}`} style={styles.notice}>
                  {t}
                </Text>
              )),
            )}
          </View>
        ),
        height: count * LINE_H_NOTICE + 12,
      };
    }
    case 'heading': {
      return {
        node: (
          <Text key={key} style={styles.heading}>
            {block.text}
          </Text>
        ),
        height: LINE_H_SECTION + 14 + 6,
      };
    }
    case 'para': {
      const lines = wrapLines(block.text, PARA_FONT_SIZE, FULL_CONTENT_WIDTH, measure, {
        indent: PARA_INDENT,
      });
      return {
        node: (
          <View key={key} style={styles.paraWrap}>
            {lines.map((t, i) => (
              <Text key={i} style={i === 0 ? [styles.para, styles.paraIndent] : styles.para}>
                {t}
              </Text>
            ))}
          </View>
        ),
        height: lines.length * LINE_H_PARA + 4,
      };
    }
    case 'sign': {
      // ⚠ 落款: 每个逻辑行自带 marginTop 4, 行内再按继承来的行高排
      const lineCounts = block.lines.map(
        (l) => wrapLines(l, FONT_BODY, FULL_CONTENT_WIDTH, measure).length,
      );
      return {
        node: (
          <View key={key}>
            {block.lines.map((line, i) => (
              <View key={i} style={styles.sign}>
                {wrapLines(line, FONT_BODY, FULL_CONTENT_WIDTH, measure).map((t, j) => (
                  <Text key={j} style={styles.signText}>
                    {t}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        ),
        height: lineCounts.reduce((sum, n) => sum + 4 + n * LINE_H_CELL, 0),
      };
    }
    default:
      return { node: null, height: 0 };
  }
}

// ------------------------------------------------------------
// 7. 文档
// ------------------------------------------------------------

/** 一页的排版结果 */
type PagePlan = {
  nodes: React.ReactNode[];
  /** 这一页已经用掉多高 */
  used: number;
};

/**
 * 把整个文书排成若干页。
 *
 * ⚠⚠ **一页一个 `<Page>`** —— react-pdf 完全不参与分页:
 *   ① 表格按页切成一段一段, 每段都是独立的表格 View(react-pdf 一拆表格就会把行压扁);
 *   ② 块(标题/说明/正文/落款)放不下就整块挪到下一页;
 *   ③ 一行放不下时按 Word 的做法**左右两栏一起切**, 续行排到下一页。
 */
function layoutDocument(doc: FilledStandardDoc, measure: MeasureFn): PagePlan[] {
  const pages: PagePlan[] = [{ nodes: [], used: 0 }];
  const cur = () => pages[pages.length - 1];
  const newPage = () => {
    pages.push({ nodes: [], used: 0 });
  };

  doc.blocks.forEach((block, i) => {
    if (block.kind === 'table') {
      const chunks = layoutTable(block.rows, measure, cur().used);
      chunks.forEach((chunk, ci) => {
        // ⚠ 这一段要另起一页(上一段把本页占满了) → 先开一页
        if (chunk.newPage) newPage();
        cur().nodes.push(renderTableChunk(chunk, `tbl-${i}-${ci}`));
        cur().used += chunk.contentHeight + TABLE_CHUNK_OVERHEAD;
        tracePlan(
          `p${pages.length} 表格段${ci + 1}/${chunks.length} 行数=${chunk.rows.length} ` +
            `内容高=${chunk.contentHeight.toFixed(1)} 本页已用=${cur().used.toFixed(1)}`,
        );
      });
      return;
    }
    const { node, height } = renderBlock(block, i, measure);
    if (!node) return;
    // ⚠ 放不下就整块挪到下一页(本页宁可留白, 也不许 react-pdf 来拆我们)
    if (cur().used > 0 && cur().used + height > PAGE_CONTENT_HEIGHT - PAGE_SAFETY_GAP) {
      newPage();
    }
    cur().nodes.push(node);
    cur().used += height;
    tracePlan(`p${pages.length} ${block.kind} 高=${height.toFixed(1)} 本页已用=${cur().used.toFixed(1)}`);
  });

  return pages;
}

function YaosuStandardPdf({
  doc,
  fontFamily,
  measure,
}: {
  doc: FilledStandardDoc;
  fontFamily: string;
  measure: MeasureFn;
}) {
  const pages = layoutDocument(doc, measure);
  return (
    <Document title={doc.slug}>
      {pages.map((p, i) => (
        <Page
          key={i}
          size="A4"
          // ⚠⚠ wrap={false}: 我们已经分好页了, 不许 react-pdf 再插一页/拆一页。
          //   (react-pdf 自动分页会把表格行压扁 → 叠字; 还会多出空白页。)
          wrap={false}
          style={[styles.page, { fontFamily }]}
        >
          {p.nodes}
        </Page>
      ))}
    </Document>
  );
}

// ------------------------------------------------------------
// 8. 对外 API
// ------------------------------------------------------------

/**
 * 把回填好的要素式诉状渲染成 PDF。
 *
 * @param doc 上游回填结果(有序 RenderBlock[] + 被丢弃的内容清单)
 * @returns PDF 二进制
 */
export async function renderStandardPdf(doc: FilledStandardDoc): Promise<Buffer> {
  const family = resolveYaosuPdfFontFamily();
  const metrics = await ensureFontMetrics(family);
  const measure = makeMeasure(metrics);
  return renderToBuffer(<YaosuStandardPdf doc={doc} fontFamily={family} measure={measure} />);
}
