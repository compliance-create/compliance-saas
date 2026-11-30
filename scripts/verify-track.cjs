#!/usr/bin/env node
// =====================================================
// 线上验证: 转化漏斗埋点真的落库了 (2026-11-14)
// =====================================================
// 为什么必须实跑:
//   埋点这条链路有 5 个环节, 每一个都能单独"看着对"却整体不通:
//     客户端 → /api/track → 限流 → 事件名白名单 → Prisma 写表
//   单测只能覆盖纯函数那部分; 真正要验的是"打一个事件, 表里真多一行,
//   而且字段是对的"。
//
// 验什么:
//   1. TrackEvent 表存在(没建表的话 prisma db push 没跑成功)
//   2. 合法事件 → 204 且真的落库, event/day/visitorId 正确
//   3. 非法事件名 → 204 且**不落库**(白名单挡住了垃圾数据)
//   4. 坏 body → 204 且不落库(不能 500)
//   5. props 里的嵌套对象被丢掉(隐私防线)
//   6. 表里没有 IP / 邮箱这类字段(结构层面的隐私保证)
//
// 用法 (服务器上):
//   cd /opt/compliance-saas && node scripts/verify-track.cjs
// 退出码: 0 = 全部通过, 1 = 有失败
// =====================================================
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = process.env.VERIFY_BASE_URL || 'http://localhost:3000';

let PASS = 0;
let FAIL = 0;
const failures = [];
const ok = (m, d) => {
  PASS++;
  console.log('  PASS  ' + m);
  if (d !== undefined) console.log('        ' + String(d).slice(0, 300));
};
const bad = (m, d) => {
  FAIL++;
  failures.push(m);
  console.log('  FAIL  ' + m);
  if (d !== undefined) console.log('        ' + String(d).slice(0, 300));
};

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

async function post(pathname, body, headers = {}) {
  const res = await fetch(BASE + pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  let text = '';
  try {
    text = await res.text();
  } catch {
    text = '';
  }
  return { status: res.status, text };
}

(async () => {
  loadEnv();
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();

  console.log('目标:', BASE);
  console.log('');

  // ---------- 1. 表存在 ----------
  console.log('▶ 表结构');
  let columns = [];
  try {
    const cols = await prisma.$queryRawUnsafe(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'TrackEvent'`,
    );
    columns = cols.map((c) => c.column_name);
  } catch (e) {
    bad('查 TrackEvent 表结构', e instanceof Error ? e.message : e);
  }
  columns.length
    ? ok('TrackEvent 表存在', '列: ' + columns.join(', '))
    : bad('TrackEvent 表不存在 —— prisma db push 没跑成功');

  // 隐私: 结构上就不该有 ip / email 这类列
  const forbiddenCols = columns.filter((c) =>
    /(^|_)(ip|email|phone|company|wechat|openid)($|_)/i.test(c),
  );
  forbiddenCols.length === 0
    ? ok('表里没有 IP/邮箱/公司名这类字段', columns.join(', '))
    : bad('表里有不该有的字段', forbiddenCols.join(', '));

  const marker = 'verify-track-' + Date.now();
  const visitorId = marker;

  try {
    // ---------- 2. 合法事件落库 ----------
    console.log('');
    console.log('▶ 合法事件');
    const before = await prisma.trackEvent.count({ where: { visitorId } });
    const r1 = await post('/api/track', {
      event: 'landing_view',
      path: '/',
      visitorId,
      source: 'wechat',
      medium: 'social',
      campaign: 'launch',
      props: { cta: 'hero_trial' },
    });
    r1.status === 204
      ? ok('合法事件返回 204', 'status=' + r1.status)
      : bad('合法事件应返回 204', 'status=' + r1.status + ' body=' + r1.text.slice(0, 200));

    const row = await prisma.trackEvent.findFirst({
      where: { visitorId },
      orderBy: { createdAt: 'desc' },
    });
    row
      ? ok('事件真的落库了', JSON.stringify(row))
      : bad('事件没落库 —— 写入链路有问题');
    if (row) {
      row.event === 'landing_view' ? ok('event 字段正确') : bad('event 字段不对', row.event);
      /^\d{4}-\d{2}-\d{2}$/.test(row.day) ? ok('day 字段是 YYYY-MM-DD', row.day) : bad('day 字段不对', row.day);
      row.source === 'wechat' ? ok('source 归因写进去了', row.source) : bad('source 不对', row.source);
      row.campaign === 'launch' ? ok('campaign 写进去了', row.campaign) : bad('campaign 不对', row.campaign);
      row.propsJson && row.propsJson.includes('hero_trial')
        ? ok('props 保留了普通值', row.propsJson)
        : bad('props 不对', row.propsJson);
      const after = await prisma.trackEvent.count({ where: { visitorId } });
      after === before + 1
        ? ok('只落了一行', 'before=' + before + ' after=' + after)
        : bad('落库行数不对', 'before=' + before + ' after=' + after);
    }

    // ---------- 3. 非法事件名被挡 ----------
    console.log('');
    console.log('▶ 非法事件名');
    const bad2 = 'not_a_real_event_' + Date.now();
    const r2 = await post('/api/track', { event: bad2, visitorId: bad2 });
    r2.status === 204
      ? ok('非法事件名也返回 204(不报错)', 'status=' + r2.status)
      : bad('非法事件名应返回 204', 'status=' + r2.status);
    const badRow = await prisma.trackEvent.findFirst({ where: { visitorId: bad2 } });
    badRow === null
      ? ok('非法事件名没有落库(白名单挡住了)')
      : bad('非法事件名竟然落库了', JSON.stringify(badRow));

    // ---------- 4. 坏 body ----------
    console.log('');
    console.log('▶ 坏 body');
    const bad3 = 'verify-track-bad-' + Date.now();
    const r3 = await post('/api/track', 'not-json-at-all', {
      'content-type': 'application/json',
    });
    r3.status === 204
      ? ok('坏 body 返回 204 而不是 500', 'status=' + r3.status)
      : bad('坏 body 应返回 204', 'status=' + r3.status + ' body=' + r3.text.slice(0, 200));
    const r3b = await post('/api/track', { visitorId: bad3 });
    r3b.status === 204
      ? ok('缺 event 字段返回 204', 'status=' + r3b.status)
      : bad('缺 event 字段应返回 204', 'status=' + r3b.status);
    const badRow3 = await prisma.trackEvent.count({ where: { visitorId: bad3 } });
    badRow3 === 0 ? ok('坏 body 没有落库') : bad('坏 body 竟然落库了', 'count=' + badRow3);

    // ---------- 5. 嵌套对象被丢掉 ----------
    console.log('');
    console.log('▶ props 清洗');
    const marker2 = 'verify-track-props-' + Date.now();
    await post('/api/track', {
      event: 'cta_click',
      visitorId: marker2,
      props: {
        keep: 'yes',
        nested: { secret: 'should-not-appear' },
        arr: [1, 2, 3],
        num: 42,
      },
    });
    const row2 = await prisma.trackEvent.findFirst({ where: { visitorId: marker2 } });
    if (!row2) {
      bad('props 测试事件没落库');
    } else {
      row2.propsJson.includes('keep') ? ok('普通 prop 保留') : bad('普通 prop 丢了', row2.propsJson);
      row2.propsJson.includes('should-not-appear')
        ? bad('嵌套对象没被清掉(隐私漏洞)', row2.propsJson)
        : ok('嵌套对象被清掉了');
      row2.propsJson.includes('"num":42')
        ? ok('数字 prop 保留')
        : bad('数字 prop 不对', row2.propsJson);
    }
  } finally {
    // ---------- 清理 ----------
    try {
      const del = await prisma.trackEvent.deleteMany({
        where: { visitorId: { startsWith: 'verify-track-' } },
      });
      console.log('');
      console.log('已清理测试事件: ' + del.count + ' 行');
    } catch (e) {
      console.error('清理失败:', e);
    }
    // 顺带清掉外网探针留下的行(见 tests/e2e/verify-track-online.cjs 与 cdp-verify-track.cjs)
    // ⚠ 用**前缀**匹配, 不要写死 id 列表: 探针版本一多(cdp_probe / cdp_probe2 / ...)
    //   固定列表就会漏, 漏掉的探针数据会一直躺在报表里冒充真实流量。
    try {
      const del2 = await prisma.trackEvent.deleteMany({
        where: {
          OR: [
            { source: { startsWith: 'cdp_probe' } },
            { source: { startsWith: 'online_probe' } },
            { source: { startsWith: 'zzz' } },
          ],
        },
      });
      if (del2.count) console.log('已清理探针事件: ' + del2.count + ' 行');
    } catch (e) {
      console.error('清理探针事件失败:', e);
    }
    await prisma.$disconnect();
  }

  console.log('');
  console.log('════════════════════════════════');
  console.log(`  通过 ${PASS} / 失败 ${FAIL}`);
  if (failures.length) {
    console.log('  失败项:');
    failures.forEach((f) => console.log('   - ' + f));
  }
  console.log('════════════════════════════════');
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error('执行异常:', e);
  process.exit(1);
});
