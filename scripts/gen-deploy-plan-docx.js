// 生成《合规 SaaS 上线部署完整方案》Word 文档
// 路径: C:\Users\Administrator\Desktop\合规SaaS上线部署方案.docx

const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel,
  Table, TableRow, TableCell, WidthType, AlignmentType,
  PageBreak, BorderStyle, ShadingType, LevelFormat
} = require('docx');

const outPath = path.join(process.env.USERPROFILE, 'Desktop', '合规SaaS上线部署方案.docx');

// ============ 工具函数 ============
const p = (text, opts = {}) => new Paragraph({
  spacing: { after: 120, line: 320 },
  ...opts,
  children: [new TextRun({ text, font: '微软雅黑', size: 22, ...opts.run })],
});

const h1 = (text) => new Paragraph({
  heading: HeadingLevel.HEADING_1,
  spacing: { before: 320, after: 160 },
  children: [new TextRun({ text, font: '微软雅黑', size: 32, bold: true, color: '2F6F5E' })],
});

const h2 = (text) => new Paragraph({
  heading: HeadingLevel.HEADING_2,
  spacing: { before: 240, after: 120 },
  children: [new TextRun({ text, font: '微软雅黑', size: 26, bold: true, color: 'C97B3F' })],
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

const code = (text) => new Paragraph({
  spacing: { after: 80, line: 280 },
  indent: { left: 360 },
  shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F5F5F0' },
  children: [new TextRun({ text, font: 'Consolas', size: 20, color: '2F6F5E' })],
});

const callout = (text, color = 'B06367') => new Paragraph({
  spacing: { after: 120, line: 320 },
  indent: { left: 360 },
  border: {
    left: { style: BorderStyle.SINGLE, size: 24, color, space: 12 },
  },
  children: [new TextRun({ text, font: '微软雅黑', size: 22, italics: true, color })],
});

// 表格单元
const tc = (text, opts = {}) => new TableCell({
  width: opts.width || { size: 25, type: WidthType.PERCENTAGE },
  shading: opts.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: opts.fill } : undefined,
  children: [new Paragraph({
    alignment: opts.align || AlignmentType.LEFT,
    children: [new TextRun({
      text,
      font: '微软雅黑',
      size: 20,
      bold: opts.bold || false,
      color: opts.color,
    })],
  })],
});

// ============ 文档内容 ============
const sections = [];

// 封面
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { before: 1200, after: 200 },
  children: [new TextRun({ text: '合规 SaaS 上线部署完整方案', font: '微软雅黑', size: 48, bold: true, color: '2F6F5E' })],
}));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { after: 1200 },
  children: [new TextRun({ text: '从 localhost:3000 到 https://your-domain.com', font: '微软雅黑', size: 28, color: '7C7A72' })],
}));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { after: 200 },
  children: [new TextRun({ text: '目标客户: 中国大陆小微企业 + 个体工商户', font: '微软雅黑', size: 24, color: '3A4256' })],
}));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  children: [new TextRun({ text: '起草: Mavis  ·  2026-08-27', font: '微软雅黑', size: 22, color: '7C7A72' })],
}));
sections.push(new Paragraph({ children: [new PageBreak()] }));

// 0. 摘要
sections.push(h1('0. 30 秒结论'));
sections.push(p('当前 SaaS 跑在 localhost:3000, 只有你的本机能访问。要让中国大陆的小微企业和个体工商户客户能正常打开 https://你的域名 访问, 必须完成以下三件事, 一件都不能省:'));
sections.push(bullet('① 买云服务器 (中国境内, 24 元/月起步)'));
sections.push(bullet('② 注册境内域名 (70 元/年 .com)'));
sections.push(bullet('③ ICP 备案 (免费, 1-7 天) + SSL 证书 (免费)'));
sections.push(callout('整套首年总成本: ¥334 (折合 27.8 元/月), 续费 94 元/年。100 个付费用户前基本零运营成本, 边际利润 95%+。'));

// 1. 为什么必须
sections.push(h1('1. 为什么必须做这三件事'));
sections.push(p('中国大陆互联网环境有强制性监管, 三件事的法律依据 + 商业必要性:'));

const mustTable = new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  rows: [
    new TableRow({
      tableHeader: true,
      children: [tc('缺失项', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('法律/技术后果', { bold: true, fill: '2F6F5E', color: 'FFFFFF' })],
    }),
    new TableRow({ children: [tc('没域名'), tc('用户只能记 http://123.123.123.123:3000, 无法对接微信支付回调, 无法挂 ICP 备案号, 无法做品牌沉淀')] }),
    new TableRow({ children: [tc('没 ICP 备案', { fill: 'F7F5F0' }), tc('国内 80/443 端口被运营商直接封, 你即使买了服务器, 公网也访问不到, 等于白花钱')] }),
    new TableRow({ children: [tc('没云服务器', { fill: 'F7F5F0' }), tc('你的 localhost 别人到不了, 等于产品只在你自己电脑里')] }),
  ],
});
sections.push(mustTable);

sections.push(h2('1.1 三件事的强依赖关系'));
sections.push(code('# 时间线 (从今天起算)\n\nDay 0   买轻量服务器 + 注册域名 + 实名腾讯云\nDay 1   提交备案申请\nDay 1-3 腾讯云初审\nDay 3-5 提交管局\nDay 5-7 工信部下备案号 → 备案成功\nDay 7+1 做公安备案 (30 天内要做)\nDay 7+2 装 SSL + 改环境变量 + 挂备案号\nDay 8   正式上线 https://your-domain.com'));

// 2. 云服务器对比
sections.push(h1('2. 云服务器对比 (针对你的场景)'));
sections.push(p('针对「目标客群 = 中国大陆小微企业 + 个体工商户」「支付 = 微信支付」「客户端 = 微信小程序」这三个核心特征, 我们对比国内主流方案:'));

const compareTable = new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  rows: [
    new TableRow({
      tableHeader: true,
      children: [tc('厂商', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('产品', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('2C2G 50G 价格', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('备案', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('微信生态', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('性能', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('推荐度', { bold: true, fill: '2F6F5E', color: 'FFFFFF' })],
    }),
    new TableRow({ children: [tc('腾讯云'), tc('轻量 Lighthouse', { bold: true }), tc('¥24/月', { bold: true, color: '2F6F5E' }), tc('✓ 最快'), tc('⭐⭐⭐ 最深'), tc('够用'), tc('⭐ 推荐', { bold: true, color: 'C97B3F' })] }),
    new TableRow({ children: [tc('阿里云', { fill: 'F7F5F0' }), tc('轻量', { fill: 'F7F5F0', bold: true }), tc('¥24/月', { fill: 'F7F5F0', bold: true, color: '2F6F5E' }), tc('✓', { fill: 'F7F5F0' }), tc('⭐⭐', { fill: 'F7F5F0' }), tc('够用', { fill: 'F7F5F0' }), tc('✓ 备选', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('腾讯云'), tc('CVM S5'), tc('~¥70/月'), tc('✓'), tc('⭐⭐⭐'), tc('强'), tc('付费 > 200 时')] }),
    new TableRow({ children: [tc('阿里云', { fill: 'F7F5F0' }), tc('ECS 共享', { fill: 'F7F5F0' }), tc('~¥60/月', { fill: 'F7F5F0' }), tc('✓', { fill: 'F7F5F0' }), tc('⭐⭐', { fill: 'F7F5F0' }), tc('强', { fill: 'F7F5F0' }), tc('付费 > 200 时', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('华为云'), tc('通用 S6'), tc('~¥60/月'), tc('✓'), tc('⭐'), tc('强'), tc('国资背景')] }),
    new TableRow({ children: [tc('优刻得', { fill: 'F7F5F0' }), tc('快杰', { fill: 'F7F5F0' }), tc('~¥50/月', { fill: 'F7F5F0' }), tc('✓', { fill: 'F7F5F0' }), tc('⭐', { fill: 'F7F5F0' }), tc('强', { fill: 'F7F5F0' }), tc('价格敏感', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('腾讯云'), tc('CloudBase serverless'), tc('按调用'), tc('✓'), tc('⭐⭐⭐'), tc('-'), tc('不想运维时考虑')] }),
  ],
});
sections.push(compareTable);

sections.push(h2('2.1 为什么腾讯云轻量 Lighthouse 完胜 (¥24/月)'));
sections.push(p('你产品的三个核心特征, 全部指向腾讯系:'));
sections.push(bullet('客群: 中国大陆小微企业 + 个体工商户 (微信生态的核心用户)'));
sections.push(bullet('支付: 微信支付 V3 (代码已写好, 部署时只填商户号)'));
sections.push(bullet('客户端: 微信小程序 (已做, 共享 API 客户端)'));
sections.push(p('这三个特征让腾讯轻量 + DNSPod 域名 + 微信支付 + 微信小程序 = 一个腾讯云账号全打通, 而阿里云要再开阿里云账号、单独配回调、单独做小程序对接, 至少多 30% 的运维成本。'));
sections.push(p('什么时候升级到 CVM S5 (¥70/月):'));
sections.push(bullet('付费用户 > 200 人'));
sections.push(bullet('PostgreSQL > 5GB'));
sections.push(bullet('需要 Redis 缓存层'));
sections.push(bullet('日均 API 请求 > 10 万次'));
sections.push(p('什么时候考虑 CloudBase (serverless):'));
sections.push(bullet('你不想运维服务器 (不用装 nginx / PM2)'));
sections.push(bullet('但 Next.js SSR 在云函数有冷启动 + 复杂模块限制, 当前项目规模不推荐'));

// 3. 腾讯云 vs 阿里云 详细对比
sections.push(h1('3. 腾讯云 vs 阿里云 详细对比'));
const detailTable = new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  rows: [
    new TableRow({
      tableHeader: true,
      children: [tc('维度', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('腾讯云轻量', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('阿里云轻量', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('差距', { bold: true, fill: '2F6F5E', color: 'FFFFFF' })],
    }),
    new TableRow({ children: [tc('价格'), tc('¥24/月'), tc('¥24/月'), tc('同价')] }),
    new TableRow({ children: [tc('备案', { fill: 'F7F5F0' }), tc('✓ 一站', { fill: 'F7F5F0' }), tc('✓ 一站', { fill: 'F7F5F0' }), tc('同', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('微信生态深度'), tc('⭐⭐⭐ 完整打通'), tc('⭐⭐'), tc('腾讯胜')] }),
    new TableRow({ children: [tc('域名解析 (DNSPod)', { fill: 'F7F5F0' }), tc('一键集成', { fill: 'F7F5F0' }), tc('需手动配', { fill: 'F7F5F0' }), tc('腾讯胜', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('客服响应'), tc('7×24 在线'), tc('排队工单'), tc('腾讯胜')] }),
    new TableRow({ children: [tc('文档质量', { fill: 'F7F5F0' }), tc('中文友好', { fill: 'F7F5F0' }), tc('中文友好', { fill: 'F7F5F0' }), tc('同', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('性能跑 SaaS'), tc('100 用户够'), tc('100 用户够'), tc('同')] }),
    new TableRow({ children: [tc('数据库', { fill: 'F7F5F0' }), tc('需自装 PG', { fill: 'F7F5F0' }), tc('需自装 PG', { fill: 'F7F5F0' }), tc('同', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('首单优惠'), tc('新人 ¥19/月'), tc('新人 ¥19/月'), tc('同')] }),
  ],
});
sections.push(detailTable);
sections.push(p('结论: 同样 24 元/月, 腾讯轻量在「微信生态 + DNSPod + 客服」三个维度对合规 SaaS 场景有结构性优势, 没有理由选阿里云。'));

// 4. 操作指南
sections.push(h1('4. 操作指南 (3 阶段)'));
sections.push(h2('阶段 1: 买服务器 + 域名 (1 天)'));
sections.push(h3('步骤 1.1: 买轻量服务器'));
sections.push(bullet('打开 https://curl.qcloud.com/9iV3iPJ (腾讯云轻量新人特惠)'));
sections.push(bullet('地域: 上海 (覆盖华东/华北, 离你的目标客户最近)'));
sections.push(bullet('镜像: Ubuntu 22.04 LTS'));
sections.push(bullet('规格: 2C2G 50G SSD 5M 带宽 500G 流量'));
sections.push(bullet('时长: 至少 1 年 (备案要求境内服务器 ≥ 3 个月)'));
sections.push(bullet('费用: ¥24/月 或 ¥264/年 (建议年付省 24 元)'));
sections.push(bullet('记下: 公网 IP + root 密码'));

sections.push(h3('步骤 1.2: 买域名'));
sections.push(bullet('打开 https://dnspod.cloud.tencent.com'));
sections.push(bullet('推荐 .com (¥70/年) 或 .cn (¥35/年)'));
sections.push(bullet('域名所有者 = 你身份证姓名 (后面备案要一致)'));
sections.push(bullet('不要用国外注册商 (GoDaddy / Namecheap) — 备案流程麻烦'));

sections.push(h2('阶段 2: ICP 备案 (1-7 天)'));
sections.push(p('详细见 docs/ICP_FILING_GUIDE.md (10KB 完整手册), 关键节点:'));
sections.push(bullet('打开 https://console.cloud.tencent.com/beian → 选「腾讯云」标签页'));
sections.push(bullet('填主体信息: 个人备案用身份证, 企业备案用营业执照'));
sections.push(bullet('网站名称 12 字以内, 不要含「中国/律师/律所/官方」等敏感词, 建议「金诺合规助手」/「小微法务通」等'));
sections.push(bullet('腾讯云 App 拍身份证正反面 + 手持身份证半身照 (脸部占 1/3)'));
sections.push(bullet('腾讯云初审 1-3 天, 通过后提交管局'));
sections.push(bullet('管局审核 3-7 天, 期间可能接到座机电话 (0952x / 021x), 如实答:「做小微企业合规 SaaS, 不涉及支付金融」'));
sections.push(bullet('通过后必须 30 天内做公安备案: https://beian.mps.gov.cn'));

sections.push(h2('阶段 3: 部署 + 上线 (30 分钟)'));
sections.push(h3('步骤 3.1: SSH 登录服务器'));
sections.push(code('ssh root@123.123.123.123\n# 输你刚设的 root 密码 (粘贴右键)'));
sections.push(h3('步骤 3.2: 一键部署 (8 步)'));
sections.push(p('脚本已写好, 仓库地址: https://github.com/compliance-create/compliance-saas'));
sections.push(code('curl -fsSL https://raw.githubusercontent.com/compliance-create/compliance-saas/main/deploy/lighthouse.sh | bash\n# 交互式问题直接回车用默认\n# 跑完自动: Node 20 + PostgreSQL + nginx + PM2 + 灌种子数据'));
sections.push(p('脚本会做这些事:'));
sections.push(bullet('装 Node.js 20 LTS'));
sections.push(bullet('装 PostgreSQL 14, 创建 compliance 数据库 + 用户'));
sections.push(bullet('git clone + npm ci + prisma generate + build'));
sections.push(bullet('prisma db push + tsx seed.ts (灌入 79 劳动 + 118 合同 + 演示账号)'));
sections.push(bullet('PM2 守护进程, nginx 反向代理, ufw 防火墙放通 22/80/443'));

sections.push(h3('步骤 3.3: 装 SSL (备案通过后)'));
sections.push(code('cd /opt/compliance-saas\n\n# 改 .env 里的域名占位符\nsed -i "s/REPLACE_WITH_YOUR_DOMAIN/your-domain.com/g" .env\n\n# 改 nginx\nsed -i "s/REPLACE_WITH_YOUR_DOMAIN/your-domain.com/g" /etc/nginx/sites-available/compliance-saas\nnginx -t && systemctl reload nginx\n\n# 装 SSL (Let\'s Encrypt 免费)\napt install certbot python3-certbot-nginx -y\ncertbot --nginx -d your-domain.com -d www.your-domain.com\n\n# 重启 app\npm2 restart compliance-saas'));
sections.push(p('打开 https://your-domain.com 看到登录页 = 上线成功。'));
sections.push(callout('注: SSL 必须等 ICP 备案通过后再装。备案期间 (1-7 天) 可以用 IP+http 临时访问, 体验功能但不能正式接用户。'));

// 5. 成本
sections.push(h1('5. 完整成本清单'));
const costTable = new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  rows: [
    new TableRow({
      tableHeader: true,
      children: [tc('项目', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('价格', { bold: true, fill: '2F6F5E', color: 'FFFFFF' }),
                 tc('备注', { bold: true, fill: '2F6F5E', color: 'FFFFFF' })],
    }),
    new TableRow({ children: [tc('腾讯轻量 2C2G'), tc('¥24/月'), tc('年付 ¥264')] }),
    new TableRow({ children: [tc('域名 (.com)', { fill: 'F7F5F0' }), tc('¥70/年', { fill: 'F7F5F0' }), tc('必须', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('ICP 备案'), tc('免费'), tc('必须')] }),
    new TableRow({ children: [tc('Let\'s Encrypt SSL', { fill: 'F7F5F0' }), tc('免费', { fill: 'F7F5F0' }), tc('必须', { fill: 'F7F5F0' })] }),
    new TableRow({ children: [tc('微信支付手续费'), tc('0.6%/笔'), tc('用户付费时扣')] }),
    new TableRow({ children: [tc('智谱 GLM-4-Flash', { fill: 'F7F5F0' }), tc('¥0.001/千 token', { fill: 'F7F5F0' }), tc('AI 调用才扣', { fill: 'F7F5F0' })] }),
    new TableRow({
      children: [tc('首年合计', { bold: true, fill: 'E8F0ED' }),
                 tc('¥334', { bold: true, color: 'C97B3F', fill: 'E8F0ED' }),
                 tc('折合 ¥27.8/月', { bold: true, fill: 'E8F0ED' })],
    }),
    new TableRow({
      children: [tc('续费 (第二年起)', { bold: true, fill: 'E8F0ED' }),
                 tc('¥94/年', { bold: true, color: 'C97B3F', fill: 'E8F0ED' }),
                 tc('折合 ¥7.8/月', { bold: true, fill: 'E8F0ED' })],
    }),
  ],
});
sections.push(costTable);
sections.push(callout('对比: 一个兼职律师 1 小时咨询费 ¥500, 这套系统跑 1 年帮你看 100 个客户就回本。'));

// 6. 已就绪 + 待办
sections.push(h1('6. 已就绪 + 待办'));
sections.push(h2('6.1 已就绪 (不用你操心)'));
sections.push(bullet('✅ 部署脚本 deploy/lighthouse.sh (8 步一键)'));
sections.push(bullet('✅ 备案指南 docs/ICP_FILING_GUIDE.md (10KB 完整手册)'));
sections.push(bullet('✅ 部署手册 docs/LIGHTHOUSE_DEPLOY.md (10KB)'));
sections.push(bullet('✅ 代码已 push 到 GitHub: https://github.com/compliance-create/compliance-saas'));
sections.push(bullet('✅ nginx / PM2 / systemd / 数据库备份 脚本模板全部就位'));

sections.push(h2('6.2 待你完成 (5 个动作)'));
sections.push(bullet('□ 1. 注册并实名腾讯云账号 (1 天)'));
sections.push(bullet('□ 2. 买轻量服务器 ¥24/月 (10 分钟)'));
sections.push(bullet('□ 3. 买域名 ¥70/年 (10 分钟)'));
sections.push(bullet('□ 4. 提交 ICP 备案 (1-7 天)'));
sections.push(bullet('□ 5. 备案通过后, ssh 上服务器跑 3.2 + 3.3 两条命令 (30 分钟)'));

sections.push(h1('7. 风险与回退'));
sections.push(bullet('备案被驳回 (90% 都是资料问题): 90% 通过 1 次补正就过'));
sections.push(bullet('服务器宕机: 腾讯云有 SLA 99.95%, 出现 1 次会赔代金券'));
sections.push(bullet('迁移到 CVM (升级): 镜像导出 → 新购 CVM → 恢复数据, 30 分钟'));
sections.push(bullet('彻底迁移到 CloudBase (serverless): 改 cloudbaserc.json, 一键 deploy'));
sections.push(bullet('不想用腾讯云: 重装阿里云轻量, 跑同一个 deploy/lighthouse.sh (脚本通用, 改源地址即可)'));

sections.push(new Paragraph({ children: [new PageBreak()] }));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  spacing: { before: 400 },
  children: [new TextRun({ text: '— 方案结束 —', font: '微软雅黑', size: 22, italics: true, color: '7C7A72' })],
}));
sections.push(new Paragraph({
  alignment: AlignmentType.CENTER,
  children: [new TextRun({ text: '有任何问题可以让我帮你进一步拆解或执行', font: '微软雅黑', size: 20, color: '7C7A72' })],
}));

// ============ 生成 ============
const doc = new Document({
  creator: 'Mavis',
  title: '合规 SaaS 上线部署完整方案',
  description: '从 localhost 到 https 的完整路径',
  styles: {
    default: {
      document: { run: { font: '微软雅黑', size: 22 } },
    },
  },
  sections: [{
    properties: { page: { margin: { top: 1200, right: 1200, bottom: 1200, left: 1200 } } },
    children: sections,
  }],
});

Packer.toBuffer(doc).then(buf => {
  fs.writeFileSync(outPath, buf);
  console.log('✓ 文档已生成:', outPath);
  console.log('  大小:', (buf.length / 1024).toFixed(1), 'KB');
  console.log('  章节:', sections.filter(s => s.heading).length, '个 H1/H2');
});
