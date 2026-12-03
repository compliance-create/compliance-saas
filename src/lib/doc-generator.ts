// =====================================================
// 文档生成器: 把审核结果 / 摘要 / 底稿 渲染成 PDF / DOCX
//
// 策略:
// 1. 渲染 HTML(React 服务端组件产出 string)
// 2. docx: 用 docx 库构造(纯 node, 不依赖浏览器)
// 3. pdf:  生产用 puppeteer-core + 部署环境 chrome; 本地开发/CloudBase
//          静态层不依赖 chrome, 优先走 docx + 浏览器"另存为 PDF"的方案
//
// 为避免外部依赖, 这里优先输出 docx; PDF 通过 docx 转换或后续接入 headless chrome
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
  AlignmentType,
  ShadingType,
  BorderStyle,
} from 'docx';
import { saveStoredFile } from './file-storage';

const RISK_COLORS: Record<string, string> = {
  HIGH: 'C00000',
  MID: 'BF8F00',
  LOW: '548235',
};

const RATING_COLORS: Record<string, string> = {
  RED: 'C00000',
  YELLOW: 'BF8F00',
  GREEN: '548235',
};

export type DocxGenerateInput = {
  title: string;
  subtitle?: string;
  companyName: string;
  moduleName: string;
  rating: 'RED' | 'YELLOW' | 'GREEN';
  generatedAt: Date;
  totals: {
    /** null = 无量化权限, 渲染成占位说明而不是数字 */
    totalImpactCents: number | null;
    revenueImpactPct: number | null;
    profitImpactPct: number | null;
    high: number;
    mid: number;
    low: number;
    /** false = 没有行业方法论量化权限(非专业年包) */
    quantified?: boolean;
  };
  /**
   * ⚠ 2026-11-27: 每个 section 可带一个 blockTitle(区块标题)。
   *   只有**该区块的第一节**带 —— 渲染器据此插一个区块大标题,
   *   而不是每章都重复一遍。
   */
  sections: Array<{
    chapterTitle: string;
    blockTitle?: string;
    items: Array<{
      title: string;
      riskLevel: string;
      keyPoints: string;
      legalBasis: string;
      answer: string;
      impactCents?: number;
      impactNarrative?: string;
      /**
       * ⚠ 2026-12-03(第二十四版) 逐项「计算依据」——
       *   每一项的具体量化公式。渲染在「量化影响」格里(公式在前)。
       *   ⚠ 无量化权限时**不给代入值**(代入值里就是金额), 只给公式结构。
       */
      quantBasis?: string;
    }>;
  }>;
  summaryBullets: string[];
  aiAdvice?: string;
  /**
   * ⚠ 2026-11-21: 逐项明细缺失时的提示。
   *   有汇总、没明细时**不导出空白明细章节**, 改成把这个提示写进去,
   *   并标明汇总数字的生成时间 —— 免得用户拿到一份"看起来完整"的空报告。
   */
  detailNotice?: { title: string; body: string } | undefined;
  /**
   * ⚠ 2026-11-29: 量化金额口径说明(存量旧估算)。
   *   这份报告的金额里有一部分是修复前「按风险等级粗估」的粗略值 ——
   *   导出文件里必须写清它的来历, 否则客户拿到的是一份看不出数字口径的报告。
   */
  estimateBasisNotice?: { title: string; body: string } | undefined;
};

function riskBadge(level: string): TextRun {
  const color = RISK_COLORS[level] ?? '000000';
  const label = level === 'HIGH' ? '高' : level === 'MID' ? '中' : '低';
  return new TextRun({ text: `[${label}]`, bold: true, color });
}

function yuan(cents: number): string {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 0 }).format(cents / 100);
}

function pct(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

/**
 * 量化金额的渲染 (2026-11-19):
 * 没有行业方法论量化权限时, 金额一律显示占位说明, **不能显示数字** ——
 * 否则「付费墙只在展示层」的问题会从导出的 docx/pdf 里再漏一次。
 */
const QUANT_LOCKED = '（专业年包专属）';

function amountCell(
  totals: DocxGenerateInput['totals'],
  kind: 'yuan' | 'pct-rev' | 'pct-profit',
): string {
  if (totals.quantified === false) return QUANT_LOCKED;
  if (kind === 'yuan') {
    return totals.totalImpactCents === null ? QUANT_LOCKED : yuan(totals.totalImpactCents);
  }
  const v = kind === 'pct-rev' ? totals.revenueImpactPct : totals.profitImpactPct;
  return v === null ? QUANT_LOCKED : pct(v);
}

export async function generateSummaryDocx(input: DocxGenerateInput): Promise<Buffer> {
  // ⚠ 2026-11-21: 明细缺失时, 「四、审核明细」这一节改成提示,
  //   **不导出空表格**(只有表头的表格比没有表格更糟: 用户会以为是自己没翻到)。
  const detailNotice = input.detailNotice;
  // ⚠ 2026-11-27 行业风险类型化: 明细分成「本行业专属风险 / 通用合规清单」两块。
  //   有区块时, 区块标题用 HEADING_2、章节标题降一级到 HEADING_3 ——
  //   Word 的标题层级要跟文档结构一致, 否则导航窗格里层级是平的。
  //   没有区块时(通用行业/非劳动模块)章节仍是 HEADING_2, 老文档结构不变。
  const hasBlocks = input.sections.some((s) => Boolean(s.blockTitle));
  const chapterHeading = hasBlocks ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_2;
  const detailChildren: (Paragraph | Table)[] = detailNotice
    ? [
        new Paragraph({
          children: [
            new TextRun({ text: detailNotice.title, bold: true, color: 'C00000', size: 26 }),
          ],
        }),
        new Paragraph({
          children: [new TextRun({ text: detailNotice.body, size: 21 })],
        }),
        new Paragraph({ text: '' }),
      ]
    : input.sections.flatMap((sec, idx) => {
        // ⚠ 2026-11-27: 区块标题只在该区块的**第一节**出现一次,
        //   不是每章都重复 —— 否则「本行业专属风险」会被印十几遍。
        const prev = idx > 0 ? input.sections[idx - 1] : undefined;
        const showBlock = Boolean(sec.blockTitle) && (!prev || prev.blockTitle !== sec.blockTitle);
        return [
          ...(showBlock
            ? [
                new Paragraph({
                  text: sec.blockTitle as string,
                  heading: HeadingLevel.HEADING_2,
                }),
              ]
            : []),
        new Paragraph({
          text: sec.chapterTitle,
          heading: chapterHeading,
        }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              children: ['序号', '审核事项', '风险', '审核要点', '法律依据', '现场情况', '量化影响']
                .map(
                  (h) =>
                    new TableCell({
                      shading: { type: ShadingType.CLEAR, fill: 'F2F2F2' },
                      children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })],
                    }),
                ),
            }),
            ...sec.items.map(
              (it, i) =>
                new TableRow({
                  children: [
                    new TableCell({ children: [new Paragraph(String(i + 1))] }),
                    new TableCell({ children: [new Paragraph(it.title)] }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [riskBadge(it.riskLevel)],
                        }),
                      ],
                    }),
                    new TableCell({ children: [new Paragraph(it.keyPoints)] }),
                    new TableCell({ children: [new Paragraph(it.legalBasis)] }),
                    new TableCell({ children: [new Paragraph(it.answer || '—')] }),
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [
                            // ⚠ 2026-12-03(第二十四版): 计算依据排在最前 ——
                            //   客户拿到报告先看「这笔钱是按什么公式算出来的」。
                            //   ⚠ quantBasis **自带**「计算依据: 」前缀(定性项与定量项统一),
                            //   这里不要再加一遍(否则会印成「计算依据: 计算依据: …」)。
                            ...(it.quantBasis
                              ? [
                                  new TextRun({
                                    text: it.quantBasis,
                                    break: 1,
                                    size: 16,
                                    color: '595959',
                                  }),
                                ]
                              : []),
                            new TextRun({
                              text: it.impactCents ? yuan(it.impactCents) : '—',
                              bold: true,
                              color: it.impactCents ? 'C00000' : '000000',
                            }),
                            ...(it.impactNarrative
                              ? [new TextRun({ text: `\n${it.impactNarrative}`, break: 1 })]
                              : []),
                          ],
                        }),
                      ],
                    }),
                  ],
                }),
            ),
          ],
        }),
        new Paragraph({ text: '' }),
        ];
      });

  const doc = new DocxDocument({
    creator: 'Compliance SaaS',
    title: input.title,
    description: input.subtitle ?? '',
    sections: [
      {
        properties: {},
        children: [
          new Paragraph({
            text: input.title,
            heading: HeadingLevel.TITLE,
            alignment: AlignmentType.CENTER,
          }),
          ...(input.subtitle
            ? [
                new Paragraph({
                  text: input.subtitle,
                  alignment: AlignmentType.CENTER,
                }),
              ]
            : []),
          new Paragraph({ text: '' }),
          new Paragraph({
            children: [
              new TextRun({ text: '委托方: ', bold: true }),
              new TextRun({ text: input.companyName }),
              new TextRun({ text: '    模块: ', bold: true }),
              new TextRun({ text: input.moduleName }),
              new TextRun({ text: '    报告日期: ', bold: true }),
              new TextRun({ text: input.generatedAt.toISOString().slice(0, 10) }),
            ],
          }),
          new Paragraph({ text: '' }),
          // ===== 总体评级 =====
          new Paragraph({
            text: '一、总体评级',
            heading: HeadingLevel.HEADING_1,
          }),
          new Paragraph({
            children: [
              new TextRun({
                text:
                  input.rating === 'RED'
                    ? '🔴 高风险  ·  建议立即整改'
                    : input.rating === 'YELLOW'
                      ? '🟡 中风险  ·  修改后签署/通过'
                      : '🟢 低风险  ·  可签署/通过',
                bold: true,
                color: RATING_COLORS[input.rating],
                size: 32,
              }),
            ],
            alignment: AlignmentType.CENTER,
          }),
          new Paragraph({ text: '' }),
          // ===== 量化结论 =====
          new Paragraph({
            text: '二、量化结论(基于《行业分析方法论》折算)',
            heading: HeadingLevel.HEADING_1,
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('高风险项')] }),
                  new TableCell({ children: [new Paragraph(String(input.totals.high))] }),
                  new TableCell({ children: [new Paragraph('中风险项')] }),
                  new TableCell({ children: [new Paragraph(String(input.totals.mid))] }),
                  new TableCell({ children: [new Paragraph('低风险项')] }),
                  new TableCell({ children: [new Paragraph(String(input.totals.low))] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('年化现金流损失')] }),
                  new TableCell({
                    children: [new Paragraph(amountCell(input.totals, 'yuan'))],
                  }),
                  new TableCell({ children: [new Paragraph('占营收比')] }),
                  new TableCell({
                    children: [new Paragraph(amountCell(input.totals, 'pct-rev'))],
                  }),
                  new TableCell({ children: [new Paragraph('占净利比')] }),
                  new TableCell({
                    children: [new Paragraph(amountCell(input.totals, 'pct-profit'))],
                  }),
                ],
              }),
            ],
          }),
          new Paragraph({ text: '' }),
          // ===== 量化金额口径说明(存量旧估算) =====
          // ⚠ 2026-11-29: 紧跟在「二、量化结论」后面 —— 它解释的就是上面那几个数字。
          ...(input.estimateBasisNotice
            ? [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: input.estimateBasisNotice.title,
                      bold: true,
                      color: 'BF8F00',
                      size: 22,
                    }),
                  ],
                }),
                new Paragraph({
                  children: [new TextRun({ text: input.estimateBasisNotice.body, size: 20 })],
                }),
                new Paragraph({ text: '' }),
              ]
            : []),
          // ===== 关键提示 =====
          new Paragraph({
            text: '三、关键风险提示',
            heading: HeadingLevel.HEADING_1,
          }),
          ...input.summaryBullets.map(
            (b) =>
              new Paragraph({
                text: `■ ${b}`,
                spacing: { after: 100 },
              }),
          ),
          new Paragraph({ text: '' }),
          // ===== 详细审核 =====
          new Paragraph({
            text: '四、审核明细',
            heading: HeadingLevel.HEADING_1,
          }),
          ...detailChildren,
          // ===== AI 战略建议(可选) =====
          ...(input.aiAdvice
            ? [
                new Paragraph({
                  text: '五、AI 战略建议',
                  heading: HeadingLevel.HEADING_1,
                }),
                new Paragraph({
                  children: [
                    new TextRun({
                      text: '由 AI 基于量化数据自动生成, 仅供参考, 不构成个案法律意见。',
                      italics: true,
                      size: 18,
                      color: '808080',
                    }),
                  ],
                }),
                new Paragraph({ text: '' }),
                new Paragraph({
                  children: [
                    new TextRun({
                      text: input.aiAdvice,
                      size: 22,
                    }),
                  ],
                }),
                new Paragraph({ text: '' }),
              ]
            : []),
          // ===== 签字栏 =====
          new Paragraph({
            text: input.aiAdvice ? '六、签字栏' : '五、签字栏',
            heading: HeadingLevel.HEADING_1,
          }),
          new Paragraph({ text: '审核律师: __________________   日期: ____ 年 ____ 月 ____ 日' }),
          new Paragraph({ text: '复核:     __________________   日期: ____ 年 ____ 月 ____ 日' }),
          new Paragraph({ text: '客户确认: ________________   日期: ____ 年 ____ 月 ____ 日' }),
          new Paragraph({ text: '' }),
          new Paragraph({
            children: [
              new TextRun({
                text: '— 本摘要由 众泉咨询法商宝典 平台基于《行业分析方法论》自动生成; 详细审核记录见《合规审核底稿》 —',
                italics: true,
                size: 18,
                color: '808080',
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
 * 保存生成的 docx。
 *
 * ⚠ 2026-11-19 安全整改: 原来写的是 `public/docs/generated/` ——
 *   public/ 会被 Next.js 当静态目录**对外服务**, 于是任何人拿到 URL 就能
 *   匿名下载含公司名、审核明细、量化损失金额的报告。
 *   现在改存 `storage/reports/<userId>/`(public/ 之外, 不对外服务),
 *   下载一律走 `GET /api/documents/[id]/download` (带归属校验)。
 */
export async function saveDocxToStorage(
  buffer: Buffer,
  userId: string,
  filename: string,
): Promise<string> {
  return saveStoredFile('reports', userId, filename, buffer);
}
