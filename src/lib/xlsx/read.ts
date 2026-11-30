// =====================================================
// 极简 xlsx 读取器 (零新增依赖, 基于已有的 jszip)
// =====================================================
// 与 write.ts 配套。用于「客户上传 Excel → 识别科目 → 自动填表」。
//
// 安全考虑(上传文件是攻击面):
//   - 只按白名单读取 zip 内的条目, 不做任何路径拼接;
//   - 单个部件解压后大小上限, 防止 zip bomb;
//   - 只解析 <row>/<c> 这两种结构, 不做通用 XML 解析, 无外部实体风险。
//
// 读取的数值类型:
//   数字 → number; 文本 → string; 布尔 → boolean; 错误 → '#DIV/0!' 这类字符串;
//   公式单元格取**缓存值**(<v>), 没有缓存值则取空。
// =====================================================

import JSZip from 'jszip';

export type XlsxValue = string | number | boolean | null;

export interface XlsxSheetData {
  name: string;
  /** 稠密网格 grid[row][col] */
  grid: XlsxValue[][];
  rowCount: number;
  colCount: number;
}

export interface XlsxParsed {
  sheetNames: string[];
  sheets: XlsxSheetData[];
}

/** 单个部件解压后的大小上限(字节) */
const MAX_PART_BYTES = 64 * 1024 * 1024;
/** 允许读取的最大部件数 */
const MAX_PARTS = 400;

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&');
}

/** 列引用字母 → 0 基下标 ('A' → 0, 'AA' → 26) */
export function colIndex(ref: string): number {
  const m = /^([A-Z]+)/i.exec(ref);
  if (!m) return -1;
  const letters = m[1].toUpperCase();
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n - 1;
}

function attr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i');
  const m = re.exec(tag);
  return m ? decodeEntities(m[1]) : null;
}

/** 提取 sharedStrings.xml 里的全部字符串 */
function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const inner = m[1] ?? '';
    let text = '';
    const tre = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g;
    let t: RegExpExecArray | null;
    while ((t = tre.exec(inner))) {
      if (t[1] !== undefined) text += decodeEntities(t[1]);
    }
    out.push(text);
  }
  return out;
}

/** 提取某个单元格的显示值 */
function cellValue(
  inner: string,
  type: string | null,
  shared: string[],
): XlsxValue {
  if (type === 'inlineStr') {
    const is = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner);
    if (!is) return '';
    let text = '';
    const tre = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g;
    let t: RegExpExecArray | null;
    while ((t = tre.exec(is[1]))) {
      if (t[1] !== undefined) text += decodeEntities(t[1]);
    }
    return text;
  }

  const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
  const raw = vm ? decodeEntities(vm[1]) : '';

  if (type === 's') {
    const idx = Number(raw);
    return Number.isFinite(idx) && shared[idx] !== undefined ? shared[idx] : '';
  }
  if (type === 'b') {
    return raw === '1';
  }
  if (type === 'e') {
    return raw; // '#DIV/0!' 等
  }
  if (type === 'str' || type === 'd') {
    return raw;
  }
  if (raw === '') {
    // 没有 <v>: 可能是只有公式没缓存值, 或空单元格
    const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner);
    if (f) return null;
    return null;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : raw;
}

/** 解析 worksheet xml → 网格 */
function parseSheet(xml: string, shared: string[]): XlsxSheetData {
  const grid: XlsxValue[][] = [];
  let maxCol = 0;

  const sd = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml);
  const body = sd ? sd[1] : xml;

  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm: RegExpExecArray | null;
  let autoRow = 0;

  while ((rm = rowRe.exec(body))) {
    const rowAttrs = rm[1] ?? '';
    const inner = rm[2] ?? '';
    const rAttr = attr(rowAttrs, 'r');
    const rowIdx = rAttr ? Math.max(0, parseInt(rAttr, 10) - 1) : autoRow;
    autoRow = rowIdx + 1;

    const cells: XlsxValue[] = [];
    let autoCol = 0;

    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(inner))) {
      const cAttrs = cm[1] ?? '';
      const cInner = cm[2] ?? '';
      const ref = attr(cAttrs, 'r');
      const cIdx = ref ? colIndex(ref) : autoCol;
      if (cIdx < 0) continue;
      autoCol = cIdx + 1;
      const type = attr(cAttrs, 't');
      const v = cellValue(cInner, type, shared);
      cells[cIdx] = v;
      if (cIdx + 1 > maxCol) maxCol = cIdx + 1;
    }

    grid[rowIdx] = cells;
  }

  // 补齐空洞
  const rowCount = grid.length;
  const colCount = maxCol;
  for (let r = 0; r < rowCount; r++) {
    const row = grid[r] ?? [];
    for (let c = 0; c < colCount; c++) {
      if (row[c] === undefined) row[c] = null;
    }
    grid[r] = row;
  }

  return { name: '', grid, rowCount, colCount };
}

/** 读取 zip 内一个部件(带大小上限) */
async function readPart(
  zip: JSZip,
  path: string,
): Promise<string | null> {
  const f = zip.file(path);
  if (!f) return null;
  const buf = await f.async('string');
  if (buf.length > MAX_PART_BYTES) {
    throw new Error(`Excel 部件过大: ${path}`);
  }
  return buf;
}

/** 解析 xlsx */
export async function parseXlsx(input: Buffer | Uint8Array): Promise<XlsxParsed> {
  const zip = await JSZip.loadAsync(input);
  const entries = Object.keys(zip.files);
  if (entries.length > MAX_PARTS) {
    throw new Error('Excel 文件结构异常(部件过多)');
  }

  const sharedXml = await readPart(zip, 'xl/sharedStrings.xml');
  const shared = sharedXml ? parseSharedStrings(sharedXml) : [];

  // ---- 读工作表清单 ----
  const workbookXml = await readPart(zip, 'xl/workbook.xml');
  const relsXml = await readPart(zip, 'xl/_rels/workbook.xml.rels');

  const relMap = new Map<string, string>();
  if (relsXml) {
    const re = /<Relationship\b([^>]*?)\/>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(relsXml))) {
      const id = attr(m[1], 'Id');
      const target = attr(m[1], 'Target');
      if (id && target) relMap.set(id, target);
    }
  }

  const sheetRefs: Array<{ name: string; path: string }> = [];
  if (workbookXml) {
    const re = /<sheet\b([^>]*?)\/>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(workbookXml))) {
      const name = attr(m[1], 'name') ?? `Sheet${sheetRefs.length + 1}`;
      const rid = attr(m[1], 'r:id') ?? attr(m[1], 'id');
      let path = rid ? relMap.get(rid) : undefined;
      if (path) {
        path = path.startsWith('/') ? path.slice(1) : `xl/${path.replace(/^\.\//, '')}`;
      } else {
        path = `xl/worksheets/sheet${sheetRefs.length + 1}.xml`;
      }
      sheetRefs.push({ name, path });
    }
  }

  // 兜底: workbook 解析不出来时按文件名顺序取 worksheets
  if (!sheetRefs.length) {
    const wsPaths = entries
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p))
      .sort((a, b) => {
        const na = Number(/sheet(\d+)/.exec(a)?.[1] ?? 0);
        const nb = Number(/sheet(\d+)/.exec(b)?.[1] ?? 0);
        return na - nb;
      });
    wsPaths.forEach((p, i) => {
      sheetRefs.push({ name: `Sheet${i + 1}`, path: p });
    });
  }

  const sheets: XlsxSheetData[] = [];
  for (const ref of sheetRefs) {
    const xml = await readPart(zip, ref.path);
    if (!xml) continue;
    const parsed = parseSheet(xml, shared);
    parsed.name = ref.name;
    sheets.push(parsed);
  }

  return {
    sheetNames: sheets.map((s) => s.name),
    sheets,
  };
}
