// =====================================================
// 法律文书 docx 生成 (简化版)
// 输入: title + 纯文本 (按换行分段)
// 输出: Buffer (docx)
// =====================================================

import {
  Document as DocxDocument,
  Packer,
  Paragraph,
  TextRun,
  AlignmentType,
  HeadingLevel,
} from 'docx';

export async function generateDocx(title: string, text: string): Promise<Buffer> {
  // 1. 拆分文本为段落 (按 \n\n 切分, 空段保留间距)
  const rawLines = text.split(/\r?\n/);
  const paragraphs: Paragraph[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      // 空行: 加个空段
      paragraphs.push(new Paragraph({ text: '' }));
      continue;
    }
    // 标题判断: 居中 + 加粗
    const isTitle =
      (paragraphs.length === 0) &&
      trimmed.length < 30 &&
      /[起诉状|答辩状|申请书|意见书|陈述书|裁定书|判决书]$/.test(trimmed); // 短行且无句号

    // 一级标题: "民事起诉状" / "民事答辩状" 等
    if (paragraphs.length === 0 && trimmed.length < 30 && /[起诉状|答辩状|申请书|意见书|陈述书|裁定书|判决书]$/.test(trimmed)) {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          heading: HeadingLevel.HEADING_1,
          children: [new TextRun({ text: trimmed, bold: true, size: 32 })],
        }),
      );
      continue;
    }

    // 段落: 首行缩进 2 字符 (中文格式)
    paragraphs.push(
      new Paragraph({
        indent: { firstLine: 480 }, // 480 twips = 2 字符 (24pt = 480 twips)
        children: [new TextRun({ text: trimmed, size: 24 })], // 12pt = 24 半磅
      }),
    );
  }

  // 2. 组装 docx
  const doc = new DocxDocument({
    creator: '众泉咨询法商宝典',
    title: title,
    description: '由众泉咨询法商宝典 AI 生成',
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 }, // 1 英寸 = 1440 twips
          },
        },
        children: paragraphs,
      },
    ],
  });

  // 3. 打包为 buffer
  const buffer = await Packer.toBuffer(doc);
  return buffer;
}
