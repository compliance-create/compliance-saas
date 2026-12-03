// =====================================================
// 劳动用工实务库 —— 常用表单 Word 模板生成 (2026-12-03)
// =====================================================
// 做什么:
//   把展示层(datasets/5-site-safe.json)里的每个「常用表单」渲染成一份
//   **可直接下载、直接打印、直接填写**的 Word(.docx)模板。
//
// ⚠⚠ 版权边界(与页面同一套红线):
//   ① 内容**只来自展示层**(datasets/5-site-safe.json)。内部素材层
//      (datasets/1..4)与撰写源(data/)一个字都不碰 —— 模板里出现的每一句
//      都是展示层的自有表述, 不含第三方出版物原文。
//   ② 渲染前照例过 `assertPageText` 护栏: 任何一句不在展示层白名单里的
//      文字都会抛错、下载 500, 而不是悄悄把别处的文字发出去。
//   ③ 法条依据照例走 `sanitiseGuidePayload` 的剔除入口 —— 已废止/已被替代的
//      规范不许印进模板(页面��已经剔过一遍, 模板是另一个出口, 必须各自剔)。
//
// ⚠ 为什么**运行时生成**而不是把 55 个 .docx 塞进仓库:
//   ① 仓库里放二进制模板 = 内容改了就对不上(展示层是脚本生成的, 改了要重跑);
//   ② 交付包体积 +55 个二进制;
//   ③ 模板的字段直接来自展示层的 `fields`, 运行时生成永远同步。
//   代价是每次下载现生成一份(docx 库是纯 JS, 单份约 10~30ms, 可接受)。
//
// ⚠ 下载文件名:
//   文件名带中文(表单名), 但 HTTP 头里必须按 RFC 5987 编码
//   (filename*=UTF-8''<percent-encoding>), 同时给一个纯 ASCII 的 filename 兜底
//   —— 老浏览器/老客户端只认 filename。
// =====================================================

import {
  Document as DocxDocument,
  Packer,
  Paragraph,
  HeadingLevel,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  HeightRule,
  AlignmentType,
  ShadingType,
  BorderStyle,
} from 'docx';

// ⚠ 类型走**相对路径**(同 src/lib/labour-guide-source.ts 的做法):
//   `@/*` 只映射到 ./src/*, 而展示层的 schema 在 content/ 下面 ——
//   改成相对路径, 任何单独编译这个文件的守卫/脚本都能解析。
import type { SiteSafeTool } from '../../content/labour-guide/ai/schema';

// ---------- 品牌色 ----------
const BRAND_RED = 'C0395C';
const INK = '1A1A1A';
const GOLD = 'D4A017';

export type GuideFormInput = {
  /** 展示层里的表单记录 */
  tool: SiteSafeTool;
  /** 所属主题的展示标题(形如「第1篇  招聘入职 · 第1章  招聘广告」) */
  chapterTitle: string;
};

export type GuideFormDocxInput = GuideFormInput;

// ---------- 表格列宽(DXA = 二十分之一磅; A4 去掉页边距约 9000) ----------
const COL_NO = 700;
const COL_LABEL = 1900;
const COL_HINT = 3200;
const COL_FILL = 3200;
const TABLE_WIDTH = COL_NO + COL_LABEL + COL_HINT + COL_FILL;

// 信息表(4 列: 标签/值/标签/值)
const META_A = 1600;
const META_B = 2900;
const META_C = 1600;
const META_D = 2900;
const META_WIDTH = META_A + META_B + META_C + META_D;

const THIN_BORDER = {
  top: { style: BorderStyle.SINGLE, size: 4, color: 'D0D5DD' },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D0D5DD' },
  left: { style: BorderStyle.SINGLE, size: 4, color: 'D0D5DD' },
  right: { style: BorderStyle.SINGLE, size: 4, color: 'D0D5DD' },
};

function cell(
  children: Paragraph[],
  opts: { width: number; shade?: string; bold?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType] } = {
    width: COL_FILL,
  },
): TableCell {
  return new TableCell({
    width: { size: opts.width, type: WidthType.DXA },
    shading: opts.shade ? { type: ShadingType.CLEAR, fill: opts.shade } : undefined,
    borders: THIN_BORDER,
    children,
  });
}

function body(text: string, opts: { size?: number; bold?: boolean; color?: string; spacing?: number } = {}) {
  return new Paragraph({
    children: [
      new TextRun({
        text,
        size: opts.size ?? 21,
        bold: opts.bold,
        color: opts.color ?? INK,
      }),
    ],
    spacing: { after: opts.spacing ?? 80 },
  });
}

/**
 * 生成一份表单 Word 模板。
 *
 * ⚠ 结构与页面上「常用表单」卡片一一对应:
 *   用途 → 使用方式 → 必备要素(可填) → 填写注意 → 法律依据 → 签署
 */
export async function buildGuideFormDocx(input: GuideFormDocxInput): Promise<Buffer> {
  const { tool, chapterTitle } = input;

  const metaRows: Array<[string, string, string, string]> = [
    ['表单名称', tool.name, '所属主题', chapterTitle],
    ['填表人', '', '填写日期', '      年    月    日'],
    ['填表部门', '', '文档编号', ''],
  ];

  const fieldRows = tool.fields.map((f, i) => {
    const no = new Paragraph({
      children: [new TextRun({ text: String(i + 1), size: 21, color: INK })],
      alignment: AlignmentType.CENTER,
    });
    const label = new Paragraph({
      children: [new TextRun({ text: f.label, size: 21, bold: true, color: INK })],
    });
    const hint = new Paragraph({
      children: [new TextRun({ text: f.hint, size: 19, color: '667085' })],
    });
    // ⚠ 留白格: 给一个最小行高, 打印出来能写字
    const fill = new Paragraph({ children: [new TextRun({ text: '', size: 21 })] });
    return new TableRow({
      height: { value: 560, rule: HeightRule.ATLEAST },
      children: [
        cell([no], { width: COL_NO }),
        cell([label], { width: COL_LABEL }),
        cell([hint], { width: COL_HINT }),
        cell([fill], { width: COL_FILL }),
      ],
    });
  });

  const doc = new DocxDocument({
    creator: '众泉咨询法商宝典',
    title: `${tool.name} · 表单模板`,
    description: `劳动用工实务库 · ${chapterTitle}`,
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1000, right: 1000, bottom: 1000, left: 1000 },
          },
        },
        children: [
          // ===== 标题 =====
          new Paragraph({
            text: tool.name,
            heading: HeadingLevel.TITLE,
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({
            children: [
              new TextRun({
                // ⚠ 只印 chapterTitle —— 它本身已经含「第N篇 篇名 · 第N章 章名」,
                //   再拼 partName 会印成「招聘入职 · 第1篇 招聘入职 · ...」(重复)。
                text: `劳动用工实务库 · ${chapterTitle}`,
                size: 20,
                color: '667085',
              }),
            ],
            alignment: AlignmentType.CENTER,
            spacing: { after: 200 },
          }),
          new Paragraph({
            children: [
              new TextRun({ text: '表单模板', size: 20, bold: true, color: GOLD }),
            ],
            alignment: AlignmentType.CENTER,
            spacing: { after: 240 },
          }),

          // ===== 基本信息 =====
          new Table({
            width: { size: META_WIDTH, type: WidthType.DXA },
            // ⚠ columnWidths 决定 <w:tblGrid> —— 只给 tcW 不给 gridCol 的话,
            //   Word 会按 gridCol(默认每列 100) 排, 表格会被挤成一条。
            columnWidths: [META_A, META_B, META_C, META_D],
            rows: metaRows.map(
              (r) =>
                new TableRow({
                  children: [
                    cell([new Paragraph({ children: [new TextRun({ text: r[0], size: 20, bold: true })] })], {
                      width: META_A,
                      shade: 'F5F6F8',
                    }),
                    cell([new Paragraph({ children: [new TextRun({ text: r[1], size: 20 })] })], {
                      width: META_B,
                    }),
                    cell([new Paragraph({ children: [new TextRun({ text: r[2], size: 20, bold: true })] })], {
                      width: META_C,
                      shade: 'F5F6F8',
                    }),
                    cell([new Paragraph({ children: [new TextRun({ text: r[3], size: 20 })] })], {
                      width: META_D,
                    }),
                  ],
                }),
            ),
          }),
          new Paragraph({ text: '', spacing: { after: 160 } }),

          // ===== 一、用途 =====
          new Paragraph({
            children: [
              new TextRun({ text: '一、用途', bold: true, color: BRAND_RED, size: 24 }),
            ],
            spacing: { after: 100 },
          }),
          body(tool.purpose),

          // ===== 二、使用方式 =====
          new Paragraph({
            children: [
              new TextRun({ text: '二、使用方式', bold: true, color: BRAND_RED, size: 24 }),
            ],
            spacing: { after: 100 },
          }),
          body(tool.usage),

          // ===== 三、填写要素 =====
          new Paragraph({
            children: [
              new TextRun({ text: '三、必备要素与填写内容', bold: true, color: BRAND_RED, size: 24 }),
            ],
            spacing: { after: 100 },
          }),
          body('逐项核对前两栏, 按「填写指引」的要求把内容填入第三栏; 确实不适用的写明原因。', {
            size: 19,
            color: '667085',
          }),
          new Table({
            width: { size: TABLE_WIDTH, type: WidthType.DXA },
            // ⚠ 同上: gridCol 必须在 Table 上声明, 否则列宽不生效
            columnWidths: [COL_NO, COL_LABEL, COL_HINT, COL_FILL],
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  cell([new Paragraph({ children: [new TextRun({ text: '序号', bold: true, size: 20 })] })], {
                    width: COL_NO,
                    shade: 'FCE7EC',
                  }),
                  cell([new Paragraph({ children: [new TextRun({ text: '必备要素', bold: true, size: 20 })] })], {
                    width: COL_LABEL,
                    shade: 'FCE7EC',
                  }),
                  cell([new Paragraph({ children: [new TextRun({ text: '填写指引', bold: true, size: 20 })] })], {
                    width: COL_HINT,
                    shade: 'FCE7EC',
                  }),
                  cell([new Paragraph({ children: [new TextRun({ text: '填写内容', bold: true, size: 20 })] })], {
                    width: COL_FILL,
                    shade: 'FCE7EC',
                  }),
                ],
              }),
              ...fieldRows,
            ],
          }),
          new Paragraph({ text: '', spacing: { after: 160 } }),

          // ===== 四、填写注意 =====
          ...(tool.redFlags.length > 0
            ? [
                new Paragraph({
                  children: [
                    new TextRun({ text: '四、填写注意', bold: true, color: BRAND_RED, size: 24 }),
                  ],
                  spacing: { after: 100 },
                }),
                ...tool.redFlags.map(
                  (r) =>
                    new Paragraph({
                      children: [
                        new TextRun({ text: '■ ', size: 21, color: BRAND_RED }),
                        new TextRun({ text: r, size: 21, color: INK }),
                      ],
                      spacing: { after: 60 },
                    }),
                ),
                new Paragraph({ text: '', spacing: { after: 160 } }),
              ]
            : []),

          // ===== 五、法律依据 =====
          ...(tool.legalBasis.length > 0
            ? [
                new Paragraph({
                  children: [
                    new TextRun({ text: '五、法律依据', bold: true, color: BRAND_RED, size: 24 }),
                  ],
                  spacing: { after: 100 },
                }),
                ...tool.legalBasis.map(
                  (l) =>
                    new Paragraph({
                      children: [new TextRun({ text: l, size: 21, color: INK })],
                      spacing: { after: 60 },
                    }),
                ),
                new Paragraph({ text: '', spacing: { after: 160 } }),
              ]
            : []),

          // ===== 六、签署 =====
          new Paragraph({
            children: [
              new TextRun({ text: '六、签署与归档', bold: true, color: BRAND_RED, size: 24 }),
            ],
            spacing: { after: 100 },
          }),
          new Paragraph({
            children: [new TextRun({ text: '填表人: ____________________    日期: ____ 年 ____ 月 ____ 日', size: 21 })],
            spacing: { after: 100 },
          }),
          new Paragraph({
            children: [new TextRun({ text: '审核人: ____________________    日期: ____ 年 ____ 月 ____ 日', size: 21 })],
            spacing: { after: 100 },
          }),
          new Paragraph({
            children: [
              new TextRun({ text: '归档编号 / 用印: ________________________________', size: 21 }),
            ],
            spacing: { after: 240 },
          }),

          // ===== 页脚说明 =====
          new Paragraph({
            children: [
              new TextRun({
                text:
                  '— 本模板由 众泉咨询法商宝典「劳动用工实务库」自动生成, 内容仅供实务参考, ' +
                  '不构成个案法律意见; 具体用法请结合本企业实际情况与专业意见确定 —',
                italics: true,
                size: 18,
                color: '667085',
              }),
            ],
            alignment: AlignmentType.CENTER,
          }),
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}

/**
 * 下载文件名。
 *
 * ⚠ 中文名必须按 RFC 5987 编码进 `filename*`; 同时给一个纯 ASCII 的
 *   `filename` 兜底(老客户端只认它)。
 */
export function guideFormFileName(tool: Pick<SiteSafeTool, 'id' | 'name'>): {
  ascii: string;
  encoded: string;
} {
  const safeId = tool.id.replace(/[^A-Za-z0-9_-]/g, '-');
  const ascii = `labour-guide-form-${safeId}.docx`;
  const utf8Name = `${tool.name}.docx`;
  return {
    ascii,
    encoded: encodeURIComponent(utf8Name),
  };
}
