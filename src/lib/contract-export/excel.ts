// =====================================================
// 合同审核 Excel 报告
// =====================================================
// 版式对齐参考产物:
//   第1行  标题「合同审核报告」(合并 A1:E1)
//   第2行  表头: 审核状态 | 条款原文 | 修改/新增/删除建议 | 修改/新增/删除理由 | 相关法条
//   第3行起 数据, A 列按 修改/新增/删除 纵向合并分组并标注条数
//   末行   *本报告由「众泉AI+合同审核」生成，仅供参考
//
// 「建议」列用富文本三色表达增删:
//   黑色        = 保留原文
//   蓝色        = 新增内容
//   蓝色+删除线 = 删除内容
//
// ⚠ 2026-11-14: 原先用 exceljs 生成, 但 exceljs 传递依赖 uuid(<11.1.1)
//   命中 GHSA-w5hq-g745-h8pq(CWE-787 越界写), npm audit 报 moderate 且无上游修复。
//   部署脚本里的 `npm ci` 会按 package.json 清理 node_modules ——
//   留着 exceljs 引用会让合同导出在生产直接 500。
//   改用项目自带的零依赖写入器(src/lib/xlsx/write.ts)。
// =====================================================
import { buildXlsx, safeSheetName, type XlsxSheet } from '@/lib/xlsx/write';
import { diffSegments } from './diff';
import {
  ACTION_LABEL,
  type ContractExportInput,
  type DiffSeg,
  type ReviewAction,
  type RiskPoint,
} from './types';

const ARGB_BLACK = 'FF000000';
const ARGB_BLUE = 'FF0000FF';
const ARGB_HEADER_FILL = 'FFEFEFEF';
const ARGB_TITLE_FILL = 'FFF2F2F2';
const ARGB_BORDER = 'FFBFBFBF';

const HEADERS = ['审核状态', '条款原文', '修改/新增/删除建议', '修改/新增/删除理由', '相关法条'];
const COL_WIDTHS = [20.7, 52.7, 52.7, 52.7, 40.7];

const ACTION_ORDER: ReviewAction[] = ['MODIFY', 'ADD', 'DELETE'];

/** 正文单元格基础样式: 垂直居中 + 自动换行 + 细边框 */
const BODY_STYLE = {
  vertical: 'middle' as const,
  wrapText: true,
  border: true,
  borderColor: ARGB_BORDER,
};

/** A 列分组标签样式: 居中 */
const CENTER_BODY_STYLE = { ...BODY_STYLE, horizontal: 'center' as const };

/** 建议列的富文本: 保留(黑) / 新增(蓝) / 删除(蓝+删除线) */
function suggestionRichText(risk: RiskPoint): { richText: Array<{ text: string; font: Record<string, unknown> }> } | string {
  const segs: DiffSeg[] =
    risk.action === 'ADD'
      ? risk.revisedText
        ? [{ type: 'insert', text: risk.revisedText }]
        : []
      : diffSegments(risk.originalText, risk.revisedText);

  if (segs.length === 0) return '';

  const richText = segs
    .filter((s) => s.text)
    .map((s) => {
      if (s.type === 'delete') {
        return { text: s.text, font: { color: { argb: ARGB_BLUE }, strike: true, size: 11 } };
      }
      if (s.type === 'insert') {
        return { text: s.text, font: { color: { argb: ARGB_BLUE }, size: 11 } };
      }
      return { text: s.text, font: { color: { argb: ARGB_BLACK }, size: 11 } };
    });

  return { richText };
}

/** 把「建议」列的富文本转成写入器用的 runs */
function suggestionRuns(risk: RiskPoint): Array<{ text: string; color: string; strike?: boolean; size: number }> {
  const segs: DiffSeg[] =
    risk.action === 'ADD'
      ? risk.revisedText
        ? [{ type: 'insert', text: risk.revisedText }]
        : []
      : diffSegments(risk.originalText, risk.revisedText);

  return segs
    .filter((s) => s.text)
    .map((s) => {
      if (s.type === 'delete') {
        return { text: s.text, color: ARGB_BLUE, strike: true, size: 11 };
      }
      if (s.type === 'insert') {
        return { text: s.text, color: ARGB_BLUE, size: 11 };
      }
      return { text: s.text, color: ARGB_BLACK, size: 11 };
    });
}

/** 在工作表里写一份合同的审核报告 */
function buildReportSheet(
  sheetName: string,
  input: ContractExportInput,
): XlsxSheet {
  const rows: XlsxSheet['rows'] = [];
  const merges: string[] = [];

  // ---- 第 1 行: 标题 ----
  const titleStyle = {
    bold: true,
    size: 14,
    align: 'center' as const,
    valign: 'middle' as const,
    fill: ARGB_TITLE_FILL,
    border: true,
    borderColor: ARGB_BORDER,
  };
  rows.push({
    height: 26,
    cells: [
      { value: `合同审核报告 — ${input.contractName}`, style: titleStyle },
      { style: titleStyle },
      { style: titleStyle },
      { style: titleStyle },
      { style: titleStyle },
    ],
  });
  merges.push('A1:E1');

  // ---- 第 2 行: 表头 ----
  const headerStyle = {
    bold: true,
    size: 11,
    align: 'center' as const,
    valign: 'middle' as const,
    wrapText: true,
    fill: ARGB_HEADER_FILL,
    border: true,
    borderColor: ARGB_BORDER,
  };
  rows.push({
    height: 22,
    cells: HEADERS.map((h) => ({ value: h, style: headerStyle })),
  });

  // ---- 数据行: 按动作分组 ----
  const groups = ACTION_ORDER.map((action) => ({
    action,
    items: input.risks.filter((r) => r.action === action),
  })).filter((g) => g.items.length > 0);

  const body = BODY_STYLE;
  const centerBody = CENTER_BODY_STYLE;

  /** cursor 始终指向「下一行要写的行号」(标题=1, 表头=2, 数据从 3 开始) */
  let cursor = 3;

  if (groups.length === 0) {
    rows.push({
      cells: [
        { value: '无风险项', style: body },
        { value: '本次审核未发现需修改的条款', style: body },
        { value: '', style: body },
        { value: '', style: body },
        { value: '', style: body },
      ],
    });
    cursor++;
  }

  for (const group of groups) {
    const startRow = cursor;
    for (const risk of group.items) {
      const runs = suggestionRuns(risk);
      rows.push({
        cells: [
          { value: '', style: centerBody },
          { value: risk.action === 'ADD' ? '（原合同无对应条款）' : risk.originalText, style: body },
          { runs, style: body },
          { value: [risk.suggestion, risk.title].filter(Boolean).join('\n'), style: body },
          { value: risk.legalBasis || risk.description || '', style: body },
        ],
      });
      cursor++;
    }
    // A 列纵向合并并标注条数
    const label = `${ACTION_LABEL[group.action]}（共${group.items.length}条）`;
    const lastRow = cursor - 1;
    // 合并区内每一行都要留一个带边框的占位单元格
    for (let r = startRow; r <= lastRow; r++) {
      rows[r - 1].cells[0] = {
        value: r === startRow ? label : '',
        style: centerBody,
      };
    }
    if (lastRow > startRow) {
      merges.push(`A${startRow}:A${lastRow}`);
    }
  }

  // ---- 末行: 免责说明 ----
  // cursor 指向「下一行要写的行号」, 所以末行行号就是 cursor
  const footRow = cursor;
  const footStyle = {
    size: 10,
    color: 'FF808080',
    align: 'left' as const,
    valign: 'middle' as const,
  };
  rows.push({
    cells: [
      {
        value: `*本报告由「众泉AI+合同审核」于 ${input.reviewDate.toISOString().slice(0, 10)} 生成，仅供参考，不构成法律意见`,
        style: footStyle,
      },
      { style: footStyle },
      { style: footStyle },
      { style: footStyle },
      { style: footStyle },
    ],
  });
  merges.push(`A${footRow}:E${footRow}`);

  return {
    name: sheetName,
    columns: COL_WIDTHS,
    rows,
    merges,
    freezeRows: 2,
    showGridLines: false,
  };
}

/** 单份合同的审核报告 */
export async function generateReviewReportXlsx(input: ContractExportInput): Promise<Buffer> {
  return buildXlsx([buildReportSheet('审核报告', input)]);
}

/** 批量: 每份合同一个 sheet, 合并为一个 xlsx */
export async function generateBatchReviewXlsx(
  items: Array<{ name: string; input: ContractExportInput }>,
): Promise<Buffer> {
  const used = new Set<string>();
  const sheets: XlsxSheet[] = items.map(({ name, input }, i) => {
    let sheet = safeSheetName(name, `合同${i + 1}`);
    // 重名去重
    let n = 2;
    while (used.has(sheet)) {
      sheet = safeSheetName(`${name}-${n}`, `合同${i + 1}`);
      n++;
    }
    used.add(sheet);
    return buildReportSheet(sheet, input);
  });
  return buildXlsx(sheets);
}

export { safeSheetName };
