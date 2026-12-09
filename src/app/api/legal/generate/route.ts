import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { consumeAiQuota } from '@/lib/ai-quota';
import { generateLegalDocument } from '@/lib/legal-engine';
import { generateDocx } from '@/lib/legal-docx';
import { saveStoredFile } from '@/lib/file-storage';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

// POST /api/legal/generate
// body: { templateSlug, formData: {key: value, ...} }
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'legal', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  // 权限门 (2026-11-08, 问题 #1): 本接口调 LLM 生成诉状正文, 必须有有效订阅。
  // 之前它只调 requireUser(), 是 #1 排查中漏掉的最后一个烧额度接口。
  // ⚠ 2026-12-09 第三十八版: 改传 'legal' —— 要素式诉状自 2980 档起开放,
  //   试用/399 档不含。以前不传 slug(理由「Module 表里没有 legal」)等于
  //   「有订阅就能出诉状」, 分档开放后必须按 access 清单判定。
  const denied = await checkPaidAccess(user.id, 'legal');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // AI 日配额 (2026-11-08, 问题 #5): 按天限制调用次数
  const quota = await consumeAiQuota(user.id, 2);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'quota_exceeded', message: quota.message, limit: quota.limit },
      { status: 429 },
    );
  }

  let body: { templateSlug?: string; formData?: Record<string, any> };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  const { templateSlug, formData } = body;
  if (!templateSlug || !formData) {
    return NextResponse.json({ error: 'missing_fields' }, { status: 400 });
  }

  const template = await prisma.legalTemplate.findUnique({
    where: { slug: templateSlug },
  });
  if (!template) {
    return NextResponse.json({ error: 'template_not_found' }, { status: 404 });
  }

  // 1. 生成文书文本
  //    ⚠ 2026-11-19 安全整改(高风险 #2): generateLegalDocument 内部会把
  //    身份证号/手机号/住址/统一社会信用代码脱敏后再发给第三方大模型,
  //    拿到结果后在本地还原 —— 第三方模型看不到身份标识。
  let text: string;
  let maskedFieldCount = 0;
  let unrestored: string[] = [];
  try {
    const result = await generateLegalDocument(template.promptTemplate, formData);
    text = result.text;
    maskedFieldCount = result.maskedFieldCount ?? 0;
    unrestored = result.unrestored ?? [];
  } catch (e: unknown) {
    // ⚠ 2026-11-19 安全整改(中风险 #9): 内部异常信息不外泄, 详情只进服务端日志
    console.error('generate legal document failed', e);
    return NextResponse.json({ error: '文书生成失败, 请稍后重试' }, { status: 500 });
  }

  // 2. 生成 docx (本地存储, 按 userId 分目录; 不在 public/ 之下, 不对外服务)
  const title = `${template.name} - ${new Date().toLocaleString('zh-CN')}`;
  let docxBuffer: Buffer | null = null;
  let storageKey: string | null = null;
  try {
    docxBuffer = await generateDocx(title, text);
    const filename = `${Date.now()}.docx`;
    storageKey = await saveStoredFile('legal', user.id, filename, docxBuffer);
  } catch (e) {
    console.error('docx 生成失败 (但文本已生成):', e);
  }

  // 3. 写入 LegalDocument
  const doc = await prisma.legalDocument.create({
    data: {
      userId: user.id,
      templateId: template.id,
      title,
      formData: JSON.stringify(formData),
      generatedText: text,
      docxStorageKey: storageKey,
      docType: 'yaosu',
      status: 'COMPLETED',
    },
  });

  return NextResponse.json({
    document: {
      id: doc.id,
      title: doc.title,
      generatedText: text,
      docxStorageKey: storageKey,
      createdAt: doc.createdAt,
      // 本次脱敏统计(前端可提示用户核对)
      maskedFieldCount,
      unrestored,
    },
  });
}
