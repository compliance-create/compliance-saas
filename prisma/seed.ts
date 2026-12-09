// =====================================================
// Prisma seed 脚本
// 1. 写入模块元数据(劳动 / 合同 / 未来税法)
// 2. 写入审核点清单(劳动 79 + 合同 ~100)
// 3. 写入行业方法论 CMS 页面
// 4. 创建演示用户 + 演示订阅(便于立刻体验)
// =====================================================
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { modules } from '../src/lib/modules/registry';
import { labourItems } from '../src/lib/data/labour-items';
import { labourIndustryItems } from '../src/lib/data/labour-industry-items';
import { contractItems } from '../src/lib/data/contract-items';
import { taxItems } from '../src/lib/data/tax-items';
import { legalTemplates } from '../src/lib/data/legal-templates';
import { methodPages } from '../src/lib/data/method-content';
// ⚠ 2026-12-03(第二十四版): 逐项「计算依据」登记表 ——
//   公式、基数输入字段、给人看的公式文本, 都由它提供。
import { getQuantBasis, getQuantBasisFields, renderQuantFormulaTemplate } from '../src/lib/quant-basis';
import { getRule } from '../src/lib/impact-engine';
import { parseDemoDays, parseDemoPlanCode } from '../src/lib/demo-account';
import { getPlan } from '../src/lib/plans';
import fs from 'node:fs';
import path from 'node:path';

const prisma = new PrismaClient();

/**
 * demo 账号的创建策略 (2026-11-19, 低风险 #16)
 *
 * ⚠ 原来的做法是: 没配 SEED_DEMO_PASSWORD 时**随机生成**一个密码,
 *   然后 `console.log('demo 密码: ' + plain)` 把它打印出来。
 *   那正是报告点名的那一行 —— 明文进了 PM2 日志, 而日志会被落盘、
 *   被运维看到、被备份带走。
 *
 * ⚠ 为什么这次**直接不建账号**, 而不是「把明文写进一个 0600 的文件」:
 *   seed 跑在 /opt/compliance-saas, cwd 就是应用目录。
 *   那个文件会被下一次部署的 `mv $APP_DIR $BACKUP_DIR` 一起搬进备份目录 ——
 *   明文密码只是换了个地方继续躺着, 换汤不换药。
 *
 * ⚠ 现在的行为:
 *   - 配了 SEED_DEMO_PASSWORD → 正常创建/同步
 *     (生产走这条: deploy.sh 的 7.5/7.6 步从**独立密码文件**读出值,
 *      临时 export 给 seed, 跑完立刻 unset —— 2026-12-09 第三十九版)
 *   - 没配 → **不创建也不改密码**, 只打印提示。
 *     代价: 手工跑 seed 而没配 env 时, demo 账号可能不存在。
 *     但那种场景下本来也没有一个「能安全分发」的密码 ——
 *     与其把明文打进日志, 不如明确告诉运维「配一个」。
 */
function demoPasswordConfigured(): boolean {
  return Boolean(process.env.SEED_DEMO_PASSWORD);
}

/**
 * 读演示模型夹具(src/lib/finance/demo-fixture.json) —— **唯一数据源**。
 *
 * ⚠ 为什么用 fs 读而不是 `import x from '...json'`:
 *   seed 是用 `tsx prisma/seed.ts` 跑的(见 package.json 的 prisma.seed),
 *   tsx 靠 esbuild 解析 —— 万一 esbuild 的原生包在目标机器上不对,
 *   JSON import 就会让**整个 seed 模块加载失败**(连 demo 密码同步一起挂)。
 *   读文件没有这个风险: 夹具读不到就抛错, 由调用方 try/catch 兜住。
 *
 * 路径也做了多重兜底: cwd 可能不是项目根(prisma db seed 由谁发起取决于 cwd),
 * __dirname 在 ESM 模式下不存在。
 */
function loadDemoFixture(): {
  name: string;
  unit: string;
  years: string[];
  values: Record<string, Record<string, number>>;
  assumptions: Record<string, unknown>;
} {
  const here = typeof __dirname !== 'undefined' ? __dirname : '';
  const candidates = [
    path.join(process.cwd(), 'src', 'lib', 'finance', 'demo-fixture.json'),
    path.join(here, '..', 'src', 'lib', 'finance', 'demo-fixture.json'),
    path.join(process.cwd(), 'prisma', '..', 'src', 'lib', 'finance', 'demo-fixture.json'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return JSON.parse(fs.readFileSync(c, 'utf8'));
    }
  }
  throw new Error('找不到演示模型夹具 demo-fixture.json (试过: ' + candidates.join(' | ') + ')');
}

async function main() {
  console.log('🌱 Seed start');

  // 1. 模块
  //
  // ⚠ finance(财务模型)也在这个表里, 但它是**独立工具**, 不是审核清单形态的合规模块:
  //   保留这条记录是为了让管理后台能统一开关(ModuleToggle);
  //   面向用户的「合规模块」列表会用 slug notIn ['finance'] 排除它, 侧边栏是一级入口。
  for (const m of modules) {
    await prisma.module.upsert({
      where: { slug: m.slug },
      update: {
        name: m.name,
        description: m.description,
        category: m.category,
        iconName: m.iconName,
        orderIndex: m.orderIndex,
        enabled: m.enabled,
      },
      create: m,
    });
  }
  console.log(`  ✓ ${modules.length} modules`);

  // 2. 审核点
  //
  // ⚠⚠⚠ 2026-11-21 修的真问题(线上实测发现的, 比备份残留严重得多):
  //
  //   原来这里是 `deleteMany` + `create` —— 每次部署跑 seed 都会**删光**该模块的
  //   ChecklistItem。而 AuditAnswer.itemId 对 ChecklistItem 是 **onDelete: Cascade**:
  //
  //     model AuditAnswer {
  //       item ChecklistItem @relation(fields: [itemId], references: [id], onDelete: Cascade)
  //     }
  //
  //   → **用户填的审核答案被级联删除**。而且 ChecklistItem 重建后 id 全变
  //     (cuid 是随机的) → 即使答案侥幸没被删, 也对不上新的 itemId。
  //
  //   线上实测证据 (2026-11-21):
  //     AuditRun = 7 (存活, 不关联 ChecklistItem)
  //     Report  = 2 (存活, 只关联 runId/moduleId)
  //     AuditAnswer = 0 ← **被 seed 的级联删除清空了**
  //   其中 2 次审核是 COMPLETED 状态、报告都在, 说明用户**确实填过答案**,
  //   但答案被某次部署的 seed 静默删掉了 —— 用户下次打开会发现自己填的东西没了。
  //
  //   这就是「配了却没生效」的另一个变体: 审核点数据看着一直是对的(79 条/118 条),
  //   但**每次部署都会把用户的作答清零**, 而没有任何报错。
  //
  //   修法: 改成**按稳定键 (chapter + orderIndex) 幂等更新**:
  //     已有 → update(内容), **id 不变** → AuditAnswer 的外键依然有效
  //     没有 → create
  //   库里多余的(本次 seed 不再包含的)才删 —— 且**删之前先确认没有答案引用它**,
  //   有引用就保留并打印提示(宁可留着旧的, 也不能让用户的作答失去依据)。
  for (const m of modules) {
    const items =
      // ⚠ 劳动模块 = 通用项(79) + 行业专属项(54, 2026-11-27 行业风险类型化改造)
      //   通用项**一条不删**(删了会漏风险), 差异靠 industryScope 字段区分。
      //   行业项的 chapter 是 13~30, 与通用项的 1~12 不冲突 → 稳定键不串。
      m.slug === 'labour'
        ? [...labourItems, ...labourIndustryItems]
        : m.slug === 'contract'
          ? contractItems
          : m.slug === 'tax'
            ? taxItems
            : [];
    if (items.length === 0) continue;
    const moduleRow = await prisma.module.findUnique({ where: { slug: m.slug } });
    if (!moduleRow) continue;

    // 按稳定键 (chapter + orderIndex) 建立索引 —— 这两个字段是审核点的语义位置,
    // 比随机 cuid 稳定得多: seed 改了标题/风险等级/审核要点, 位置不变。
    const existing = await prisma.checklistItem.findMany({ where: { moduleId: moduleRow.id } });
    const existingByKey = new Map<string, (typeof existing)[number]>();
    for (const it of existing) {
      existingByKey.set(`${it.chapter}::${it.orderIndex}`, it);
    }
    const keepIds = new Set<string>();
    let createdCount = 0;
    let updatedCount = 0;

    for (const it of items) {
      const key = `${it.chapter}::${it.orderIndex}`;
      // ⚠ 2026-12-03(第二十四版) 逐项「计算依据」登记表。
      //   登记表是**计算口径**的唯一来源: 它给每一项配了具体量化公式,
      //   并声明了该项需要哪些**新增**基数输入。
      const registryEntry = getQuantBasis(m.slug, it.chapter, it.orderIndex);
      // ⚠ 只补不覆盖: 清单里本来就有的字段以清单为准。
      const extraFields = Object.fromEntries(
        Object.entries(getQuantBasisFields(m.slug, it.chapter, it.orderIndex)).map(
          ([k, def]) => [
            k,
            {
              ...(def as Record<string, unknown>),
              // ⚠ 量化基数只在判定「不合规」时才展开 —— 判了合规就没有敞口,
              //   190 项全常驻会把审核表单撑爆。
              onlyWhenNonCompliant: true,
            },
          ],
        ),
      );
      const mergedAnswerSchema = { ...extraFields, ...it.answerSchema };
      const data = {
        chapter: it.chapter,
        chapterTitle: it.chapterTitle,
        orderIndex: it.orderIndex,
        title: it.title,
        keyPoints: it.keyPoints,
        legalBasis: JSON.stringify(it.legalBasis),
        riskLevel: it.riskLevel,
        // ⚠ 行业归属: '' = 通用项; 'catering' 等 = 该行业专属项
        //   审核页按 run.industryCode 过滤 → 不同行业看到的清单不同。
        industryScope: it.industryScope ?? '',
        // ⚠ 2026-12-03: 兜底 —— 行业专属项若漏挂了 impactKey, 这里补上
        //   `industry_qualitative`。漏挂的后果是报告里印「未挂载量化规则」,
        //   按本仓纪律那等于「漏配」(守卫 industry-items.test.cjs 会报红)。
        impactKey: it.impactKey ?? (it.industryScope ? 'industry_qualitative' : null),
        // ⚠ 2026-12-03(第二十四版): impactFormula 存**人能看懂的公式**。
        //   原来这里塞的是机器 key('contract_qualitative') 或
        //   「定性识别项 · 未配置量化公式 · 不计入金额估算」——
        //   客户看到的是一行看不懂的英文, 或者一句「没配公式」。
        //   现在: 定性项取登记表的公式(占位符换成基数名称),
        //   定量项取 ImpactRule.formula(本来就把法定系数写全了)。
        impactFormula: registryEntry
          ? renderQuantFormulaTemplate(registryEntry)
          : (getRule(it.impactKey)?.formula ?? it.impactKey ?? null),
        answerSchema: JSON.stringify(mergedAnswerSchema),
      };
      const old = existingByKey.get(key);
      if (old) {
        // ⚠ 只改内容, **绝不动 id** —— id 变了用户的 AuditAnswer 就失去依据
        await prisma.checklistItem.update({ where: { id: old.id }, data });
        keepIds.add(old.id);
        updatedCount++;
      } else {
        const created = await prisma.checklistItem.create({
          data: { moduleId: moduleRow.id, ...data },
        });
        keepIds.add(created.id);
        createdCount++;
      }
    }

    // 清理本次 seed 不再包含的旧审核点 —— 但**有用户答案引用的一律不删**
    let keptForAnswers = 0;
    for (const old of existing) {
      if (keepIds.has(old.id)) continue;
      const usedBy = await prisma.auditAnswer.count({ where: { itemId: old.id } });
      if (usedBy > 0) {
        keptForAnswers++;
        console.log(
          `  ! ${m.slug}: 保留已废弃的审核点 ${old.chapter}/${old.orderIndex} (有 ${usedBy} 条用户作答引用, 删了会让作答失去依据)`,
        );
        continue;
      }
      await prisma.checklistItem.delete({ where: { id: old.id } });
    }
    console.log(
      `  ✓ ${m.slug}: ${items.length} items (新增 ${createdCount} / 更新 ${updatedCount}` +
        (keptForAnswers > 0 ? ` / 保留 ${keptForAnswers} 个有作答引用的旧项` : '') +
        ')',
    );
  }

  // 3. CMS 页面(行业方法论)
  for (const page of methodPages) {
    await prisma.cmsPage.upsert({
      where: { slug: page.slug },
      update: { title: page.title, body: page.body },
      create: { ...page, published: true },
    });
  }
  console.log(`  ✓ ${methodPages.length} cms pages`);

  // 3.5 法律文书模板 (要素式诉状) - 先清掉老模板 (按 slug 不在新 63 个列表里的)
  const newSlugs = legalTemplates.map((t) => t.slug);
  const deletedOld = await prisma.legalTemplate.deleteMany({
    where: { slug: { notIn: newSlugs } },
  });
  if (deletedOld.count > 0) {
    console.log(`  ↻ 清掉 ${deletedOld.count} 个老模板`);
  }
  for (const t of legalTemplates) {
    await prisma.legalTemplate.upsert({
      where: { slug: t.slug },
      update: {
        category: t.category,
        subCategory: t.subCategory,
        name: t.name,
        description: t.description,
        formSchema: JSON.stringify(t.formSchema),
        promptTemplate: t.promptTemplate,
        iconName: t.iconName,
        orderIndex: t.orderIndex,
        enabled: true,
      },
      create: {
        slug: t.slug,
        category: t.category,
        subCategory: t.subCategory,
        name: t.name,
        description: t.description,
        formSchema: JSON.stringify(t.formSchema),
        promptTemplate: t.promptTemplate,
        iconName: t.iconName,
        orderIndex: t.orderIndex,
        enabled: true,
      },
    });
  }
  console.log(`  ✓ ${legalTemplates.length} legal templates`);

  // 4. 演示用户
  // ⚠ 密码语义(2026-10-25 修正):
  //   - 显式配置了 SEED_DEMO_PASSWORD → **每次 seed 都强制同步成这个密码**。
  //     之前 update 分支从不写 password, 结果用户配了 env 却不生效,
  //     登不进去还以为是密码记错了。
  //   - 没配置 → **不创建也不改密码**(2026-11-19 低风险 #16 改)。
  //     旧行为是「首次创建时随机生成并打印一次」—— 明文进了 PM2 日志。
  //     现在改成: 没配就什么都不做, 只打印提示。
  //     生产不受影响: deploy.sh 的 7.5/7.6 步会在跑 seed **之前**从
  //     /opt/.compliance-saas.demo-password 读出密码并 export, 所以生产永远走「已配置」分支。
  const demoEmail = process.env.SEED_DEMO_EMAIL || 'demo@example.com';
  const demoPlainConfigured = demoPasswordConfigured();
  const demoExisted = (await prisma.user.findUnique({ where: { email: demoEmail } })) !== null;

  let demoUser: { id: string } | null = null;
  if (demoPlainConfigured) {
    const demoPassword = await bcrypt.hash(process.env.SEED_DEMO_PASSWORD as string, 10);
    demoUser = await prisma.user.upsert({
      where: { email: demoEmail },
      update: {
        name: '演示用户',
        companyName: '示例小微企业',
        industryCode: 'general',
        role: 'USER',
        // 显式配置了 → 同步密码
        password: demoPassword,
      },
      create: {
        email: demoEmail,
        name: '演示用户',
        password: demoPassword,
        companyName: '示例小微企业',
        industryCode: 'general',
        role: 'USER',
      },
    });
  } else {
    console.log('  ⚠ 未配置 SEED_DEMO_PASSWORD, 跳过 demo 账号创建(不生成明文密码)');
    // 账号可能早就存在(以前配过 env), 那就沿用它, 只是**不动密码**
    const existing = await prisma.user.findUnique({ where: { email: demoEmail } });
    if (existing) {
      demoUser = existing;
      console.log(`  ✓ demo 账号已存在, 沿用之(密码未改动): ${demoEmail}`);
    }
  }

  // 5. 演示订阅
  //
  // ⚠ 2026-11-19 低风险 #16:
  //   原来这里硬编码 planCode='ANNUAL_5000'(最高档) 且有效期写死一年,
  //   运营想降档或缩短有效期只能改代码。
  //   现在改成 env 可控:
  //     SEED_DEMO_PLAN  档位(默认 ANNUAL_5000; 设 ANNUAL_3000 即降档)
  //     SEED_DEMO_DAYS  有效期天数(默认 365)
  //
  // ⚠ 默认值保持 ANNUAL_5000 是**刻意**的:
  //   线上验收脚本登录 demo 账号跑行业方法论量化, 而量化是专业年包专属 ——
  //   直接降档会让验收跑批连坐 FAIL, 那是砸功能, 不是整改。
  //   真正的风险收敛在「明文密码不再进日志」(见上); 档位则交到运营手里一键可调。
  const demoPlan = parseDemoPlanCode(process.env.SEED_DEMO_PLAN);
  const demoDays = parseDemoDays(process.env.SEED_DEMO_DAYS);
  const demoPlanDef = getPlan(demoPlan.planCode);
  if (!demoPlan.valid) {
    console.warn(
      `  ⚠ SEED_DEMO_PLAN="${demoPlan.raw}" 不是合法档位, 已回退到 ${demoPlan.planCode}`,
    );
  }
  const demoExpiresAt = new Date();
  demoExpiresAt.setDate(demoExpiresAt.getDate() + demoDays);
  const demoAmount = demoPlanDef.amountCents;
  const demoModules = JSON.stringify(demoPlanDef.access);
  if (demoUser) {
    await prisma.subscription.upsert({
      where: { wechatOrderNo: 'demo-order-001' },
      update: {
        planCode: demoPlan.planCode,
        status: 'ACTIVE',
        // 同步 startedAt, 否则老记录会累积出 startedAt→expiresAt 超过一年的脏时长
        startedAt: new Date(),
        expiresAt: demoExpiresAt,
        paidAt: new Date(),
        paidAmountCents: demoAmount,
        // 同步模块清单: 降档后老记录还留着旧清单, 权限判断会跟着错
        includedModulesJson: demoModules,
      },
      create: {
        userId: demoUser.id,
        planCode: demoPlan.planCode,
        status: 'ACTIVE',
        startedAt: new Date(),
        expiresAt: demoExpiresAt,
        paidAt: new Date(),
        paidAmountCents: demoAmount,
        wechatOrderNo: 'demo-order-001',
        wechatTransactionId: 'demo-tx-001',
        includedModulesJson: demoModules,
      },
    });
  } else {
    console.log('  ⚠ 跳过演示订阅 (demo 账号不存在)');
  }

  // 6. 管理员 — 仅在显式配置 SEED_ADMIN_EMAIL + SEED_ADMIN_PASSWORD 时创建
  // 安全要求: 生产环境禁止用固定/公开密码建 SUPER_ADMIN, 密码绝不能写进源码
  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  const adminPlain = process.env.SEED_ADMIN_PASSWORD;
  if (!adminEmail || !adminPlain) {
    console.log('  ⚠ 跳过管理员创建 (需设置 SEED_ADMIN_EMAIL + SEED_ADMIN_PASSWORD)');
  } else {
    const adminPassword = await bcrypt.hash(adminPlain, 10);
    await prisma.user.upsert({
      where: { email: adminEmail },
      // ⚠ 2026-10-25: 同 demo —— 显式配置了密码就必须**同步**到已有账号。
      //    之前 update 只写 role, 结果改了 SEED_ADMIN_PASSWORD 也不生效,
      //    而这个密码恰恰是公开过的旧密码, 换新密码是必须的。
      update: { role: 'SUPER_ADMIN', password: adminPassword },
      create: {
        email: adminEmail,
        name: '管理员',
        password: adminPassword,
        role: 'SUPER_ADMIN',
        companyName: '平台运营',
      },
    });
    console.log(`  ✓ 管理员已同步(密码已按 SEED_ADMIN_PASSWORD 更新): ${adminEmail}`);
  }

  // 7. 演示账号的示例财务模型 (2026-11-18)
  //
  // ⚠ 为什么要在 seed 里做:
  //   11-18 部署后跑批, 现金循环/行业/收入驱动线三组同时 FAIL 在「拿不到演示模型」上,
  //   而合规组 28/28 全过 —— 因为只有它自己会建模型。
  //   根因是这个模型**不是 seed 产物**: 它是验收脚本临时建的,
  //   清理脚本一删就没了 → 「演示账号能不能立刻上手演示」变得不可靠。
  //   放进 seed 之后, 每次部署完 demo 账号都自带一个**勾稽全通、诊断干净**的示例模型,
  //   验收跑批的第 0 步(set-demo-model.cjs)退化成兜底, 而不是前置依赖。
  //
  // ⚠ 两条纪律:
  //   1. 整段包在 try/catch 里 —— seed 这段失败**绝不能**影响 demo 密码同步那几行日志
  //      (deploy.sh 靠「密码已按 SEED_DEMO_PASSWORD 同步」判断密码本次是否生效)。
  //   2. 模型名固定 '验收用示例模型' —— 线上验收脚本按这个名字找模型, 改名会让它们找不到。
  //      (脚本现在还兜底「找不到就自己建」, 但那样每次跑批都会多出一个重复模型。)
  //
  // 数据说明: 下面用的是 `src/lib/finance/demo-fixture.json` —— **唯一数据源**。
  //   seed、线上验收脚本(_work/e2e/*.cjs)、夹具校验测试全部读同一份,
  //   避免出现「seed 建出来的模型」和「验收脚本以为存在的模型」对不上
  //   (11-18 那次验收连坐失败就是这种漂移的恶果)。
  //   夹具里的数字是**编造的演示数据**, 不是任何真实企业的经营数据; 标签里也写明了「非真实」。
  try {
    const demoFixture = loadDemoFixture();
    const DEMO_MODEL_NAME = demoFixture.name;
    const payload = {
      unit: demoFixture.unit,
      yearsJson: JSON.stringify(demoFixture.years),
      valuesJson: JSON.stringify(demoFixture.values),
      assumptionsJson: JSON.stringify(demoFixture.assumptions),
    };
    if (!demoUser) throw new Error('demo 账号不存在, 跳过演示模型');
    const existing = await prisma.financeModel.findFirst({
      where: { userId: demoUser.id, name: DEMO_MODEL_NAME },
    });
    if (existing) {
      await prisma.financeModel.update({ where: { id: existing.id }, data: payload });
      console.log(`  ↻ 演示示例模型已刷新: ${existing.id}`);
    } else {
      const created = await prisma.financeModel.create({
        data: { ...payload, userId: demoUser.id, name: DEMO_MODEL_NAME },
      });
      console.log(`  ✓ 演示示例模型已创建: ${created.id}`);
    }
  } catch (e) {
    // 表还不存在(首次部署时 db push 还没跑)等场景 → 跳过, 不影响 seed 的其它内容
    console.log(`  ⚠ 演示示例模型未写入(跳过): ${String((e as Error)?.message || e).slice(0, 120)}`);
  }

  console.log('🌱 Seed done.');
  if (demoUser) {
    console.log(
      `   demo 订阅: ${demoPlan.planCode} (¥${(demoAmount / 100).toFixed(0)}) 有效期至 ${demoExpiresAt
        .toISOString()
        .slice(0, 10)}`,
    );
    if (demoPlan.planCode === 'ANNUAL_5000') {
      // 让「demo 持最高档」这个风险对运维**可见** —— 报告把它列为低风险缺口,
      // 那就不能让它继续藏在代码里看不见。
      console.log(
        '   (demo 账号含行业方法论量化与 AI 案件分析; 如需降档: 在 .env 设 SEED_DEMO_PLAN=ANNUAL_3000 后重跑 seed)',
      );
    }
  }
  if (demoPlainConfigured) {
    console.log(`   demo 用户: ${demoEmail} (密码已按 SEED_DEMO_PASSWORD 同步)`);
  } else if (demoExisted) {
    console.log(`   demo 用户已存在, 密码未改动: ${demoEmail}`);
    console.log('   (未配置 SEED_DEMO_PASSWORD, 因此不会重置密码; 若已忘记密码请手动重置)');
  } else {
    // ⚠ 2026-11-19 低风险 #16: **明文密码不再打印到日志, 也不再落盘**。
    //   日志会被 PM2 落盘、被备份带走、被运维看到 —— 明文绝不能进这里。
    console.log('   ⚠ 未配置 SEED_DEMO_PASSWORD, 未创建 demo 账号(不生成明文密码)');
    console.log('   (如需创建: 先把密码写进 /opt/.compliance-saas.demo-password, 再按 deploy.sh 的 7.5/7.6 步走一遍)');
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
