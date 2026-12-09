// POST /api/ai/contract-review/file
// multipart/form-data: { file }
//
// ★ 2026-10-16 行为变更: 这个接口**不再调用 LLM 审阅**。
//   原来「上传 + 审阅」是一个请求, 结果用户必须先手填对方当事人/合同金额,
//   系统审完才告诉他「你填的和原文不一致」—— 顺序反了。
//   现在拆成两步:
//     1. 本接口: 只做解析 → 提取文本 → 正则抽出当事人与金额 → 回填表单 (秒回, 不烧 LLM)
//     2. /api/ai/contract-review: 用户确认后再发起 AI 审阅
//   唯一例外是图片件: 没有文本可解析, 必须走视觉模型 OCR, 这步无法省。
import { NextResponse } from 'next/server';
import { chatWithImage, LLMUnavailableError } from '@/lib/llm';
import { extractContractFacts } from '@/lib/contract-review-input';
import { saveSourceDocx } from '@/lib/contract-source-cache';
import { extractText, classifyMime, FileExtractError } from '@/lib/file-extract';
import { requireUser, checkPaidAccess } from '@/lib/auth-helpers';
import { consumeAiQuota } from '@/lib/ai-quota';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

export const runtime = 'nodejs';

const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'ai', user.id, API_AI_WRITE_RULE);
  if (limited) return limited;
  // 权限门 (2026-11-08): 本接口会消耗 LLM 额度, 必须有有效订阅。
  // 缺这道校验时, 任何注册过的账号(含订阅早已过期的)都能无限白烧额度。
  const denied = await checkPaidAccess(user.id, 'contract');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  // AI 日配额 (2026-11-08, 问题 #5): 有效订阅账号被脚本化调用同样会烧穿额度,
  // 所以除「有没有订阅」外, 还要按天限制调用次数。
  const quota = await consumeAiQuota(user.id, 3);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'quota_exceeded', message: quota.message, limit: quota.limit },
      { status: 429 },
    );
  }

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

  // 1) 解析文件 → 文本
  let contractText = '';
  let parsedPages: number | undefined;
  try {
    if (kind === 'docx' || kind === 'pdf' || kind === 'text') {
      const result = await extractText(buffer, kind);
      contractText = result.text;
      parsedPages = result.pages;
    } else if (kind === 'image') {
      const base64 = buffer.toString('base64');
      const mime = file.type || 'image/jpeg';
      const ocrPrompt =
        '请 OCR 识别图片中的合同文本,严格按原文输出,不要添加任何总结或评论。如果是扫描件,请逐字识别。如果是手写体,尽量识别并标注[手写]。';
      contractText = await chatWithImage(ocrPrompt, base64, mime, {
        temperature: 0.1,
        maxTokens: 3000,
        // ⚠ 出站通道: documented —— 扫描件 OCR 必须看原图(图片无法脱敏)
        channel: 'ai-contract-review-file',
      });
    } else {
      return NextResponse.json(
        { error: `不支持的文件类型: ${file.type || file.name}` },
        { status: 415 },
      );
    }
  } catch (e) {
    if (e instanceof FileExtractError) {
      // 平台自定义错误: message 就是给用户看的业务文案(文件过大/空文档/扫描版等)
      return NextResponse.json({ error: e.message, code: e.code }, { status: 400 });
    }
    if (e instanceof LLMUnavailableError) {
      // 图片件要走视觉模型 OCR, 模型不可用/不支持图片是可预期的业务分支
      console.error('contract-review file llm unavailable', e);
      return NextResponse.json({ error: e.message, code: 'llm_unavailable' }, { status: 503 });
    }
    // ⚠ 2026-11-19 安全整改(中风险 #9): 内部异常信息不外泄, 详情只进服务端日志。
    //   mammoth/unpdf 的解析异常里常带文件路径与库内部报错, 不给前端。
    console.error('file extract error', e);
    return NextResponse.json({ error: '文件解析失败, 请稍后重试' }, { status: 500 });
  }

  if (!contractText.trim() || contractText.trim().length < 20) {
    return NextResponse.json(
      { error: '解析出的文本过短,可能不是有效合同。请改用文本输入或人工确认文件。' },
      { status: 400 },
    );
  }

  // 2) 正则提取当事人与金额(确定性, 不依赖 AI, 抽不到就返回 null 让用户手填)
  const facts = extractContractFacts(contractText);

  return NextResponse.json({
    ok: true,
    fileMeta: {
      name: file.name,
      size: file.size,
      type: file.type,
      kind,
      pages: parsedPages,
      textLength: contractText.length,
    },
    contractText,
    // docx 原件缓存 id: 导出批注版 Word 时基于原件注入批注, 保留表格与排版
    sourceDocxId: kind === 'docx' ? await saveSourceDocx(buffer) : null,
    facts,
  });
}
