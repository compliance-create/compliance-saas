#!/usr/bin/env node
// =====================================================
// 「报告明细缺失」端到端验收 (2026-11-21)
// =====================================================
// 验的是**用户真的能看到什么**, 不是看 BUILD_ID:
//   1. 报告页: 明细没了就**不许**只剩一张表头, 必须出现「明细数据缺失」提示;
//      明细还在时, 页面里必须真的有逐项行(「第 N 章」)。
//   2. PDF 导出: 必须**嵌入了中文字体**(FontFile2 + Identity-H)。
//      ⚠ 修复前 PDF 里没有嵌入字体, 中文全是乱码(UTF-8 字节被当 WinAnsi 写出),
//        所以「PDF 里**不含**中文的原始 UTF-8 字节」正是修好了的标志。
//   3. DOCX 导出: 明细缺失时必须写进提示, 且**不导出**空白的明细表格。
//   4. 顺带确认: 明细缺失时 AI 建议接口拒绝生成(没有依据的 AI 只会编)。
//
// 用法: node tests/e2e/verify-report-detail.cjs <demo密码> [基准URL]
// 退出码: 0 = 全过, 1 = 有失败
// =====================================================
const fs = require('fs');
const path = require('path');

const PW = process.argv[2];
const BASE = process.argv[3] || 'https://zqzxfsbd.cn';
if (!PW) {
  console.error('用法: node tests/e2e/verify-report-detail.cjs <demo密码> [基准URL]');
  process.exit(2);
}

const ROOT = path.join(__dirname, '..', '..');
const JSZip = require(path.join(ROOT, 'node_modules', 'jszip'));

let PASS = 0,
  FAIL = 0;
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
const assert = (cond, m, d) => (cond ? ok(m) : bad(m, d));

// ---- 极简 cookie jar ----
const jar = new Map();
function absorb(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const l of raw) {
    const [p] = l.split(';');
    const i = p.indexOf('=');
    if (i > 0) jar.set(p.slice(0, i).trim(), p.slice(i + 1).trim());
  }
}
async function req(p, o = {}) {
  const h = { ...(o.headers || {}) };
  const ck = [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
  if (ck) h.cookie = ck;
  const r = await fetch(BASE + p, { ...o, headers: h, redirect: 'manual' });
  absorb(r);
  return r;
}

/** 从 docx 里取出 word/document.xml 的文本 */
async function docxText(buf) {
  const zip = await JSZip.loadAsync(buf);
  const f = zip.file('word/document.xml');
  if (!f) return '';
  const xml = await f.async('string');
  // 把 <w:t>xxx</w:t> 的内容抽出来, 拼成纯文本
  return xml
    .split(/<\/w:t>/)
    .map((seg) => {
      const m = seg.match(/<w:t[^>]*>([\s\S]*)$/);
      return m ? m[1] : '';
    })
    .join('')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

(async () => {
  console.log('目标:', BASE);

  // ---- 0. 登录 ----
  const csrf = await req('/api/auth/csrf');
  const token = JSON.parse(await csrf.text()).csrfToken;
  const login = await req('/api/auth/callback/credentials', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      csrfToken: token,
      // ⚠ 2026-12-08 · 第三十六版: 登录字段是 identifier(账号标识), 邮箱也算一种。
      identifier: 'demo@example.com',
      password: PW,
      callbackUrl: BASE + '/dashboard',
      json: 'true',
    }).toString(),
  });
  const sess = await req('/api/auth/session');
  const sessText = await sess.text();
  assert(
    sess.status === 200 && sessText.includes('demo@example.com'),
    '0.1 演示账号登录成功',
    'session=' + sessText.slice(0, 120),
  );

  // ---- 1. 找到历史报告(有几份查几份: 有明细的/明细缺失的都要覆盖) ----
  const modHtml = await (await req('/dashboard/modules/labour')).text();
  const ids = [...modHtml.matchAll(/\/dashboard\/report\/([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
  const reportIds = [...new Set(ids)].slice(0, 4);
  assert(reportIds.length > 0, '1.1 模块页能列出历史报告', 'ids=' + JSON.stringify(ids.slice(0, 4)));
  if (!reportIds.length) {
    console.log('\n通过 ' + PASS + ' / 失败 ' + FAIL);
    process.exit(FAIL === 0 ? 0 : 1);
  }

  for (const reportId of reportIds) {
    console.log('');
    console.log('── 报告 ' + reportId + ' ──');

    // ---- 2. 报告页 ----
    const pageHtmlRaw = await (await req('/dashboard/report/' + reportId)).text();
    // ⚠ React SSR 会在相邻文本节点之间插 `<!-- -->` ——
    //   页面里「第 1 章」实际是 `第<!-- -->1<!-- -->章`,
    //   不去掉注释就会把「有明细」误判成「明细为空」(2026-11-21 实测踩到)。
    const pageHtml = pageHtmlRaw.replace(/<!--[\s\S]*?-->/g, '');
    const hasRows = /第\s*\d+\s*章/.test(pageHtml);
    const hasNotice = pageHtml.includes('明细数据缺失');
    const hasEmptyNotice = pageHtml.includes('本次审核没有逐项记录');
    console.log('  明细: ' + (hasRows ? '有(逐项行在)' : '无') + ' / 提示: ' + (hasNotice ? '有' : '无'));
    if (hasRows) {
      assert(!hasNotice, '2.1 明细还在 → 页面不出现「明细数据缺失」');
      ok('2.2 明细还在 → 页面有逐项行');
    } else {
      assert(
        hasNotice || hasEmptyNotice,
        '2.3 明细为空 → 页面必须出现提示(明细数据缺失 / 本次审核没有逐项记录)',
        'hasNotice=' + hasNotice + ' empty=' + hasEmptyNotice,
      );
      // 只剩表头的表格 = 空表: 数 <tbody> 里有没有 <tr>
      const tbody = (pageHtml.match(/<tbody[^>]*>[\s\S]*?<\/tbody>/g) || []).join('');
      const rowCount = (tbody.match(/<tr/g) || []).length;
      assert(rowCount === 0, '2.4 明细为空 → 不渲染只有表头的空表', 'rowCount=' + rowCount);
    }

    // ---- 3. PDF 导出 ----
    const pdfRes = await req('/api/reports/' + reportId + '/pdf', { method: 'POST' });
    const pdfJson = await pdfRes.json().catch(() => ({}));
    assert(pdfRes.status === 200 && !!pdfJson.url, '3.1 PDF 导出接口返回下载地址', JSON.stringify(pdfJson).slice(0, 200));
    if (pdfJson.url) {
      const pdfBuf = Buffer.from(await (await req(pdfJson.url)).arrayBuffer());
      assert(pdfBuf.length > 2000, '3.2 PDF 文件非空', 'bytes=' + pdfBuf.length);
      const raw = pdfBuf.toString('latin1');
      assert(
        /FontFile2|FontFile3/.test(raw),
        '3.3 PDF 嵌入了字体(没有嵌入 → 中文是乱码, 2026-11-21 实测)',
        'bytes=' + pdfBuf.length,
      );
      assert(/Identity-H/.test(raw), '3.4 PDF 用了 CID 编码(中文必须走这条)');
      // ⚠ 修复前: 中文以 UTF-8 原始字节写进 PDF → 阅读器显示拉丁乱码
      const rawChinese = Buffer.from('明细数据缺失', 'utf8');
      assert(
        !pdfBuf.includes(rawChinese),
        '3.5 PDF 里没有中文的原始 UTF-8 字节(有 = 还是乱码版本)',
      );
    }

    // ---- 4. DOCX 导出 ----
    const docxRes = await req('/api/reports/' + reportId, { method: 'POST' });
    const docxJson = await docxRes.json().catch(() => ({}));
    assert(docxRes.status === 200 && !!docxJson.url, '4.1 DOCX 导出接口返回下载地址', JSON.stringify(docxJson).slice(0, 200));
    if (docxJson.url) {
      const docxBuf = Buffer.from(await (await req(docxJson.url)).arrayBuffer());
      const text = await docxText(docxBuf);
      assert(text.length > 100, '4.2 DOCX 有正文', 'len=' + text.length);
      if (hasRows) {
        assert(text.includes('审核事项'), '4.3 明细还在 → DOCX 里有明细表');
      } else {
        assert(
          text.includes('明细数据缺失') || text.includes('本次审核没有逐项记录'),
          '4.4 明细为空 → DOCX 里写进提示',
          text.slice(0, 160),
        );
        assert(!text.includes('审核事项'), '4.5 明细为空 → DOCX 不导出空白的明细表格');
      }
      assert(text.includes('合规审核底稿'), '4.6 DOCX 结尾署名还在');
    }

    // ---- 5. AI 建议接口 ----
    const ai = await req('/api/ai/report-summary', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reportId }),
    });
    const aiText = await ai.text();
    if (hasRows) {
      assert(
        ai.status === 200 && aiText.includes('"ok":true'),
        '5.1 明细还在 → AI 建议能正常生成',
        'status=' + ai.status + ' body=' + aiText.slice(0, 120),
      );
    } else {
      assert(
        ai.status === 409 || aiText.includes('detail_missing'),
        '5.2 明细为空 → AI 建议接口拒绝生成(没依据的 AI 只会编)',
        'status=' + ai.status + ' body=' + aiText.slice(0, 160),
      );
    }
  }

  console.log('');
  console.log('════════════════════════════════');
  console.log('  通过 ' + PASS + ' / 失败 ' + FAIL);
  if (failures.length) console.log('  失败项: ' + failures.join(' | '));
  console.log('════════════════════════════════');
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => {
  console.error('验收脚本异常:', e && e.message ? e.message : e);
  process.exit(1);
});
