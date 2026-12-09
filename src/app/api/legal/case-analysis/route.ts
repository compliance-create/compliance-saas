import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireUser, checkAiCaseAnalysisAccess } from '@/lib/auth-helpers';
import { analyzeCase } from '@/lib/legal-engine';
import { LLMUnavailableError } from '@/lib/llm';
import { consumeAiQuota } from '@/lib/ai-quota';
import { guardWrite, API_AI_WRITE_RULE } from '@/lib/api-guard';

// POST /api/legal/case-analysis
// body: { caseDescription: string, caseType?: string }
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
  // 权限门: AI 案件分析是专业年包 (ANNUAL_5000) 专属
  // 缺这道校验时, 任何登录用户(含免费试用)都能直接调本接口烧 LLM 额度,
  // 与价格页「专业年包才含 AI 案件分析」的承诺不符 (2026-10-15 修复)
  // ⚠ 2026-12-09 第三十八版: 试用天数 3 → 7 天, 所以「3 天免费试用」的说法也一并改掉。
  const denied = await checkAiCaseAnalysisAccess(user.id);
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

  let body: { caseDescription?: string; caseType?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  const { caseDescription, caseType } = body;
  if (!caseDescription || caseDescription.length < 20) {
    return NextResponse.json({ error: 'case_description_too_short' }, { status: 400 });
  }

  // 1. AI 分析
  let result;
  try {
    result = await analyzeCase(caseDescription, caseType);
  } catch (e: unknown) {
    if (e instanceof LLMUnavailableError) {
      // 平台自定义错误: e.message 本身就是可对外的业务文案(见 lib/llm.ts 的约定)
      console.error('case analysis llm unavailable', e);
      return NextResponse.json({ error: e.message, code: 'llm_unavailable' }, { status: 503 });
    }
    // ⚠ 2026-11-19 安全整改(中风险 #9): 内部异常信息不外泄, 详情只进服务端日志。
    //   legal-engine 解析失败时会把 LLM 原始输出片段塞进 e.message, 不能给前端。
    console.error('analyzeCase failed', e);
    return NextResponse.json(
      { error: 'analyze_failed', message: '案件分析失败, 请稍后重试' },
      { status: 500 },
    );
  }

  // 2. 写库
  try {
    const analysis = await prisma.caseAnalysis.create({
      data: {
        userId: user.id,
        caseDescription,
        caseType: caseType || result.disputeType,
        resultJson: JSON.stringify(result),
        realDatabase: false, // 平台无判例库, 参考案例由 AI 生成(非真实判例), 详见 legal-engine 的 prompt
      },
    });

    return NextResponse.json({
      analysis: {
        id: analysis.id,
        caseType: analysis.caseType,
        result,
        createdAt: analysis.createdAt,
      },
    });
  } catch (e) {
    // ⚠ 2026-11-19 安全整改(中风险 #9): 数据库异常(连接串/字段名)只进日志
    console.error('case analysis 写库失败', e);
    return NextResponse.json(
      { error: 'analyze_failed', message: '案件分析结果保存失败, 请稍后重试' },
      { status: 500 },
    );
  }
}
