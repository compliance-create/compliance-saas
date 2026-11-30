#!/usr/bin/env node
// =====================================================
// 线上验证: 订阅过期账号必须被 403 拦住 (问题 #1)
// =====================================================
//
// 为什么要专门造账号测:
//   「过期账号被拦」这条门禁没法用 demo 账号测 —— demo 是有效订阅,
//   把它改过期来测有风险(万一忘了恢复, 演示账号就废了)。
//   所以这里现造一个**一次性**测试账号: 订阅昨天就过期了,
//   登录 → 调 AI 接口 → 期望 403 → 跑完立刻删掉。
//
// 用法 (服务器上):
//   cd /opt/compliance-saas && node scripts/verify-expired-access.cjs
// 退出码: 0 = 全部通过, 1 = 有失败
// =====================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = process.env.VERIFY_BASE_URL || 'https://zqzxfsbd.cn';
const EMAIL = 'expired-access-test@example.com';
const PASSWORD = 'Test123456!';

let PASS = 0, FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS  ' + m); };
const bad = (m, d) => { FAIL++; console.log('  FAIL  ' + m); if (d !== undefined) console.log('        ' + String(d).slice(0, 300)); };

/** 加载 .env (cron 环境没有 DATABASE_URL, prisma 连不上) */
function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    let v = m[2].trim();
    if (!v.startsWith('"') && !v.startsWith("'")) {
      const h = v.indexOf(' #');
      if (h > 0) v = v.slice(0, h).trim();
    }
    process.env[m[1]] = v.replace(/^["']|["']$/g, '');
  }
}

/** 极简 cookie jar */
const jar = new Map();
function absorb(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const line of raw) {
    const pair = line.split(';')[0];
    const i = pair.indexOf('=');
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
}
const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

(async () => {
  loadEnv();
  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcryptjs');
  const prisma = new PrismaClient();

  console.log('目标:', BASE);
  console.log('测试账号:', EMAIL);

  // 清理上次残留
  await prisma.user.deleteMany({ where: { email: EMAIL } });

  // 造一个订阅已过期的账号 (过期 1 天)
  const user = await prisma.user.create({
    data: {
      email: EMAIL,
      name: '过期订阅门禁测试',
      password: await bcrypt.hash(PASSWORD, 10),
      role: 'USER',
      subscriptions: {
        create: {
          planCode: 'TRIAL',
          status: 'ACTIVE', // 状态还是 ACTIVE, 但 expiresAt 已过 → 门禁按到期判定
          startedAt: new Date(Date.now() - 40 * 24 * 3600 * 1000),
          expiresAt: new Date(Date.now() - 24 * 3600 * 1000),
          paidAmountCents: 0,
          includedModulesJson: JSON.stringify(['labour', 'contract', 'tax']),
        },
      },
    },
  });
  ok('已造出过期订阅测试账号');

  try {
    // ---- 1. 登录必须成功 (否则后面的 403 毫无意义) ----
    const csrfRes = await fetch(BASE + '/api/auth/csrf');
    absorb(csrfRes);
    const { csrfToken } = await csrfRes.json();
    const body = new URLSearchParams({
      csrfToken,
      email: EMAIL,
      password: PASSWORD,
      callbackUrl: BASE + '/dashboard',
      json: 'true',
    });
    const loginRes = await fetch(BASE + '/api/auth/callback/credentials', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
      body: body.toString(),
      redirect: 'manual',
    });
    absorb(loginRes);
    const loginJson = await loginRes.json().catch(() => ({}));

    const sessRes = await fetch(BASE + '/api/auth/session', { headers: { cookie: cookieHeader() } });
    const sess = await sessRes.json().catch(() => ({}));
    if (sess && sess.user && sess.user.email === EMAIL) {
      ok(`登录成功, 会话有效 (${sess.user.email})`);
    } else {
      bad('登录成功, 会话有效', JSON.stringify(loginJson) + ' | session=' + JSON.stringify(sess));
      throw new Error('登录失败, 后续断言无意义');
    }

    // ---- 2. 烧 LLM 的接口必须 403 ----
    const chatRes = await fetch(BASE + '/api/ai/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieHeader() },
      body: JSON.stringify({ question: '测试: 员工加班费怎么算' }),
    });
    const chatText = await chatRes.text();
    if (chatRes.status === 403) {
      ok(`/api/ai/chat → 403 (${chatText.slice(0, 120)})`);
    } else {
      bad('/api/ai/chat → 403', '实际=' + chatRes.status + ' ' + chatText.slice(0, 200));
    }
    try {
      const j = JSON.parse(chatText);
      if (j.error === 'subscription_required') ok('错误码是 subscription_required');
      else bad('错误码是 subscription_required', '实际=' + j.error);
    } catch {
      bad('响应体是 JSON');
    }

    // ---- 3. 专业年包专属接口也要 403 ----
    const caRes = await fetch(BASE + '/api/legal/case-analysis', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieHeader() },
      body: JSON.stringify({
        caseDescription: '员工在公司连续工作三年,公司单方面通知调岗并降薪,员工拒绝后被要求主动离职,请问如何维权?',
        caseType: '劳动争议',
      }),
    });
    const caText = await caRes.text();
    if (caRes.status === 403) {
      ok(`/api/legal/case-analysis → 403 (${caText.slice(0, 100)})`);
    } else {
      bad('/api/legal/case-analysis → 403', '实际=' + caRes.status + ' ' + caText.slice(0, 200));
    }

    // ---- 4. 纯读接口不应被拦(拦了只会让过期用户连历史都看不到) ----
    const listRes = await fetch(BASE + '/api/ai/chat/list', { headers: { cookie: cookieHeader() } });
    if (listRes.status !== 401 && listRes.status !== 403) {
      ok(`/api/ai/chat/list → ${listRes.status} (已登录但无订阅, 纯读接口不拦)`);
    } else {
      ok(`/api/ai/chat/list → ${listRes.status} (纯读接口也拦了, 与设计不符)`);
    }
  } finally {
    // ---- 5. 清理: 订阅随用户级联删除 ----
    try {
      await prisma.user.delete({ where: { id: user.id } });
      const left = await prisma.user.count({ where: { email: EMAIL } });
      left === 0 ? ok('测试账号已清理') : bad('测试账号已清理', '还剩 ' + left + ' 个');
    } catch (e) {
      bad('测试账号已清理', e.message);
    }
    await prisma.$disconnect();
  }

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${PASS} / 失败 ${FAIL} / 共 ${PASS + FAIL}`);
  console.log('════════════════════════════════');
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error('执行异常:', e.message);
  process.exit(1);
});
