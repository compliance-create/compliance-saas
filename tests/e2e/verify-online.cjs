#!/usr/bin/env node
// =====================================================
// 线上端到端复测 (从外部访问生产站点)
// 覆盖: #1 订阅门禁 / #2 法条校验 / #5 验证码 / #6 demo 密码 / #3 文案
// 用法: node verify-online.cjs <demo密码>
// =====================================================
const BASE = process.argv[3] || 'https://zqzxfsbd.cn';
const PW = process.argv[2];
if (!PW) {
  console.error('用法: node verify-online.cjs <demo密码>');
  process.exit(2);
}

let PASS = 0, FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS  ' + m); };
const bad = (m, d) => { FAIL++; console.log('  FAIL  ' + m); if (d !== undefined) console.log('        ' + String(d).slice(0, 300)); };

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
async function req(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const ck = cookieHeader();
  if (ck) headers.cookie = ck;
  const res = await fetch(BASE + path, { ...opts, headers, redirect: 'manual' });
  absorb(res);
  return res;
}
async function jreq(path, opts = {}) {
  const res = await req(path, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { res, text, json, status: res.status };
}

console.log('目标:', BASE, ' buildId 探测中...');

(async () => {
  // ---------- 0. buildId ----------
  const home = await req('/');
  const homeText = await home.text();
  const bm = homeText.match(/"buildId":"([^"]+)"/);
  console.log('  buildId =', bm ? bm[1] : '(取不到)');

  // ---------- 1. #6 demo 账号实登 ----------
  console.log('\n[1] #6 demo 账号登录');
  const csrfRes = await jreq('/api/auth/csrf');
  const csrfToken = csrfRes.json && csrfRes.json.csrfToken;
  csrfToken ? ok('拿到 csrfToken') : bad('拿到 csrfToken', csrfRes.text);

  const form = new URLSearchParams({
    csrfToken: csrfToken || '',
    // ⚠ 2026-12-08 · 第三十六版: 登录字段改成 identifier(手机号/身份证/信用代码/邮箱任一)。
    //   这里用 demo 的邮箱当标识 —— 老账号照样能登, 这正是要验的。
    identifier: 'demo@example.com',
    password: PW,
    callbackUrl: BASE + '/dashboard',
    json: 'true',
  });
  const login = await jreq('/api/auth/callback/credentials', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const sessionCookie = [...jar.keys()].find((k) => /session-token/.test(k));
  if (sessionCookie) ok('拿到会话 cookie: ' + sessionCookie);
  else bad('拿到会话 cookie', JSON.stringify(login.json) || login.text);
  if (login.json && login.json.error) bad('登录无 error', JSON.stringify(login.json));

  const sess = await jreq('/api/auth/session');
  const u = sess.json && sess.json.user;
  if (u && u.email === 'demo@example.com') {
    ok(`会话有效: ${u.email} role=${u.role}`);
  } else {
    bad('会话有效 (demo@example.com)', JSON.stringify(sess.json));
  }

  // ---------- 2. #1 订阅门禁: 未登录访问 AI 接口 ----------
  console.log('\n[2] #1 订阅门禁 / 鉴权');
  const jarBefore = new Map(jar);
  jar.clear(); // 匿名
  const anonChat = await jreq('/api/ai/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: '测试' }),
  });
  anonChat.status === 401
    ? ok('未登录调 /api/ai/chat → 401')
    : bad('未登录调 /api/ai/chat → 401', '实际=' + anonChat.status + ' ' + anonChat.text);

  const anonList = await jreq('/api/ai/chat/list');
  anonList.status === 401
    ? ok('未登录调 /api/ai/chat/list → 401')
    : bad('未登录调 /api/ai/chat/list → 401', '实际=' + anonList.status);

  jar.clear();
  for (const [k, v] of jarBefore) jar.set(k, v);

  // ---------- 3. #5 验证码 ----------
  console.log('\n[3] #5 验证码');
  const cap = await jreq('/api/auth/captcha');
  if (cap.json && cap.json.id && typeof cap.json.imageDataUrl === 'string' && cap.json.imageDataUrl.startsWith('data:image/png')) {
    ok(`验证码接口返回 JSON: id=${String(cap.json.id).slice(0, 12)}… imageDataUrl=${cap.json.imageDataUrl.length} 字节`);
  } else {
    bad('验证码接口返回 JSON', cap.status + ' ' + cap.text.slice(0, 120));
  }

  const reg = await jreq('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // ⚠ 2026-12-08 · 第三十六版: 注册参数换成「档位 + 标识」, 邮箱不再是必填。
    //   这里故意**不带验证码**, 验的是验证码闸门。
    body: JSON.stringify({
      accountType: 'personal',
      identifier: '13812345678',
      password: 'Abcd1234!xyz',
    }),
  });
  if (reg.status === 400 && /验证码/.test(reg.text)) {
    ok('注册不带验证码 → 400 且提示含「验证码」');
  } else {
    bad('注册不带验证码 → 400', reg.status + ' ' + reg.text.slice(0, 120));
  }

  // ---------- 4. #3 文案 ----------
  console.log('\n[4] #3 文案');
  const pricing = await req('/pricing');
  const pText = await pricing.text();
  pText.includes('参考案例')
    ? ok('定价页含「参考案例」')
    : bad('定价页含「参考案例」', '没找到');
  const idx = pText.indexOf('参考案例');
  if (idx >= 0) console.log('        片段: …' + pText.slice(Math.max(0, idx - 60), idx + 40).replace(/<[^>]+>/g, ' ') + '…');

  // ---------- 5. #2 法条校验 (需要登录 + LLM) ----------
  console.log('\n[5] #2 法条校验 (调一次真实案件分析, 会烧 3 点配额)');
  const ca = await jreq('/api/legal/case-analysis', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      caseDescription: '员工在公司连续工作三年,2025年3月公司以经营困难为由单方面通知调岗并降低工资,员工拒绝后公司要求其主动离职,员工主张公司构成违法解除要求支付赔偿金,请问应如何维权,能引用哪些法律条文?',
      caseType: '劳动争议',
    }),
  });
  if (ca.status === 200) {
    const result = ca.json && ca.json.analysis && ca.json.analysis.result;
    const checks = result && result.citationChecks;
    if (Array.isArray(checks) && checks.length > 0) {
      ok(`返回带 citationChecks, 共 ${checks.length} 条`);
      const kinds = {};
      for (const c of checks) kinds[c.status] = (kinds[c.status] || 0) + 1;
      console.log('        分布:', JSON.stringify(kinds));
      console.log('        样例:', JSON.stringify(checks.slice(0, 2)));
    } else {
      bad('返回带 citationChecks', '没有该字段: ' + JSON.stringify(Object.keys(result || {})));
    }
    const sim = result && result.similarCases;
    if (Array.isArray(sim) && sim.length) {
      const sample = JSON.stringify(sim[0]);
      // 服务端脱敏兜底后, 案号统一成「（20XX）某民初某号」
      /（20\d\d|20XX）某/.test(sample)
        ? ok('参考案例案号是占位形式(非可检索案号)')
        : bad('参考案例案号是占位形式(非可检索案号)', sample.slice(0, 160));
      console.log('        样例:', sample.slice(0, 220));
      // 法院名必须脱敏
      const c = sim[0].court || '';
      c.includes('某')
        ? ok('参考案例法院已脱敏: ' + c)
        : bad('参考案例法院已脱敏', c);
      // 案号里不能残留具体法院代字
      const doc = sim[0].docNumber || '';
      /[京沪粤苏浙津渝冀晋蒙辽吉黑]/.test(doc)
        ? bad('案号里不能残留法院代字', doc)
        : ok('案号里没有残留法院代字');
    }
  } else {
    bad('案件分析返回 200', ca.status + ' ' + ca.text.slice(0, 200));
  }

  // ---------- 6. 要素式模板页: 中文 slug 的 URL 必须能打开 ----------
  // ⚠ 2026-12-04 用户报「点『去生成要素式诉状』→ 404」的根因:
  //   Next 14 把交给**页面**的动态段又 encodeURIComponent 了一次,
  //   中文 slug 查不到模板 → notFound() → 404。
  //   这个坑只在 URL 带中文时触发, 本地测不出来 → 必须站外真 GET 一次。
  //
  // ⚠ 判据不能写 body.includes('This page could not be found'):
  //   Next 会把 not-found 组件**预置进每一个页面**的 RSC 数据里,
  //   正常页面的 HTML 里也有这句话 → 用它判会**假红**。
  //   → 判据 = 状态码 200 + 页面里有模板名 + 有表单字段;
  //     并用「不存在的 slug 必须 404」做反例校验, 让判据自己证明能区分真假。
  console.log('\n---------- 6. 要素式模板页(中文 slug) ----------');
  {
    const tmplSlug = 'civil-0-买卖合同纠纷';
    const r = await jreq('/dashboard/legal/yaosu/' + encodeURIComponent(tmplSlug));
    if (r.status !== 200) {
      bad('中文 slug 的模板页不是 200', 'status=' + r.status);
    } else if (!r.text.includes('买卖合同纠纷')) {
      bad('中文 slug 的模板页没有模板名(可能是 404 页)', r.text.slice(0, 160));
    } else if (!r.text.includes('受理法院')) {
      bad('中文 slug 的模板页没有表单字段', r.text.slice(0, 160));
    } else {
      ok('中文 slug 的模板页能打开并渲染出模板与表单: ' + tmplSlug);
    }

    // 反例校验: 真的不存在的 slug 必须 404 —— 证明上面的判据能区分真假
    const nx = await jreq('/dashboard/legal/yaosu/' + encodeURIComponent('no-such-slug-xyz'));
    nx.status === 404
      ? ok('不存在的 slug 仍然是 404(判据能区分真假)')
      : bad('不存在的 slug 没返回 404', 'status=' + nx.status);
  }

  console.log('\n════════════════════════════════');
  console.log(`  通过 ${PASS} / 失败 ${FAIL} / 共 ${PASS + FAIL}`);
  console.log('════════════════════════════════');
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error('执行异常:', e);
  process.exit(1);
});
