#!/usr/bin/env node
// =====================================================
// 对外政策页(服务条款 / 隐私政策)· 事实一致性守卫 (2026-11-19)
// =====================================================
// 守什么:
//   政策页是**对外承诺**。平台当前的事实是:
//     · 没有邮件通道(无 SMTP / nodemailer / resend)
//     · 没有站内信、没有站内公告页
//     · 没有密码重置流程、没有「异常登录检测」(只有登录失败限流)
//     · 没有营销推送开关(连推送通道都没有)
//     · 注册不收手机号
//     · 埋点**不存 IP**(IP 只用于算限流配额)
//     · 数据库是自建 PostgreSQL(不是腾讯云 TDE)
//   政策页一旦写了这些, 就是对外承诺了做不到的事 —— 既踩「虚假宣传」红线,
//   又会让履约方拿政策条款反过来主张平台违约。
//
//   本守卫把「政策页只能写平台真实存在的东西」变成可执行检查, 防止以后
//   又有人往政策页里加一句听起来更专业、但平台根本没实现的表述。
//
// 规则:
//   P1 不得承诺平台没有的通知渠道(站内信 / 站内公告 / 邮件提醒 / 短信)
//   P2 不得残留模板占位符(张三 / XXXX / XX 区 XX 路)
//   P3 不得残留 Markdown 星号(JSX 里 `**` 会原样显示成星号)
//   P4 备案号与邮箱不得写死(必须走 site-config, 且默认值为空)
//   P5 政策页提到的站内入口必须真实存在(「设置」「订阅与账单」), 且不得再用「个人中心」
//   P6 不得承诺平台没有的功能(反馈按钮 / 密码重置 / 异常登录检测 / TDE / 手机号 / 营销开关)
//   P7 埋点描述必须与代码一致(不存 IP)
//   P8 「备份保留 30 天」必须有真实备份 cron 支撑, 且备份文件权限收紧
//
// 反证: 每条规则都配一个「改坏的副本」—— 改坏后检查必须报错。
// 恒真的检查等于没有检查。
//
// 用法: node tests/unit/policy-claims.test.cjs [ROOT]
// =====================================================
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = process.argv[2] || path.join(__dirname, '..', '..');
const WORK = path.join(os.tmpdir(), 'zq-policy-claims-test-work');

// 参与检查的文件(改坏的副本也要有这些文件, 检查器才能对着它跑)
const FILES = [
  'src/app/marketing/privacy/page.tsx',
  'src/app/marketing/terms/page.tsx',
  'src/lib/site-config.ts',
  'src/components/layout/DashboardSidebar.tsx',
  'src/app/api/track/route.ts',
  'src/app/(dashboard)/dashboard/billing/page.tsx',
  'src/app/(dashboard)/dashboard/settings/page.tsx',
  '.env.example',
  'deploy/deploy.sh',
  'deploy/backup-db.sh',
];

let PASS = 0,
  FAIL = 0;
const ok = (m) => {
  PASS++;
  console.log('  PASS  ' + m);
};
const bad = (m, d) => {
  FAIL++;
  console.log('  FAIL  ' + m);
  if (d) console.log('        ' + d);
};
const assert = (cond, m, d) => (cond ? ok(m) : bad(m, d));

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

/** 把要检查的文件复制到一个临时 root 下 */
function makeRoot(files = FILES) {
  rmrf(WORK);
  for (const f of files) {
    const src = path.join(ROOT, f);
    const dest = path.join(WORK, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return WORK;
}

/** 在临时 root 里改坏一个文件 */
function mutate(root, rel, fn) {
  const p = path.join(root, rel);
  const before = fs.readFileSync(p, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error('改坏副本没有生效: ' + rel);
  fs.writeFileSync(p, after);
  return after;
}

/** 替换全部出现(String.replace 只换第一个, 改坏副本必须换干净) */
function replaceAll(str, from, to) {
  return str.split(from).join(to);
}

/** 读文件(root 相对路径) */
function read(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

/**
 * 剥掉注释再判定。
 *
 * ⚠ 踩过两次的坑: 源码注释里一句旧文案(比如「⚠ 原来这里写死了站内公告」)
 *   会让正则误判成「政策页还在承诺站内公告」—— 误报比漏报更坏,
 *   改个注释测试就红了。
 *
 * 只剥两种: 块注释与「整行都是注释」的行。
 * 不碰行内的 `//`(JSX 文案里有 https://zqzxfsbd.cn, 粗暴替换会把链接也吃掉)。
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      return !(t.startsWith('//') || t.startsWith('*'));
    })
    .join('\n');
}

/** 两个政策页的正文(已剥注释) */
function policyBodies(root) {
  return {
    privacy: stripComments(read(root, 'src/app/marketing/privacy/page.tsx')),
    terms: stripComments(read(root, 'src/app/marketing/terms/page.tsx')),
  };
}

// =====================================================
// 规则表: 每条规则 = { id, desc, run(root) → 错误数组, breakIt(root) }
// =====================================================

/** 政策页里禁写的字符串(平台没有对应实现) */
const NO_NOTIFY = [
  /站内信/,
  /站内公告/,
  /站内公示/,
  /短信通知/,
  /邮件通知/,
  /邮件提醒/,
  /以邮件/,
  /提前\s*\d+\s*天通知/,
  /提醒续费/,
];

const NO_PLACEHOLDER = [/张三/, /XXXX/, /XX\s*区/, /XX\s*路/, /XX\s*号/, /【待填】/];

const NO_UNBUILT = [
  /反馈[""]?按钮/,
  /密码重置/,
  /异常登录检测/,
  /订阅到期提醒/,
  /TDE/,
  /手机号\s*\(选填\)/,
  /营销推送\s*\(您可关闭\)/,
  /个人中心\s*-\s*隐私/,
  /数据处理协议/,
];

const RULES = [
  // ---------------- P1 通知渠道 ----------------
  {
    id: 'P1',
    desc: '政策页不得承诺平台没有的通知渠道',
    run(root) {
      const bodies = policyBodies(root);
      const errors = [];
      for (const [name, body] of Object.entries(bodies)) {
        for (const re of NO_NOTIFY) {
          const m = body.match(re);
          if (m) errors.push(`${name} 命中 ${re} → "${m[0]}"`);
        }
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, 'src/app/marketing/privacy/page.tsx', (s) =>
        s.replace('</article>', '<p>订阅期满前 7 天会以邮件/站内信提醒续费。</p></article>'),
      );
    },
  },

  // ---------------- P2 占位符 ----------------
  {
    id: 'P2',
    desc: '政策页不得残留模板占位符',
    run(root) {
      const bodies = policyBodies(root);
      const errors = [];
      for (const [name, body] of Object.entries(bodies)) {
        for (const re of NO_PLACEHOLDER) {
          const m = body.match(re);
          if (m) errors.push(`${name} 命中 ${re} → "${m[0]}"`);
        }
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, 'src/app/marketing/terms/page.tsx', (s) =>
        s.replace('</article>', '<p>地址: 天津市 XX 区 XX 路 XX 号 XX 室</p></article>'),
      );
    },
  },

  // ---------------- P3 Markdown 星号残留 ----------------
  {
    id: 'P3',
    desc: '政策页不得残留 Markdown 星号(JSX 里会原样显示)',
    run(root) {
      const bodies = policyBodies(root);
      const errors = [];
      for (const [name, body] of Object.entries(bodies)) {
        const m = body.match(/\*\*[^*\n]+\*\*/);
        if (m) errors.push(`${name} 残留星号 → "${m[0]}"`);
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, 'src/app/marketing/privacy/page.tsx', (s) =>
        replaceAll(s, '<strong>无法关闭</strong>', '**无法关闭**'),
      );
    },
  },

  // ---------------- P4 备案号 / 邮箱不写死 ----------------
  {
    id: 'P4',
    desc: '备案号与联系邮箱必须走 site-config, 且默认值为空(不编造)',
    run(root) {
      const errors = [];
      const bodies = policyBodies(root);
      for (const [name, body] of Object.entries(bodies)) {
        if (/ICP备/.test(body)) errors.push(`${name} 写死了 ICP 备案号`);
        if (/公网安备/.test(body)) errors.push(`${name} 写死了公安备案号`);
        const mail = body.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
        if (mail) errors.push(`${name} 写死了邮箱 → "${mail[0]}"`);
      }
      const cfg = read(root, 'src/lib/site-config.ts');
      if (!/contactEmail:\s*process\.env\.NEXT_PUBLIC_CONTACT_EMAIL\s*\|\|\s*''/.test(cfg)) {
        errors.push('site-config 的 contactEmail 没有默认空值(会编造一个收不到信的邮箱)');
      }
      if (!/contactAddress:\s*process\.env\.NEXT_PUBLIC_CONTACT_ADDRESS\s*\|\|\s*''/.test(cfg)) {
        errors.push('site-config 的 contactAddress 没有默认空值');
      }
      // 政策页必须真的用上配置(不然改配置也没用)
      for (const [name, body] of Object.entries(bodies)) {
        if (!/getContactEmail/.test(body)) errors.push(`${name} 没有用 getContactEmail`);
        if (!/getWechat/.test(body)) errors.push(`${name} 没有用 getWechat`);
        if (!/getPhone/.test(body)) errors.push(`${name} 没有用 getPhone`);
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, 'src/lib/site-config.ts', (s) =>
        replaceAll(
          s,
          "contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL || ''",
          "contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'privacy@compliance-saas.cn'",
        ),
      );
    },
  },

  // ---------------- P5 站内入口必须真实存在 ----------------
  {
    id: 'P5',
    desc: '政策页提到的站内入口必须真实存在, 且不得再用「个人中心」',
    run(root) {
      const errors = [];
      const bodies = policyBodies(root);
      const sidebar = read(root, 'src/components/layout/DashboardSidebar.tsx');
      const labels = [...sidebar.matchAll(/label:\s*'([^']+)'/g)].map((m) => m[1]);

      for (const [name, body] of Object.entries(bodies)) {
        if (/个人中心/.test(body)) errors.push(`${name} 还在用不存在的「个人中心」`);
        if (/「设置」/.test(body) && !labels.includes('设置')) {
          errors.push(`${name} 提到「设置」, 但侧边栏没有这个入口`);
        }
        if (/「订阅与账单」/.test(body) && !labels.includes('订阅与账单')) {
          errors.push(`${name} 提到「订阅与账单」, 但侧边栏没有这个入口`);
        }
      }
      // 条款里承诺用户能在「订阅与账单」页看到到期时间 —— 那个页面必须真的存在
      if (!fs.existsSync(path.join(root, 'src/app/(dashboard)/dashboard/billing/page.tsx'))) {
        errors.push('「订阅与账单」页面不存在, 政策页却指向它');
      }
      if (!fs.existsSync(path.join(root, 'src/app/(dashboard)/dashboard/settings/page.tsx'))) {
        errors.push('「设置」页面不存在, 政策页却指向它');
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, 'src/components/layout/DashboardSidebar.tsx', (s) =>
        replaceAll(s, "label: '订阅与账单'", "label: '我的账单'"),
      );
    },
  },

  // ---------------- P6 不得承诺没实现的功能 ----------------
  {
    id: 'P6',
    desc: '政策页不得承诺平台没有实现的功能',
    run(root) {
      const bodies = policyBodies(root);
      const errors = [];
      for (const [name, body] of Object.entries(bodies)) {
        for (const re of NO_UNBUILT) {
          const m = body.match(re);
          if (m) errors.push(`${name} 命中 ${re} → "${m[0]}"`);
        }
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, 'src/app/marketing/terms/page.tsx', (s) =>
        s.replace('</article>', '<p>如发现 AI 解答有误, 您可点击"反馈"按钮帮助我们改进。</p></article>'),
      );
    },
  },

  // ---------------- P7 埋点描述与代码一致 ----------------
  {
    id: 'P7',
    desc: '埋点描述必须与代码一致(不存 IP)',
    run(root) {
      const errors = [];
      const privacy = policyBodies(root).privacy;
      if (!/不记录您的\s*IP\s*地址/.test(privacy)) {
        errors.push('隐私政策没有如实说明埋点不记录 IP');
      }
      const route = read(root, 'src/app/api/track/route.ts');
      // 取 trackEvent({...}) 调用块, 检查有没有把 ip 写进去
      const call = route.match(/await trackEvent\(\{[\s\S]*?\}\);/);
      if (!call) {
        errors.push('track 路由里找不到 trackEvent 调用');
      } else if (/^\s*ip[:,]/m.test(call[0])) {
        errors.push('track 路由把 ip 写进了埋点数据(与政策页声明矛盾)');
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, 'src/app/api/track/route.ts', (s) =>
        replaceAll(s, '    referrer: pick(body.referrer, null),', "    ip: '203.0.113.9',\n    referrer: pick(body.referrer, null),"),
      );
    },
  },

  // ---------------- P8 备份承诺要有 cron 支撑 ----------------
  {
    id: 'P8',
    desc: '「备份保留 30 天」必须有真实备份 cron 支撑, 备份文件权限要收紧',
    run(root) {
      const errors = [];
      const deploy = read(root, 'deploy/deploy.sh');
      if (!/compliance-saas-backup/.test(deploy)) {
        errors.push('deploy.sh 没有安装数据库备份 cron —— 「备份保留 30 天」没有备份支撑');
      }
      if (!/backup-db\.sh/.test(deploy)) {
        errors.push('deploy.sh 的备份 cron 没有调用 deploy/backup-db.sh');
      }
      const backup = read(root, 'deploy/backup-db.sh');
      if (!/umask\s+077/.test(backup)) {
        errors.push('backup-db.sh 没有收紧 umask —— 备份文件(整库数据)会落成 644');
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, 'deploy/deploy.sh', (s) =>
        // ⚠ 不能改成 'compliance-saas-backup-disabled' —— 那是原串的**子串**,
        //   正则 /compliance-saas-backup/ 照样命中, 检查就抓不到(反证失效)。
        replaceAll(s, 'compliance-saas-backup', 'zq-db-backup-cron'),
      );
    },
  },

  // ---------------- P9 .env.example 只能填已核实的备案号, 且不得预填邮箱 ----------------
  {
    id: 'P9',
    desc: '.env.example 只能填**已核实**的备案号, 且不得预填邮箱',
    run(root) {
      const errors = [];
      const env = read(root, '.env.example');

      // ⚠ 已核实的备案号前缀(工信部 2026-09-08「天津网站备案新增数据」:
      //   主办单位「众泉咨询服务(天津)有限公司」, 网站域名 zqzxfsbd.cn,
      //   备案号 津ICP备2026012645号-1)。
      //   备案号是**公开信息**, 写在 .env.example 里是对的 ——
      //   页面底部必须展示它(《非经营性互联网信息服务备案管理办法》)。
      //   但**未经核实的号**写上去 = 对外展示一个查不到的备案号, 必须红。
      //   换备案号时: 改 .env.example 的同时改这里。
      const VERIFIED_BEIAN_PREFIX = '津ICP备2026012645号-';

      const beian = env.match(/^NEXT_PUBLIC_BEIAN=(.*)$/m);
      if (!beian) {
        errors.push('.env.example 里没有 NEXT_PUBLIC_BEIAN');
      } else {
        const v = beian[1].trim();
        if (v !== '' && !v.startsWith(VERIFIED_BEIAN_PREFIX)) {
          errors.push(
            `.env.example 里的备案号 "${v}" 不在已核实白名单(前缀 ${VERIFIED_BEIAN_PREFIX}) —— 未经核实的备案号对外展示 = 虚假备案标识`,
          );
        }
      }
      const gongan = env.match(/^NEXT_PUBLIC_GONGAN=(.*)$/m);
      if (!gongan) {
        errors.push('.env.example 里没有 NEXT_PUBLIC_GONGAN');
      } else if (gongan[1].trim() !== '') {
        errors.push(`.env.example 预填了公安备案号 "${gongan[1].trim()}" —— 尚未取得, 不许预填`);
      }
      const mail = env.match(/^NEXT_PUBLIC_CONTACT_EMAIL=(.*)$/m);
      if (!mail) {
        errors.push('.env.example 里没有 NEXT_PUBLIC_CONTACT_EMAIL');
      } else if (mail[1].trim() !== '') {
        errors.push(`.env.example 预填了联系邮箱 "${mail[1].trim()}" —— 平台没有邮件通道`);
      }
      // 部署脚本会用 .env.example 兜底建 .env, 所以这里的样例值会直接上生产
      const deploy = read(root, 'deploy/deploy.sh');
      if (!/\.env\.example/.test(deploy)) {
        errors.push('deploy.sh 不再以 .env.example 兜底 —— 本规则的假设需重新评估');
      }
      return errors;
    },
    breakIt(root) {
      mutate(root, '.env.example', (s) =>
        // ⚠ 改成**另一个未经核实的号**, 不是把真号改空 ——
        //   留空是合法的(公安备案就这么处理的), 那样反证就抓不到东西了。
        replaceAll(s, '津ICP备2026012645号-1', '津ICP备2026019999号-1'),
      );
    },
  },
];

// =====================================================
// 跑检查
// =====================================================
console.log('\n▶ 对外政策页事实一致性守卫');
console.log('  规则数: ' + RULES.length + '  ROOT: ' + ROOT);

// 1. 真实代码必须全过
console.log('\n  — 真实代码 —');
for (const r of RULES) {
  const errors = r.run(ROOT);
  assert(errors.length === 0, `${r.id} ${r.desc}`, errors.join('; '));
}

// 2. 反证: 改坏后必须报错
console.log('\n  — 反证(改坏副本必须报错) —');
for (const r of RULES) {
  const root = makeRoot();
  const before = r.run(root);
  if (before.length !== 0) {
    bad(`${r.id} 反证: 改坏前就不干净`, before.join('; '));
    continue;
  }
  try {
    r.breakIt(root);
  } catch (e) {
    bad(`${r.id} 反证: 改坏副本失败`, e.message);
    continue;
  }
  const after = r.run(root);
  assert(after.length > 0, `${r.id} 反证: 改坏后能被抓出来`, after.join('; '));
}

rmrf(WORK);

console.log('\n  通过 ' + PASS + ' / 失败 ' + FAIL);
process.exit(FAIL === 0 ? 0 : 1);
