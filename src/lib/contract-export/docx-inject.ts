// =====================================================
// 在「原始 docx」上注入审核批注
// =====================================================
// 为什么不用「纯文本重建」:
//   合同是格式化文档(表格、标题、对齐、字体)。extractText 得到的是纯文本,
//   拿它重建 docx 会把整份合同的版式全部抹平 —— 也就是「格式混乱」。
//   正确做法是保留原始 document.xml 原样, 只在定位到的段落上挂批注。
//
// ★ 2026-10-16 行为变更(用户明确要求):
//   之前这里把删除包成 <w:del>、新增包成 <w:ins>, Word 里表现为删除线 + 红字内联。
//   用户反馈「不应删除原合同的内容, 而应在不删除原合同条款的基础上在右侧增加批注」。
//   原因很实际: 客户拿到的是**对方的合同**, 系统替他删条款等于替他做决定,
//   万一 AI 判断错了, 客户点「接受修订」就把不利的原文彻底抹掉了, 不可逆。
//   所以现在:**正文 run 一个字节都不动**, 改 / 删 / 增 三类意见全部走右侧批注。
//
// 定位原理:
//   Word 会把一句话拆成很多 <w:r>(拼写检查、格式切换都会产生 run),
//   所以不能按 run 匹配, 必须先算出整段的纯文本再找子串。
//   批注锚定在**整个段落**上 —— 粒度比精确到句稍粗, 但换来的好处是
//   完全不需要切分 run, 从结构上杜绝了「切错 run 把格式切坏」的可能。
// =====================================================
import JSZip from 'jszip';
import type { RiskPoint } from './types';

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// ---------- 段落扫描 ----------
type Para = { start: number; end: number; xml: string; text: string };

/** 取段落 XML 里的纯文本(仅 w:t 内容), 用于子串定位 */
function paragraphText(paragraphXml: string): string {
  let text = '';
  const tRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
  let m: RegExpExecArray | null;
  while ((m = tRe.exec(paragraphXml))) text += unescXml(m[1]);
  return text;
}

/** 扫描全文所有段落, 记录其在 document.xml 中的绝对偏移 */
function scanParagraphs(xml: string): Para[] {
  const out: Para[] = [];
  const pRe = /<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(xml))) {
    const pXml = m[0];
    out.push({ start: m.index, end: m.index + pXml.length, xml: pXml, text: paragraphText(pXml) });
  }
  return out;
}

/**
 * 给段落挂批注锚点
 * 结构: <w:p><w:pPr/>  <commentRangeStart…/> 原有内容… <commentRangeEnd…/> <批注引用> </w:p>
 * commentRangeStart 必须排在 w:pPr 之后(段落属性永远是第一个子元素),
 * commentRangeEnd 与批注引用 run 必须排在 </w:p> 之前。
 */
function anchorComments(pXml: string, ids: number[]): string {
  if (ids.length === 0) return pXml;

  // 段落属性块(可选), 锚点起点必须紧跟其后
  const head = pXml.match(/^<w:p(?:\s[^>]*)?>(<w:pPr(?:\s[^>]*)?>[\s\S]*?<\/w:pPr>|<w:pPr(?:\s[^>]*)?\/>)?/);
  const cut = head ? head[0].length : pXml.indexOf('>') + 1;

  const starts = ids.map((id) => `<w:commentRangeStart w:id="${id}"/>`).join('');
  const ends = ids
    .map(
      (id) =>
        `<w:commentRangeEnd w:id="${id}"/>` +
        `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`,
    )
    .join('');

  // </w:p> 固定 6 字符; 段落非自闭合(扫描正则已保证)
  const tailStart = pXml.length - '</w:p>'.length;
  return pXml.slice(0, cut) + starts + pXml.slice(cut, tailStart) + ends + pXml.slice(tailStart);
}

// ---------- 批注内容 ----------
export interface InjectResult {
  buffer: Buffer;
  /** 实际挂上批注的风险项数 */
  applied: number;
  /** 未能��原文定位、批注改挂在文末的风险项 */
  missed: string[];
}

interface CommentXml {
  id: number;
  author: string;
  initials: string;
  date: string;
  paragraphs: string;
}

const EMPTY_COMMENTS_PART =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:comments>';

function buildCommentXml(c: CommentXml): string {
  return (
    `<w:comment w:id="${c.id}" w:author="${escXml(c.author)}" w:initials="${escXml(c.initials)}" w:date="${c.date}">` +
    c.paragraphs +
    '</w:comment>'
  );
}

/** 批注正文的一行(粗体标题 / 普通正文) */
function line(text: string, bold = false): string {
  if (!text) return '';
  const rPr = bold ? '<w:rPr><w:b/></w:rPr>' : '';
  return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escXml(text)}</w:t></w:r></w:p>`;
}

/** 按 action 组织批注正文 —— 正文不改了, 原文/改后全文/理由/依据都要写在这里 */
function commentBody(risk: RiskPoint, unlocated: boolean): string {
  const label = risk.action === 'ADD' ? '新增' : risk.action === 'DELETE' ? '删除' : '修改';
  const parts: string[] = [];
  parts.push(line(`【${label}】${risk.title || ''}`, true));
  if (unlocated) parts.push(line('※ 程序未能在原文中定位该条款, 本条批注附于文末。'));
  if (risk.action === 'DELETE') {
    parts.push(line(`建议删除: ${risk.originalText || ''}`));
  } else {
    if (risk.originalText && risk.originalText !== '[新增]') {
      parts.push(line(`原文: ${risk.originalText}`));
    }
    if (risk.revisedText) {
      parts.push(line(`建议${risk.action === 'ADD' ? '新增条款' : '改为'}: ${risk.revisedText}`));
    }
  }
  parts.push(line(`理由: ${risk.suggestion || '—'}`));
  const basis = risk.legalBasis || risk.description;
  if (basis) parts.push(line(`依据: ${basis}`));
  return parts.join('');
}

/**
 * 在原始 docx 上挂审核批注 (正文零改动)
 * @param originalBuffer 原始 .docx 文件
 * @param risks 已归类(normalizeRisks)的风险项
 */
export async function injectIntoOriginalDocx(
  originalBuffer: Buffer,
  risks: RiskPoint[],
  opts: { author: string; date: Date },
): Promise<InjectResult> {
  const zip = await JSZip.loadAsync(originalBuffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) throw new Error('不是有效的 docx (缺少 word/document.xml)');

  let xml = await docFile.async('string');
  const dateStr = opts.date.toISOString().replace(/\.\d+Z$/, 'Z');
  const comments: CommentXml[] = [];

  const paragraphs = scanParagraphs(xml);
  if (paragraphs.length === 0) throw new Error('原文档中没有找到段落');

  // 已有批注的 id 必须避开, 否则会跟原文档的批注撞号(用户给的参考件就有 21 条)
  const existingCommentsFile = zip.file('word/comments.xml');
  let existingCommentsXml = existingCommentsFile ? await existingCommentsFile.async('string') : EMPTY_COMMENTS_PART;
  let maxExistingId = 0;
  const idRe = /<w:comment[^>]*\bw:id="(\d+)"/g;
  let im: RegExpExecArray | null;
  while ((im = idRe.exec(existingCommentsXml))) {
    const n = Number(im[1]);
    if (Number.isFinite(n) && n > maxExistingId) maxExistingId = n;
  }
  let nextCommentId = maxExistingId + 1;

  /** 段落索引 → 该段落要挂的批注 id */
  const idsByPara = new Map<number, number[]>();
  let applied = 0;
  const missed: string[] = [];

  const attach = (paraIndex: number, cid: number) => {
    const arr = idsByPara.get(paraIndex) ?? [];
    arr.push(cid);
    idsByPara.set(paraIndex, arr);
  };

  const lastPara = paragraphs.length - 1;

  for (const risk of risks) {
    const cid = nextCommentId++;
    const isAdd = risk.action === 'ADD';
    const needle = risk.originalText;

    // 定位: 新增条款没有原文锚点; 其他情况逐段找子串
    let target = -1;
    if (!isAdd && needle && needle !== '[新增]') {
      for (let i = 0; i < paragraphs.length; i++) {
        if (paragraphs[i].text.includes(needle)) {
          target = i;
          break;
        }
      }
    }

    const unlocated = !isAdd && target < 0;
    if (unlocated) {
      missed.push(risk.title || (needle ?? '').slice(0, 20));
      target = lastPara; // 挂文末, 意见不能丢
    } else if (isAdd) {
      target = lastPara; // 建议新增的条款没有原文位置, 统一附于文末
    }

    attach(target, cid);
    comments.push({
      id: cid,
      author: opts.author,
      initials: 'AI',
      date: dateStr,
      paragraphs: commentBody(risk, unlocated),
    });
    applied++;
  }

  // 按偏移倒序重写段落, 避免前面的替换让后面的偏移失效
  const edits = [...idsByPara.entries()]
    .map(([i, ids]) => ({
      start: paragraphs[i].start,
      end: paragraphs[i].end,
      xml: anchorComments(paragraphs[i].xml, ids),
    }))
    .sort((a, b) => b.start - a.start);
  for (const e of edits) {
    xml = xml.slice(0, e.start) + e.xml + xml.slice(e.end);
  }

  zip.file('word/document.xml', xml);

  // ---- 写批注部件 ----
  existingCommentsXml = existingCommentsXml.replace(
    '</w:comments>',
    comments.map(buildCommentXml).join('') + '</w:comments>',
  );
  zip.file('word/comments.xml', existingCommentsXml);

  if (!existingCommentsFile) {
    // 注册 Content_Types
    const ct = zip.file('[Content_Types].xml');
    if (ct) {
      let ctXml = await ct.async('string');
      if (!ctXml.includes('/word/comments.xml')) {
        ctXml = ctXml.replace(
          '</Types>',
          '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>',
        );
        zip.file('[Content_Types].xml', ctXml);
      }
    }
    // 注册关系
    const rels = zip.file('word/_rels/document.xml.rels');
    if (rels) {
      let relXml = await rels.async('string');
      if (!relXml.includes('comments.xml')) {
        relXml = relXml.replace(
          '</Relationships>',
          '<Relationship Id="rIdComments1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>',
        );
        zip.file('word/_rels/document.xml.rels', relXml);
      }
    }
  }

  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { buffer: Buffer.from(out), applied, missed };
}
