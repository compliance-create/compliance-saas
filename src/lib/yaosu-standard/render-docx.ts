// =====================================================
// 要素式诉状 · Word(docx) 渲染器 (2026-12-05)
// =====================================================
//
// 这个文件干什么:
//   把 types.ts 里**已经回填好的** RenderBlock[] 渲染成一份 Word 文档,
//   版式对齐《王越要素式诉状.pdf》(最高法要素式诉状标准范例 · 填写实例)。
//
// 为什么要有这一层(而不是让 LLM 直接写 docx):
//   要素式诉状的形式是**死的**: 标题居中、说明小字、当事人信息左窄右宽两列表格、
//   诉讼请求左列是编号项标题右列是填写内容、结尾右对齐落款。
//   这些约束必须由代码保证 —— LLM 每次排版都不一样, 且容易漏栏目。
//   → 本文件只负责「按给定结构排版」, **不造栏目、不补文案、不改字**。
//
// 三条硬纪律:
//   ① **不许丢内容**: RenderBlock 里出现的每一个 text / value / option 文字
//      都必须出现在输出的 docx 里。丢掉一个 = 用户交材料时被退。
//      所以这里不做任何"清洗/截断", 只做排版。
//   ② **不许自己造栏目**: 上游给什么就渲染什么, 一个字都不多。
//   ③ **纯函数**: 不 import prisma / next / fs, 输入 blocks → 输出 Buffer。
//      (只有 docx 库和 types.ts 的**类型**, 没有任何运行时副作用。)
//
// ⚠ 关于字体:
//   「方正小标宋简体」不是 Windows 自带字体, 绝大多数机器上没有,
//   Word 会静默替换成难看的默认字体。所以标题直接用「黑体」+ 加粗,
//   这也是公文/法律文书里最通用、最不会跑版的做法。
//   正文用「仿宋_GB2312」(缺失时 Word 退到「仿宋」), 与公文习惯一致。
//
// ⚠ 关于勾选框:
//   用文字字符 ☑(U+2611) / □(U+25A1) 而不是 Word 表单域。
//   理由: 表单域在 WPS / 腾讯文档 / 打印件里表现不稳定, 而且用户还要能
//   直接改字。文字字符任何地方都看得见、也拷得走。
// =====================================================

import {
  Document as DocxDocument,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  TableLayoutType,
  WidthType,
  AlignmentType,
  BorderStyle,
  VerticalAlign,
} from 'docx';
import type {
  FilledStandardDoc,
  RenderBlock,
  RenderLine,
  RenderRow,
  RenderToken,
} from './types';
import { FONT_LEFT_CLAIM, FONT_LEFT_PARTY } from './pdf-layout';

// ------------------------------------------------------------
// 1. 版式常量 (单位: twip, 1cm = 567 twip; 字号单位是「半磅」)
// ------------------------------------------------------------

/** 正文中文: 仿宋_GB2312 */
const FONT_BODY = '仿宋_GB2312';
/** 标题 / 章节标题: 黑体 (方正小标宋简体不通用, 见文件头说明) */
const FONT_HEADING = '黑体';
/** 说明段: 宋体 */
const FONT_NOTICE = '宋体';

/** 正文 10.5pt(官方实测) */
const SIZE_BODY = 21;
/** 大标题 22pt(官方实测) */
const SIZE_TITLE = 44;
/** 案由副标题 20pt(官方实测) */
const SIZE_SUBTITLE = 40;
/** 章节标题 14pt(官方实测) */
const SIZE_HEADING = 28;
/** 说明段 10pt(官方实测) */
const SIZE_NOTICE = 20;
/** 左栏: 当事人信息区 10.5pt(官方实测) */
const SIZE_LEFT_PARTY = 21;
/** 左栏: 诉讼请求等章节 9pt(官方实测, 标题更长才排得进) */
const SIZE_LEFT_CLAIM = 18;

/**
 * 页边距: 上下 2.54cm(72pt), 左右 84.7pt。
 * ⚠⚠ 左右边距**不是** Word 默认的 3.17cm —— 官方填写实例的表格外框
 *   实测是 x = 84.3 .. 510.2(PNG 像素实测), 比默认版心宽。
 *   → 我们把左右页边距设成 84.7pt(= 1694 twip), 让这张表铺满版心,
 *     文字落在官方那套 x 坐标上(左栏文字 90.0 / 右栏文字 218.3)。
 */
const MARGIN_TOP = 1440;
const MARGIN_BOTTOM = 1440;
const MARGIN_LEFT = 1694;
const MARGIN_RIGHT = 1694;

/**
 * 版心宽度 (twip): A4 宽 11906 - 左右页边距。
 * ⚠ 表格宽度按**绝对 twip** 给(而不是百分比), 这样 Word 不会
 *   因为自动调整把左列撑宽 —— 左列/右列的宽度必须锁死。
 */
const CONTENT_WIDTH = 11906 - MARGIN_LEFT - MARGIN_RIGHT; // 8518
/** 左栏宽度: 分隔线在 x = 213.0pt, 减去表格左缘 85.7pt → 127.3pt */
const COL_LEFT_WIDTH = 2546;
const COL_RIGHT_WIDTH = CONTENT_WIDTH - COL_LEFT_WIDTH; // 5972

/** 表格全边框(single, 黑色) */
const CELL_BORDER = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
const CELL_BORDERS = {
  top: CELL_BORDER,
  bottom: CELL_BORDER,
  left: CELL_BORDER,
  right: CELL_BORDER,
};

/**
 * 行距(单位: 二十分之一磅, lineRule = exact)。
 * ⚠ 官方实测的行距: 正文 15.6pt / 章节标题 21pt / 引言 31.2pt / 说明段 18pt。
 *   这里用 exact 而不是 auto, 保证 Word 里排出来的行距与 PDF 一致。
 */
const SPACING_BODY = { line: 312, lineRule: 'exact' as const };
const SPACING_SECTION = { line: 420, lineRule: 'exact' as const };
const SPACING_HINT = { line: 624, lineRule: 'exact' as const };
const SPACING_NOTICE = { line: 360, lineRule: 'exact' as const };

/** 说明段首行之后的缩进(twip) —— 官方实测 20pt */
const NOTICE_INDENT_TWIP = 400;

// ------------------------------------------------------------
// 2. 段落工具
// ------------------------------------------------------------

/**
 * 把一个渲染 token 变成 run。
 * ⚠ 三种 token 的视觉区分:
 *   text —— 原样文字(范例原文), 常规字重;
 *   value —— 回填的真实值, **加粗**, 让用户一眼看出哪些是他填的;
 *   box —— 勾选框, 输出「☑ 男」/「□ 女」这种文字。
 */
function tokenToRun(
  token: RenderToken,
  font: string = FONT_BODY,
  size: number = SIZE_BODY,
): TextRun {
  if (token.kind === 'text') {
    return new TextRun({ text: token.text, font, size });
  }
  if (token.kind === 'value') {
    // 回填值加粗: 与范例原文区分开, 也让「空着的栏目」一眼可见
    return new TextRun({ text: token.text, font, size, bold: true });
  }
  // box: 只输出勾选框本身。
  // ⚠⚠ **不要在这里再打一遍选项文字** —— 回填层已经把选项文字拆出来
  //   放在框**后面**了(范例原文是「男□」, 官方填写实例是「☑ 男」)。
  //   两边都打 → 「性别：☑ 男 男」, 选项文字出现两次。
  const mark = token.checked ? '☑' : '□';
  return new TextRun({ text: mark, font, size });
}

/**
 * 一行 token → 一个段落。
 *
 * ⚠⚠ **不再单独输出「标签：」** —— 标签已经在 token 里了
 *   (骨架逐字保留了范例原文的「姓名：」「出生日期：」)。
 *   这里再补一次就会变成「姓名：姓名：王越」——
 *   早期版本就踩过这个坑, 现在 RenderLine 里根本没有 label 字段了。
 */
function lineToParagraph(
  line: RenderLine,
  font: string = FONT_BODY,
  size: number = SIZE_BODY,
): Paragraph {
  const children: TextRun[] = [];
  for (const token of line.tokens) {
    children.push(tokenToRun(token, font, size));
  }
  return new Paragraph({
    children,
    spacing: { ...SPACING_BODY, after: 0 },
  });
}

/** 段落(表格里用的普通文本段落) */
function textParagraph(text: string, opts?: { bold?: boolean }): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, font: FONT_BODY, size: SIZE_BODY, bold: opts?.bold })],
    spacing: { ...SPACING_BODY, after: 0 },
  });
}

// ------------------------------------------------------------
// 3. 表格
// ------------------------------------------------------------

/**
 * 左列(项目名)→ 一个段落。
 *
 * ⚠ 优先用 `leftTokens`: 行政类范例的诉讼请求项标题是
 *   「1. □确认不履行法定职责行为违法」—— 那个「□」是表格里的勾选列,
 *   必须画成勾选框, 不能当普通字符印出去。
 *
 * ⚠ 字号按行给(官方实测): 当事人信息区左栏 10.5pt, 诉讼请求等章节左栏 9pt。
 */
function leftToParagraph(row: RenderRow): Paragraph {
  const size = Math.round((row.leftFontSize ?? FONT_LEFT_CLAIM) * 2);
  if (row.leftTokens && row.leftTokens.length > 0) {
    return new Paragraph({
      children: row.leftTokens.map((t) => tokenToRun(t, FONT_BODY, size)),
      spacing: { ...SPACING_BODY, after: 0 },
    });
  }
  return new Paragraph({
    children: [new TextRun({ text: row.left, font: FONT_BODY, size })],
    spacing: { ...SPACING_BODY, after: 0 },
  });
}

/**
 * 通栏行(章节标题 / 章节引言 / 正文 / 说明段)→ 一个**合并**单元格。
 *
 * ⚠⚠⚠ **这是第 32 版最核心的改动**:
 *   官方《王越要素式诉状》的**整篇正文就是一张连续的带框表格**,
 *   章节标题(当事人信息 / 诉讼请求和依据 / …)、章节引言、正文叙事段
 *   全都是这张表里的**通栏合并行** —— 所以它们**也在框里**。
 *   第 31 版把它们输出成表格**外面**的独立块 → 成稿里「诉讼请求」那块没有框,
 *   用户投诉「立即整改」。
 *
 *   → 这里必须 columnSpan: 2(横跨左右两栏), 否则 Word 里这些内容会掉到框外。
 *
 * ⚠ 官方实测的通栏样式:
 *   章节标题 14pt 黑体加粗居中 / 引言 10.5pt 居中 / 正文 10.5pt 左对齐不缩进
 *   / 说明段 10pt 左对齐(首行不缩进, 其余缩进 20pt)
 */
function fullRowToTableRow(row: RenderRow): TableRow {
  const role = row.role ?? 'data';
  const children: Paragraph[] = [];
  const lines = row.lines ?? [];

  const para = (
    line: RenderLine,
    opts: {
      font?: string;
      size?: number;
      bold?: boolean;
      align?: (typeof AlignmentType)[keyof typeof AlignmentType];
      spacing?: { line: number; lineRule: 'exact' };
      indentLeft?: number;
    },
  ) => {
    const font = opts.font ?? FONT_BODY;
    const size = opts.size ?? SIZE_BODY;
    const runs = line.tokens.map((t) =>
      t.kind === 'value'
        ? new TextRun({ text: t.text, font, size, bold: true })
        : t.kind === 'box'
          ? new TextRun({ text: t.checked ? '☑' : '□', font, size })
          : new TextRun({ text: t.text, font, size, bold: opts.bold }),
    );
    children.push(
      new Paragraph({
        children: runs,
        alignment: opts.align,
        spacing: { ...(opts.spacing ?? SPACING_BODY), after: 0 },
        indent: opts.indentLeft ? { left: opts.indentLeft } : undefined,
      }),
    );
  };

  if (role === 'section') {
    // ⚠ 章节标题与它的引言在**同一个合并行**里(官方表格里它们之间没有横线)
    const title = lines[0];
    if (title) {
      para(title, {
        font: FONT_HEADING,
        size: SIZE_HEADING,
        bold: true,
        align: AlignmentType.CENTER,
        spacing: SPACING_SECTION,
      });
    }
    for (const l of lines.slice(1)) {
      para(l, { align: AlignmentType.CENTER, spacing: SPACING_HINT });
    }
  } else if (role === 'hint') {
    for (const l of lines) {
      para(l, { align: AlignmentType.CENTER, spacing: SPACING_HINT });
    }
  } else if (role === 'prose') {
    for (const l of lines) {
      para(l, { spacing: SPACING_BODY });
    }
  } else {
    // 'notice': 首行(「说明：」)不缩进, 其余各行缩进 20pt(官方实测 90.0 → 110.0)
    lines.forEach((l, i) => {
      para(l, {
        font: FONT_NOTICE,
        size: SIZE_NOTICE,
        spacing: SPACING_NOTICE,
        indentLeft: i === 0 ? undefined : NOTICE_INDENT_TWIP,
      });
    });
  }

  // cell 至少要有一个段落, 否则 Word 认为这是坏表格
  if (children.length === 0) children.push(new Paragraph({ children: [] }));
  return new TableRow({
    children: [
      new TableCell({
        columnSpan: 2,
        width: { size: CONTENT_WIDTH, type: WidthType.DXA },
        borders: CELL_BORDERS,
        children,
      }),
    ],
  });
}

/**
 * 一行 → 一个表格行。
 *
 * ⚠ 两种形态:
 *   · 普通行: 左列放 left(栏目名/编号项标题), 右列放 lines(每行一个段落);
 *   · 通栏行(role = section/hint/prose/notice): 整行合并(columnSpan=2)。
 *     合并单元格在 Word 里必须只放**一个** cell, 宽度给满版心。
 */
function rowToTableRow(row: RenderRow): TableRow {
  const role = row.role ?? 'data';
  if (role !== 'data' || row.fullWidth) {
    return fullRowToTableRow(row);
  }

  const rightChildren: Paragraph[] = row.lines.map((l) => lineToParagraph(l));
  if (rightChildren.length === 0) rightChildren.push(new Paragraph({ children: [] }));

  return new TableRow({
    children: [
      new TableCell({
        width: { size: COL_LEFT_WIDTH, type: WidthType.DXA },
        borders: CELL_BORDERS,
        // ⚠ 左栏**顶对齐**(官方填写实例: 「原告（自然人）」与右栏第一行同一基线)。
        //   居中的话, 左栏标题会飘到行中间, 与右栏正文错位(2026-12-06 实测)。
        verticalAlign: VerticalAlign.TOP,
        children: [leftToParagraph(row)],
      }),
      new TableCell({
        width: { size: COL_RIGHT_WIDTH, type: WidthType.DXA },
        borders: CELL_BORDERS,
        verticalAlign: VerticalAlign.TOP,
        children: rightChildren,
      }),
    ],
  });
}

/** 一个 table block → 一个 docx 表格 */
function rowsToTable(rows: RenderRow[]): Table {
  return new Table({
    width: { size: CONTENT_WIDTH, type: WidthType.DXA },
    columnWidths: [COL_LEFT_WIDTH, COL_RIGHT_WIDTH],
    // ⚠⚠ **必须固定布局**: 不写这一行, Word 默认 autofit ——
    //   它会按内容重新分配列宽, 左栏被撑宽 → 左栏文字压到右栏上。
    layout: TableLayoutType.FIXED,
    // ⚠⚠ **必须显式给单元格内边距**: docx 库默认给 0, 文字会贴着框线
    //   (实测左栏文字起 x=85.5, 官方是 90.0; 右栏 212.8, 官方 218.3)。
    //   106 twip = 5.3pt → 左栏 90.3 / 右栏 217.6, 与官方一致。
    margins: { top: 0, bottom: 0, left: 106, right: 106 },
    rows: rows.map(rowToTableRow),
  });
}

// ------------------------------------------------------------
// 4. block → docx 子元素
// ------------------------------------------------------------

/**
 * 渲染块 → docx 段落/表格。
 *
 * ⚠ 表格后面补一个空段落: Word 里表格紧跟表格或紧跟正文结尾时容易粘连,
 *   加一个空段把行距撑开, 版面才跟基准 PDF 一致。
 */
function blockToChildren(block: RenderBlock): (Paragraph | Table)[] {
  switch (block.kind) {
    case 'title':
      // 文书标题: 居中 + 黑体加粗 22pt(官方实测)
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { line: 600, lineRule: 'exact', after: 40 },
          children: [
            new TextRun({ text: block.text, font: FONT_HEADING, size: SIZE_TITLE, bold: true }),
          ],
        }),
      ];

    case 'subtitle':
      // 案由副标题: 居中 20pt(官方实测)
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { line: 540, lineRule: 'exact', after: 120 },
          children: [
            new TextRun({ text: block.text, font: FONT_BODY, size: SIZE_SUBTITLE }),
          ],
        }),
      ];

    case 'notice':
      // 说明段: 宋体 10.5pt 灰色 —— 是"提示", 不是正文
      return block.lines.map(
        (line) =>
          new Paragraph({
            spacing: { ...SPACING_BODY, after: 0 },
            children: [
              new TextRun({ text: line, font: FONT_NOTICE, size: SIZE_NOTICE, color: '808080' }),
            ],
          }),
      );

    case 'heading':
      // 章节标题: 黑体加粗 14pt, 左对齐
      return [
        new Paragraph({
          spacing: { ...SPACING_BODY, before: 240, after: 120 },
          children: [
            new TextRun({ text: block.text, font: FONT_HEADING, size: SIZE_HEADING, bold: true }),
          ],
        }),
      ];

    case 'para':
      // 普通段落: 首行缩进 2 字符(12pt 中文 = 240 twip/字 → 480)
      return [
        new Paragraph({
          indent: { firstLine: 480 },
          spacing: { ...SPACING_BODY, after: 0 },
          children: [new TextRun({ text: block.text, font: FONT_BODY, size: SIZE_BODY })],
        }),
      ];

    case 'table':
      return [
        rowsToTable(block.rows),
        // 表格后的间隔段(不写字, 只撑版面)
        new Paragraph({ children: [], spacing: { ...SPACING_BODY, after: 0 } }),
      ];

    case 'sign':
      // 落款: 右对齐
      return block.lines.map(
        (line) =>
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { ...SPACING_BODY, after: 0 },
            children: [new TextRun({ text: line, font: FONT_BODY, size: SIZE_BODY })],
          }),
      );

    default:
      // ⚠ 契约里没有的 kind: 静默跳过(而不是抛错), 保证老数据也能导出
      return [];
  }
}

// ------------------------------------------------------------
// 5. 导出
// ------------------------------------------------------------

/**
 * 把回填好的要素式诉状渲染成 Word 文档。
 *
 * @param doc 回填后的文档(blocks 有序)
 * @returns docx 二进制内容
 */
export async function renderStandardDocx(doc: FilledStandardDoc): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];
  for (const block of doc.blocks) {
    children.push(...blockToChildren(block));
  }

  const document = new DocxDocument({
    creator: '众泉咨询法商宝典',
    title: doc.slug,
    description: '最高人民法院要素式诉状标准范例 · 填写件',
    styles: {
      default: {
        // 默认字体/字号: 正文 仿宋_GB2312 12pt
        // ⚠ 必须在 default 里设 —— 表格里的空段落、Word 自动补的段落
        //   都会落到这个默认值上, 否则会出现一段黑体或一段 Times New Roman。
        document: {
          run: { font: FONT_BODY, size: SIZE_BODY },
          paragraph: { spacing: SPACING_BODY },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: {
              top: MARGIN_TOP,
              bottom: MARGIN_BOTTOM,
              left: MARGIN_LEFT,
              right: MARGIN_RIGHT,
            },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(document);
}
