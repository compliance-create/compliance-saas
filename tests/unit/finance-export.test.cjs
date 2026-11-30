// ============================================================
// 财务模型 · 导出 Excel 回归 (2026-11-15)
// ============================================================
// 用法: node finance-export.test.cjs <项目根> <UI 编译输出目录>
//
// 守三条线:
//   1. **数字不是字符串** —— 金额/比率必须是 number, 否则客户在 Excel 里
//      没法求和、没法排序、没法再算, 这份文件就是废的。
//   2. **单位不缩放** —— 引擎的数就是模型单位下的原值。导出要是偷偷除一次
//      单位系数, 3400 万元会变成 0.34 万元(2026-11-15 修掉的旧 bug)。
//      2026-11-15 实测过: 屏幕指标卡把 3400 万元显示成「0.34 万元」, 差 1 万倍。
//   3. **屏幕与导出同源** —— 把 FinanceDashboard 真的 SSR 渲染出来,
//      抓屏幕上的数字, 跟导出文件里的数字逐个比。
//      这条最重要: 口径漂移了客户拿着文件跟页面对不上, 比没有导出更糟。
//
// 另: 用 jszip 直接拆开 OOXML 看 XML, 不靠自家读取器 ——
//     「自家写自家读」什么都证明不了(AGENTS.md 第 15 条)。
// ============================================================
const path = require('path');
const fs = require('fs');
const Module = require('module');

const ROOT = process.argv[2] || path.resolve(__dirname, '../..');
const OUT = process.argv[3] || path.join(__dirname, 'ui-out');

// 编译产物在临时目录里, 裸模块名解析不到
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === 'next/link') return path.join(__dirname, 'stub-next-link.cjs');
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(OUT, request.slice(2)), ...args);
  }
  return origResolve.call(this, request, ...args);
};

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ✗ ' + msg + (extra !== undefined ? '   → ' + extra : '')); }
}

function load(rel) {
  const p = path.join(OUT, rel);
  if (!fs.existsSync(p)) throw new Error('找不到编译产物: ' + p);
  return require(p);
}

(async () => {
  try {
    const { runFinanceModel } = load('lib/finance/engine.js');
    const { buildFinanceExportSheets, buildFinanceExportBuffer, exportFileName } =
      load('lib/finance/export.js');
    const { ASSET_KEYS, LIABILITY_KEYS, EQUITY_KEYS, ACCOUNT_MAP } =
      load('lib/finance/accounts.js');

    // ---------------- 测试数据 ----------------
    // 单位「万元」: 关键就是让单位系数 ≠ 1, 缩放 bug 一眼就能被抓到
    const values = {
      revenue: { 2023: 3400, 2024: 3900 },
      cogs: { 2023: 1800, 2024: 2000 },
      selling_expense: { 2023: 400, 2024: 450 },
      admin_expense: { 2023: 300, 2024: 320 },
      cash: { 2023: 500, 2024: 600 },
      accounts_receivable: { 2023: 600, 2024: 700 },
      accounts_payable: { 2023: 400, 2024: 450 },
      fixed_assets: { 2023: 1000, 2024: 1000 },
      share_capital: { 2023: 500, 2024: 500 },
      retained_earnings: { 2023: 200, 2024: 250 },
      short_term_debt: { 2023: 300, 2024: 300 },
    };
    const model = {
      name: '测试商贸公司 2026 经营预测',
      unit: '万元',
      years: ['2023', '2024'],
      values,
      assumptions: { forecast_years: 2, revenue_growth: 'auto' },
    };
    const result = runFinanceModel({ values }, model.assumptions);

    const sheets = buildFinanceExportSheets({ model, result });
    const byName = {};
    for (const s of sheets) byName[s.name] = s;

    console.log('▶ 工作表结构');
    ok(sheets.length === 11, '一共 11 张工作表', sheets.length);
    ok(
      sheets.map((s) => s.name).join(',') ===
        '经营看板,利润表,资产负债表,现金流量表,经营指标,预测假设,收入驱动线,合规敞口,风险诊断,录入数据,行业适配',
      '工作表名与顺序固定',
      sheets.map((s) => s.name).join(','),
    );
    ok(
      sheets.every((s) => Array.isArray(s.rows) && s.rows.length > 0),
      '每张表都有内容行',
    );
    ok(
      sheets.every((s) => s.name.length <= 31),
      '工作表名不超 31 字符(Excel 限制)',
    );

    // ---------------- 取数 helper ----------------
    function findRow(sheet, label) {
      return sheet.rows.find((r) => r.cells[0] && r.cells[0].value === label);
    }
    function rowValues(row) {
      return row ? row.cells.slice(1).map((c) => c.value) : [];
    }
    function headerRow(sheet, firstLabel) {
      return sheet.rows.find((r) => r.cells[0] && r.cells[0].value === firstLabel);
    }

    console.log('');
    console.log('▶ 金额必须是数字, 而且不缩放');
    const incomeSheet = byName['利润表'];
    const incomeHeader = headerRow(incomeSheet, '科目');
    const revenueRow = findRow(incomeSheet, '营业收入');
    const revenueVals = rowValues(revenueRow);
    ok(!!revenueRow, '利润表有营业收入行');
    ok(
      revenueVals.length === result.rows.length,
      '营业收入行的列数 = 年份数',
      revenueVals.length + ' vs ' + result.rows.length,
    );
    ok(
      revenueVals.every((v) => typeof v === 'number'),
      '营业收入是数字, 不是字符串',
      JSON.stringify(revenueVals),
    );
    ok(
      revenueVals[0] === 3400,
      '历史年营业收入 = 录入原值 3400(没有被 ÷1e4)',
      revenueVals[0],
    );
    ok(revenueVals[1] === 3900, '第二年营业收入 = 3900', revenueVals[1]);
    ok(
      revenueRow.cells[1].style.numFmt === '#,##0.00',
      '金额带千分位数字格式',
      revenueRow.cells[1].style.numFmt,
    );
    ok(
      revenueVals[0] === result.rows[0].income.revenue,
      '导出的营业收入 = 引擎输出的原值(同源)',
      revenueVals[0] + ' vs ' + result.rows[0].income.revenue,
    );

    console.log('');
    console.log('▶ 比率写成比值 + 百分比格式');
    const indSheet = byName['经营指标'];
    const gmRow = findRow(indSheet, '毛利率');
    const gmVals = rowValues(gmRow);
    ok(!!gmRow, '经营指标有毛利率行');
    ok(gmVals.every((v) => typeof v === 'number' || v === null), '毛利率是数字');
    ok(
      Math.abs(gmVals[0] - result.rows[0].indicators.gross_margin) < 1e-12,
      '毛利率 = 引擎比值',
      gmVals[0],
    );
    ok(
      gmRow.cells[1].style.numFmt === '0.0%',
      '毛利率用 0.0% 格式(Excel 里显示 46.3%, 点进去还是 0.463)',
      gmRow.cells[1].style.numFmt,
    );
    ok(
      gmVals.every((v) => v === null || (v >= -1 && v <= 1)),
      '比率是比值不是百分数(不会冒出 46.3 这种)',
      JSON.stringify(gmVals),
    );

    console.log('');
    console.log('▶ 预测年标记');
    const headerVals = incomeHeader.cells.slice(1).map((c) => c.value);
    ok(
      headerVals[0] === '2023' && headerVals[1] === '2024',
      '历史年份原样列头',
      JSON.stringify(headerVals),
    );
    ok(
      headerVals.slice(2).every((v) => typeof v === 'string' && v.endsWith('E')),
      '预测年份带 E',
      JSON.stringify(headerVals),
    );
    ok(
      incomeHeader.cells[3].style.fill === 'FEFCE8',
      '预测列表头有浅底色(与屏幕一致)',
      incomeHeader.cells[3].style.fill,
    );
    ok(
      incomeHeader.cells[1].style.fill === 'F2F2F2',
      '历史列表头是灰底',
      incomeHeader.cells[1].style.fill,
    );

    console.log('');
    console.log('▶ 勾稽校验行');
    const dash = byName['经营看板'];
    ok(
      !!findRow(dash, '资产 − 负债 − 所有者权益'),
      '经营看板有资产负债勾稽校验行',
    );
    ok(
      !!findRow(dash, '现金流量表推导期末现金 − 资产负债表货币资金'),
      '经营看板有现金勾稽校验行',
    );
    ok(
      !!findRow(byName['资产负债表'], '校验: 资产 − 负债 − 所有者权益'),
      '资产负债表有校验行',
    );

    console.log('');
    console.log('▶ 资产负债表不能漏科目');
    const balSheet = byName['资产负债表'];
    const balLabels = balSheet.rows
      .map((r) => (r.cells[0] ? r.cells[0].value : null))
      .filter((v) => typeof v === 'string');
    const missingAssets = ASSET_KEYS.filter(
      (k) => !balLabels.includes(ACCOUNT_MAP.get(k).label),
    );
    ok(missingAssets.length === 0, '资产科目一个不缺', missingAssets.join(','));
    const missingLiab = LIABILITY_KEYS.filter(
      (k) => !balLabels.includes(ACCOUNT_MAP.get(k).label),
    );
    ok(missingLiab.length === 0, '负债科目一个不缺', missingLiab.join(','));
    const missingEquity = EQUITY_KEYS.filter(
      (k) => !balLabels.includes(ACCOUNT_MAP.get(k).label),
    );
    ok(missingEquity.length === 0, '权益科目一个不缺', missingEquity.join(','));
    ok(
      balLabels.includes('资产合计') &&
        balLabels.includes('负债合计') &&
        balLabels.includes('所有者权益合计'),
      '三段合计都在',
    );

    console.log('');
    console.log('▶ 屏幕与导出同源(把 Dashboard 真渲染出来比)');
    const React = require('react');
    const { renderToStaticMarkup } = require('react-dom/server');
    const { FinanceDashboard } = load('components/finance/FinanceDashboard.js');
    const html = renderToStaticMarkup(
      React.createElement(FinanceDashboard, { result, unit: model.unit, loading: false }),
    );

    function cardValue(label) {
      const re = new RegExp(
        '<div class="text-xs text-slate-500">' +
          label +
          '</div><div class="[^"]*">([^<]*)</div>',
      );
      const m = re.exec(html);
      return m ? m[1] : null;
    }
    function tableRow(label) {
      const re = new RegExp(
        '<td class="py-2 pr-3 text-ink-700">' +
          label +
          '</td>((?:<td[^>]*>[^<]*<\\/td>)*)',
      );
      const m = re.exec(html);
      if (!m) return null;
      const vals = [];
      const tre = /<td[^>]*>([^<]*)<\/td>/g;
      let t;
      while ((t = tre.exec(m[1]))) vals.push(t[1]);
      return vals;
    }
    function toNum(s) {
      if (s === null || s === undefined) return null;
      const cleaned = String(s).replace(/,/g, '').replace(/[^0-9.\-]/g, '');
      if (!cleaned || cleaned === '-') return null;
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : null;
    }

    const screenRevenue = toNum(cardValue('营业收入'));
    // 看板指标卡的口径 = **最后一个预测年**(不是第一年), 导出必须一样
    const focusRow = result.rows.filter((r) => r.forecast).pop() || result.rows[result.rows.length - 1];
    const dashRevenue = rowValues(findRow(dash, '营业收入'))[0];
    ok(
      dashRevenue === focusRow.income.revenue,
      '导出经营看板的营业收入 = 最后一个预测年的引擎值',
      dashRevenue + ' vs ' + focusRow.income.revenue,
    );
    ok(
      Math.abs(screenRevenue - dashRevenue) < 0.01,
      '屏幕营业收入 == 导出营业收入(屏幕最多显示 2 位小数, 导出保留全精度)',
      screenRevenue + ' vs ' + dashRevenue,
    );
    ok(
      screenRevenue === Math.round(focusRow.income.revenue * 100) / 100 ||
        screenRevenue === focusRow.income.revenue,
      '屏幕营业收入显示的是原值(没有被 ÷1e4)',
      screenRevenue,
    );
    ok(
      Math.abs(screenRevenue - 3400) > 1,
      '这一项确实取的是预测年(不是 2023 的 3400), 免得测试变成恒真',
      screenRevenue,
    );

    const screenMargin = cardValue('毛利率');
    ok(
      screenMargin !== null && screenMargin.includes('%'),
      '屏幕毛利率带百分号',
      screenMargin,
    );
    const dashMargin = rowValues(findRow(dash, '毛利率'))[0];
    ok(
      Math.abs(dashMargin - focusRow.indicators.gross_margin) < 1e-12,
      '导出毛利率 = 最后一个预测年的引擎比值',
      dashMargin,
    );
    ok(
      Math.abs(toNum(screenMargin) - dashMargin * 100) < 0.05,
      '屏幕毛利率 == 导出毛利率(同一个比值)',
      screenMargin + ' vs ' + dashMargin,
    );

    const screenTable = tableRow('营业收入');
    ok(!!screenTable, '屏幕逐年明细里有营业收入行');
    ok(
      screenTable && toNum(screenTable[0]) === revenueVals[0],
      '屏幕逐年明细 == 导出逐年明细',
      JSON.stringify(screenTable) + ' vs ' + JSON.stringify(revenueVals),
    );
    ok(
      toNum(screenTable[0]) === 3400,
      '逐年明细第一列就是 3400(单位不缩放, 旧 bug 会显示成 0.34)',
      JSON.stringify(screenTable),
    );

    console.log('');
    console.log('▶ 合规敞口表(填了敞口才有对照, 没填也要有表不能少)');
    // 没填敞口: 表在, 但要明确告诉客户怎么用
    const cmpSheet0 = byName['合规敞口'];
    const cmpLabels0 = cmpSheet0.rows
      .map((r) => (r.cells[0] ? r.cells[0].value : null))
      .filter((v) => typeof v === 'string');
    ok(
      cmpLabels0.some((v) => v.includes('没有填')),
      '没填敞口时给出提示, 不是空白表',
      JSON.stringify(cmpLabels0.slice(0, 6)),
    );

    // 填了敞口: 两个情景的数字必须在表里
    const cmpAssumptions = {
      forecast_years: 2,
      revenue_growth: 'auto',
      compliance: { annual_exposure: 300, remediation: 500, label: '劳动用工合规 · 2026-03' },
    };
    const cmpResult = runFinanceModel({ values }, cmpAssumptions);
    const cmpModel = {
      ...model,
      assumptions: cmpAssumptions,
    };
    const cmpSheets = buildFinanceExportSheets({ model: cmpModel, result: cmpResult });
    const cmpSheet = cmpSheets.find((s) => s.name === '合规敞口');
    ok(!!cmpSheet, '合规敞口表存在');
    const cmpLabels = cmpSheet.rows
      .map((r) => (r.cells[0] ? r.cells[0].value : null))
      .filter((v) => typeof v === 'string');
    ok(
      cmpLabels.includes('不整改 · 期末现金') &&
        cmpLabels.includes('不整改 · 现金缺口') &&
        cmpLabels.includes('整改后 · 期末现金') &&
        cmpLabels.includes('整改后 · 现金缺口'),
      '两个情景的逐年行都在',
      JSON.stringify(cmpLabels),
    );
    const unmitRow = findRow(cmpSheet, '不整改 · 期末现金');
    const mitRow = findRow(cmpSheet, '整改后 · 期末现金');
    const unmitVals = rowValues(unmitRow);
    const mitVals = rowValues(mitRow);
    ok(
      unmitVals.length === cmpResult.rows.filter((r) => r.forecast).length,
      '逐年对照的列数 = 预测年数',
      unmitVals.length,
    );
    ok(
      unmitVals.every((v) => typeof v === 'number'),
      '不整改情景的现金是数字',
      JSON.stringify(unmitVals),
    );
    // ⚠ 只有**第二年起**才能断言「整改后 > 不整改」:
    //   第一年整改后要先掏整改投入(500), 可能比不整改还低。
    ok(
      mitVals.slice(1).every((v, i) => v > unmitVals[i + 1]),
      '第二年起整改后的现金高于不整改',
      JSON.stringify(mitVals) + ' vs ' + JSON.stringify(unmitVals),
    );
    ok(
      mitVals[0] < unmitVals[0],
      '第一年整改后更低(要先掏整改投入 500)',
      JSON.stringify(mitVals) + ' vs ' + JSON.stringify(unmitVals),
    );
    ok(
      Math.abs(unmitVals[0] - cmpResult.compliance.unmitigated.cashByYear[cmpResult.forecastYears[0]]) < 1e-9,
      '导出的不整改现金 = 引擎算的值(同源)',
      unmitVals[0],
    );
    ok(
      cmpSheet.rows.some((r) =>
        r.cells.some((c) => c.value === '整改回本'),
      ),
      '表里有整改回本的结论',
    );
    ok(
      cmpSheet.rows.some((r) =>
        r.cells.some((c) => String(c.value).includes('第 2 个预测年')),
      ),
      '回本结论写的是引擎算出来的年数',
    );

    // 屏幕也要显示同一套数(同源): 把 Dashboard 真渲染出来比
    const cmpHtml = renderToStaticMarkup(
      React.createElement(FinanceDashboard, {
        result: cmpResult,
        unit: cmpModel.unit,
        loading: false,
      }),
    );
    ok(
      cmpHtml.includes('合规敞口与现金流缺口'),
      '屏幕上出现「合规敞口与现金流缺口」卡片',
    );
    ok(
      cmpHtml.includes('不整改 · 现金缺口') && cmpHtml.includes('整改后 · 期末现金'),
      '屏幕上出现两个情景的逐年行',
    );
    const screenUnmit = (() => {
      const re = new RegExp(
        '<td class="py-2 pr-3 text-ink-700">不整改 · 期末现金</td>' +
          '((?:<td[^>]*>[^<]*<\\/td>)*)',
      );
      const m = re.exec(cmpHtml);
      if (!m) return null;
      const vals = [];
      const tre = /<td[^>]*>([^<]*)<\/td>/g;
      let t;
      while ((t = tre.exec(m[1]))) vals.push(t[1]);
      return vals;
    })();
    ok(!!screenUnmit, '屏幕逐年对照里有「不整改 · 期末现金」行');
    ok(
      screenUnmit &&
        screenUnmit.length === unmitVals.length &&
        screenUnmit.every((v, i) => Math.abs(toNum(v) - unmitVals[i]) < 0.01),
      '屏幕的不整改现金 == 导出的不整改现金(同源)',
      JSON.stringify(screenUnmit) + ' vs ' + JSON.stringify(unmitVals),
    );

    console.log('');
    console.log('▶ 诊断与录入数据');
    const diagSheet = byName['风险诊断'];
    const diagHeaderIdx = diagSheet.rows.findIndex(
      (r) => r.cells[0] && r.cells[0].value === '级别',
    );
    const diagBody = diagSheet.rows
      .slice(diagHeaderIdx + 1)
      .filter((r) => r.cells[0] && r.cells[0].value);
    ok(
      diagBody.length === (result.diagnostics || []).length,
      '风险诊断条数 == 引擎诊断条数',
      diagBody.length + ' vs ' + (result.diagnostics || []).length,
    );

    const entrySheet = byName['录入数据'];
    const entryLabels = entrySheet.rows
      .map((r) => (r.cells[0] ? r.cells[0].value : null))
      .filter((v) => typeof v === 'string');
    ok(
      entryLabels.includes('营业收入') && entryLabels.includes('货币资金'),
      '录入数据表包含已录入科目',
    );
    ok(!entryLabels.includes('在建工程'), '没录入的科目不进录入数据表');
    const entryRevenue = findRow(entrySheet, '营业收入');
    const entryVals = rowValues(entryRevenue).slice(1); // 去掉「科目 Key」列
    ok(
      entryVals[0] === 3400 && entryVals[1] === 3900,
      '录入数据 = 原始录入值',
      JSON.stringify(entryVals),
    );

    console.log('');
    console.log('▶ 文件本身能被 Excel 打开(用 jszip 拆 OOXML 看)');
    const JSZip = require('jszip');
    const buf = await buildFinanceExportBuffer({ model, result });
    ok(
      buf.length > 3000 && buf[0] === 0x50 && buf[1] === 0x4b,
      '生成的是 zip(前两字节 PK)',
      buf.length,
    );
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files);
    ok(
      names.includes('[Content_Types].xml') &&
        names.includes('xl/workbook.xml') &&
        names.includes('xl/styles.xml'),
      'OOXML 骨架齐全',
      names.length + ' 个部件',
    );
    const sheetParts = names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    ok(sheetParts.length === 11, '11 张工作表都写进去了', sheetParts.length);
    const wb = await zip.file('xl/workbook.xml').async('string');
    ok(
      wb.indexOf('经营看板') >= 0 && wb.indexOf('录入数据') >= 0,
      '工作簿里有中文表名',
    );

    // 直接看 XML: 金额单元格必须是 <v>数字</v>, 不能是 inlineStr
    const sheet2 = await zip.file('xl/worksheets/sheet2.xml').async('string');
    const revenueRowIdx = incomeSheet.rows.findIndex(
      (r) => r.cells[0] && r.cells[0].value === '营业收入',
    );
    const cellRef = 'B' + (revenueRowIdx + 1);
    const cellRe = new RegExp('<c r="' + cellRef + '"[^>]*>([\\s\\S]*?)</c>');
    const cm = cellRe.exec(sheet2);
    ok(
      !!cm && /^<v>3400<\/v>$/.test(cm[1].trim()),
      '利润表 ' + cellRef + '(营业收入/2023)是数字单元格',
      cm ? cm[1] : '没找到单元格',
    );
    ok(
      sheet2.indexOf('inlineStr') >= 0,
      '文字单元格用 inlineStr(说明不是所有东西都写成了数字)',
    );
    const styles = await zip.file('xl/styles.xml').async('string');
    ok(styles.indexOf('0.0%') >= 0, 'styles.xml 里注册了百分比格式');

    console.log('');
    console.log('▶ 文件名');
    const fn = exportFileName('测试/公司:2026', new Date('2026-11-15T10:00:00'));
    ok(
      fn.indexOf('/') < 0 && fn.indexOf(':') < 0 && fn.endsWith('.xlsx'),
      '文件名去掉了非法字符',
      fn,
    );
    ok(fn.indexOf('20261115') > 0, '文件名带日期', fn);
    ok(
      exportFileName('A/B:C*D?E"F<G>H|I').indexOf('/') < 0,
      '各种非法字符都清掉',
      exportFileName('A/B:C*D?E"F<G>H|I'),
    );

    console.log('');
    console.log('▶ 新路由必须登记进部署验证脚本');
    // 不登记的后果: 路由 404 了部署照样报绿(2026-11-15 踩过同样的坑)
    const routeFile = path.join(ROOT, 'src/app/api/finance/models/[id]/export/route.ts');
    ok(fs.existsSync(routeFile), '导出路由文件在', routeFile);
    const routeSrc = fs.readFileSync(routeFile, 'utf8');
    ok(routeSrc.indexOf('requireUser') >= 0, '导出路由做了登录鉴权');
    ok(
      routeSrc.indexOf('checkPaidAccess') >= 0,
      '导出路由做了订阅门禁',
    );
    ok(
      routeSrc.indexOf('getOwnedModel') >= 0,
      '导出路由校验了模型归属(不能导别人的模型)',
    );
    ok(
      routeSrc.indexOf('export_clicked') >= 0,
      '导出成功记了埋点 export_clicked',
    );
    ok(
      routeSrc.indexOf('Content-Disposition') >= 0,
      '导出响应带 Content-Disposition(浏览器才会当成附件下载)',
    );

    const verifySh = fs.readFileSync(
      path.join(ROOT, 'deploy/verify-routes.sh'),
      'utf8',
    );
    ok(
      /\/api\/finance\/models\/[^/]+\/export/.test(verifySh),
      '导出路由登记在 deploy/verify-routes.sh 里',
    );
  } catch (e) {
    fail++;
    failures.push('测试脚本异常: ' + (e && e.message));
    console.log('  ✗ 测试脚本异常: ' + (e && e.stack));
  }

  console.log('');
  console.log('────────────────────────────────────────');
  console.log('  通过 ' + pass + ' / 失败 ' + fail);
  console.log('────────────────────────────────────────');
  if (failures.length) {
    console.log('失败项:');
    for (const f of failures) console.log('  - ' + f);
  }
  process.exit(fail ? 1 : 0);
})();
