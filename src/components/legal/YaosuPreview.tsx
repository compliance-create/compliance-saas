// =====================================================
// 要素式诉状 · **网页预览**(与 PDF / Word 成稿同构)
// =====================================================
//
// ⚠⚠ 为什么要有这个组件(2026-12-07 第三十四版):
//   文书详情页以前直接把 `generatedText`(一段纯文本)糊出来 ——
//   章节标题、左右两栏、框线全都没有, 客户在页面上看到的
//   和下载下来的 Word/PDF **完全不是一个东西**。
//   用户明确要求: 「在这个页面(预览)也要达成最后调整好的效果」。
//   → 这里把**同一份渲染块**(`RenderBlock[]`, PDF/Word 用的就是它)
//     渲染成 HTML 表格: 整篇一张连续带框表格、章节标题在通栏合并格、
//     左栏标签 / 右栏内容两列、勾选框、回填值加粗 —— 与成稿一一对应。
//
// ⚠⚠ **不许在这里另写一套排版逻辑**:
//   版式的唯一真相是 `fill.ts` 产出的 `RenderBlock[]`
//   (PDF 走 render-pdf.tsx, Word 走 render-docx.ts, 预览走这里 —— 三者同源)。
//   所以这里**只做「块 → HTML」的翻译**, 不做任何增删。
//
// ⚠ **文档部分一律用内联样式**, 不用 Tailwind 工具类:
//   这是一张「文书纸」, 字号/行距/框线必须与 PDF 成稿逐项对得上(单位用 pt),
//   而 Tailwind 的 rem/px 工具类做不到; 另外独立渲染出来做目视核对时
//   也不依赖 Tailwind 构建产物。
//
// ⚠ 组件是**服务端组件**(没有 'use client'), 且只 import 类型 + react ——
//   守卫要在 Node 里把它编译成 ESM 再 `react-dom/server` 渲染成 HTML 做判据,
//   运行时依赖越少越好。
import type { ReactNode } from 'react';
import type { RenderBlock, RenderRow, RenderToken } from '@/lib/yaosu-standard/types';

/** 正文用字(官方: 仿宋_GB2312); 章节标题用字(官方: 黑体) */
const FONT_BODY = "'仿宋_GB2312','FangSong_GB2312','仿宋','SimSun','宋体',serif";
const FONT_HEADING = "'黑体','SimHei','Heiti SC',sans-serif";

/** 框线颜色(官方是黑框) */
const RULE = '#1a1a1a';

/**
 * token 序列 → HTML 节点。
 * ⚠ 与 PDF/Word 一致: 勾选框画成 ☑/□, 回填值(value)加粗。
 */
function tokenNodes(tokens: RenderToken[]): ReactNode[] {
  return (tokens || []).map((t, i) => {
    if (t.kind === 'box') {
      return (
        <span key={i} style={{ whiteSpace: 'pre' }}>
          {t.checked ? '☑' : '□'}
        </span>
      );
    }
    if (t.kind === 'value') {
      return (
        <strong key={i} style={{ fontWeight: 700 }}>
          {t.text}
        </strong>
      );
    }
    return <span key={i}>{t.text}</span>;
  });
}

/** 表格里的一行 */
function PreviewRow({ row }: { row: RenderRow }) {
  const role = row.role ?? 'data';
  const isFull = row.fullWidth === true || role !== 'data';

  // ---- 通栏合并行(章节标题 / 引言 / 正文 / 说明段) ----
  if (isFull) {
    return (
      <tr>
        <td
          colSpan={2}
          style={{
            border: `1px solid ${RULE}`,
            padding: '2px 4px',
            verticalAlign: 'top',
            textAlign: role === 'section' ? 'center' : 'left',
          }}
        >
          {(row.lines || []).map((l, j) => {
            const isTitle = role === 'section' && j === 0;
            return (
              <div
                key={j}
                style={{
                  fontFamily: isTitle ? FONT_HEADING : FONT_BODY,
                  fontSize: isTitle ? '14pt' : '10.5pt',
                  fontWeight: isTitle ? 'bold' : 'normal',
                  // ⚠ 说明段: 首行不缩进, 其余缩进两字(官方实测 90.0 → 110.0)
                  textIndent: role === 'notice' && j > 0 ? '2em' : undefined,
                  lineHeight: '1.5',
                }}
              >
                {tokenNodes(l.tokens)}
              </div>
            );
          })}
        </td>
      </tr>
    );
  }

  // ---- 两栏行: 左栏标签 + 右栏内容 ----
  return (
    <tr>
      <td
        style={{
          border: `1px solid ${RULE}`,
          padding: '2px 4px',
          verticalAlign: 'top',
          width: '30%',
          fontFamily: FONT_BODY,
          // ⚠ 官方实测: 当事人信息左栏 10.5pt, 诉讼请求等章节左栏 9pt
          fontSize: `${row.leftFontSize ?? 9}pt`,
          lineHeight: '1.5',
        }}
      >
        {row.leftTokens && row.leftTokens.length ? tokenNodes(row.leftTokens) : row.left}
      </td>
      <td
        style={{
          border: `1px solid ${RULE}`,
          padding: '2px 4px',
          verticalAlign: 'top',
          fontFamily: FONT_BODY,
          fontSize: '10.5pt',
          lineHeight: '1.5',
        }}
      >
        {(row.lines || []).map((l, j) => (
          <div key={j}>{tokenNodes(l.tokens)}</div>
        ))}
      </td>
    </tr>
  );
}

/**
 * 把渲染块渲染成「一张连续的带框表格」。
 */
export default function YaosuPreview({ blocks }: { blocks: RenderBlock[] }) {
  const title = blocks.find((b) => b.kind === 'title');
  const subtitle = blocks.find((b) => b.kind === 'subtitle');
  const table = blocks.find((b) => b.kind === 'table');
  const sign = blocks.find((b) => b.kind === 'sign');

  return (
    <div
      className="yaosu-preview mx-auto bg-white text-slate-900 shadow-sm ring-1 ring-slate-200"
      style={{ maxWidth: '794px', padding: '48px 56px' }}
    >
      {title && title.kind === 'title' && (
        <div
          style={{
            textAlign: 'center',
            fontFamily: FONT_HEADING,
            fontSize: '22pt',
            fontWeight: 'bold',
            lineHeight: '1.6',
          }}
        >
          {title.text}
        </div>
      )}
      {subtitle && subtitle.kind === 'subtitle' && (
        <div
          style={{ textAlign: 'center', fontFamily: FONT_BODY, fontSize: '20pt', lineHeight: '1.6' }}
        >
          {subtitle.text}
        </div>
      )}

      {table && table.kind === 'table' && (
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            tableLayout: 'fixed',
            marginTop: '6px',
          }}
        >
          <colgroup>
            <col style={{ width: '30%' }} />
            <col style={{ width: '70%' }} />
          </colgroup>
          <tbody>
            {table.rows.map((row, i) => (
              <PreviewRow key={i} row={row} />
            ))}
          </tbody>
        </table>
      )}

      {sign && sign.kind === 'sign' && (
        <div style={{ marginTop: '10px', textAlign: 'right', fontFamily: FONT_BODY, fontSize: '10.5pt' }}>
          {sign.lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}
