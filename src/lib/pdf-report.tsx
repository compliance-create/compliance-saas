// =====================================================
// 报告 PDF 生成器(@react-pdf/renderer, 无浏览器依赖)
//
// 优势对比 docx:
// - 老板常用 PDF(打印、签字、转发)
// - 排版可控,图表可嵌入
// - CloudBase 云函数可直接运行(无需 chromium)
//
// 与 doc-generator.ts 共享数据组装逻辑
// =====================================================

import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  Font,
  renderToBuffer,
} from '@react-pdf/renderer';
import React from 'react';
import { Fragment } from 'react';
import fs from 'fs';
import { saveStoredFile } from './file-storage';
import {
  PDF_CJK_FONT_FAMILY,
  PDF_FALLBACK_FONT_FAMILY,
  getPdfCjkBoldCandidates,
  getPdfCjkFontCandidates,
  pickCjkFontPair,
} from './pdf-font';

const colors = {
  high: '#dc2626',
  mid: '#f59e0b',
  low: '#16a34a',
  red: '#dc2626',
  yellow: '#f59e0b',
  green: '#16a34a',
  text: '#0f172a',
  textMuted: '#64748b',
  border: '#e2e8f0',
  brand: '#2f7eff',
};

const styles = StyleSheet.create({
  page: {
    padding: 40,
    fontSize: 10,
    color: colors.text,
    fontFamily: 'Helvetica',
  },
  header: {
    textAlign: 'center',
    marginBottom: 24,
    paddingBottom: 16,
    borderBottomWidth: 2,
    borderBottomColor: colors.brand,
  },
  title: { fontSize: 20, fontWeight: 700, marginBottom: 6 },
  subtitle: { fontSize: 10, color: colors.textMuted },
  meta: { fontSize: 9, color: colors.textMuted, marginTop: 4 },
  sectionTitle: {
    fontSize: 13,
    fontWeight: 700,
    marginTop: 16,
    marginBottom: 8,
    color: colors.brand,
  },
  // ⚠ 2026-11-27 行业风险类型化: 明细里的「区块标题」
  //   (本行业专属风险 / 通用合规清单)。比章节标题小一号, 颜色深一点 ——
  //   层级要一眼能分清: 区块 > 章节。
  blockTitle: {
    fontSize: 11.5,
    fontWeight: 700,
    marginTop: 10,
    marginBottom: 5,
    color: colors.text,
  },
  ratingBox: {
    marginVertical: 12,
    padding: 12,
    borderRadius: 6,
    textAlign: 'center',
  },
  ratingText: { fontSize: 16, fontWeight: 700 },
  gridRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
  },
  gridCell: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 4,
    padding: 8,
  },
  cellLabel: { fontSize: 8, color: colors.textMuted, marginBottom: 2 },
  cellValue: { fontSize: 13, fontWeight: 700 },
  cellValueHigh: { color: colors.high },
  cellValueMid: { color: colors.mid },
  cellValueLow: { color: colors.low },
  bullet: {
    flexDirection: 'row',
    marginBottom: 4,
    paddingLeft: 4,
  },
  bulletDot: { marginRight: 6, color: colors.brand },
  bulletText: { flex: 1, fontSize: 9.5, lineHeight: 1.5 },
  table: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 4,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    padding: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tableHeaderCell: {
    fontSize: 8.5,
    fontWeight: 700,
    color: colors.textMuted,
  },
  tableRow: {
    flexDirection: 'row',
    padding: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tableRowLast: { borderBottomWidth: 0 },
  riskBadge: {
    fontSize: 8,
    fontWeight: 700,
    paddingVertical: 2,
    paddingHorizontal: 5,
    borderRadius: 3,
    alignSelf: 'flex-start',
  },
  footer: {
    position: 'absolute',
    bottom: 20,
    left: 40,
    right: 40,
    textAlign: 'center',
    fontSize: 8,
    color: colors.textMuted,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 8,
  },
  // ⚠ 2026-11-21: 明细缺失提示框(有汇总、没明细时用它替代空白明细表)
  noticeBox: {
    marginTop: 8,
    marginBottom: 8,
    padding: 10,
    borderRadius: 4,
    backgroundColor: '#fef2f2',
    borderLeftWidth: 3,
    borderLeftColor: colors.high,
  },
  noticeTitle: { fontSize: 11, fontWeight: 700, color: colors.high, marginBottom: 4 },
  noticeText: { fontSize: 9, lineHeight: 1.6, color: colors.text },
  // ⚠ 2026-11-29: 量化金额口径说明框(存量旧估算)。
  //   用**琥珀色**而不是明细缺失那套红色 —— 它不是"数据出问题"的告警,
  //   而是"这笔钱是哪种口径"的说明, 印成红色会让人误以为报告有错。
  basisBox: {
    marginTop: 8,
    marginBottom: 8,
    padding: 10,
    borderRadius: 4,
    backgroundColor: '#fffbeb',
    borderLeftWidth: 3,
    borderLeftColor: colors.mid,
  },
  basisTitle: { fontSize: 11, fontWeight: 700, color: '#b45309', marginBottom: 4 },
  basisText: { fontSize: 9, lineHeight: 1.6, color: colors.text },
});

const colWidths = {
  chapter: '6%',
  risk: '7%',
  title: '25%',
  answer: '24%',
  legal: '23%',
  impact: '15%',
};

type Item = {
  chapter: string;
  chapterTitle: string;
  title: string;
  riskLevel: string;
  keyPoints: string;
  legalBasis: string;
  answer: string;
  impactCents?: number | undefined;
  impactNarrative?: string | undefined;
  /**
   * ⚠ 2026-12-03(第二十四版) 逐项「计算依据」——
   *   每一项的具体量化公式。PDF 里单独占一整行(表格里没有多宽的列放得下)。
   *   ⚠ 无量化权限时不给代入值(代入值里就是金额)。
   */
  quantBasis?: string | undefined;
};

export type PdfReportInput = {
  title: string;
  subtitle?: string;
  companyName: string;
  moduleName: string;
  rating: 'RED' | 'YELLOW' | 'GREEN';
  generatedAt: Date;
  totals: {
    /** null = 无量化权限, 渲染成占位说明而不是数字 */
    totalImpactCents: number | null;
    revenueImpactPct: number | null;
    profitImpactPct: number | null;
    high: number;
    mid: number;
    low: number;
    /** false = 没有行业方法论量化权限(非专业年包) */
    quantified?: boolean;
  };
  /**
   * ⚠ 2026-11-27: 每个 section 可带一个 blockTitle(区块标题)。
   *   只有**该区块的第一节**带 —— 渲染器据此插一个区块大标题,
   *   而不是每章都重复一遍。
   */
  sections: Array<{ chapterTitle: string; blockTitle?: string; items: Item[] }>;
  summaryBullets: string[];
  aiAdvice?: string;
  /**
   * ⚠ 2026-11-21: 逐项明细缺失时的提示。
   *   有汇总、没明细时**不导出空白明细章节**, 改成把这个提示印上去,
   *   并标明汇总数字的生成时间 —— 免得用户拿到一份"看起来完整"的空报告。
   */
  detailNotice?: { title: string; body: string } | undefined;
  /**
   * ⚠ 2026-11-29: 量化金额口径说明(存量旧估算)。
   *   这份报告的金额里有一部分是修复前「按风险等级粗估」的粗略值 ——
   *   导出文件里必须写清它的来历, 否则客户拿到的是一份看不出数字口径的报告。
   */
  estimateBasisNotice?: { title: string; body: string } | undefined;
};

function yuan(cents: number): string {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'CNY',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

/**
 * 量化金额的渲染 (2026-11-19):
 * 没有行业方法论量化权限时, 金额一律显示占位说明, **不能显示数字** ——
 * 否则「付费墙只在展示层」的问题会从导出的 pdf 里再漏一次。
 */
const QUANT_LOCKED = '（专业年包专属）';

function amountCell(
  totals: PdfReportInput['totals'],
  kind: 'yuan' | 'pct-rev' | 'pct-profit',
): string {
  if (totals.quantified === false) return QUANT_LOCKED;
  if (kind === 'yuan') {
    return totals.totalImpactCents === null ? QUANT_LOCKED : yuan(totals.totalImpactCents);
  }
  const v = kind === 'pct-rev' ? totals.revenueImpactPct : totals.profitImpactPct;
  return v === null ? QUANT_LOCKED : pct(v);
}

function pct(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function RiskBadge({ level }: { level: string }) {
  const bg =
    level === 'HIGH' ? '#fee2e2' : level === 'MID' ? '#fef3c7' : '#dcfce7';
  const color =
    level === 'HIGH' ? colors.high : level === 'MID' ? colors.mid : colors.low;
  const label = level === 'HIGH' ? '高' : level === 'MID' ? '中' : '低';
  return (
    <View
      style={{
        backgroundColor: bg,
        paddingVertical: 2,
        paddingHorizontal: 5,
        borderRadius: 3,
        alignSelf: 'flex-start',
      }}
    >
      <Text style={{ fontSize: 8, fontWeight: 700, color }}>{label}</Text>
    </View>
  );
}

function PdfReport({ data, fontFamily }: { data: PdfReportInput; fontFamily: string }) {
  return (
    <Document>
      <Page size="A4" style={[styles.page, { fontFamily }]}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>{data.title}</Text>
          {data.subtitle && <Text style={styles.subtitle}>{data.subtitle}</Text>}
          <Text style={styles.meta}>
            委托方: {data.companyName}  |  模块: {data.moduleName}  |  报告日期:{' '}
            {data.generatedAt.toISOString().slice(0, 10)}
          </Text>
        </View>

        {/* 总体评级 */}
        <Text style={styles.sectionTitle}>一、总体评级</Text>
        {/* ⚠ 这里不用 🔴🟡🟢: 嵌入的中文字体(SimHei/思源黑体一类)里**没有 emoji 字形**,
            写进 PDF 会变成豆腐块(2026-11-21 实测)。严重程度靠底色和颜色表达。 */}
        <View
          style={[
            styles.ratingBox,
            {
              backgroundColor:
                data.rating === 'RED'
                  ? '#fef2f2'
                  : data.rating === 'YELLOW'
                    ? '#fffbeb'
                    : '#f0fdf4',
            },
          ]}
        >
          <Text
            style={[
              styles.ratingText,
              {
                color:
                  data.rating === 'RED'
                    ? colors.red
                    : data.rating === 'YELLOW'
                      ? colors.yellow
                      : colors.green,
              },
            ]}
          >
            {data.rating === 'RED'
              ? '高风险 · 建议立即整改'
              : data.rating === 'YELLOW'
                ? '中风险 · 修改后通过'
                : '低风险 · 可通过'}
          </Text>
        </View>

        {/* 量化结论 */}
        <Text style={styles.sectionTitle}>二、量化结论(基于《行业分析方法论》折算)</Text>
        <View style={styles.gridRow}>
          <View style={styles.gridCell}>
            <Text style={styles.cellLabel}>高风险项</Text>
            <Text style={styles.cellValue}>{data.totals.high}</Text>
          </View>
          <View style={styles.gridCell}>
            <Text style={styles.cellLabel}>中风险项</Text>
            <Text style={[styles.cellValue, styles.cellValueMid]}>
              {data.totals.mid}
            </Text>
          </View>
          <View style={styles.gridCell}>
            <Text style={styles.cellLabel}>低风险项</Text>
            <Text style={[styles.cellValue, styles.cellValueLow]}>
              {data.totals.low}
            </Text>
          </View>
        </View>
        <View style={styles.gridRow}>
          <View style={styles.gridCell}>
            <Text style={styles.cellLabel}>年化现金流损失</Text>
            <Text style={[styles.cellValue, styles.cellValueHigh]}>
              {amountCell(data.totals, 'yuan')}
            </Text>
          </View>
          <View style={styles.gridCell}>
            <Text style={styles.cellLabel}>占营收比</Text>
            <Text style={styles.cellValue}>{amountCell(data.totals, 'pct-rev')}</Text>
          </View>
          <View style={styles.gridCell}>
            <Text style={styles.cellLabel}>占净利比</Text>
            <Text style={[styles.cellValue, styles.cellValueHigh]}>
              {amountCell(data.totals, 'pct-profit')}
            </Text>
          </View>
        </View>

        {/* 量化金额口径说明(存量旧估算) */}
        {data.estimateBasisNotice ? (
          /* ⚠ 2026-11-29: 紧跟在「二、量化结论」后面 —— 它解释的就是上面那几个数字 */
          <View style={styles.basisBox}>
            <Text style={styles.basisTitle}>{data.estimateBasisNotice.title}</Text>
            <Text style={styles.basisText}>{data.estimateBasisNotice.body}</Text>
          </View>
        ) : null}

        {/* 关键风险提示 */}
        <Text style={styles.sectionTitle}>三、关键风险提示</Text>
        {data.summaryBullets.map((b, i) => (
          <View key={i} style={styles.bullet}>
            <Text style={styles.bulletDot}>■</Text>
            <Text style={styles.bulletText}>{b}</Text>
          </View>
        ))}

        {/* 详细审核 */}
        <Text style={styles.sectionTitle}>四、审核明细</Text>
        {data.detailNotice ? (
          /* ⚠ 2026-11-21: 明细缺失时印提示, 不导出一堆空白章节 */
          <View style={styles.noticeBox}>
            <Text style={styles.noticeTitle}>{data.detailNotice.title}</Text>
            <Text style={styles.noticeText}>{data.detailNotice.body}</Text>
          </View>
        ) : (
          data.sections.map((sec, idx) => {
            // ⚠ 2026-11-27: 区块标题只在该区块的**第一节**出现一次,
            //   不是每章都重复 —— 否则「本行业专属风险」会被印十几遍。
            const prev = idx > 0 ? data.sections[idx - 1] : undefined;
            const showBlock = Boolean(sec.blockTitle) && (!prev || prev.blockTitle !== sec.blockTitle);
            return (
          <View key={idx} style={{ marginBottom: 10 }} wrap={false}>
            {showBlock ? (
              <Text style={styles.blockTitle}>{sec.blockTitle}</Text>
            ) : null}
            <Text
              style={{
                fontSize: 11,
                fontWeight: 700,
                marginBottom: 4,
                color: colors.text,
              }}
            >
              {sec.chapterTitle}
            </Text>
            <View style={styles.table}>
              <View style={styles.tableHeader}>
                <Text style={[styles.tableHeaderCell, { width: colWidths.chapter }]}>
                  章节
                </Text>
                <Text style={[styles.tableHeaderCell, { width: colWidths.risk }]}>
                  风险
                </Text>
                <Text style={[styles.tableHeaderCell, { width: colWidths.title }]}>
                  事项
                </Text>
                <Text style={[styles.tableHeaderCell, { width: colWidths.answer }]}>
                  现场
                </Text>
                <Text style={[styles.tableHeaderCell, { width: colWidths.legal }]}>
                  依据
                </Text>
                <Text
                  style={[
                    styles.tableHeaderCell,
                    { width: colWidths.impact, textAlign: 'right' },
                  ]}
                >
                  量化
                </Text>
              </View>
              {sec.items.map((it, i) => (
                <Fragment key={i}>
                  <View
                    style={[
                      styles.tableRow,
                      i === sec.items.length - 1 ? styles.tableRowLast : {},
                    ]}
                  >
                  <Text style={{ width: colWidths.chapter, fontSize: 8.5 }}>
                    {it.chapter}
                  </Text>
                  <View style={{ width: colWidths.risk }}>
                    <RiskBadge level={it.riskLevel} />
                  </View>
                  <Text
                    style={{
                      width: colWidths.title,
                      fontSize: 8.5,
                      lineHeight: 1.4,
                    }}
                  >
                    {it.title}
                  </Text>
                  <Text
                    style={{
                      width: colWidths.answer,
                      fontSize: 8.5,
                      lineHeight: 1.4,
                    }}
                  >
                    {it.answer}
                  </Text>
                  <Text
                    style={{
                      width: colWidths.legal,
                      fontSize: 8,
                      color: colors.textMuted,
                      lineHeight: 1.3,
                    }}
                  >
                    {it.legalBasis}
                  </Text>
                  <View style={{ width: colWidths.impact, alignItems: 'flex-end' }}>
                    {it.impactCents ? (
                      <>
                        <Text
                          style={{
                            fontSize: 9.5,
                            fontWeight: 700,
                            color: colors.high,
                          }}
                        >
                          {yuan(it.impactCents)}
                        </Text>
                        {it.impactNarrative && (
                          <Text
                            style={{
                              fontSize: 7,
                              color: colors.textMuted,
                              marginTop: 2,
                            }}
                          >
                            {it.impactNarrative}
                          </Text>
                        )}
                      </>
                    ) : (
                      <Text style={{ fontSize: 8, color: colors.textMuted }}>—</Text>
                    )}
                  </View>
                  </View>
                  {/* ⚠ 2026-12-03(第二十四版): 「计算依据」单独占一整行 ——
                      表格里没有多宽的列放得下一条具体公式。 */}
                  {it.quantBasis ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        paddingLeft: 6,
                        paddingRight: 6,
                        paddingBottom: 4,
                      }}
                    >
                      <Text
                        style={{
                          width: '100%',
                          fontSize: 7,
                          color: colors.textMuted,
                          lineHeight: 1.35,
                        }}
                      >
                        {/* ⚠ quantBasis 自带「计算依据: 」前缀, 这里不要再加一遍 */}
                        {it.quantBasis}
                      </Text>
                    </View>
                  ) : null}
                </Fragment>
              ))}
            </View>
          </View>
            );
          })
        )}

        {/* AI 战略建议(可选) */}
        {data.aiAdvice && (
          <>
            <Text style={styles.sectionTitle}>五、AI 战略建议</Text>
            <Text style={{ fontSize: 8, color: colors.textMuted, fontStyle: 'italic', marginBottom: 6 }}>
              由 AI 基于量化数据自动生成, 仅供参考, 不构成个案法律意见。
            </Text>
            <View
              style={{
                padding: 10,
                backgroundColor: '#f5f3ff',
                borderRadius: 4,
                borderLeftWidth: 3,
                borderLeftColor: colors.brand,
              }}
            >
              <Text style={{ fontSize: 9.5, lineHeight: 1.6, color: colors.text }}>
                {data.aiAdvice}
              </Text>
            </View>
            <Text style={{ marginBottom: 4 }}>{' '}</Text>
          </>
        )}

        {/* 签字栏 */}
        <Text style={styles.sectionTitle}>{data.aiAdvice ? '六、签字栏' : '五、签字栏'}</Text>
        <Text style={{ fontSize: 9.5, marginBottom: 4 }}>
          审核律师: _________________________   日期: ____ 年 ____ 月 ____ 日
        </Text>
        <Text style={{ fontSize: 9.5, marginBottom: 4 }}>
          复核:     _________________________   日期: ____ 年 ____ 月 ____ 日
        </Text>
        <Text style={{ fontSize: 9.5 }}>
          客户确认: _________________________   日期: ____ 年 ____ 月 ____ 日
        </Text>

        {/* Footer */}
        <Text style={styles.footer} fixed>
          本报告由 众泉咨询法商宝典 平台基于《行业分析方法论》自动生成 · 详细审核记录见《合规审核底稿》
        </Text>
      </Page>
    </Document>
  );
}

// =====================================================
// 中文字体 (2026-11-21)
// =====================================================
// ⚠ 以前这里写死 fontFamily: 'Helvetica' —— 那是标准 PDF 字体, **没有汉字字形**,
//   于是导出的 PDF 里所有中文都变成了乱码(实测文本层: 「明细数据缺失」→ `-‡: Æpn:1`)。
//   现在: **优先用交付包自带的字体**(assets/fonts/NotoSansSC-*.otf, SIL OFL 授权),
//   自带的没有才退回系统字体, 再没有才退回 Helvetica(现状, 至少不崩)。
//   ⚠ 字体格式必须是静态 .ttf 或 .otf —— .ttc 字体集和可变字体都会让渲染炸掉,
//     原因见 src/lib/pdf-font.ts 的说明。
//
// 已经注册过的字体族(进程内只注册一次)
let registeredFontFamily: string | null = null;

/** 解析该用哪个字体族; 有中文字体就注册并返回它, 否则返回兜底族 */
export function resolvePdfFontFamily(): string {
  if (registeredFontFamily) return registeredFontFamily;
  const picked = pickCjkFontPair(
    getPdfCjkFontCandidates(process.env, process.cwd()),
    getPdfCjkBoldCandidates(process.env, process.cwd()),
    (p) => fs.existsSync(p),
  );
  if (picked.regular) {
    // 粗体找不到时会自动退回常规体(pickCjkFontPair 已保证 bold 非空)
    const regular = picked.regular;
    const bold = picked.bold ?? regular;
    try {
      // ⚠ 必须注册**四个变体**, 不能只注册一个:
      //   @react-pdf/font 的 resolve() 先按 fontStyle 过滤, 只注册 normal 的话,
      //   凡是 fontStyle:'italic' 的文字(比如页脚说明)会直接抛
      //   「Could not resolve font for CJK, fontWeight 400, fontStyle italic」
      //   → 整份 PDF 渲染失败(2026-11-21 本机实测踩到)。
      //   斜体没有真斜体可用(中文字体基本不做斜体), 指向常规体即可:
      //   中文标题粗细不明显, 但**绝不会渲染失败**。
      Font.register({
        family: PDF_CJK_FONT_FAMILY,
        fonts: [
          { src: regular, fontStyle: 'normal', fontWeight: 400 },
          { src: regular, fontStyle: 'italic', fontWeight: 400 },
          { src: bold, fontStyle: 'normal', fontWeight: 700 },
          { src: bold, fontStyle: 'italic', fontWeight: 700 },
        ],
      });
      registeredFontFamily = PDF_CJK_FONT_FAMILY;
    } catch (e) {
      console.warn(
        '[pdf-report] 注册中文字体失败, 退回兜底字体(导出的 PDF 里中文会乱码):',
        e instanceof Error ? e.message : e,
      );
    }
  }
  return registeredFontFamily ?? PDF_FALLBACK_FONT_FAMILY;
}

export async function generateReportPdf(input: PdfReportInput): Promise<Buffer> {
  const family = resolvePdfFontFamily();
  if (family !== PDF_FALLBACK_FONT_FAMILY) {
    try {
      return await renderToBuffer(<PdfReport data={input} fontFamily={family} />);
    } catch (e) {
      // ⚠ 字体文件在但渲染炸了(比如文件损坏、字形表有问题)——
      //   这时候宁可退回兜底字体(中文乱码), 也不能让整个导出接口 500。
      console.warn(
        '[pdf-report] 中文字体渲染失败, 本次退回兜底字体:',
        e instanceof Error ? e.message : e,
      );
    }
  }
  return renderToBuffer(<PdfReport data={input} fontFamily={PDF_FALLBACK_FONT_FAMILY} />);
}

/**
 * 保存生成的 pdf。
 *
 * ⚠ 2026-11-19 安全整改: 原来写的是 `public/docs/generated/` ——
 *   public/ 会被 Next.js 当静态目录**对外服务**, 于是任何人拿到 URL 就能
 *   匿名下载含公司名、审核明细、量化损失金额的报告。
 *   现在改存 `storage/reports/<userId>/`(public/ 之外, 不对外服务),
 *   下载一律走 `GET /api/documents/[id]/download` (带归属校验)。
 */
export async function savePdfToStorage(
  buffer: Buffer,
  userId: string,
  filename: string,
): Promise<string> {
  return saveStoredFile('reports', userId, filename, buffer);
}
