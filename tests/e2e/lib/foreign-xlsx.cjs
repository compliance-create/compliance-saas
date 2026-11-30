// =====================================================
// 手写 xlsx 构造器 (不依赖本项目的 TS 写入器)
// =====================================================
// 为什么要手写: 服务端解析器如果只能读自家 write.ts 产出的文件,
// 那客户从 Excel / WPS / 在线表格导出的真实文件就可能读不出来。
// 这里用 jszip 按 OOXML 规范裸拼一份, 格式与自家写入器完全无关。
//
// 同时被本地预校验脚本和公网 E2E 脚本引用 —— 保证"上传的那份文件"只有一份定义。
const path = require('path');

const JSZip = require(path.join(__dirname, '..', '..', '..', 'node_modules', 'jszip'));

function colLetter(n) {
  let s = '';
  n += 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function xmlEsc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * 造一份最小但合法的 xlsx
 * @param {string} sheetName 工作表名
 * @param {Array<Array<string|number|boolean>>} rows 行数据
 */
async function buildForeignXlsx(sheetName, rows) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    + '</Types>');
  zip.file('_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '</Relationships>');
  zip.file('xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<sheets><sheet name="' + xmlEsc(sheetName) + '" sheetId="1" r:id="rId1"/></sheets>'
    + '</workbook>');
  zip.file('xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
    + '</Relationships>');

  const sheetRows = rows.map((cells, ri) => {
    const cs = cells.map((c, ci) => {
      const ref = colLetter(ci) + (ri + 1);
      if (typeof c === 'number') return '<c r="' + ref + '"><v>' + c + '</v></c>';
      if (typeof c === 'boolean') return '<c r="' + ref + '" t="b"><v>' + (c ? 1 : 0) + '</v></c>';
      return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(c) + '</t></is></c>';
    }).join('');
    return '<row r="' + (ri + 1) + '">' + cs + '</row>';
  }).join('');

  zip.file('xl/worksheets/sheet1.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetData>' + sheetRows + '</sheetData></worksheet>');

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** 待上传的样例报表: 典型的小微企业利润表(宽表), 带一个预测年 */
const SAMPLE_ROWS = [
  ['示例科技有限公司 - 利润表 (单位 : 万元)'],
  ['项目', '2022', '2023', '2024', '2025E'],
  ['营业收入', 1200, 1500, 1800, 2000],
  ['营业成本', -700, -800, -950, -1000],
  ['税金及附加', 12, 15, 18, 20],
  ['销售费用', 80, 100, 120, 130],
  ['管理费用', 60, 70, 80, 85],
  ['研发费用', 20, 30, 40, 45],
  ['财务费用', -5, -4, -3, -3],
  ['利润总额', 253, 377, 479, 520],
  ['所得税', 63.25, 94.25, 119.75, 130],
  ['净利润', 189.75, 282.75, 359.25, 390],
];

module.exports = { buildForeignXlsx, SAMPLE_ROWS };
