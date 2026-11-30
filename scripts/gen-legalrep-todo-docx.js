// 生成《法定代表人待办清单》Word 文档 (2026-11-17)
//
// 用途: 这份文档是要**交给法人本人**看的 —— 不是给开发看的。
//   所以内容只讲: 为什么要做、什么时候做、法人手上要准备什么材料。
//   技术细节、代码位置、脚本名一律不出现(拿不准的写「代码已留好位置」)。
//
// 正本在 docs/legalrep-todo-2026-11-17.md, 本文与它内容一致。
//
// 用法: node scripts/gen-legalrep-todo-docx.js
// 产物: docs/legalrep-todo-2026-11-17.docx + 桌面副本(中文名)
//
// ⚠ 仓库里的文件名必须是 ASCII —— 2026-11-17 踩到:
//   bsdtar 在 Windows 上把中文文件名按**本地代码页(GBK)**写进 zip,
//   而且**不设 UTF-8 标志位** → Linux 上 unzip 后文件名乱码
//   → 服务器算出的内容指纹跟包里的对不上 → 部署在 4.5 步直接 err 停住。
//   桌面副本仍用中文名(那是给人看的文件, 不进包)。

const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel,
  Table, TableRow, TableCell, WidthType, AlignmentType,
  PageBreak, BorderStyle, ShadingType
} = require('docx');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'docs');
const OUT_NAME = 'legalrep-todo-2026-11-17.docx'; // 仓库里必须是 ASCII 名(见文件头说明)
const DESKTOP_NAME = '法定代表人待办清单-2026-11-17.docx'; // 桌面副本给人看, 不进包
const outPath = path.join(OUT_DIR, OUT_NAME);
const desktopCopy = path.join(process.env.USERPROFILE || 'C:\\Users\\Administrator', 'Desktop', DESKTOP_NAME);

const GREEN = '2F6F5E';
const ORANGE = 'C97B3F';
const RED = 'B03030';

// ============ 工具函数 (沿用 gen-deploy-plan-docx.js 的样式约定) ============
const p = (text, opts = {}) => new Paragraph({
  spacing: { after: 120, line: 320 },
  ...opts,
  children: [new TextRun({ text, font: '微软雅黑', size: 22, ...opts.run })],
});

const h1 = (text) => new Paragraph({
  heading: HeadingLevel.HEADING_1,
  spacing: { before: 320, after: 160 },
  children: [new TextRun({ text, font: '微软雅黑', size: 30, bold: true, color: GREEN })],
});

const h2 = (text, color = ORANGE) => new Paragraph({
  heading: HeadingLevel.HEADING_2,
  spacing: { before: 240, after: 120 },
  children: [new TextRun({ text, font: '微软雅黑', size: 26, bold: true, color })],
});

const h3 = (text) => new Paragraph({
  heading: HeadingLevel.HEADING_3,
  spacing: { before: 160, after: 80 },
  children: [new TextRun({ text, font: '微软雅黑', size: 24, bold: true })],
});

const bullet = (text, level = 0) => new Paragraph({
  bullet: { level },
  spacing: { after: 80, line: 320 },
  children: [new TextRun({ text, font: '微软雅黑', size: 22 })],
});

// ⚠ 编号列表必须**每段独立重开编号**。
//   docx 的 numbering 按 reference 计数: 同一个 reference 用第二次会接着上次继续数
//   (实测「经营增项」那节从 7. 开始, 因为前面的「公安备案」已经用掉了 1-6)。
//   所以每个列表用**自己的 reference**, 这里动态收集, 建文档时再生成配置。
const usedRefs = [];
let listSeq = 0;
const nlist = (items) => {
  listSeq++;
  const ref = 'todo-' + listSeq;
  usedRefs.push(ref);
  return items.map((t) => new Paragraph({
    numbering: { reference: ref, level: 0 },
    spacing: { after: 80, line: 320 },
    children: [new TextRun({ text: t, font: '微软雅黑', size: 22 })],
  }));
};

const callout = (text, color = RED) => new Paragraph({
  spacing: { after: 140, line: 320 },
  indent: { left: 360 },
  shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'FDF3F3' },
  border: { left: { style: BorderStyle.SINGLE, size: 24, color, space: 12 } },
  children: [new TextRun({ text, font: '微软雅黑', size: 22, italics: true, color })],
});

// 列宽口径: 表格的 widths 数组传的是**百分比数字**(如 6 / 30 / 18),
//   而 docx 的 TableCell.width 要的是 {size, type} 对象 —— 两套口径混用会报
//   "Cannot read properties of undefined (reading 'slice')"(size 是 undefined)。
//   这里统一在入口转换, 免得每处都得记着包一层。
const widthOpt = (w) => {
  if (typeof w === 'number') return { size: w, type: WidthType.PERCENTAGE };
  return w || { size: 25, type: WidthType.PERCENTAGE };
};

const tc = (text, opts = {}) => new TableCell({
  width: widthOpt(opts.width),
  shading: opts.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: opts.fill } : undefined,
  children: [new Paragraph({
    alignment: opts.align || AlignmentType.LEFT,
    spacing: { after: 40 },
    children: [new TextRun({
      text: String(text),
      font: '微软雅黑',
      size: 20,
      bold: opts.bold || false,
      color: opts.color,
    })],
  })],
});

const table = (headers, rows, widths) => new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  rows: [
    new TableRow({
      tableHeader: true,
      children: headers.map((h, i) => tc(h, { bold: true, fill: GREEN, color: 'FFFFFF', width: widths && widths[i] })),
    }),
    ...rows.map((r, ri) => new TableRow({
      children: r.map((c, i) => tc(c, { fill: ri % 2 ? 'F7F5F0' : undefined, width: widths && widths[i] })),
    })),
  ],
});

// ============ 文档内容 ============
const sections = [];

// 封面
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { before: 1000, after: 200 },
  children: [new TextRun({ text: '法定代表人待办清单', font: '微软雅黑', size: 48, bold: true, color: GREEN })],
}));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { after: 1000 },
  children: [new TextRun({ text: '众泉咨询法商宝典 · 2026-11-17', font: '微软雅黑', size: 28, color: '7C7A72' })],
}));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { after: 160 },
  children: [new TextRun({ text: '众泉咨询服务（天津）有限公司', font: '微软雅黑', size: 24, color: '3A4256' })],
}));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { after: 160 },
  children: [new TextRun({ text: '网站 https://zqzxfsbd.cn', font: '微软雅黑', size: 22, color: '7C7A72' })],
}));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  children: [new TextRun({ text: '起草：Mavis', font: '微软雅黑', size: 22, color: '7C7A72' })],
}));
sections.push(new Paragraph({ children: [new PageBreak()] }));

// 一句话
sections.push(h1('一、一句话'));
sections.push(callout(
  '代码侧该做的都做完了（财务模型四块全部上线并验收，线上 149 项断言全过）。剩下 5 件事全部卡在法人本人，其中 1 件已经逾期 40 天。',
));

// 现状总表
sections.push(h1('二、现状总表'));
sections.push(table(
  ['#', '事项', '状态', '期限 / 周期', '卡在法人哪一步'],
  [
    ['—', 'ICP 备案', '✅ 已完成', '2026-09-08 通过', '—'],
    ['—', '域名 / HTTPS', '✅ 已上线', '—', '—'],
    ['1', '公安备案', '🔴 逾期 40 天', '期限 2026-10-08 已过', '手机验证 + 上传证件'],
    ['2', '经营增项「第二类增值电信业务中的信息服务业务」', '🔴 未办', '1-3 工作日', 'e 窗通签字提交'],
    ['3', 'ICP 许可证（增值电信业务经营许可）', '🟠 未申请', '40-60 工作日', '5 项自查 + 10 类材料'],
    ['4', '微信支付商户认证', '🟠 未认证', '—', '法人刷脸 + 对公账户'],
    ['5', '等保测评', '⚪ 2027 计划', '—', '暂不阻塞当前'],
  ],
  [6, 30, 18, 22, 24],
));
sections.push(p('已完成的 ICP 备案号：津ICP备2026012645号-1，已挂在网站页脚并链接到工信部（2026-11-17 线上核实）。', {
  run: { color: '7C7A72' },
}));

// 1 公安备案
sections.push(h1('三、逐项详情'));

sections.push(h2('1. 公安备案 —— 逾期 40 天（罚款项，最紧急）', RED));
sections.push(h3('为什么要做'));
sections.push(p('ICP 备案通过后 30 日内，还必须到全国互联网安全管理服务平台办理公安备案。这不是腾讯云代办，得自己去。'));
sections.push(p('按项目文档记载的后果链条：不做 → 管局会短信警告 → 罚款 → 严重了吊销备案。另外，公安备案通过后 30 天内还有属地派出所的网安核查（会查日志保留是否满 6 个月）。'));

sections.push(h3('时间账'));
sections.push(table(
  ['节点', '日期'],
  [
    ['ICP 备案通过', '2026-09-08'],
    ['30 日期限到期', '2026-10-08'],
    ['今天', '2026-11-17'],
    ['已逾期', '40 天'],
  ],
  [60, 40],
));

sections.push(h3('法人要做（约 1-3 工作日）'));
sections.push(...nlist([
  '打开 https://beian.mps.gov.cn 注册账号（用备案号登录）',
  '开办主体选「公司」',
  '填网站信息：域名 zqzxfsbd.cn、服务器 IP 152.136.101.56、负责人信息',
  '上传营业执照 + 法人身份证正反面',
  '提交 → 等待审核',
  '审核通过 → 拿到「津公网安备 XXXXXXXX 号」',
]));

sections.push(h3('要准备的东西'));
['营业执照副本扫描件', '法人身份证正反面扫描件', '网站备案号 津ICP备2026012645号-1', '域名证书', '负责人手机号（审核期间要接电话）']
  .forEach((t) => sections.push(bullet(t)));
sections.push(callout('拿到号之后告诉我，我 2 分钟挂到网站页脚 —— 代码位置早就留好了，挂上才合规。'));

// 2 经营增项
sections.push(h2('2. 经营增项 —— ICP 许可证的前置，也是现在收费的资质缺口', RED));
sections.push(h3('为什么要做'));
sections.push(p('当前营业执照经营范围只有「咨询 / 技术服务」。经营「第二类增值电信业务中的信息服务业务」必须先增项，否则属于无资质经营——工信部可罚 1-10 万 + 责令停业。'));
sections.push(h3('法人要做（1-3 工作日）'));
// ⚠ 提示放在列表**前面**: 列表一旦被 callout 打断, 后半段会重新从 1 开始数
sections.push(callout('文字必须一字不差：第二类增值电信业务中的信息服务业务（仅限互联网信息服务）'));
sections.push(...nlist([
  '打开天津 e 窗通 https://zwfw.tj.gov.cn',
  '经营变更 → 加一项',
  '加完重新打印营业执照副本（彩色扫描 + 加盖公章）',
]));
sections.push(bullet('不是「互联网信息服务」'));
sections.push(bullet('不是「增值电信业务」'));
sections.push(bullet('少一个字、多一个字都会被驳回'));

// 3 ICP 许可证
sections.push(h2('3. ICP 许可证申请 —— 收费的法定门槛，越早启动越好'));
sections.push(p('收费经营 = 有偿信息服务（会员付费 / 内容订阅 / 模板下载）+ 信息发布平台（5 大模块 + 63 模板 + AI 案件分析），两者都落在「必须办」的范围。'));
sections.push(bullet('审批机关：天津通信管理局（不是工信部，不是市场监管局）· 咨询电话 022-12300'));
sections.push(bullet('自办 0 元，周期 40-60 工作日；代办 1-3 万'));

sections.push(h3('第一步：自查 5 项（任一项不过关要先补）'));
sections.push(table(
  ['#', '门槛', '标准', '状态', '不过关怎么补'],
  [
    ['2', '注册资本', '≥ 100 万（认缴即可，不用实缴）', '待确认', '去市场监管局增资，1-3 工作日'],
    ['3', '经营范围', '含第二类增值电信业务中的信息服务业务', '❌ 未做', '见上面第 2 项'],
    ['4', '人员社保', '3 名员工近 1 个月社保', '待确认', '天津市人社一体化平台导出明细'],
    ['5', '社保属地', '3 人社保必须在天津交、在申请主体名下', '待确认', '不能挂靠 / 代缴'],
    ['6', '学历', '至少 1 名计算机全日制本科', '待确认', '没有会被直接驳回'],
  ],
  [6, 16, 30, 14, 34],
));
sections.push(p('另 5 项已确认 ✅：纯内资公司（无外资）· ICP 备案已通过且主体一致 · 域名在公司名下且有效期 ≥ 6 月 · 服务器在境内（腾讯云北京，有 IDC 资质）· 3 年内无违规。'));

sections.push(h3('第二步：10 类材料'));
sections.push(table(
  ['#', '材料', '关键要求', '谁出'],
  [
    ['1', '营业执照副本扫描件', '经营范围须含上面那句完整文字；加盖公章', '法人（增项后重打）'],
    ['2', '公司章程', '工商局调档版，加盖工商查询章', '法人（市场监管局档案窗口）'],
    ['3', '法定代表人 / 股东身份证明', '法人 + 所有股东身份证正反面', '法人'],
    ['4', '3 名员工社保证明', '近 1 个月，天津本地，申请主体名下，带社保局电子章', '法人'],
    ['5', '域名注册证书', '所有者 = 申请公司，有效期 ≥ 6 月', '法人（腾讯云 DNS 控制台）'],
    ['6', '服务器接入协议 + IDC 资质', '腾讯云工单申请《服务器托管协议》', '法人（腾讯云工单）'],
    ['7', 'ICP 备案证明', 'beian.miit.gov.cn 查询页截图', '法人（截图即可）'],
    ['8', '业务发展计划 + 技术方案', '5-10 页', '★ 我已按模板写好，你说一声我出稿'],
    ['9', '网络与信息安全保障措施', '3-5 页', '★ 我已按模板写好，你说一声我出稿'],
    ['10', '依法经营电信业务承诺书', '法人手写签字 + 加盖公章（不能用印章代替签字）', '法人'],
  ],
  [5, 26, 40, 29],
));

sections.push(h3('第三步：在线申报（半天）'));
sections.push(...nlist([
  '打开 https://dxzhgl.miit.gov.cn（电信业务市场综合管理信息系统）',
  '企业账号注册 + 实名认证',
  '「许可证申请」→「省内许可证」→「信息服务业务（仅限互联网信息服务）」',
  '在线填写 + 上传 10 类材料 → 提交',
]));
sections.push(callout('业务类型不能选错：✅ 第二类增值电信业务 — 信息服务业务（仅限互联网信息服务）；❌ EDI / ISP / CDN / 数据中心 都错'));

sections.push(h3('第四步：等审核'));
sections.push(table(
  ['阶段', '时长'],
  [
    ['初审（材料完整度）', '5-7 工作日'],
    ['实质审查（真实性）', '15-20 工作日'],
    ['补正 / 现场核查', '可能发生，保持电话畅通'],
  ],
  [55, 45],
));
sections.push(p('纸质证照：系统下载电子证照，或邮寄到付 / 现场领取（天津市和平区南京路 189 号）。'));

// 4 微信支付
sections.push(h2('4. 微信支付商户认证 —— 收了钱才算数'));
sections.push(p('代码侧微信支付 V3 已经全部接好：下单、回调、验签、订单、订阅激活都通。只差商户号认证 → 现在无法真实收款。'));
sections.push(h3('法人要做'));
sections.push(...nlist([
  '申请商户号：https://pay.weixin.qq.com',
  '主体类型选公司，提交营业执照',
  '法人刷脸（法人本人操作，手机端）',
  '绑定对公账户（结算账户）',
  '商户平台 → 账户中心 → API 安全 → 申请 API 证书，拿到：商户号 MCH_ID、APIv3 密钥（32 位）、证书序列号、商户私钥 apiclient_key.pem',
  '商户平台 → 产品中心 → 开发配置 → 支付配置 → 把 https://zqzxfsbd.cn/api/wechat/pay/notify 加入支付回调 URL',
]));
sections.push(callout('认证前 return_url 不能改成 HTTPS，认证通过后再切。'));
sections.push(h3('认证通过后我来做'));
sections.push(p('把 MCH_ID / APIv3 密钥 / 证书序列号 / 私钥写进服务器配置 → 跑一次 1 分钱实盘 → 验签通过 → 订阅表状态变 ACTIVE、支付时间落库。'));

// 5 等保
sections.push(h2('5. 等保测评（2027 计划，不阻塞当前）'));
sections.push(p('国内 to B 的标配。许可证指南里的规划是「2027：等保二级 + 多租户」。建议和增项 / 备案一并排期，不影响现在推进。'));

// 我能接手的
sections.push(h1('四、可以由我接手的事（法人出数字 / 签字，我出代码）'));
[
  '材料 8：业务发展计划 + 技术方案（5-10 页成稿）',
  '材料 9：网络与信息安全保障措施（3-5 页成稿）',
  '备案号挂页脚：ICP 已挂 ✅；等公安备案号和 ICP 许可证号下来，告诉我号码我挂上',
  '隐私政策口径：现在还写着 http://152.136.101.56，真实地址是 https://zqzxfsbd.cn，这属于对外承诺文本，改之前我跟你确认口径',
].forEach((t) => sections.push(bullet(t)));

// 相关文档
sections.push(h1('五、相关文档与联系方式'));
sections.push(table(
  ['文档 / 渠道', '用途'],
  [
    ['docs/ICP_LICENSE_GUIDE.md', 'ICP 许可证完整手册（10 项门槛 + 10 类材料 + 8 步流程 + 两篇模板）'],
    ['docs/ICP_FILING_GUIDE.md', 'ICP 备案与公安备案指引'],
    ['docs/WECHAT_PAY_SETUP.md', '微信支付接入与验证清单'],
    ['docs/manual-steps.md', '上线后手工步骤与应急联系方式'],
    ['工信部申诉 010-12300', '备案号没下来'],
    ['天津通信管理局 022-12300', 'ICP 许可证咨询'],
    ['微信支付商户客服 95017', '支付回调失败'],
  ],
  [34, 66],
));

// ============ 输出 ============
const doc = new Document({
  numbering: {
    // 每个列表一个 reference → 每段独立从 1 开始数
    config: usedRefs.map((ref) => ({
      reference: ref,
      levels: [{
        level: 0,
        format: 'decimal',
        text: '%1.',
        alignment: AlignmentType.START,
        style: { paragraph: { indent: { left: 520, hanging: 260 } } },
      }],
    })),
  },
  styles: {
    default: {
      document: { run: { font: '微软雅黑', size: 22 } },
    },
  },
  sections: [{
    properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
    children: sections,
  }],
});

(async () => {
  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(outPath, buf);
  console.log('已生成: ' + outPath + ' (' + buf.length + ' 字节)');
  try {
    fs.copyFileSync(outPath, desktopCopy);
    console.log('桌面副本: ' + desktopCopy);
  } catch (e) {
    console.log('桌面副本失败(不影响主产物): ' + e.message);
  }
})().catch((e) => { console.error(e); process.exit(1); });
