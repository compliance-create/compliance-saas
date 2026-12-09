// POST /api/legal/yaosu/standard
// body: { templateSlug, formData: { key: value, ... } }
//
// 作用: 按**最高人民法院《要素式诉状》标准范例**的版式, 把 28 要素回填成一份
//       **填写好的要素式诉状**, 同时给出 Word(docx)与 PDF 两个下载件。
//
// ⚠⚠ 为什么是「确定性出稿」而不是让 AI 写:
//   ① 要素式诉状的**形式是死的** —— 栏目、栏位、勾选框都来自官方范例原文,
//      由代码从原文抽出来, 一个字都不会跑偏(AI 排版每次都不一样)。
//   ② **不编造**: 诉状是要交法院的, 任何编出来的金额/日期/法条都是事故。
//      本接口一个数字都不生成, 只把客户自己填的内容放回官方栏位。
//   ③ **不烧配额**: 不调 LLM 就不扣 AI 点数(客户填完表单就能立刻拿到成稿)。
//
// ⚠ 客户自写的「诉讼请求要点 / 事实与理由 / 证据清单」进对应章节的正文段落 ——
//   这正是官方填写实例(《王越要素式诉状》)的版式:
//   「诉讼请求和依据」= 引言 + 一整段诉求 + 要素式表格;
//   「事实和理由」    = 引言 + 一整段事实 + 25 项表格。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';
import { saveStoredFile } from '@/lib/file-storage';
import { getYaosuStandardText } from '@/lib/data/yaosu-standard-texts';
import { parseStandardSkeleton } from '@/lib/yaosu-standard/parse';
import { blocksToText, fillStandardDoc } from '@/lib/yaosu-standard/fill';
import { renderStandardDocx } from '@/lib/yaosu-standard/render-docx';
import { renderStandardPdf } from '@/lib/yaosu-standard/render-pdf';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  // ---- 1. 鉴权 / 付费门 / 限流 ----
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const limited = await guardWrite(req, 'legal', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  // ⚠ 2026-12-09 第三十八版: 传 'legal' —— 要素式诉状自 2980 档起开放,
  //   试用/399 档不含。以前不传 slug(理由「Module 表里没有 legal 这条记录」)
  //   等于「有订阅就能出诉状」, 分档开放后必须按 access 清单判定。
  const denied = await checkPaidAccess(user.id, 'legal');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // ---- 2. 参数 ----
  let body: { templateSlug?: string; formData?: Record<string, unknown> };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }
  const { templateSlug } = body;
  const formData: Record<string, string> = {};
  for (const [k, v] of Object.entries(body.formData ?? {})) {
    if (v == null) continue;
    formData[k] = String(v);
  }
  if (!templateSlug) {
    return NextResponse.json({ error: 'missing_fields' }, { status: 400 });
  }

  const template = await prisma.legalTemplate.findUnique({
    where: { slug: templateSlug },
  });
  if (!template) {
    return NextResponse.json({ error: 'template_not_found' }, { status: 404 });
  }

  // ---- 3. 解析官方标准范例原文 → 骨架 ----
  const sourceText = getYaosuStandardText(templateSlug);
  if (!sourceText) {
    // ⚠ 这个模板没有收录标准范例原文 —— 不能退化成「散文式」出稿,
    //   否则客户拿到的格式跟页面上说的不一样。直接报错, 让运维去补数据。
    console.error(`[yaosu/standard] 模板 ${templateSlug} 没有标准范例原文`);
    return NextResponse.json(
      { error: '该模板暂不支持标准格式成稿, 请联系客服' },
      { status: 501 },
    );
  }
  const skeleton = parseStandardSkeleton(templateSlug, sourceText);

  // ---- 4. 回填 28 要素 ----
  const filled = fillStandardDoc({ skeleton, formData });
  const doc = { slug: templateSlug, blocks: filled.blocks, dropped: filled.dropped };
  const previewText = blocksToText(filled.blocks);

  // ---- 5. 渲染 docx + pdf ----
  const title = `${template.name} - ${new Date().toLocaleString('zh-CN')}`;
  let docxBuffer: Buffer | null = null;
  let pdfBuffer: Buffer | null = null;
  let docxStorageKey: string | null = null;
  let pdfStorageKey: string | null = null;
  const renderErrors: string[] = [];

  try {
    docxBuffer = await renderStandardDocx(doc);
    docxStorageKey = await saveStoredFile('legal', user.id, `${Date.now()}.docx`, docxBuffer);
  } catch (e) {
    console.error('[yaosu/standard] docx 渲染失败', e);
    renderErrors.push('docx');
  }
  try {
    pdfBuffer = await renderStandardPdf(doc);
    pdfStorageKey = await saveStoredFile('legal', user.id, `${Date.now()}.pdf`, pdfBuffer);
  } catch (e) {
    console.error('[yaosu/standard] pdf 渲染失败', e);
    renderErrors.push('pdf');
  }

  if (!docxStorageKey && !pdfStorageKey) {
    return NextResponse.json({ error: '标准格式成稿失败, 请稍后重试' }, { status: 500 });
  }

  // ---- 6. 落库 ----
  const saved = await prisma.legalDocument.create({
    data: {
      userId: user.id,
      templateId: template.id,
      title,
      formData: JSON.stringify(formData),
      generatedText: previewText,
      docxStorageKey,
      pdfStorageKey,
      docType: 'yaosu',
      status: 'COMPLETED',
    },
  });

  return NextResponse.json({
    document: {
      id: saved.id,
      title: saved.title,
      generatedText: previewText,
      docxStorageKey,
      pdfStorageKey,
      createdAt: saved.createdAt,
      // ⚠ 哪个格式没渲染出来要如实告诉前端, 不能悄悄少一个下载按钮
      renderErrors,
    },
  });
}
