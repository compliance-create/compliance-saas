#!/usr/bin/env node
// =====================================================
// 公网端到端复测 · 财务模型模块 + Excel 导出(替代 exceljs)
// =====================================================
// 用法: node verify-finance.cjs <demo密码> [基准URL] [下载的xlsx路径]
// 覆盖:
//   1. 登录 + 会话
//   2. /dashboard/finance 页面可访问
//   3. 财务模型 CRUD + 计算(run) 接口
//   4. Excel 导入识别(上传一份**手写的** xlsx —— 不是自家写入器产物,
//      才能证明服务端解析器面对客户真实的 Excel 也认得出来)
//   5. **合同审核 Excel 导出** ← 这次把 exceljs 换成自写实现, 必须确认线上不 500
//   6. 未登录 / 过期门禁
//   7. 清理测试数据
// =====================================================
const fs = require('fs');
const path = require('path');

const PW = process.argv[2];
const BASE = process.argv[3] || 'https://zqzxfsbd.cn';
const XLSX_OUT = process.argv[4] || '';
if (!PW) {
  console.error('用法: node verify-finance.cjs <demo密码> [基准URL] [xlsx落地路径]');
  process.exit(2);
}

let PASS = 0, FAIL = 0;
const failures = [];
const ok = (m, d) => { PASS++; console.log('  PASS  ' + m); if (d !== undefined) console.log('        ' + String(d).slice(0, 260)); };
const bad = (m, d) => { FAIL++; failures.push(m); console.log('  FAIL  ' + m); if (d !== undefined) console.log('        ' + String(d).slice(0, 320)); };

// ---- 极简 cookie jar ----
const jar = new Map();
function absorb(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  for (const line of raw) {
    const [pair] = line.split(';');
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
}
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
async function req(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const ck = cookieHeader();
  if (ck) headers.cookie = ck;
  const res = await fetch(BASE + p, { ...opts, headers, redirect: 'manual' });
  absorb(res);
  return res;
}
async function jreq(p, opts = {}) {
  const res = await req(p, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { res, text, json, status: res.status };
}

// ---- 最小 zip 读取(只为验证返回的是合法 xlsx) ----
function listZipEntries(buf) {
  // 从尾部找 End of Central Directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    names.push(buf.toString('utf8', off + 46, off + 46 + nameLen));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

// xlsx 构造器放在共享模块里 —— 本地预校验和公网 E2E 上传的是同一份文件定义
const { buildForeignXlsx, SAMPLE_ROWS } = require('./lib/foreign-xlsx.cjs');

console.log('目标:', BASE);
console.log('下载 xlsx 到:', XLSX_OUT || '(不落地)');

(async () => {
  // ---------- 1. 登录 ----------
  console.log('\n[1] 登录 demo 账号');
  const csrf = await jreq('/api/auth/csrf');
  const csrfToken = csrf.json && csrf.json.csrfToken;
  csrfToken ? ok('拿到 csrfToken') : bad('拿到 csrfToken', csrf.text);

  const login = await jreq('/api/auth/callback/credentials', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      csrfToken: csrfToken || '',
      // ⚠ 2026-12-08 · 第三十六版: 登录字段是 identifier(账号标识), 邮箱也算一种。
      identifier: 'demo@example.com',
      password: PW,
      callbackUrl: BASE + '/dashboard',
      json: 'true',
    }).toString(),
  });
  const sess = await jreq('/api/auth/session');
  const u = sess.json && sess.json.user;
  if (u && u.email === 'demo@example.com') ok(`会话有效: ${u.email} role=${u.role}`);
  else bad('会话有效 (demo@example.com)', JSON.stringify(sess.json));

  // ---------- 2. 页面 ----------
  console.log('\n[2] /dashboard/finance 页面');
  const page = await req('/dashboard/finance');
  const pageText = await page.text();
  page.status === 200 ? ok('页面 200') : bad('页面 200', '实际=' + page.status);
  /财务模型/.test(pageText) ? ok('页面含「财务模型」') : bad('页面含「财务模型」');
  /工作软件|财务/.test(pageText) ? ok('侧边栏含入口') : bad('侧边栏含入口');
  /Excel 导入/.test(pageText) ? ok('页面含「Excel 导入」工作区') : bad('页面含「Excel 导入」工作区');
  /手动录入数字/.test(pageText) ? ok('页面含「手动录入数字」工作区') : bad('页面含「手动录入数字」工作区');
  /方式一/.test(pageText) && /方式二/.test(pageText)
    ? ok('页面标出两种取数方式(方式一/方式二)') : bad('页面标出两种取数方式');
  // ⚠ 此时 demo 账号还没有模型 → 页面走**空状态**(两张并列入口卡), tab 栏不渲染,
  //   所以「经营看板」要等第 3 段建完模型后再验。

  // ---------- 2b. 财务模型已从「合规模块」里独立出来 ----------
  console.log('\n[2b] 财务模型独立于合规模块');
  const modulesPage = await req('/dashboard/modules');
  const modulesText = await modulesPage.text();
  modulesPage.status === 200 ? ok('合规模块页 200') : bad('合规模块页 200', '实际=' + modulesPage.status);
  /劳动用工合规/.test(modulesText) ? ok('合规模块页仍有劳动用工合规') : bad('合规模块页仍有劳动用工合规');
  /合同合规审核|合同合规/.test(modulesText) ? ok('合规模块页仍有合同合规') : bad('合规模块页仍有合同合规');
  /税务合规/.test(modulesText) ? ok('合规模块页仍有税务合规') : bad('合规模块页仍有税务合规');
  /独立工具 · 不属于合规模块/.test(modulesText)
    ? ok('合规模块页把财务模型标成独立工具') : bad('合规模块页把财务模型标成独立工具');
  /方式一/.test(modulesText) && /方式二/.test(modulesText)
    ? ok('独立区块列出两种取数方式') : bad('独立区块列出两种取数方式');

  // 合规模块页里不该再有「进入工作台」这种审核模块按钮指向财务模型
  /进入工作台/.test(modulesText)
    ? bad('合规模块页不该再有「进入工作台」(财务模型已独立)') : ok('合规模块页没有混进来的财务模型卡片');

  // /api/modules 不该再返回 finance
  const apiModules = await jreq('/api/modules');
  const slugs = ((apiModules.json && apiModules.json.modules) || []).map((m) => m.slug);
  slugs.includes('finance')
    ? bad('/api/modules 不该返回 finance', slugs.join(',')) : ok('/api/modules 不含 finance', slugs.join(','));

  // 侧边栏: 财务模型是一级项, 不在「合规模块」分组里
  const sidebarText = pageText;
  const complianceIdx = sidebarText.indexOf('合规模块');
  const financeIdx = sidebarText.indexOf('财务模型');
  complianceIdx >= 0 && financeIdx > complianceIdx
    ? ok('侧边栏里财务模型排在合规模块之后(独立一级项)')
    : bad('侧边栏里财务模型的位置', `合规=${complianceIdx} 财务=${financeIdx}`);

  // 老地址不 404
  const toolsRes = await req('/dashboard/tools');
  toolsRes.status === 200 || (toolsRes.status >= 300 && toolsRes.status < 400)
    ? ok('/dashboard/tools 老地址可用(' + toolsRes.status + ')') : bad('/dashboard/tools 老地址', toolsRes.status);
  const legacyRes = await req('/dashboard/modules/finance');
  legacyRes.status === 200 || (legacyRes.status >= 300 && legacyRes.status < 400)
    ? ok('/dashboard/modules/finance 老地址可用(' + legacyRes.status + ')') : bad('/dashboard/modules/finance 老地址', legacyRes.status);

  // ---------- 3. 模型 CRUD + 计算 ----------
  console.log('\n[3] 模型 CRUD + 计算');
  const list0 = await jreq('/api/finance/models');
  list0.status === 200 ? ok('GET /api/finance/models → 200', '现有 ' + (list0.json.models || []).length + ' 个模型')
    : bad('GET /api/finance/models → 200', list0.status + ' ' + list0.text.slice(0, 160));

  const VALUES = {
    revenue: { 2022: 12000000, 2023: 15000000, 2024: 18000000 },
    cogs: { 2022: 7000000, 2023: 8000000, 2024: 9500000 },
    tax_surcharge: { 2022: 120000, 2023: 150000, 2024: 180000 },
    selling_expense: { 2022: 800000, 2023: 1000000, 2024: 1200000 },
    admin_expense: { 2022: 600000, 2023: 700000, 2024: 800000 },
    rd_expense: { 2022: 200000, 2023: 300000, 2024: 400000 },
    finance_expense: { 2022: 50000, 2023: 40000, 2024: 30000 },
    pretax_profit: { 2022: 2530000, 2023: 3770000, 2024: 4790000 },
    income_tax: { 2022: 632500, 2023: 942500, 2024: 1197500 },
    net_profit: { 2022: 1897500, 2023: 2827500, 2024: 3592500 },
  };

  const created = await jreq('/api/finance/models', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'E2E 财务模型验证',
      unit: '元',
      years: ['2022', '2023', '2024'],
      values: VALUES,
      assumptions: { forecast_years: 3, window: 3 },
    }),
  });
  if (created.status !== 201) {
    bad('创建模型 → 201', created.status + ' ' + created.text.slice(0, 200));
    if (created.status === 403) {
      console.log('        ★ 403 = demo 账号没有有效订阅(门禁), 属于账号/订阅问题, 不是代码问题');
    }
    throw new Error('创建失败, 后续测试跳过');
  }
  const modelId = created.json.model.id;
  ok('创建模型 → 201', 'id=' + modelId);

  const got = await jreq('/api/finance/models/' + modelId);
  got.status === 200 ? ok('GET 单个模型 → 200') : bad('GET 单个模型 → 200', got.status);
  got.json.model.values.revenue['2023'] === 15000000
    ? ok('金额原样存取(15000000)') : bad('金额原样存取', JSON.stringify(got.json.model.values.revenue));

  // 有模型之后, 工作台应该出现三段式 tab 栏(两种取数方式 + 经营看板)
  const pageWithModel = await req('/dashboard/finance');
  const pageWithModelText = await pageWithModel.text();
  /Excel 导入/.test(pageWithModelText) ? ok('有模型后: 「Excel 导入」工作区在') : bad('有模型后: 「Excel 导入」工作区');
  /手动录入数字/.test(pageWithModelText) ? ok('有模型后: 「手动录入数字」工作区在') : bad('有模型后: 「手动录入数字」工作区');
  /经营看板/.test(pageWithModelText) ? ok('有模型后: 「经营看板」工作区在') : bad('有模型后: 「经营看板」工作区');
  // ⚠ 录入表的**科目行**不在 SSR HTML 里 —— years/draft 是客户端 useEffect 拉回来再渲染的,
  //   服务端拿到的 years 是空数组(先建年份才有表体)。所以这里只验工具条,
  //   科目行要靠浏览器实测(客户端渲染完才有)。
  /模型名称/.test(pageWithModelText) ? ok('有模型后: 录入工具条在') : bad('有模型后: 录入工具条');
  /增加年份/.test(pageWithModelText) ? ok('有模型后: 年度管理在') : bad('有模型后: 年度管理');
  /计算/.test(pageWithModelText) ? ok('有模型后: 计算按钮在') : bad('有模型后: 计算按钮');

  const run = await jreq('/api/finance/models/' + modelId + '/run', { method: 'POST' });
  if (run.status !== 200) {
    bad('计算 → 200', run.status + ' ' + run.text.slice(0, 200));
  } else {
    ok('计算 → 200');
    const r = run.json.result;
    r.mode === 'light' ? ok('模式 = light(只有利润表)') : bad('模式 = light', r.mode);
    r.rows.length === 6 ? ok('6 行(3 历史 + 3 预测)') : bad('行数 = 6', r.rows.length);
    const fc = r.rows.filter((x) => x.forecast);
    fc.length === 3 ? ok('3 个预测年') : bad('预测年数 = 3', fc.length);
    // 毛利率: 2023 = (15000000-8000000)/15000000 = 46.67%
    const gm = r.historyRatios.gross_margin['2023'];
    Math.abs(gm - 0.4666666666666667) < 1e-9
      ? ok('毛利率倒推正确(46.67%)') : bad('毛利率倒推正确', gm);
    // 预测首年: P2 滚动均值 = avg(2022,2023,2024) 毛利率
    const gms = ['2022', '2023', '2024'].map((y) => r.historyRatios.gross_margin[y]);
    const expectG = (gms.reduce((a, b) => a + b, 0) / 3);
    const fcGm = r.forecastRatios.gross_margin['2025E'];
    Math.abs(fcGm - expectG) < 1e-9
      ? ok('预测毛利率命中滚动均值(P2)') : bad('预测毛利率命中滚动均值', `${fcGm} vs ${expectG}`);
    // 历史净利润必须用录入值, 不被引擎重算
    const h23 = r.rows.find((x) => x.year === '2023');
    h23.income.net_profit === 2827500
      ? ok('历史净利润 = 录入值 2827500') : bad('历史净利润 = 录入值', h23.income.net_profit);
    // 预测年收入 = 上一年 × (1+滚动平均增长率)
    const g2023 = r.historyRatios.revenue_growth['2023'];
    const g2024 = r.historyRatios.revenue_growth['2024'];
    const avgG = (g2023 + g2024) / 2;
    const expectRev = 18000000 * (1 + avgG);
    Math.abs(fc[0].income.revenue - expectRev) < 1e-6
      ? ok('预测收入命中 P2+P1 链路') : bad('预测收入命中 P2+P1 链路', `${fc[0].income.revenue} vs ${expectRev}`);
    Array.isArray(r.diagnostics) && r.diagnostics.length
      ? ok('返回诊断 ' + r.diagnostics.length + ' 条: ' + r.diagnostics.map((d) => d.code).join(','))
      : ok('返回诊断 0 条');
    // 每次计算都要留痕
    run.json.runId ? ok('计算留痕 runId=' + run.json.runId) : bad('计算留痕 runId', JSON.stringify(run.json).slice(0, 120));
  }

  // ---------- 4. Excel 导入识别 ----------
  console.log('\n[4] Excel 导入识别(上传手写 xlsx)');
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const sample = await buildForeignXlsx('利润表', SAMPLE_ROWS);
  ok('构造测试用 xlsx: ' + sample.length + ' 字节');
  const fd = new FormData();
  fd.append('file', new Blob([sample], { type: XLSX_MIME }), 'E2E利润表.xlsx');
  const imp = await jreq('/api/finance/import', { method: 'POST', body: fd });
  if (imp.status !== 200) {
    bad('导入 → 200', imp.status + ' ' + imp.text.slice(0, 260));
    if (imp.status === 403) console.log('        ★ 403 = demo 账号没有有效订阅(门禁)');
  } else {
    ok('导入 → 200');
    const r = imp.json.result;
    const byKey = {};
    for (const a of r.accounts) byKey[a.key] = a;
    const keys = Object.keys(byKey);

    r.headerRow === 2 ? ok('表头行定位正确(第 2 行)') : bad('表头行定位正确', r.headerRow);
    r.years.join(',') === '2022,2023,2024'
      ? ok('年份列识别正确, 预测年被剔除') : bad('年份列识别正确', r.years.join(','));
    r.forecastYearsInFile.join(',') === '2025E'
      ? ok('识别出文件里的预测年 2025E') : bad('识别出文件里的预测年', r.forecastYearsInFile.join(','));
    r.unitHint === '万元' ? ok('单位提示识别正确(万元)') : bad('单位提示识别正确', r.unitHint);

    const WANT = ['revenue', 'cogs', 'tax_surcharge', 'selling_expense', 'admin_expense',
      'rd_expense', 'finance_expense', 'pretax_profit', 'income_tax', 'net_profit'];
    const missing = WANT.filter((k) => !byKey[k]);
    missing.length === 0
      ? ok('10 个利润表科目全部认出') : bad('利润表科目认出', '缺: ' + missing.join(',') + ' / 实得: ' + keys.join(','));

    const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;
    near(byKey.revenue && byKey.revenue.values['2023'], 1500)
      ? ok('营业收入 2023 = 1500') : bad('营业收入 2023', JSON.stringify(byKey.revenue && byKey.revenue.values));
    near(byKey.cogs && byKey.cogs.values['2023'], 800)
      ? ok('营业成本负数被折算成金额正数(800)') : bad('营业成本负数归一', JSON.stringify(byKey.cogs && byKey.cogs.values));
    near(byKey.finance_expense && byKey.finance_expense.values['2023'], -4)
      ? ok('财务费用保留原符号(-4 = 净利息收入)') : bad('财务费用保留原符号', JSON.stringify(byKey.finance_expense && byKey.finance_expense.values));
    near(byKey.net_profit && byKey.net_profit.values['2024'], 359.25)
      ? ok('净利润 2024 = 359.25') : bad('净利润 2024', JSON.stringify(byKey.net_profit && byKey.net_profit.values));

    // 导入结果要能被引擎直接吃
    const dict = imp.json.accountDict;
    Array.isArray(dict) && dict.length >= 50
      ? ok('返回科目字典 ' + dict.length + ' 条(供前端改归属)') : bad('返回科目字典', String(dict && dict.length));

    // 负数以外的异常文件要拒绝
    const badFd = new FormData();
    badFd.append('file', new Blob([Buffer.from('not an excel')], { type: XLSX_MIME }), '坏文件.xlsx');
    const badImp = await jreq('/api/finance/import', { method: 'POST', body: badFd });
    badImp.status === 400
      ? ok('损坏文件被拒(400): ' + ((badImp.json && badImp.json.message) || '').slice(0, 60))
      : bad('损坏文件被拒', '实际=' + badImp.status);
  }

  // ---------- 5. 合同审核 Excel 导出(本次迁移的核心) ----------
  console.log('\n[5] 合同审核 Excel 导出(exceljs → 自写实现)');
  const contractText = '甲方与乙方经友好协商, 就劳动合同相关事宜达成如下协议: 本合同期限自2024年1月1日起至2027年1月1日止。'
    + '乙方担任运营岗位, 甲方有权随时解除本合同, 乙方应无条件服从甲方的工作安排。'
    + '乙方对甲方的商业秘密承担保密义务, 违反保密义务的应承担相应赔偿责任。'
    + '本合同一式两份, 甲乙双方各执一份, 自双方签字盖章之日起生效。';
  const exportRes = await req('/api/ai/contract-review/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      version: 'excel',
      contractName: 'E2E 劳动合同',
      contractText,
      review: {
        summary: { overallRating: 'YELLOW' },
        bottomLine: '存在 2 处需要修改的条款',
        risks: [
          {
            category: '劳动合同期限',
            title: '解除条款显失公平',
            severity: 'HIGH',
            description: '甲方单方任意解除权',
            originalText: '甲方有权随时解除本合同, 乙方应无条件服从甲方的工作安排。',
            revisedText: '任何一方解除本合同, 应提前三十日以书面形式通知对方。',
            suggestion: '建议改为协商一致解除并履行通知义务',
            legalBasis: '《劳动合同法》第三十九条',
          },
          {
            category: '保密条款',
            title: '缺少保密期限',
            severity: 'MID',
            description: '保密义务应约定期限',
            originalText: '乙方对甲方的商业秘密承担保密义务。',
            revisedText: '乙方对甲方的商业秘密承担保密义务, 保密期限为劳动关系存续期间及终止后两年。',
            suggestion: '补充保密期限便于举证',
            legalBasis: '《反不正当竞争法》第九条',
          },
        ],
      },
    }),
  });
  const expBuf = Buffer.from(await exportRes.arrayBuffer());
  if (exportRes.status === 200) {
    ok('导出 → 200');
    const ct = exportRes.headers.get('content-type') || '';
    ct.includes('spreadsheetml') ? ok('Content-Type 是 xlsx: ' + ct) : bad('Content-Type 是 xlsx', ct);
    const cd = exportRes.headers.get('content-disposition') || '';
    /\.xlsx/.test(cd) ? ok('Content-Disposition 指向 .xlsx') : bad('Content-Disposition 指向 .xlsx', cd);
    expBuf.length > 1500 ? ok('文件大小正常: ' + expBuf.length + ' 字节') : bad('文件大小正常', expBuf.length);
    expBuf[0] === 0x50 && expBuf[1] === 0x4b ? ok('是合法 zip(魔数 PK)') : bad('是合法 zip', expBuf.slice(0, 4));
    const entries = listZipEntries(expBuf);
    if (entries) {
      ok('zip 目录可解析, ' + entries.length + ' 个部件');
      ['xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml'].every((e) => entries.includes(e))
        ? ok('含 workbook/styles/worksheet 三个必需部件')
        : bad('含 workbook/styles/worksheet', entries.join(' '));
    } else {
      bad('zip 目录可解析');
    }
    if (XLSX_OUT) {
      fs.writeFileSync(XLSX_OUT, expBuf);
      ok('已落地: ' + XLSX_OUT);
    }
  } else {
    const t = await exportRes.text();
    bad('导出 → 200', exportRes.status + ' ' + t.slice(0, 260));
    if (/exceljs/i.test(t)) bad('★ 报的是 exceljs 模块缺失 —— 迁移没生效');
    if (/Cannot find module/i.test(t)) bad('★ 报的是模块缺失 —— 生产 node_modules 与代码不同步');
  }

  // ---------- 6. 门禁 ----------
  console.log('\n[6] 门禁');
  const jarBefore = new Map(jar);
  jar.clear();
  const anonList = await jreq('/api/finance/models');
  anonList.status === 401 ? ok('未登录 GET /api/finance/models → 401') : bad('未登录 → 401', '实际=' + anonList.status);
  const anonRun = await jreq('/api/finance/models/xxx/run', { method: 'POST' });
  anonRun.status === 401 ? ok('未登录 POST run → 401') : bad('未登录 POST run → 401', '实际=' + anonRun.status);
  const anonImport = await jreq('/api/finance/import', { method: 'POST' });
  anonImport.status === 401 ? ok('未登录 POST import → 401') : bad('未登录 POST import → 401', '实际=' + anonImport.status);
  const anonExport = await jreq('/api/ai/contract-review/export', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: 'excel', contractText: 'x'.repeat(100), review: { summary: {}, risks: [] } }),
  });
  anonExport.status === 401 ? ok('未登录 POST 合同导出 → 401') : bad('未登录 POST 合同导出 → 401', '实际=' + anonExport.status);
  jar.clear();
  for (const [k, v] of jarBefore) jar.set(k, v);

  // ---------- 清理 ----------
  console.log('\n[7] 清理测试数据');
  const del = await jreq('/api/finance/models/' + modelId, { method: 'DELETE' });
  del.status === 200 ? ok('删除测试模型 → 200') : bad('删除测试模型', del.status);
  const list1 = await jreq('/api/finance/models');
  ((list1.json.models || []).some((m) => m.id === modelId))
    ? bad('测试模型已删除')
    : ok('测试模型已删除');

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${PASS} / 失败 ${FAIL} / 共 ${PASS + FAIL}`);
  if (failures.length) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
  console.log('════════════════════════════════');
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error('执行异常:', e);
  process.exit(1);
});
