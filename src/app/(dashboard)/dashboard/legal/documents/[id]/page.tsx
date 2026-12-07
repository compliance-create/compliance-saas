import Link from 'next/link';
import { ArrowLeft, Download, FileDown, FileText, Gavel, AlertTriangle, Lightbulb, BookOpen } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/auth-helpers';
import { notFound } from 'next/navigation';
import YaosuPreview from '@/components/legal/YaosuPreview';
import { buildYaosuPreviewBlocks } from '@/lib/yaosu-standard/preview';
import type { RenderBlock } from '@/lib/yaosu-standard/types';

type SimilarCase = {
  name: string;
  court: string;
  year: string;
  docNumber?: string;
  summary: string;
  reasoning: string;
};
type LegalBasis = {
  name: string;
  article: string;
  content: string;
  type: 'law' | 'judicial_interpret' | 'regulation' | 'other';
};
type Strategy = {
  winningChance: 'high' | 'medium' | 'low' | 'uncertain';
  winningChanceText: string;
  keyEvidence: string[];
  warnings: string[];
  suggestions: string[];
};
type CitationCheck = {
  law: string | null;
  article: string;
  status: 'verified' | 'mismatch' | 'in_library' | 'unverified';
  message: string;
  expectedArticle?: number;
};
type CaseResult = {
  overview: string;
  disputeType: string;
  similarCases: SimilarCase[];
  legalBasis: LegalBasis[];
  strategy: Strategy;
  // 法条核验结果 (2026-11-08): 老数据没有这个字段, 故为可选
  citationChecks?: CitationCheck[];
};

export default async function LegalDocumentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();

  const doc = await prisma.legalDocument.findFirst({
    where: { id, userId: user.id },
    include: {
      template: { select: { name: true, category: true, subCategory: true, slug: true } },
    },
  });
  if (!doc) notFound();

  // 关联的案件分析
  let caseResult: CaseResult | null = null;
  if (doc.docType === 'case_analysis') {
    const analysis = await prisma.caseAnalysis.findFirst({
      where: { documentId: doc.id },
    });
    if (analysis) {
      try {
        caseResult = JSON.parse(analysis.resultJson) as CaseResult;
      } catch (e) {
        caseResult = null;
      }
    }
  }

  // ⚠⚠ 2026-12-05(第二十九版): 「受理法院」在正文里**没有栏位** ——
  //   最高人民法院《要素式诉状》标准范例(63 套)的正文里没有「此致 XX 人民法院」那一行,
  //   《王越要素式诉状》那份填写实例也没有(管辖法院是立案时确定的)。
  //   → 成稿正文**严格按官方范例排版**, 不能自己加一行(加了就不是标准范例了)。
  //   但用户填的受理法院是必填项, 不能让他以为自己填的东西凭空消失 ——
  //   所以在文书详情页如实展示出来(数据来自入库的 formData, 一个字都没改)。
  let courtName = '';
  if (doc.docType === 'yaosu' && doc.formData) {
    try {
      const fd = JSON.parse(doc.formData) as Record<string, unknown>;
      const v = fd['court_name'];
      if (typeof v === 'string' && v.trim()) courtName = v.trim();
    } catch {
      courtName = '';
    }
  }

  // ⚠⚠ **网页预览 = 与成稿同构的那张表**(2026-12-07 第三十四版)
  //   以前这里只显示 `generatedText` 一段纯文本 —— 页面上看不到框线、左右两栏、
  //   章节标题的通栏合并格, 客户看到的和下载下来的 Word/PDF 不是一回事。
  //   → 现在把**同一份渲染块**渲染成 HTML 表格(见 components/legal/YaosuPreview)。
  //
  // ⚠ 只对**标准格式出稿**的文书走这条: 判断依据是 `pdfStorageKey` 有值
  //   (只有 /api/legal/yaosu/standard 会同时产出 PDF 与 Word;
  //    老路径 /api/legal/generate 是 AI 散文式, 正文就是一段话)。
  //   装配失败 → 回退到纯文本预览(不许白屏)。
  let previewBlocks: RenderBlock[] | null = null;
  if (doc.docType === 'yaosu' && doc.pdfStorageKey && doc.formData && doc.template?.slug) {
    try {
      const fd = JSON.parse(doc.formData) as Record<string, unknown>;
      previewBlocks = buildYaosuPreviewBlocks(doc.template.slug, fd);
    } catch {
      previewBlocks = null;
    }
  }

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-4xl mx-auto">
      <div>
        <Link
          href="/dashboard/legal/documents"
          className="text-sm text-slate-500 hover:text-slate-700 inline-flex items-center gap-1"
        >
          <ArrowLeft className="h-4 w-4" /> 返回我的文书
        </Link>
        <div className="mt-2 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">{doc.title}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {doc.createdAt.toLocaleString('zh-CN')}
              {doc.template && (
                <>
                  {' · '}
                  {doc.template.subCategory || doc.template.name}
                </>
              )}
              {/* ⚠ 受理法院: 标准范例正文里没有这个栏位, 但用户填了就要看得见 */}
              {courtName && (
                <>
                  {' · 受理法院：'}
                  {courtName}
                </>
              )}
            </p>
          </div>
          {/* ⚠ 2026-12-05(第二十九版): 标准格式要素式诉状可下载 Word 与 PDF。
              哪个存储键有值就显示哪个按钮 —— 没有的不显示, 别给客户一个死链接。 */}
          <div className="flex items-center gap-2">
            {doc.docxStorageKey && (
              <a
                href={`/api/legal/documents/${doc.id}/docx`}
                download
                className="btn-primary"
              >
                <Download className="h-4 w-4" /> 下载 Word
              </a>
            )}
            {doc.pdfStorageKey && (
              <a
                href={`/api/legal/documents/${doc.id}/pdf`}
                download
                className="btn-secondary"
              >
                <FileDown className="h-4 w-4" /> 下载 PDF
              </a>
            )}
          </div>
        </div>
      </div>

      {doc.docType === 'case_analysis' && caseResult ? (
        <CaseAnalysisView result={caseResult} />
      ) : previewBlocks ? (
        <YaosuPreview blocks={previewBlocks} />
      ) : (
        <YaosuView text={doc.generatedText || ''} />
      )}
    </div>
  );
}

function YaosuView({ text }: { text: string }) {
  if (!text) {
    return <div className="card p-6 text-slate-500">文书内容为空</div>;
  }
  // 按行分割, 保留空行
  const lines = text.split(/\r?\n/);
  return (
    <div className="card p-8">
      <div className="bg-white font-serif text-[15px] leading-loose text-slate-900 whitespace-pre-wrap">
        {text}
      </div>
    </div>
  );
}

function CaseAnalysisView({ result }: { result: CaseResult }) {
  return (
    <div className="space-y-4">
      <div className="card p-6 bg-gradient-to-br from-violet-50 to-fuchsia-50">
        <div className="flex items-start gap-3">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white">
            <FileText className="h-5 w-5" />
          </div>
          <div className="flex-1">
            <div className="text-xs font-medium text-violet-700 tracking-widest">OVERVIEW</div>
            <h2 className="text-lg font-semibold text-slate-900 mt-1">
              案件摘要 · {result.disputeType}
            </h2>
            <p className="mt-3 text-sm text-slate-700 leading-relaxed">{result.overview}</p>
          </div>
        </div>
      </div>

      {result.similarCases.length > 0 && (
        <div className="card p-6">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-blue-500" /> 参考案例 ({result.similarCases.length})
          </h3>
          {/* 2026-11-08: 同 CaseAnalysisClient —— 平台没有判例库,
              这里是 AI 依训练数据生成的示意性参考案例, 不是真实判例。 */}
          <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <span>
              以下案例由 AI 依据训练数据生成, 属示意性参考案例, 并非真实判例,
              案号与法院名称均已脱敏。实际类案请以中国裁判文书网的检索结果为准。
            </span>
          </div>
          <div className="mt-4 space-y-3">
            {result.similarCases.map((c, i) => (
              <div key={i} className="border-l-4 border-blue-200 pl-4 py-2">
                <div className="text-sm font-semibold text-slate-900">参考案例 · {c.name}</div>
                <div className="mt-1 text-xs text-slate-500">
                  {c.court} · {c.year} {c.docNumber && `· ${c.docNumber}`}
                </div>
                <p className="mt-2 text-sm text-slate-700">{c.summary}</p>
                <p className="mt-1 text-sm text-slate-600 italic">【裁判要旨】{c.reasoning}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {result.legalBasis.length > 0 && (
        <div className="card p-6">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Gavel className="h-5 w-5 text-violet-500" /> 法律依据 ({result.legalBasis.length})
          </h3>
          <div className="mt-4 space-y-2">
            {result.legalBasis.map((b, i) => {
              const tagMap: Record<string, string> = { law: '法律', 'judicial_interpret': '司法解释', regulation: '行政法规', other: '其他' };
              const chk = result.citationChecks?.[i];
              return (
                <div key={i} className="rounded-md border border-slate-200 p-3 bg-slate-50">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-900">
                      {b.name} {b.article}
                    </span>
                    <span className="text-xs text-slate-500 px-1.5 py-0.5 bg-slate-200 rounded">
                      {tagMap[b.type] || b.type}
                    </span>
                    {/* 法条核验徽标 (2026-11-08): 条号与内容可能对不上, 必须标出来 */}
                    {chk?.status === 'verified' && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-300">
                        条号已核验
                      </span>
                    )}
                    {chk?.status === 'mismatch' && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-300">
                        ⚠ {chk.message}
                      </span>
                    )}
                    {chk?.status === 'in_library' && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-300">
                        平台法条库已收录
                      </span>
                    )}
                    {chk?.status === 'unverified' && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 border border-amber-300">
                        ⚠ 待核对
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-700">{b.content}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card p-6">
        <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
          <Lightbulb className="h-5 w-5 text-amber-500" /> 诉讼策略
        </h3>
        {(() => {
          const chanceColor: Record<string, string> = {
            high: 'bg-emerald-100 text-emerald-700 border-emerald-300',
            medium: 'bg-amber-100 text-amber-700 border-amber-300',
            low: 'bg-red-100 text-red-700 border-red-300',
            uncertain: 'bg-slate-100 text-slate-700 border-slate-300',
          };
          const chanceText: Record<string, string> = {
            high: '胜诉可能性较高',
            medium: '胜诉可能性中等',
            low: '胜诉可能性较低',
            uncertain: '视证据情况',
          };
          return (
            <div className={`mt-4 inline-block px-3 py-1.5 rounded-md border text-sm font-semibold ${chanceColor[result.strategy.winningChance]}`}>
              {chanceText[result.strategy.winningChance]} · {result.strategy.winningChanceText}
            </div>
          );
        })()}

        {result.strategy.keyEvidence.length > 0 && (
          <div className="mt-5">
            <h4 className="text-sm font-semibold text-slate-700 mb-2">关键证据</h4>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
              {result.strategy.keyEvidence.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          </div>
        )}

        {result.strategy.warnings.length > 0 && (
          <div className="mt-5">
            <h4 className="text-sm font-semibold text-red-700 flex items-center gap-1 mb-2">
              <AlertTriangle className="h-4 w-4" /> 风险提示
            </h4>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
              {result.strategy.warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          </div>
        )}

        {result.strategy.suggestions.length > 0 && (
          <div className="mt-5">
            <h4 className="text-sm font-semibold text-emerald-700 mb-2">行动建议</h4>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
              {result.strategy.suggestions.map((s, i) => <li key={i}>{s}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
