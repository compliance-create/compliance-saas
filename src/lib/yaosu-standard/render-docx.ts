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

// ------------------------------------------------------------
// 1. 版式常量 (单位: twip, 1cm = 567 twip; 字号单位是「半磅」)
// ------------------------------------------------------------

/** 正文中文: 仿宋_GB2312 */
const FONT_BODY = '仿宋_GB2312';
/** 标题 / 章节标题: 黑体 (方正小标宋简体不通用, 见文件头说明) */
const FONT_HEADING = '黑体';
/** 说明段: 宋体 */
const FONT_NOTICE = '宋体';

/** 正文 12pt */
const SIZE_BODY = 24;
/** 大标题 22pt */
const SIZE_TITLE = 44;
/** 案由副标题 14pt */
const SIZE_SUBTITLE = 28;
/** 章节标题 14pt */
const SIZE_HEADING = 28;
/** 说明段 10.5pt */
const SIZE_NOTICE = 21;

/** 页边距: 上下 2.54cm, 左右 3.17cm (Word 公文默认量级) */
const MARGIN_TOP = 1440;
const MARGIN_BOTTOM = 1440;
const MARGIN_LEFT = 1797;
const MARGIN_RIGHT = 1797;

/**
 * 版心宽度 (twip): A4 宽 11906 - 左右页边距。
 * ⚠ 表格宽度按**绝对 twip** 给(而不是百分比), 这样 Word 不会
 *   因为自动调整把左列撑宽 —— 左列 30% / 右列 70% 必须锁死。
 */
const CONTENT_WIDTH = 11906 - MARGIN_LEFT - MARGIN_RIGHT; // 8312
const COL_LEFT_WIDTH = Math.round(CONTENT_WIDTH * 0.3); // 2494
const COL_RIGHT_WIDTH = CONTENT_WIDTH - COL_LEFT_WIDTH; // 5818

/** 表格全边框(single, 黑色) */
const CELL_BORDER = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
const CELL_BORDERS = {
  top: CELL_BORDER,
  bottom: CELL_BORDER,
  left: CELL_BORDER,
  right: CELL_BORDER,
};

/** 行距 1.5 倍(docx 里 line=240 是单倍) */
const LINE_SPACING = { line: 360, lineRule: 'auto' as const };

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
function tokenToRun(token: RenderToken): TextRun {
  if (token.kind === 'text') {
    return new TextRun({ text: token.text, font: FONT_BODY, size: SIZE_BODY });
  }
  if (token.kind === 'value') {
    // 回填值加粗: 与范例原文区分开, 也让「空着的栏目」一眼可见
    return new TextRun({ text: token.text, font: FONT_BODY, size: SIZE_BODY, bold: true });
  }
  // box: 只输出勾选框本身。
  // ⚠⚠ **不要在这里再打一遍选项文字** —— 回填层已经把选项文字拆出来
  //   放在框**后面**了(范例原文是「男□」, 官方填写实例是「☑ 男」)。
  //   两边都打 → 「性别：☑ 男 男」, 选项文字出现两次。
  const mark = token.checked ? '☑' : '□';
  return new TextRun({ text: mark, font: FONT_BODY, size: SIZE_BODY });
}

/**
 * 一行 token → 一个段落。
 *
 * ⚠⚠ **不再单独输出「标签：」** —— 标签已经在 token 里了
 *   (骨架逐字保留了范例原文的「姓名：」「出生日期：」)。
 *   这里再补一次就会变成「姓名：姓名：王越」——
 *   早期版本就踩过这个坑, 现在 RenderLine 里根本没有 label 字段了。
 */
function lineToParagraph(line: RenderLine): Paragraph {
  const children: TextRun[] = [];
  for (const token of line.tokens) {
    children.push(tokenToRun(token));
  }
  return new Paragraph({
    children,
    spacing: { ...LINE_SPACING, after: 0 },
  });
}

/** 段落(表格里用的普通文本段落) */
function textParagraph(text: string, opts?: { bold?: boolean }): Paragraph {
  return new Paragraph({
    children: [new TextRun({ text, font: FONT_BODY, size: SIZE_BODY, bold: opts?.bold })],
    spacing: { ...LINE_SPACING, after: 0 },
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
 */
function leftToParagraph(row: RenderRow): Paragraph {
  if (row.leftTokens && row.leftTokens.length > 0) {
    return new Paragraph({
      children: row.leftTokens.map(tokenToRun),
      spacing: { ...LINE_SPACING, after: 0 },
    });
  }
  return textParagraph(row.left);
}

/**
 * 一行 → 一个表格行。
 *
 * ⚠ 两种形态:
 *   · 普通行: 左列放 left(栏目名/编号项标题), 右列放 lines(每行一个段落);
 *   · fullWidth 行: 整行合并(columnSpan=2), 内容 = left(若有) + lines。
 *     合并单元格在 Word 里必须只放**一个** cell, 宽度给满版心。
 */
function rowToTableRow(row: RenderRow): TableRow {
  if (row.fullWidth) {
    const children: Paragraph[] = [];
    // left 非空才输出 —— 空的 left 不占一行, 免得凭空多出一个空行
    if (row.left && row.left.trim() !== '') {
      children.push(leftToParagraph(row));
    }
    for (const line of row.lines) {
      children.push(lineToParagraph(line));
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

  const rightChildren: Paragraph[] = row.lines.map(lineToParagraph);
  if (rightChildren.length === 0) rightChildren.push(new Paragraph({ children: [] }));

  return new TableRow({
    children: [
      new TableCell({
        width: { size: COL_LEFT_WIDTH, type: WidthType.DXA },
        borders: CELL_BORDERS,
        verticalAlign: VerticalAlign.CENTER,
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
      // 文书标题: 居中 + 黑体加粗 22pt
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { ...LINE_SPACING, after: 120 },
          children: [
            new TextRun({ text: block.text, font: FONT_HEADING, size: SIZE_TITLE, bold: true }),
          ],
        }),
      ];

    case 'subtitle':
      // 案由副标题: 居中, 比标题小一号
      return [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { ...LINE_SPACING, after: 240 },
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
            spacing: { ...LINE_SPACING, after: 0 },
            children: [
              new TextRun({ text: line, font: FONT_NOTICE, size: SIZE_NOTICE, color: '808080' }),
            ],
          }),
      );

    case 'heading':
      // 章节标题: 黑体加粗 14pt, 左对齐
      return [
        new Paragraph({
          spacing: { ...LINE_SPACING, before: 240, after: 120 },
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
          spacing: { ...LINE_SPACING, after: 0 },
          children: [new TextRun({ text: block.text, font: FONT_BODY, size: SIZE_BODY })],
        }),
      ];

    case 'table':
      return [
        rowsToTable(block.rows),
        // 表格后的间隔段(不写字, 只撑版面)
        new Paragraph({ children: [], spacing: { ...LINE_SPACING, after: 0 } }),
      ];

    case 'sign':
      // 落款: 右对齐
      return block.lines.map(
        (line) =>
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { ...LINE_SPACING, after: 0 },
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
          paragraph: { spacing: LINE_SPACING },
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
