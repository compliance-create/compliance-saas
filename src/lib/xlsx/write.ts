// =====================================================
// 极简 xlsx 写入器 (零新增依赖, 基于已有的 jszip)
// =====================================================
// 为什么不用 exceljs:
//   exceljs 传递依赖 uuid(<11.1.1), 命中 GHSA-w5hq-g745-h8pq
//   (CWE-787 越界写, CVSS 7.5), npm audit 一直报 moderate 且无上游修复。
//   本项目硬约束「不引入有漏洞的依赖」, 所以自己写。
//
// 产出的是标准 OOXML, Excel / WPS / LibreOffice / SheetJS 均可直接打开。
// 支持: 多工作表 / 合并单元格 / 列宽行高 / 边框填充对齐 / 单元格内富文本 runs。
//
// 设计要点:
//   - 字符串一律用 inlineStr, 不建 sharedStrings —— 少一张表、少一个索引坑,
//     富文本 runs 直接挂在 <is> 下, Excel 打开就是想要的效果。
//   - 样式按「组合键」去重, 只把用到的 font/fill/border/xf 写进 styles.xml。
// =====================================================

import JSZip from 'jszip';

export interface XlsxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  size?: number; // 磅
  color?: string; // 6 位或 8 位十六进制, 如 'FF0000' / '0000FF'
}

export interface XlsxCellStyle {
  bold?: boolean;
  italic?: boolean;
  size?: number;
  color?: string;
  fill?: string; // 纯色填充
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  wrapText?: boolean;
  border?: boolean;
  borderColor?: string;
  numFmt?: string;
  /** 缩进级别(Excel 单元格缩进), 报表里做层级用 */
  indent?: number;
}

export interface XlsxCell {
  value?: string | number | null;
  /** 富文本: 有 runs 时忽略 value */
  runs?: XlsxRun[];
  style?: XlsxCellStyle;
}

export interface XlsxRow {
  height?: number;
  cells: XlsxCell[];
}

export interface XlsxSheet {
  name: string;
  /** 各列宽度 */
  columns?: number[];
  rows: XlsxRow[];
  /** 合并区域, 如 'A1:E1' */
  merges?: string[];
  /** 冻结前 N 行 */
  freezeRows?: number;
  showGridLines?: boolean;
}

// ---------------- 工具 ----------------

function escapeXml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // 去掉 XML 1.0 不允许的控制字符
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function normColor(c?: string): string | null {
  if (!c) return null;
  const s = String(c).replace(/^#/, '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(s) && !/^[0-9a-fA-F]{8}$/.test(s)) return null;
  return s.length === 6 ? `FF${s.toUpperCase()}` : s.toUpperCase();
}

/** 列序号 → 列名 (0 → A, 25 → Z, 26 → AA) */
export function colName(index: number): string {
  let n = index;
  let s = '';
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** 工作表名规范化: ≤31 字符, 不能含 []:*?/\ */
export function safeSheetName(name: string, fallback = 'Sheet1'): string {
  const cleaned = (name || '')
    .replace(/\.(docx?|pdf|txt|xlsx?)$/i, '')
    .replace(/[[\]:*?/\\]/g, '_')
    .trim();
  const base = cleaned || fallback;
  return base.slice(0, 31);
}

function styleKey(s: XlsxCellStyle | undefined): string {
  if (!s) return '';
  return [
    s.bold ? 1 : 0,
    s.italic ? 1 : 0,
    s.size ?? '',
    normColor(s.color) ?? '',
    normColor(s.fill) ?? '',
    s.align ?? '',
    s.valign ?? '',
    s.wrapText ? 1 : 0,
    s.border ? 1 : 0,
    normColor(s.borderColor) ?? '',
    s.numFmt ?? '',
    s.indent ?? '',
  ].join('|');
}

// ---------------- styles.xml 构建 ----------------

interface StyleBook {
  fonts: string[];
  fills: string[];
  borders: string[];
  xfs: string[];
  fontIndex: Map<string, number>;
  fillIndex: Map<string, number>;
  borderIndex: Map<string, number>;
  xfIndex: Map<string, number>;
  numFmts: string[];
  numFmtIndex: Map<string, number>;
}

function newStyleBook(): StyleBook {
  const fonts = [
    '<font><sz val="11"/><color theme="1"/><name val="宋体"/><charset val="134"/></font>',
  ];
  const fills = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  return {
    fonts,
    fills,
    borders,
    xfs: ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'],
    fontIndex: new Map([[fonts[0], 0]]),
    fillIndex: new Map([[fills[0], 0], [fills[1], 1]]),
    borderIndex: new Map([[borders[0], 0]]),
    xfIndex: new Map([['', 0]]),
    numFmts: [],
    numFmtIndex: new Map(),
  };
}

function fontXml(r: {
  bold?: boolean; italic?: boolean; strike?: boolean; size?: number; color?: string;
}): string {
  let x = '<font>';
  if (r.bold) x += '<b/>';
  if (r.italic) x += '<i/>';
  if (r.strike) x += '<strike/>';
  x += `<sz val="${r.size ?? 11}"/>`;
  const c = normColor(r.color);
  x += c ? `<color rgb="${c}"/>` : '<color theme="1"/>';
  x += '<name val="宋体"/><charset val="134"/></font>';
  return x;
}

function registerFont(book: StyleBook, xml: string): number {
  const hit = book.fontIndex.get(xml);
  if (hit !== undefined) return hit;
  const id = book.fonts.length;
  book.fonts.push(xml);
  book.fontIndex.set(xml, id);
  return id;
}

function registerFill(book: StyleBook, color: string): number {
  const xml = `<fill><patternFill patternType="solid"><fgColor rgb="${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const hit = book.fillIndex.get(xml);
  if (hit !== undefined) return hit;
  const id = book.fills.length;
  book.fills.push(xml);
  book.fillIndex.set(xml, id);
  return id;
}

function registerBorder(book: StyleBook, color: string): number {
  const c = normColor(color) ?? 'FFBFBFBF';
  const xml = `<border><left style="thin"><color rgb="${c}"/></left><right style="thin"><color rgb="${c}"/></right><top style="thin"><color rgb="${c}"/></top><bottom style="thin"><color rgb="${c}"/></bottom><diagonal/></border>`;
  const hit = book.borderIndex.get(xml);
  if (hit !== undefined) return hit;
  const id = book.borders.length;
  book.borders.push(xml);
  book.borderIndex.set(xml, id);
  return id;
}

function registerNumFmt(book: StyleBook, code: string): number {
  const hit = book.numFmtIndex.get(code);
  if (hit !== undefined) return hit;
  // 自定义格式从 164 开始
  const id = 164 + book.numFmts.length;
  book.numFmts.push(code);
  book.numFmtIndex.set(code, id);
  return id;
}

/** 把样式登记进 styleBook, 返回 cellXfs 的下标 */
function registerStyle(book: StyleBook, style: XlsxCellStyle | undefined): number {
  const key = styleKey(style);
  const hit = book.xfIndex.get(key);
  if (hit !== undefined) return hit;

  const s: XlsxCellStyle = style ?? {};
  const fontId = registerFont(book, fontXml({
    bold: s.bold,
    italic: s.italic,
    strike: false,
    size: s.size,
    color: s.color,
  }));
  const fillId = s.fill ? registerFill(book, normColor(s.fill) ?? 'FFEFEFEF') : 0;
  const borderId = s.border ? registerBorder(book, s.borderColor ?? 'FFBFBFBF') : 0;
  const numFmtId = s.numFmt ? registerNumFmt(book, s.numFmt) : 0;

  const alignParts: string[] = [];
  if (s.align) alignParts.push(`horizontal="${s.align}"`);
  if (s.valign) alignParts.push(`vertical="${s.valign}"`);
  if (s.wrapText) alignParts.push('wrapText="1"');
  if (s.indent) alignParts.push(`indent="${s.indent}"`);

  let xf = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"`;
  xf += ' applyFont="1"';
  if (fillId) xf += ' applyFill="1"';
  if (borderId) xf += ' applyBorder="1"';
  if (numFmtId) xf += ' applyNumberFormat="1"';
  if (alignParts.length) {
    xf += ' applyAlignment="1"';
    xf += `><alignment ${alignParts.join(' ')}/></xf>`;
  } else {
    xf += '/>';
  }

  const id = book.xfs.length;
  book.xfs.push(xf);
  book.xfIndex.set(key, id);
  return id;
}

// ---------------- worksheet 构建 ----------------

function cellXml(ref: string, cell: XlsxCell, book: StyleBook): string {
  const styleId = registerStyle(book, cell.style);
  const sAttr = styleId ? ` s="${styleId}"` : '';

  if (cell.runs && cell.runs.length) {
    const runs = cell.runs
      .map((r) => {
        const rPr =
          '<rPr>' +
          (r.bold ? '<b/>' : '') +
          (r.italic ? '<i/>' : '') +
          (r.strike ? '<strike/>' : '') +
          `<sz val="${r.size ?? 11}"/>` +
          `<color rgb="${normColor(r.color) ?? 'FF000000'}"/>` +
          '<rFont val="宋体"/><charset val="134"/>' +
          '</rPr>';
        return `<r>${rPr}<t xml:space="preserve">${escapeXml(r.text)}</t></r>`;
      })
      .join('');
    return `<c r="${ref}"${sAttr} t="inlineStr"><is>${runs}</is></c>`;
  }

  const v = cell.value;
  if (v === null || v === undefined || v === '') {
    // 空单元格: 只有样式(合并区域里其它格子需要保留边框)
    return styleId ? `<c r="${ref}"${sAttr}/>` : '';
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return styleId ? `<c r="${ref}"${sAttr}/>` : '';
    return `<c r="${ref}"${sAttr}><v>${v}</v></c>`;
  }
  return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(v))}</t></is></c>`;
}

function sheetXml(sheet: XlsxSheet, book: StyleBook): string {
  const rowsXml = sheet.rows
    .map((row, r) => {
      const cells = row.cells
        .map((cell, c) => cellXml(`${colName(c)}${r + 1}`, cell, book))
        .join('');
      if (!cells) return '';
      const hAttr = row.height ? ` ht="${row.height}" customHeight="1"` : '';
      return `<row r="${r + 1}"${hAttr}>${cells}</row>`;
    })
    .join('');

  const maxCols = sheet.rows.reduce((m, row) => Math.max(m, row.cells.length), 0);
  const maxRows = sheet.rows.length;

  const colsXml = sheet.columns && sheet.columns.length
    ? `<cols>${sheet.columns
        .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
        .join('')}</cols>`
    : '';

  const gridLines = sheet.showGridLines === false ? '0' : '1';
  const pane = sheet.freezeRows && sheet.freezeRows > 0
    ? `<pane ySplit="${sheet.freezeRows}" topLeftCell="A${sheet.freezeRows + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>`
    : '';

  const mergesXml = sheet.merges && sheet.merges.length
    ? `<mergeCells count="${sheet.merges.length}">${sheet.merges
        .map((m) => `<mergeCell ref="${escapeXml(m)}"/>`)
        .join('')}</mergeCells>`
    : '';

  const dim = maxRows && maxCols ? `A1:${colName(maxCols - 1)}${maxRows}` : 'A1';

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<dimension ref="${dim}"/>` +
    `<sheetViews><sheetView showGridLines="${gridLines}" workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    colsXml +
    `<sheetData>${rowsXml}</sheetData>` +
    mergesXml +
    `</worksheet>`
  );
}

function stylesXml(book: StyleBook): string {
  const numFmts = book.numFmts.length
    ? `<numFmts count="${book.numFmts.length}">${book.numFmts
        .map((c, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escapeXml(c)}"/>`)
        .join('')}</numFmts>`
    : '';
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    numFmts +
    `<fonts count="${book.fonts.length}">${book.fonts.join('')}</fonts>` +
    `<fills count="${book.fills.length}">${book.fills.join('')}</fills>` +
    `<borders count="${book.borders.length}">${book.borders.join('')}</borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${book.xfs.length}">${book.xfs.join('')}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
}

/** 生成 xlsx 文件 Buffer */
export async function buildXlsx(sheets: XlsxSheet[]): Promise<Buffer> {
  if (!sheets.length) throw new Error('buildXlsx: 至少需要一个工作表');

  const book = newStyleBook();
  const usedNames = new Set<string>();
  const sheetXmls = sheets.map((sheet, i) => {
    let name = safeSheetName(sheet.name, `Sheet${i + 1}`);
    let n = 2;
    while (usedNames.has(name)) {
      name = safeSheetName(`${sheet.name}-${n}`, `Sheet${i + 1}`);
      n++;
    }
    usedNames.add(name);
    return { name, xml: sheetXml(sheet, book) };
  });

  const zip = new JSZip();

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheetXmls
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('') +
    `</Types>`;
  zip.file('[Content_Types].xml', contentTypes);

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`,
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>${sheetXmls
        .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('')}</sheets>` +
      `</workbook>`,
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheetXmls
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join('') +
      `<Relationship Id="rId${sheetXmls.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`,
  );

  sheetXmls.forEach((s, i) => {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, s.xml);
  });

  zip.file('xl/styles.xml', stylesXml(book));

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return buf;
}
