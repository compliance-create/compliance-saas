// POST /api/legal/yaosu/import
// multipart/form-data: { file }
//
// 作用: 客户上传**自己已经写好的**诉状 → 解析成文本 → AI 抽成要素式表单的要素
//       → 回填给客户核对(客户确认后走既有 /api/legal/generate 出稿)。
//
// ⚠ 2026-12-04(第二十七版) 设计取舍:
//   ① **只抽要素, 不出稿** —— 出稿链路已存在且验过, 复用它才不会两套口径分叉。
//   ② **原件不落盘** —— 解析完即弃(用户 2026-12-04 拍板)。上传件含身份证号/住址,
//      平台不留副本; 产出的「填好的要素式诉状」本来就会存进「我的文书」。
//   ③ **PII 不出本机** —— 发给第三方模型前把证件号/手机号/邮箱/银行账号脱敏成
//      【证件号1】这种占位符, 抽完在本地还原(与 legal-engine 同一套做法)。
//   ④ **模型说的不一定对** —— 抽不准的一律丢弃/留空, 由客户自己补(见 yaosu-import.ts)。
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { consumeAiQuota } from '@/lib/ai-quota';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';
import { extractText, classifyMime, FileExtractError } from '@/lib/file-extract';
import { chat, chatWithImage, LLMUnavailableError } from '@/lib/llm';
import { scrubFreeText } from '@/lib/pii-mask';
import { COMMON_FORM_SCHEMA } from '@/lib/data/legal-templates';
import {
  buildExtractionPrompt,
  collectMissingRequired,
  normalizeConfidence,
  normalizeDocText,
  parseExtractionJson,
  resolveTemplate,
  restoreExtractionValues,
  sanitizeExtractedFormData,
  type TemplateBrief,
} from '@/lib/yaosu-import';

export const runtime = 'nodejs';

const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  // ---- 1. 鉴权 / 付费门 / 限流 / 配额 ----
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
  //   等于「有订阅就能上传抽要素」, 分档开放后必须按 access 清单判定。
  const denied = await checkPaidAccess(user.id, 'legal');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // AI 日配额: 「上传抽取」是一次长文结构化调用, 与出稿同档(2 点)
  const quota = await consumeAiQuota(user.id, 2);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'quota_exceeded', message: quota.message, limit: quota.limit },
      { status: 429 },
    );
  }

  // ---- 2. 取文件 ----
  const ct = req.headers.get('content-type') ?? '';
  if (!ct.includes('multipart/form-data')) {
    return NextResponse.json({ error: 'expected multipart/form-data' }, { status: 400 });
  }
  const form = await req.formData();
  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'missing file' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: `文件超过 5MB 上限 (实际 ${(file.size / 1024 / 1024).toFixed(1)}MB)` },
      { status: 413 },
    );
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const kind = classifyMime(file.type, file.name);

  // ---- 3. 解析成文本 ----
  let rawText = '';
  let parsedPages: number | undefined;
  try {
    if (kind === 'docx' || kind === 'pdf' || kind === 'text') {
      const result = await extractText(buffer, kind);
      rawText = result.text;
      parsedPages = result.pages;
    } else if (kind === 'image') {
      // 图片件没有文本可解析, 必须走视觉模型 OCR
      const base64 = buffer.toString('base64');
      const mime = file.type || 'image/jpeg';
      rawText = await chatWithImage(
        '请 OCR 识别图片中的法律文书全文, 严格按原文输出, 不要总结、不要评论、不要补充。逐字识别, 保留标题与段落结构。',
        base64,
        mime,
        { temperature: 0.1, maxTokens: 6000, channel: 'legal-yaosu-import' },
      );
    } else {
      return NextResponse.json(
        { error: `不支持的文件类型: ${file.type || file.name}(支持 Word/PDF/文本/图片)` },
        { status: 415 },
      );
    }
  } catch (e) {
    if (e instanceof FileExtractError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: 400 });
    }
    if (e instanceof LLMUnavailableError) {
      console.error('yaosu import llm unavailable', e);
      return NextResponse.json({ error: e.message, code: 'llm_unavailable' }, { status: 503 });
    }
    console.error('yaosu import file extract error', e);
    return NextResponse.json({ error: '文件解析失败, 请稍后重试' }, { status: 500 });
  }

  const { text: docText, truncated } = normalizeDocText(rawText);
  if (docText.trim().length < 30) {
    return NextResponse.json(
      { error: '解析出的文本太短, 可能不是一份完整的诉状。请检查文件内容, 或改用 Word / PDF 格式。' },
      { status: 400 },
    );
  }

  // ---- 4. 模板清单 + 要素字段 ----
  const templateRows = await prisma.legalTemplate.findMany({
    where: { enabled: true },
    orderBy: [{ category: 'asc' }, { orderIndex: 'asc' }],
    select: { slug: true, name: true, category: true, subCategory: true, description: true },
  });
  const templates: TemplateBrief[] = templateRows.map((t) => ({
    slug: t.slug,
    name: t.name,
    category: t.category,
    subCategory: t.subCategory,
    description: t.description ?? '',
  }));
  if (templates.length === 0) {
    return NextResponse.json({ error: '平台暂无要素式模板, 请稍后重试' }, { status: 503 });
  }

  // ---- 5. PII 脱敏 → 调模型 → 还原 ----
  const { masked, entries } = scrubFreeText(docText);
  const { system, user: promptUser } = buildExtractionPrompt(masked, COMMON_FORM_SCHEMA, templates);

  let raw: string;
  try {
    raw = await chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: promptUser },
      ],
      { temperature: 0.1, maxTokens: 3000, channel: 'legal-yaosu-import' },
    );
  } catch (e) {
    console.error('yaosu import llm failed', e);
    if (e instanceof LLMUnavailableError) {
      return NextResponse.json({ error: e.message, code: 'llm_unavailable' }, { status: 503 });
    }
    return NextResponse.json({ error: 'AI 抽取失败, 请稍后重试' }, { status: 500 });
  }

  const parsed = parseExtractionJson(raw);
  if (!parsed.ok || !parsed.value) {
    console.error('yaosu import parse failed:', parsed.error, raw.slice(0, 400));
    return NextResponse.json(
      { error: '没能从这份诉状里识别出要素, 请确认上传的是起诉状/答辩状等文书正文。' },
      { status: 422 },
    );
  }

  // 还原 PII(模型看到的是占位符)
  // ⚠ 用 restoreExtractionValues 而不是 restoreMaskedValuesDeep:
  //   模型常把【证件号1】抄成「证件号1」(丢掉方括号), 精确匹配还原不上 ——
  //   那一版会往表单里塞一个占位符, 客户以为填好了, 诉状里证件号就是「证件号1」。
  const extraction = restoreExtractionValues(parsed.value, entries);

  // ---- 6. 清洗(防线) ----
  // ⚠ sourceText = **脱敏前的原文**: 用来判断模型写的证件号是不是自己编的
  //   (模型看不见真号, 它写出来的 18 位号码只能跟原文对得上才是真的)。
  const { formData, dropped } = sanitizeExtractedFormData(
    extraction.formData,
    COMMON_FORM_SCHEMA,
    { sourceText: rawText },
  );
  const missingRequired = collectMissingRequired(formData, COMMON_FORM_SCHEMA);

  // 模板推荐: 模型给的 slug 必须真实存在, 否则退回"没有推荐"
  const recommended = resolveTemplate(templates, extraction.templateSlug);
  const extractedKeys = Object.keys(formData);

  return NextResponse.json({
    ok: true,
    fileMeta: {
      name: file.name,
      size: file.size,
      kind,
      pages: parsedPages,
      textLength: docText.length,
      truncated,
    },
    docType: String(extraction.docType ?? '').slice(0, 40),
    templateReason: String(extraction.templateReason ?? '').slice(0, 200),
    notes: String(extraction.notes ?? '').slice(0, 300),
    confidence: normalizeConfidence(extraction.confidence),
    // 推荐模板 + 全部模板(给客户改选)
    recommendedTemplate: recommended,
    templates,
    // 抽到的要素(键即 AI 填过的字段)
    formData,
    extractedKeys,
    // 没敢填的: 要么模型给了非法值, 要么不在 schema 里
    dropped,
    // 必填但没抽到的 → 客户必须自己补
    missingRequired,
    maskedFieldCount: entries.length,
  });
}
