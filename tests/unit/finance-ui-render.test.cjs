// ============================================================
// 财务模型 UI · 客户端组件服务端渲染回归
// ============================================================
// 为什么单独测: 本机没有 PostgreSQL, 跑不了带库的页面;
// 而「客户端组件在首屏渲染就崩」这类问题(tsc、next build 都查不出来)
// 恰恰是上线后最难排查的那种。所以用 react-dom/server 把工作台
// 首屏渲染成 HTML, 断言新结构真的在。
//
// 本轮验证的结构(2026-11-14):
//   - 财务模型是独立模块, 页面下分两种取数方式:
//     「方式一 Excel 导入」/「方式二 手动录入数字」+「经营看板」
//   - 没有模型时, 空状态给出两张并列的入口卡
//   - ?mode=import 且没有模型时, 必须直接落到导入工作区(导入不需要先建模型)
//
// 用法: node finance-ui-render.test.cjs <项目根目录> <编译输出目录>
// ============================================================
const path = require('path');
const fs = require('fs');
const Module = require('module');

const ROOT = process.argv[2] || path.resolve(__dirname, '../..');
const OUT = process.argv[3] || path.join(__dirname, 'ui-out');

// 编译产物在临时目录里, 裸模块名解析不到 —— 指回项目 node_modules
// 并把 '@/...' 别名映射到编译输出的 src 根。
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request === 'next/link') {
    return path.join(__dirname, 'stub-next-link.cjs');
  }
  if (request === 'next/navigation') {
    return path.join(__dirname, 'stub-next-navigation.cjs');
  }
  if (request === 'next-auth/react') {
    return path.join(__dirname, 'stub-next-auth-react.cjs');
  }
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

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(rel) {
  const p = path.join(OUT, rel);
  if (!fs.existsSync(p)) throw new Error('找不到编译产物: ' + p);
  return require(p);
}

try {
  const { FinanceWorkbench } = load('components/finance/FinanceWorkbench.js');

  console.log('▶ 没有模型: 空状态给出两种取数方式');
  const emptyHtml = renderToStaticMarkup(
    React.createElement(FinanceWorkbench, { initialModels: [] }),
  );
  ok(emptyHtml.includes('先选一种方式'), '空状态标题在');
  ok(emptyHtml.includes('Excel 导入'), '方式一 Excel 导入 在');
  ok(emptyHtml.includes('手动录入数字'), '方式二 手动录入数字 在');
  ok(emptyHtml.includes('方式一'), '方式一 标号在');
  ok(emptyHtml.includes('方式二'), '方式二 标号在');
  ok(
    emptyHtml.includes('上传报表') && emptyHtml.includes('新建模型并开始填写'),
    '两个入口各自写清了下一步做什么',
  );

  console.log('\n▶ 没有模型 + ?mode=import: 直接落到导入工作区(不必先建模型)');
  const importHtml = renderToStaticMarkup(
    React.createElement(FinanceWorkbench, { initialModels: [], initialTab: 'import' }),
  );
  ok(importHtml.includes('导入 Excel 经营数据'), '导入面板渲染出来了');
  ok(importHtml.includes('选择 .xlsx 文件'), '上传控件在');
  ok(importHtml.includes('经营看板'), '三段工作区里也有经营看板');

  console.log('\n▶ 有模型: 三段工作区 + 手动录入表');
  const modelHtml = renderToStaticMarkup(
    React.createElement(FinanceWorkbench, {
      initialModels: [
        {
          id: 'm1',
          name: '测试模型',
          unit: '万元',
          years: ['2023', '2024'],
          updatedAt: new Date('2026-11-14T10:00:00Z').toISOString(),
        },
      ],
      initialTab: 'entry',
    }),
  );
  ok(modelHtml.includes('方式一') && modelHtml.includes('方式二'), '两种取数方式并列标出');
  ok(modelHtml.includes('Excel 导入'), 'Excel 导入 工作区在');
  ok(modelHtml.includes('手动录入数字'), '手动录入数字 工作区在');
  ok(modelHtml.includes('经营看板'), '经营看板 工作区在');
  ok(modelHtml.includes('计算'), '录入工具条在');
  ok(modelHtml.includes('模型名称'), '模型名称输入在');
  ok(
    modelHtml.includes('导出 Excel'),
    '导出按钮在(2026-11-15 新增: 引擎结果 → 可交付给客户的 xlsx)',
  );
  // disabled 属性渲染在按钮文本**前面**, 所以不能简单地往后找
  {
    const at = modelHtml.indexOf('导出 Excel');
    const before = modelHtml.slice(Math.max(0, at - 800), at);
    const btn = before.lastIndexOf('<button');
    ok(
      btn >= 0 && before.slice(btn).indexOf('disabled') < 0,
      '有模型时导出按钮不是禁用的',
      btn >= 0 ? before.slice(btn, btn + 120) : '没找到按钮',
    );
  }

  // ⚠ 录入表本身单独渲染: 在工作台里 years 是 useEffect 拉回来的,
  //   SSR 不跑 effect, 所以表体在 SSR 里是空的 —— 直接渲染组件才验得到表体。
  console.log('\n▶ 录入表表体: 五张分组卡 + 全部科目 + 年度列');
  const { FinanceEntryTable } = load('components/finance/FinanceEntryTable.js');
  const tableHtml = renderToStaticMarkup(
    React.createElement(FinanceEntryTable, {
      modelId: 'm1',
      name: '测试模型',
      unit: '万元',
      years: ['2023', '2024'],
      draft: { revenue: { 2023: '1500', 2024: '1800' } },
      assumptions: {},
      complianceSources: [],
      dirty: false,
      saving: false,
      running: false,
      result: null,
      onRename: () => {},
      onUnitChange: () => {},
      onAssumptionsChange: () => {},
      onChangeCell: () => {},
      onAddYear: () => {},
      onRemoveYear: () => {},
      onSave: () => {},
      onRun: () => {},
    }),
  );
  ok(tableHtml.includes('利润表'), '利润表分组卡在');
  ok(tableHtml.includes('营运资金'), '营运资金分组卡在');
  ok(tableHtml.includes('长期资产'), '长期资产分组卡在');
  ok(tableHtml.includes('资本与债务'), '资本与债务分组卡在');
  ok(tableHtml.includes('现金流量'), '现金流量分组卡在');
  ok(tableHtml.includes('营业收入'), '科目行渲染出来了');
  ok(tableHtml.includes('营业成本'), '科目行渲染出来了');
  ok(tableHtml.includes('财务费用'), '财务费用在');
  ok(tableHtml.includes('2023') && tableHtml.includes('2024'), '年度列渲染出来了');
  ok(tableHtml.includes('value="1500"'), '已录入的值回显出来了');
  ok(tableHtml.includes('预测假设'), '预测假设面板在');
  ok(
    tableHtml.includes('负数表示利息收入多于利息支出'),
    '符号口径提示在(财务费用保留原符号)',
  );
  ok(tableHtml.includes('合规敞口与整改对照'), '合规敞口面板在');

  console.log('\n▶ 合规敞口面板: 有值时回显, 带来源的报告可带入');
  const { FinanceCompliancePanel } = load('components/finance/FinanceCompliancePanel.js');
  const cmpHtml = renderToStaticMarkup(
    React.createElement(FinanceCompliancePanel, {
      assumptions: {
        compliance: {
          annual_exposure: 300,
          remediation: 500,
          label: '劳动用工合规 · 2026-03',
          source_report_id: 'rep_1',
        },
      },
      unit: '万元',
      sources: [
        {
          id: 'rep_1',
          label: '劳动用工合规 · 2026-03',
          totalImpactCents: 300000000,
          rating: 'RED',
          generatedAt: '2026-03-01T00:00:00.000Z',
        },
      ],
      onChange: () => {},
    }),
  );
  ok(cmpHtml.includes('年化合规敞口'), '敞口输入在');
  ok(cmpHtml.includes('一次性整改投入'), '整改投入输入在');
  ok(cmpHtml.includes('value="300"'), '敞口回显 300');
  ok(cmpHtml.includes('value="500"'), '整改投入回显 500');
  ok(cmpHtml.includes('劳动用工合规 · 2026-03'), '来源报告名在');
  // 300000000 分 = 300 万元 → 下拉里应该显示 300.00 万元
  ok(cmpHtml.includes('300.00 万元'), '报告金额换算成模型单位', cmpHtml.slice(0, 200));

  console.log('\n▶ 合规敞口面板: 空值不崩');
  const cmpEmpty = renderToStaticMarkup(
    React.createElement(FinanceCompliancePanel, {
      assumptions: {},
      unit: '万元',
      sources: [],
      onChange: () => {},
    }),
  );
  ok(cmpEmpty.includes('不填则不做对照'), '空态有占位文案');
  ok(!cmpEmpty.includes('NaN') && !cmpEmpty.includes('undefined'), '空态不出现 NaN / undefined');

  console.log('\n▶ 收入驱动线面板: 量价回显 + 基期年收入 + 口径提示');
  const { FinanceRevenueLinesPanel } = load('components/finance/FinanceRevenueLinesPanel.js');
  const rlHtml = renderToStaticMarkup(
    React.createElement(FinanceRevenueLinesPanel, {
      assumptions: {
        revenue_lines: [
          { name: '主店堂食', baseQty: 1200, basePrice: 35, periodFactor: 1 },
          { name: '员工服务', baseQty: 10, basePrice: 20000, periodFactor: 12, qtyGrowth: 0.05 },
        ],
      },
      unit: '万元',
      onChange: () => {},
    }),
  );
  ok(rlHtml.includes('收入驱动线'), '驱动线面板在');
  ok(rlHtml.includes('主店堂食'), '驱动线名称回显');
  ok(rlHtml.includes('value="1200"'), '基期量回显');
  ok(rlHtml.includes('value="35"'), '基期价回显');
  ok(rlHtml.includes('基期年收入'), '基期年收入列在');
  ok(rlHtml.includes('42,000'), '主店堂食基期年收入 = 1200 × 35 = 42000');
  ok(rlHtml.includes('期间系数'), '期间系数列在');
  ok(rlHtml.includes('基期年收入合计'), '合计行在');
  ok(rlHtml.includes('第 1 个预测年合计'), '第 1 个预测年合计在');
  ok(rlHtml.includes('已启用'), '口径提示: 已启用驱动线');
  ok(!rlHtml.includes('NaN'), '不出现 NaN');

  console.log('\n▶ 收入驱动线面板: 空态与缺量价');
  const rlEmpty = renderToStaticMarkup(
    React.createElement(FinanceRevenueLinesPanel, {
      assumptions: {},
      unit: '万元',
      onChange: () => {},
    }),
  );
  ok(rlEmpty.includes('未启用驱动线'), '空态: 明确说没启用');
  ok(rlEmpty.includes('添加一条驱动线'), '空态: 有添加入口');
  ok(!rlEmpty.includes('NaN') && !rlEmpty.includes('undefined'), '空态不出现 NaN / undefined');

  const rlPartial = renderToStaticMarkup(
    React.createElement(FinanceRevenueLinesPanel, {
      assumptions: { revenue_lines: [{ name: '缺价', baseQty: 100 }] },
      unit: '万元',
      onChange: () => {},
    }),
  );
  ok(rlPartial.includes('没填全量价'), '缺量价时如实提示');
  ok(rlPartial.includes('量价填全才算'), '缺量价的那格不编数');

  console.log('\n▶ 收入驱动线面板: 模型异步载入后要能显示已存的驱动线(2026-11-15 线上抓到的 bug)');
  // ⚠ SSR 跑不了 useEffect, 所以「模型载入后面板从空变成有」这条路径
  //   **渲染测试验不到** —— 判断逻辑抽成了纯函数 resolveDrafts, 这里直接测它。
  const { resolveDrafts } = load('components/finance/FinanceRevenueLinesPanel.js');
  const stored = [{ name: '库里那条', baseQty: 120, basePrice: 35, periodFactor: 1 }];

  // 场景 1: 面板先挂载(assumptions 还是空的), 模型后到 → 必须重新对齐
  const afterLoad = resolveDrafts(stored, null, []);
  ok(afterLoad.drafts.length === 1, '模型载入后草稿从 0 条变成 1 条', afterLoad.drafts.length);
  ok(afterLoad.drafts[0].name === '库里那条', '载入后是库里的那条驱动线', afterLoad.drafts[0] && afterLoad.drafts[0].name);
  ok(afterLoad.drafts[0].qty === '120', '载入后基期量回显 120', afterLoad.drafts[0] && afterLoad.drafts[0].qty);
  ok(afterLoad.consumedPending === false, '这不是「我们自己发出去的那份」');

  // 场景 2: 外面这份是我们自己刚 emit 的 → 本地草稿不能被回填冲掉
  //   (用户在输入 "12." 被回填成 "12" 就是输入抖动)
  const typing = [{ name: '库里那条', qty: '12.', price: '3', factor: '1', qtyGrowth: '', priceGrowth: '' }];
  const afterEmit = resolveDrafts(
    [{ name: '库里那条', baseQty: 12, basePrice: 3, periodFactor: 1 }],
    '库里那条|12|3|1||',
    typing,
  );
  ok(afterEmit.drafts === typing, '自己 emit 出去的那份 → 本地草稿原样保留');
  ok(afterEmit.drafts[0].qty === '12.', '正在输入的 "12." 没被冲成 "12"');
  ok(afterEmit.consumedPending === true, 'pending 标记被消费');

  // 场景 3: 换了模型(内容完全不同) → 必须重新对齐
  const otherModel = resolveDrafts([{ name: '另一个模型', baseQty: 9, basePrice: 9, periodFactor: 1 }], null, typing);
  ok(otherModel.drafts[0].name === '另一个模型', '换模型后重新对齐');

  console.log('\n▶ 行业适配面板: 选行业 → 驱动树 / 关键科目 / 特别注意 / 套用模板');
  const { FinanceIndustryPanel } = load('components/finance/FinanceIndustryPanel.js');
  const indHtml = renderToStaticMarkup(
    React.createElement(FinanceIndustryPanel, {
      assumptions: { industry: 'retail' },
      draft: { inventory: { 2023: '500' } },
      onChange: () => {},
    }),
  );
  ok(indHtml.includes('行业适配'), '行业适配面板在');
  ok(indHtml.includes('零售 / 快消'), '选中的行业回显');
  ok(indHtml.includes('门店数 × 坪效'), '方法论建议的驱动线在');
  ok(indHtml.includes('套用驱动线模板'), '套用模板入口在');
  ok(indHtml.includes('存货'), '关键科目在');
  ok(indHtml.includes('已录'), '录入状态在');
  ok(indHtml.includes('营业成本'), '「特别注意」原文在(存货周转率分母口径)');
  ok(indHtml.includes('换行业时真正要替换的东西'), '四层输入清单在');
  ok(!indHtml.includes('NaN') && !indHtml.includes('undefined'), '不出现 NaN / undefined');

  console.log('\n▶ 行业适配面板: 通用口径不给行业内容, 但通用清单照给');
  const indGeneric = renderToStaticMarkup(
    React.createElement(FinanceIndustryPanel, {
      assumptions: {},
      draft: {},
      onChange: () => {},
    }),
  );
  ok(indGeneric.includes('通用(不指定行业)'), '通用口径有说明');
  ok(indGeneric.includes('换行业时真正要替换的东西'), '通用口径也给四层输入清单');
  ok(!indGeneric.includes('套用驱动线模板'), '通用口径不给套用模板(没有行业就没有建议)');
  ok(!indGeneric.includes('NaN') && !indGeneric.includes('undefined'), '通用口径不出现 NaN / undefined');

  console.log('\n▶ 有模型 + ?mode=import: 导入面板内嵌, 不再是弹窗');
  const importWithModel = renderToStaticMarkup(
    React.createElement(FinanceWorkbench, {
      initialModels: [
        {
          id: 'm1',
          name: '测试模型',
          unit: '万元',
          years: ['2023'],
          updatedAt: new Date('2026-11-14T10:00:00Z').toISOString(),
        },
      ],
      initialTab: 'import',
    }),
  );
  ok(importWithModel.includes('导入 Excel 经营数据'), '导入面板渲染出来了');
  ok(
    !/fixed inset-0 z-50/.test(importWithModel),
    '导入不再是全屏弹窗(没有 fixed inset-0 外壳)',
  );

  console.log('\n▶ 侧边栏: 财务模型是一级项, 不在合规模块/工作软件分组里');
  const { DashboardSidebar } = load('components/layout/DashboardSidebar.js');
  const sideHtml = renderToStaticMarkup(
    React.createElement(DashboardSidebar, {
      user: { name: '演示用户', email: 'demo@example.com', companyName: '示例', role: 'USER' },
    }),
  );
  ok(sideHtml.includes('财务模型'), '侧边栏有财务模型入口');
  ok(sideHtml.includes('合规模块'), '侧边栏有合规模块分组');
  ok(sideHtml.includes('劳动用工合规'), '合规模块分组里仍有劳动用工合规');
  ok(sideHtml.includes('税务合规'), '合规模块分组里仍有税务合规');
  const iCompliance = sideHtml.indexOf('合规模块');
  const iFinance = sideHtml.indexOf('财务模型');
  const iLegal = sideHtml.indexOf('法律文书');
  const iTools = sideHtml.indexOf('工作软件');
  ok(iCompliance >= 0 && iFinance > iCompliance, '财务模型排在合规模块之后');
  ok(iLegal > iFinance, '财务模型排在法律文书之前(紧跟合规模块, 是一级项)');
  ok(
    iTools > iFinance,
    '财务模型排在工作软件分组之前 —— 说明它不在工作软件分组里',
  );
  // 2026-11-15: 「工作软件」下原来挂着 3 条 href=null 的死链(渲染成点不动的灰字 + 「即将」角标)。
  // 现在侧边栏里**不再**有这些项 —— 候选工具清单在 /dashboard/tools 页面上(带描述和联系方式),
  // 侧边栏不需要再抄一遍, 更不该抄成点不动的灰字。
  ok(!sideHtml.includes('社保公积金计算器'), '侧边栏里没有点不动的候选工具');
  ok(!sideHtml.includes('即将'), '侧边栏里没有「即将」占位角标');
  ok(sideHtml.includes('/dashboard/tools'), '工作软件仍是一个一级入口(候选清单在那个页面上)');
  ok(sideHtml.includes('/dashboard/finance'), '财务模型指向 /dashboard/finance');

  console.log('\n▶ 登录页: 首屏能渲染 + 限流提示文案是新的');
  const LoginPage = load('app/(auth)/login/page.js').default;
  const loginHtml = renderToStaticMarkup(React.createElement(LoginPage));
  ok(loginHtml.includes('登录'), '登录页渲染出来了');
  // ⚠ 2026-12-08 · 第三十六版: 登录页的输入框不再是「邮箱」——
  //   账号标识可以是 手机号 / 居民身份证号 / 统一社会信用代码 / 邮箱 任一,
  //   所以 input 的 type 必须是 text(用 email 会让浏览器只接受邮箱格式,
  //   手机号根本填不进去)。判据跟着改成「type=text + 提示文案」。
  ok(loginHtml.includes('type="text"'), '账号输入框在(type=text, 不是 email)');
  ok(!loginHtml.includes('type="email"'), '登录页不再有 type="email" 的邮箱输入框');
  ok(loginHtml.includes('手机号'), '登录页提示里列出了手机号');
  ok(loginHtml.includes('身份证号'), '登录页提示里列出了身份证号');
  ok(loginHtml.includes('统一社会信用代码'), '登录页提示里列出了统一社会信用代码');
  ok(loginHtml.includes('type="password"'), '密码输入在');
  ok(loginHtml.includes('免费试用'), '注册入口在');
  const { describeLoginError } = load('lib/login-error.js');
  ok(
    describeLoginError('rate_limited_300').includes('登录失败次数过多'),
    '限流提示不再被吞掉',
    describeLoginError('rate_limited_300'),
  );
  ok(
    describeLoginError('rate_limited_300').includes('5 分钟'),
    '限流提示带剩余时间',
    describeLoginError('rate_limited_300'),
  );
  ok(
    describeLoginError('credentials') === '登录失败: 账号或密码错误',
    '密码错还是原来那句(措辞改成「账号」)',
    describeLoginError('credentials'),
  );

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('  失败项:'); failures.forEach((f) => console.log('   - ' + f)); }
  console.log('════════════════════════════════');
  process.exit(fail ? 1 : 0);
} catch (e) {
  console.error('渲染异常:', e);
  process.exit(1);
}
