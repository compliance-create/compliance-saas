// =====================================================
// 合同审核 Word 产物
// =====================================================
//   1) 修订版 — 原合同 + 真·Word 修订模式 (w:ins / w:del) + 真实批注
//   2) 清洁版 — 原合同, 不带任何修订痕迹
//   3) 审核报告 — 风险清单摘要
//
// 实现说明:
//   docx 库不支持修订模式(w:ins/w:del), 因此先用它生成骨架,
//   再用 jszip 解包 document.xml, 把带哨兵标记的 run 包进 w:ins / w:del。
//   哨兵用 @@DEL@@ / @@INS@@ / @@PARA_INS@@ / @@PARA_DEL@@,
//   注入后即从文本中移除; 若注入失败哨兵会残留在正文, 属可察觉的失败而非静默损坏。
// =====================================================
import JSZip from 'jszip';
import {
  Document as DocxDocument,
  Packer,
  Paragraph,
  HeadingLevel,
  TextRun,
  AlignmentType,
  Header,
  Footer,
  PageNumber,
  CommentRangeStart,
  CommentRangeEnd,
  CommentReference,
} from 'docx';
import { diffSegments } from './diff';
import {
  RATING_COLORS,
  REVIEWER,
  RISK_COLORS,
  findBestMatchIndex,
  splitParagraphs,
  type ContractExportInput,
  type RiskPoint,
} from './types';

const MARK_DEL = '@@DEL@@';
const MARK_INS = '@@INS@@';
const MARK_PARA_INS = '@@PARA_INS@@';
const MARK_PARA_DEL = '@@PARA_DEL@@';

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 把带哨兵标记的 run 包装成 Word 修订元素 */
async function injectTrackedChanges(
  buffer: Buffer,
  author: string,
  date: Date,
): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  const file = zip.file('word/document.xml');
  if (!file) return buffer;

  let xml = await file.async('string');
  const dateStr = date.toISOString().replace(/\.\d+Z$/, 'Z');
  const a = escXml(author);
  let id = 9000;

  // ---- 1) 段落标记: 整段新增 / 整段删除 ----
  xml = xml.replace(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g, (full, inner: string) => {
    let body = inner;
    let tag: 'w:ins' | 'w:del' | null = null;
    if (body.includes(MARK_PARA_INS)) {
      tag = 'w:ins';
      body = body.split(MARK_PARA_INS).join('');
    } else if (body.includes(MARK_PARA_DEL)) {
      tag = 'w:del';
      body = body.split(MARK_PARA_DEL).join('');
    }
    if (!tag) return full;

    const rPr = `<w:rPr><${tag} w:id="${id++}" w:author="${a}" w:date="${dateStr}"/></w:rPr>`;
    const pPr = body.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/);
    if (pPr) {
      body = body.replace(pPr[0], `<w:pPr>${pPr[1]}${rPr}</w:pPr>`);
    } else {
      body = `<w:pPr>${rPr}</w:pPr>` + body;
    }
    return `<w:p>${body}</w:p>`;
  });

  // ---- 2) run 级插入 / 删除 ----
  xml = xml.replace(
    /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g,
    (full, inner: string) => {
      const tMatch = inner.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/);
      if (!tMatch) return full;

      const raw = tMatch[1];
      let tag: 'w:ins' | 'w:del' | null = null;
      let text = raw;
      if (text.startsWith(MARK_DEL)) {
        tag = 'w:del';
        text = text.slice(MARK_DEL.length);
      } else if (text.startsWith(MARK_INS)) {
        tag = 'w:ins';
        text = text.slice(MARK_INS.length);
      }
      if (!tag) return full;

      const tTag = tag === 'w:del' ? 'w:delText' : 'w:t';
      const newInner = inner.replace(
        tMatch[0],
        `<${tTag} xml:space="preserve">${text}</${tTag}>`,
      );
      return `<${tag} w:id="${id++}" w:author="${a}" w:date="${dateStr}">${newInner}</${tag}>`;
    },
  );

  zip.file('word/document.xml', xml);
  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return Buffer.from(out);
}

function severityLabel(s: RiskPoint['severity']): string {
  return { HIGH: '高风险', MID: '中风险', LOW: '低风险' }[s];
}

function buildCommentBody(risk: RiskPoint, actionLabel: string) {
  const sevColor = RISK_COLORS[risk.severity];
  const lines = [
    new Paragraph({
      children: [
        new TextRun({
          text: `【${actionLabel}·${severityLabel(risk.severity)}】${risk.title}`,
          bold: true,
          color: sevColor,
        }),
      ],
    }),
    new Paragraph({
      children: [new TextRun({ text: `修改理由: ${risk.suggestion || '—'}`, size: 20 })],
    }),
  ];
  if (risk.legalBasis || risk.description) {
    lines.push(
      new Paragraph({
        children: [
          new TextRun({
            text: `法律依据: ${risk.legalBasis || risk.description}`,
            size: 20,
            italics: true,
          }),
        ],
      }),
    );
  }
  return lines;
}

type RunChild = TextRun | CommentRangeStart | CommentRangeEnd | CommentReference;

// ============================================================
// 1) 修订版 docx (真修订模式 + 批注)
// ============================================================
export async function generateRevisedContractDocx(
  input: ContractExportInput,
): Promise<Buffer> {
  const paragraphs = splitParagraphs(input.contractText);

  const matches: Array<{ index: number; risk: RiskPoint }> = [];
  const additions: RiskPoint[] = [];
  input.risks.forEach((risk) => {
    if (risk.action === 'ADD') {
      additions.push(risk);
      return;
    }
    const idx = findBestMatchIndex(paragraphs, risk.originalText);
    if (idx >= 0) matches.push({ index: idx, risk });
    else additions.push(risk);
  });

  const children: unknown[] = [];
  const comments: unknown[] = [];
  let commentId = 0;

  const nextCommentId = () => commentId++;

  paragraphs.forEach((para, idx) => {
    const hit = matches.filter((m) => m.index === idx);
    if (hit.length === 0) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: para, size: 22 })],
          spacing: { after: 120 },
        }),
      );
      return;
    }

    // 同段落内可能有多处修改, 按原文位置从后往前切, 避免下标错位
    const ordered = [...hit].sort((a, b) => b.risk.originalText.length - a.risk.originalText.length);
    let working = para;
    const headRuns: RunChild[] = [];
    const tailRuns: RunChild[] = [];

    for (const m of ordered) {
      const risk = m.risk;
      const pos = working.indexOf(risk.originalText);
      if (pos < 0) continue;
      const myId = nextCommentId();

      if (risk.action === 'DELETE') {
        headRuns.push(
          new CommentRangeStart(myId),
          new TextRun({ text: MARK_DEL + risk.originalText, size: 22 }),
          new CommentRangeEnd(myId),
          new CommentReference(myId),
        );
      } else {
        const segs = diffSegments(risk.originalText, risk.revisedText);
        headRuns.push(new CommentRangeStart(myId));
        for (const s of segs) {
          if (!s.text) continue;
          if (s.type === 'equal') headRuns.push(new TextRun({ text: s.text, size: 22 }));
          else if (s.type === 'delete')
            headRuns.push(new TextRun({ text: MARK_DEL + s.text, size: 22 }));
          else
            // 与参考产物一致: 新增内容标红, Word 里一眼能看出插了什么
            headRuns.push(new TextRun({ text: MARK_INS + s.text, size: 22, color: 'FF0000' }));
        }
        headRuns.push(new CommentRangeEnd(myId), new CommentReference(myId));
      }

      comments.push({
        id: myId,
        author: REVIEWER,
        initials: 'AI',
        date: input.reviewDate,
        children: buildCommentBody(risk, risk.action === 'DELETE' ? '删除' : '修改'),
      });

      working = working.slice(0, pos) + working.slice(pos + risk.originalText.length);
    }

    children.push(
      new Paragraph({
        spacing: { after: 120 },
        children: [
          ...headRuns,
          new TextRun({ text: working, size: 22 }),
          ...tailRuns,
        ],
      }),
    );
  });

  // ---- 整段新增条款 ----
  if (additions.length > 0) {
    children.push(
      new Paragraph({
        text: '──── 以下为建议新增条款 ────',
        alignment: AlignmentType.CENTER,
        spacing: { before: 400, after: 200 },
      }),
    );
    additions.forEach((risk, i) => {
      const myId = nextCommentId();
      children.push(
        new Paragraph({
          spacing: { after: 200 },
          children: [
            new TextRun({ text: MARK_PARA_INS }),
            new CommentRangeStart(myId),
            new TextRun({ text: MARK_INS + `新增 ${i + 1}. ${risk.revisedText || risk.title}`, size: 22, color: 'FF0000' }),
            new CommentRangeEnd(myId),
            new CommentReference(myId),
          ],
        }),
      );
      comments.push({
        id: myId,
        author: REVIEWER,
        initials: 'AI',
        date: input.reviewDate,
        children: buildCommentBody(risk, '新增'),
      });
    });
  }

  children.push(
    new Paragraph({ text: '', spacing: { before: 600 } }),
    new Paragraph({
      text: '──── 审核结论 ────',
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '【最终建议】 ', bold: true }),
        new TextRun({ text: input.bottomLine, size: 22 }),
      ],
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '【合同评级】 ', bold: true }),
        new TextRun({
          text: ({ RED: '高风险 (不签)', YELLOW: '需修改后签', GREEN: '低风险' } as const)[
            input.overallRating
          ],
          bold: true,
          color: RATING_COLORS[input.overallRating],
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 300 },
      children: [
        new TextRun({ text: `审核人: ${REVIEWER}`, italics: true, size: 20 }),
        new TextRun({
          text: `  ·  ${input.reviewDate.toLocaleString('zh-CN')}`,
          italics: true,
          size: 20,
        }),
      ],
    }),
  );

  const doc = new DocxDocument({
    creator: REVIEWER,
    title: `${input.contractName} (修订版)`,
    description: '合同审核修订版, 含 Word 修订模式与批注',
    comments: { children: comments as never },
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: `${REVIEWER} · 合同审核修订版`, size: 18, color: '808080' }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    children: [
                      '第 ',
                      PageNumber.CURRENT,
                      ' 页 / 共 ',
                      PageNumber.TOTAL_PAGES,
                      ' 页',
                    ],
                    size: 18,
                    color: '808080',
                  }),
                ],
              }),
            ],
          }),
        },
        properties: { page: { margin: { top: 1000, right: 1000, bottom: 1000, left: 1000 } } },
        children: children as never,
      },
    ],
  });

  const raw = Buffer.from(await Packer.toBuffer(doc));
  return injectTrackedChanges(raw, REVIEWER, input.reviewDate);
}

// ============================================================
// 2) 清洁版 docx
// ============================================================
export async function generateCleanContractDocx(
  input: ContractExportInput,
): Promise<Buffer> {
  const paragraphs = splitParagraphs(input.contractText);
  const doc = new DocxDocument({
    creator: REVIEWER,
    title: `${input.contractName} (清洁版)`,
    description: '合同清洁版, 无任何修订痕迹',
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: `${REVIEWER} · 合同审核清洁版`, size: 18, color: '808080' }),
                ],
              }),
            ],
          }),
        },
        properties: { page: { margin: { top: 1000, right: 1000, bottom: 1000, left: 1000 } } },
        children: paragraphs.map(
          (p) =>
            new Paragraph({ children: [new TextRun({ text: p, size: 22 })], spacing: { after: 120 } }),
        ),
      },
    ],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

// ============================================================
// 3) 审核报告 docx
// ============================================================
export async function generateContractReviewReportDocx(
  input: ContractExportInput,
): Promise<Buffer> {
  const ratingLabel = { RED: '高风险 (建议不签)', YELLOW: '需修改后签', GREEN: '低风险' }[
    input.overallRating
  ];
  const ratingColor = RATING_COLORS[input.overallRating];
  const high = input.risks.filter((r) => r.severity === 'HIGH');
  const mid = input.risks.filter((r) => r.severity === 'MID');
  const low = input.risks.filter((r) => r.severity === 'LOW');

  const children: unknown[] = [
    new Paragraph({
      text: '合同审核报告',
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
    }),
    new Paragraph({
      text: input.contractName,
      alignment: AlignmentType.CENTER,
      spacing: { after: 100 },
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({ text: '合同评级: ', size: 22 }),
        new TextRun({ text: ratingLabel, bold: true, color: ratingColor, size: 24 }),
      ],
      spacing: { after: 200 },
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: `审核日期: ${input.reviewDate.toLocaleDateString('zh-CN')}`,
          size: 20,
          color: '808080',
        }),
      ],
      spacing: { after: 400 },
    }),
    new Paragraph({
      text: '一、合同基本信息',
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 200 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '合同名称: ', bold: true }),
        new TextRun({ text: input.contractName }),
      ],
      spacing: { after: 100 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '审核人: ', bold: true }),
        new TextRun({ text: REVIEWER }),
      ],
      spacing: { after: 100 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '风险统计: ', bold: true }),
        new TextRun({
          text: `高 ${high.length} 项 / 中 ${mid.length} 项 / 低 ${low.length} 项 / 共 ${input.risks.length} 项`,
        }),
      ],
      spacing: { after: 400 },
    }),
    new Paragraph({
      text: '二、审核结论',
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 200 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '【最终建议】 ', bold: true, color: ratingColor }),
        new TextRun({ text: input.bottomLine, size: 24 }),
      ],
    }),
    new Paragraph({
      children: [
        new TextRun({ text: '【合同评级】 ', bold: true }),
        new TextRun({ text: ratingLabel, bold: true, color: ratingColor }),
      ],
    }),
    new Paragraph({
      text: '三、风险点列表',
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 200 },
    }),
  ];

  const all = [
    ...high.map((r) => ({ ...r, _ord: 0 })),
    ...mid.map((r) => ({ ...r, _ord: 1 })),
    ...low.map((r) => ({ ...r, _ord: 2 })),
  ];

  all.forEach((r, i) => {
    children.push(
      new Paragraph({
        spacing: { before: 200, after: 100 },
        children: [
          new TextRun({ text: `${i + 1}. `, bold: true }),
          new TextRun({ text: `【${severityLabel(r.severity)}】`, bold: true, color: RISK_COLORS[r.severity] }),
          new TextRun({ text: r.title, bold: true }),
        ],
      }),
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({ text: '审核动作: ', bold: true, size: 20 }),
          new TextRun({ text: r.action === 'ADD' ? '新增' : r.action === 'DELETE' ? '删除' : '修改', size: 20 }),
        ],
      }),
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({ text: '原文: ', bold: true, size: 20 }),
          new TextRun({
            text: r.action === 'ADD' ? '(本条系新增建议)' : r.originalText,
            size: 20,
            color: '606060',
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({ text: '改后: ', bold: true, size: 20 }),
          new TextRun({ text: r.revisedText || '（删除该条）', size: 20, color: '548235' }),
        ],
      }),
      new Paragraph({
        spacing: { after: 200 },
        children: [
          new TextRun({ text: '理由: ', bold: true, size: 20 }),
          new TextRun({ text: r.suggestion || '—', size: 20 }),
        ],
      }),
      new Paragraph({
        spacing: { after: 200 },
        children: [
          new TextRun({ text: '依据: ', bold: true, size: 20 }),
          new TextRun({ text: r.legalBasis || r.description || '—', size: 20, italics: true }),
        ],
      }),
    );
  });

  children.push(
    new Paragraph({
      text: '四、审核人签章',
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 400, after: 200 },
    }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { after: 100 },
      children: [new TextRun({ text: `审核单位: ${REVIEWER}`, bold: true, size: 22 })],
    }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { after: 100 },
      children: [new TextRun({ text: '签章: ____________________', size: 22 })],
    }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      children: [
        new TextRun({
          text: `日期: ${input.reviewDate.toLocaleDateString('zh-CN')}`,
          size: 20,
          color: '808080',
        }),
      ],
    }),
  );

  const doc = new DocxDocument({
    creator: REVIEWER,
    title: `${input.contractName} (审核报告)`,
    description: '合同审核报告',
    sections: [
      {
        properties: { page: { margin: { top: 1200, right: 1000, bottom: 1000, left: 1000 } } },
        children: children as never,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
