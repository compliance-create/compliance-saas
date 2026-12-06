// =====================================================
// 要素式诉状 · PDF 版式几何与中文断行 (2026-12-06, 第三十二版)
// =====================================================
//
// 这个文件干什么:
//   ① 给出《最高人民法院要素式诉状标准范例》那种版式的**栏宽/页边距常数**
//      (2026-12-06 用像素探针实测官方填写实例《王越要素式诉状》得到的, 不是拍脑袋的);
//   ② 实现**中文断行**: react-pdf 不会给没有空格的中文长串折行
//      (textkit 的 wrapWords 只按空格切词), 长段落会整段撑出版心被裁掉 ——
//      客户拿到的是一份**缺字**的诉状。所以我们自己断行, 断在合适的位置,
//      再交给渲染器逐行输出。
//
// ⚠⚠ **第三十二版的关键变化**: 官方范例的整篇正文是**一张连续的带框表格**,
//   章节标题/章节引言/正文叙事段都是表内的**通栏合并行**。
//   本文件的 DIVIDER_X / LEFT_CELL_WIDTH / RIGHT_CELL_WIDTH / FULL_CONTENT_WIDTH
//   就是这张表的栏位几何 —— 成稿必须长得像它, 而不是「表格 + 框外标题」。
//
// ⚠⚠ 三条踩过坑的铁律(改这个文件前先读):
//
//   1) **不许丢一个字, 也不许加一个字**。
//      断行只在**已有的字符之间**切开, 不删空格、不加空格、不加连字符。
//      (曾经试过 react-pdf 的 hyphenationCallback: 它在每个断点插一个 '-',
//       内容被污染 → 不可用。)
//
//   2) **禁则**: 中文标点不能出现在行首(，。、；：？！)》」』… 等),
//      也不能收在行尾((《「『 等)。断点必须避开它们。
//
//   3) **勾选框和它的选项文字绝不拆开**。
//      范例里是「□ 男」「□ 有限责任公司」, 框和后面的文字是一个整体。
//
// ⚠ 本文件刻意**不 import react-pdf / prisma / next** —— 纯函数 + 纯常数,
//   守卫可以编译后 require 真跑, 断行逻辑也能被单独验证。
// =====================================================

// ------------------------------------------------------------
// 1. 版式几何常数(2026-12-06 实测官方填写实例《王越要素式诉状》)
// ------------------------------------------------------------
//
// ⚠⚠⚠ **这一节的每一个数字都来自官方 PDF 的像素级实测**, 不是拍脑袋:
//   2026-12-06 把官方范例逐页转成 PNG, 用像素探针反推真实几何:
//     · 表格外框   x = 84.3 .. 510.2  ← 官方这张表比「版心」宽, 向左越过 90
//     · 栏分隔线   x = 213.0
//     · 左栏文字起 x = 90.0, 右栏文字起 x = 218.3, 右栏文字止 x = 505.3
//     · 上下页边距 72pt(内容区 769.89 .. 72)
//     · 字号 22(文书标题) / 20(案由副标题) / 14(章节标题) / 10.5(正文右栏)
//            / 10.5(当事人信息左栏) / 9(诉讼请求等章节左栏) / 10(说明段)
//     · 行距 15.6pt
//
// ⚠⚠ **最关键的一条**: 官方范例的**整篇正文就是一张连续的带框表格**,
//   章节标题(当事人信息 / 诉讼请求和依据 / …)、章节引言、正文叙事段
//   全都是这张表里的**通栏合并行** —— 所以它们**也在框里**。
//   第 31 版把它们输出成表格**外面**的独立块 → 成稿里「诉讼请求」那块没有框,
//   用户投诉「立即整改」。
//   → 本文件的 LEFT/RIGHT/FULL 三组宽度 + DIVIDER_X 就是这张表的栏位几何。

/** A4 纸宽(pt) */
export const PAGE_WIDTH = 595.28;

/** A4 纸高(pt) */
export const PAGE_HEIGHT = 841.89;

/**
 * 左右页边距(pt) —— **正好等于官方表格外框的位置**。
 *
 * ⚠⚠ 官方填写实例的表格外框是 x = 84.3 .. 510.2(PNG 像素实测),
 *   也就是说官方这张表**比 Word 默认版心(左右各 90pt)更宽**。
 *   → 我们把页边距设成 84.7(与实测的 84.3 / 85.08 取对称),
 *     让表格铺满版心, 文字仍然落在官方那套 x 坐标上。
 */
export const PAGE_MARGIN_X = 84.7;

/** 上下页边距(pt) */
export const PAGE_MARGIN_Y = 72;

/** 版心宽度 */
export const PAGE_CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGIN_X * 2;

/**
 * 版心高度(上下页边距之间能放多少)。
 * ⚠ 用来判断「一个表格行能不能整行放进一页」——
 *   能放下的行不许跨页拆分(拆了会叠字、丢栏位对齐)。
 */
export const PAGE_CONTENT_HEIGHT = PAGE_HEIGHT - PAGE_MARGIN_Y * 2;

/** 表格外框线宽(pt) */
export const TABLE_BORDER_WIDTH = 1;

/** 单元格左右内边距(pt) —— 官方实测推出来的(左栏文字起 90.0 = 84.7+1+4.3) */
export const CELL_PADDING = 4.3;

/** 单元格上下内边距(pt) —— 官方实测行高只比行距多 0.8pt, 上下各 0.4 */
export const CELL_PADDING_Y = 0.5;

/**
 * 栏分隔线 x(pt) —— 官方实测 213.0。
 * ⚠ 这条线**不是**「左栏比例 × 版心」算出来的, 是量出来的;
 *   所以下面的 LEFT_CELL_WIDTH 也是从它反推的, 不是 0.3 比例。
 */
export const DIVIDER_X = 213.0;

/** 表格内框宽度(版心减去左右两条外框线) */
export const TABLE_INNER_WIDTH = PAGE_CONTENT_WIDTH - TABLE_BORDER_WIDTH * 2;

/** 左栏单元格宽度(含它右侧那条分隔线) */
export const LEFT_CELL_WIDTH =
  DIVIDER_X - (PAGE_MARGIN_X + TABLE_BORDER_WIDTH);

/** 右栏单元格宽度(左栏之外剩下的全部分给右栏) */
export const RIGHT_CELL_WIDTH = TABLE_INNER_WIDTH - LEFT_CELL_WIDTH;

/**
 * 右栏单元格的**左**内边距(pt)。
 * ⚠ 与其它单元格不一样 —— 因为官方那条分隔线画在 x=213.0,
 *   而右栏文字从 218.3 开始(实测), 差 5.3。
 */
export const RIGHT_CELL_PAD_LEFT = 5.3;

/**
 * 左栏**文字**可用宽度。
 * ⚠ 边框在 react-pdf 里是 border-box(算在 width 之内), 所以要从左栏宽度里
 *   减掉: 左右内边距 4.3×2 + 右侧那条分隔线 1。
 */
export const LEFT_CONTENT_WIDTH =
  LEFT_CELL_WIDTH - CELL_PADDING * 2 - TABLE_BORDER_WIDTH;

/** 右栏文字可用宽度 */
export const RIGHT_CONTENT_WIDTH =
  RIGHT_CELL_WIDTH - RIGHT_CELL_PAD_LEFT - CELL_PADDING;

/** 整行合并单元格(通栏)的文字可用宽度 */
export const FULL_CONTENT_WIDTH = TABLE_INNER_WIDTH - CELL_PADDING * 2;

// ------------------------------------------------------------
// 1a. 文字区边界(守卫判据直接用这几个常量, 不另写一份)
// ------------------------------------------------------------

/** 左栏文字左缘(pt) —— 官方 90.0 */
export const LEFT_TEXT_LEFT = PAGE_MARGIN_X + TABLE_BORDER_WIDTH + CELL_PADDING;
/** 左栏文字右缘(pt) */
export const LEFT_TEXT_RIGHT = LEFT_TEXT_LEFT + LEFT_CONTENT_WIDTH;
/** 右栏文字左缘(pt) —— 官方 218.3 */
export const RIGHT_TEXT_LEFT = DIVIDER_X + RIGHT_CELL_PAD_LEFT;
/** 右栏文字右缘(pt) —— 官方 505.3 */
export const RIGHT_TEXT_RIGHT = RIGHT_TEXT_LEFT + RIGHT_CONTENT_WIDTH;
/** 通栏文字左缘(pt) —— 官方 90.0 */
export const FULL_TEXT_LEFT = LEFT_TEXT_LEFT;
/** 通栏文字右缘(pt) —— 官方 505.3 */
export const FULL_TEXT_RIGHT = FULL_TEXT_LEFT + FULL_CONTENT_WIDTH;

// ------------------------------------------------------------
// 1b. 字号(官方实测)
// ------------------------------------------------------------

/** 文书标题字号(pt) —— 官方 22 */
export const FONT_TITLE = 22;
/** 案由副标题字号(pt) —— 官方 20 */
export const FONT_SUBTITLE = 20;
/** 章节标题字号(pt) —— 官方 14 */
export const FONT_SECTION = 14;
/** 正文(右栏 / 通栏正文)字号(pt) —— 官方 10.5 */
export const FONT_BODY = 10.5;
/** 当事人信息区左栏字号(pt) —— 官方 10.5 */
export const FONT_LEFT_PARTY = 10.5;
/** 诉讼请求等章节左栏字号(pt) —— 官方 9(标题更长, 9pt 才排得进) */
export const FONT_LEFT_CLAIM = 9;
/** 说明段字号(pt) —— 官方 10 */
export const FONT_NOTICE = 10;

/** 勾选框边长(pt) */
export const BOX_SIZE = 9;

/** 勾选框与其后文字之间的间距(pt) —— 与渲染层的 marginRight 保持一致 */
export const BOX_RIGHT_GAP = 6;

/** 勾选框占的总宽(框 + 间距) */
export const BOX_TOTAL_WIDTH = BOX_SIZE + BOX_RIGHT_GAP;

/** 段落首行缩进(pt) —— 相当于两个汉字 */
export const PARA_INDENT = 21;

/**
 * 说明段首行之后的缩进(pt) —— 官方实测 20
 * (「说明：」在 x=90.0, 其余各行缩进到 x=110.0)。
 */
export const NOTICE_INDENT = 20;

/**
 * 「短片段」判定阈值(pt): 短于这个宽度的文字片段(典型是「姓名：」这种标签)
 * 不许被单独留在行尾 —— 它要跟后面那个短片段(典型是填进去的值)待在同一行。
 */
export const KEEP_TOGETHER_WIDTH = 60;

// ------------------------------------------------------------
// 1c. 行高(2026-12-05 实测标定, **不是拍脑袋**)
// ------------------------------------------------------------
//
// ⚠⚠ **react-pdf 的行高是「倍数 × 该元素自己的 fontSize」, 但继承下来的是绝对值**:
//   样式表 @react-pdf/stylesheet 的 transformLineHeight():
//     lineHeight = value × (该元素自己的 fontSize)
//   页面上写了 fontSize:10.5 + lineHeight:1.486 → 在**页面这一层**就算成
//   绝对值 15.6pt, 然后被所有后代**原样继承**(后代不再按自己的 fontSize 重算)。
//   → 表里 9pt 的左栏文字, 行高同样是 **15.6**, 不是 13.5。
//
// ⚠ **为什么必须精确**: 分页是我们自己算的(算错一行 → react-pdf 会替我们把
//   表格行拆开 → 行被压扁 → 字叠在一起 → 客户拿到一份糊掉的诉状)。
//   所以下面这些常数必须和渲染层一字不差。

/** 页面正文字号(pt) */
export const PAGE_FONT_SIZE = FONT_BODY;
/** 表单里所有文字的行高(pt) —— 官方实测 15.6 */
export const LINE_H_CELL = 15.6;
/** 页面行高倍数(页面这一层算出绝对值 15.6, 被后代继承) */
export const PAGE_LINE_HEIGHT_MULT = LINE_H_CELL / PAGE_FONT_SIZE;
/** 章节标题行高(pt) —— 14 × 1.5 */
export const LINE_H_SECTION = 21;
/** 章节引言行高(pt) —— 官方实测 31.2(引言段是双倍行距) */
export const LINE_H_HINT = 31.2;
/** 文书标题行高(pt) */
export const LINE_H_TITLE = 30;
/** 案由副标题行高(pt) */
export const LINE_H_SUBTITLE = 27;

/** 说明段字号(pt) */
export const NOTICE_FONT_SIZE = FONT_NOTICE;
/** 说明段行高倍数 */
export const NOTICE_LINE_HEIGHT_MULT = 1.8;
/** 说明段行高(pt) —— 官方实测 18.0 */
export const LINE_H_NOTICE = NOTICE_FONT_SIZE * NOTICE_LINE_HEIGHT_MULT; // 18

/** 正文段落字号 */
export const PARA_FONT_SIZE = FONT_BODY;
/** 正文段落行高倍数 */
export const PARA_LINE_HEIGHT_MULT = 1.5;
/** 正文段落行高(pt) —— 通栏正文行的行高与表格里一样 */
export const LINE_H_PARA = LINE_H_CELL;

/**
 * 一行里的「逻辑行」之间留的段后距(pt)。
 * ⚠ 这是我们自己的排版约定(每个要素条目之间留一点气口)。
 */
export const LINE_GAP = 2;

/**
 * 分页安全余量(pt)。
 *
 * ⚠⚠ **只能往「多算」的方向偏, 绝不能少算**:
 *   少算 → 我们以为放得下, 实际放不下 → 内容画到纸外面(客户拿到少半页的 PDF);
 *   多算 → 页底多留一点点空白, 绝不越界。
 *   (第三十一版: 分页改成「一页一个 <Page> + wrap={false}」之后,
 *    react-pdf 不再兜底, 这个余量就是唯一的保险。)
 */
export const PAGE_SAFETY_GAP = 2;

// ------------------------------------------------------------
// 2. 断行所需的字符分类
// ------------------------------------------------------------

/**
 * 不许出现在**行首**的字符(标点禁则)。
 * ⚠ 「%」「‰」也在里面 —— 百分号落行首会被法院文书格式检查挑出来。
 */
const NO_LINE_START = new Set(
  Array.from('，。、；：？！）］｝〉》」』】〗”’·…—～%‰°、'),
);

/** 不许出现在**行尾**的字符(前引号/前括号类) */
const NO_LINE_END = new Set(Array.from('（［｛〈《「『【〖“‘'));

/** 英文/数字词字符 —— 这些字符之间**不许**断开(「2026-06」不能拆成两行) */
function isWordChar(ch: string): boolean {
  return /[0-9A-Za-z_\-.]/.test(ch);
}

/** 空白字符(半角空格 / 制表符 / 全角空格) */
function isSpaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '　';
}

// ------------------------------------------------------------
// 3. 排版原子
// ------------------------------------------------------------

/** 排版原子: 一段文字(带字重)或一个勾选框 */
export type PdfAtom =
  | { kind: 'text'; text: string; bold: boolean }
  | { kind: 'box'; checked: boolean };

/** 排好的一行 */
export type PdfLine = {
  atoms: PdfAtom[];
  /** 这一行的总宽(pt) */
  width: number;
};

/**
 * 测宽函数。
 *
 * @param text     要测的文字
 * @param bold     是否粗体(粗体数字 0.590em / 常规 0.555em, 必须分开算)
 * @param fontSize 字号(pt)
 * @returns 文字宽度(pt)
 */
export type MeasureFn = (text: string, bold: boolean, fontSize: number) => number;

// ------------------------------------------------------------
// 4. 断行
// ------------------------------------------------------------

/**
 * 在 `chars[i-1]` 与 `chars[i]` 之间能不能断行。
 *
 * ⚠ 规则:
 *   - `chars[i]` 是行首禁则字符 → 不能断(否则标点落行首);
 *   - `chars[i-1]` 是行尾禁则字符 → 不能断(否则前括号收行尾);
 *   - 两边都是英文词字符 → 不能断(单词不能被拆开);
 *   - `chars[i]` 是空白 → 不能断(空白不许落行首; 断点应该在空白**之后**);
 *   - 其余(汉字之间、空白之后)→ 可以断。
 */
function canBreakAt(chars: string[], i: number): boolean {
  const prev = chars[i - 1];
  const cur = chars[i];
  if (NO_LINE_START.has(cur)) return false;
  if (NO_LINE_END.has(prev)) return false;
  if (isSpaceChar(cur)) return false;
  if (isWordChar(prev) && isWordChar(cur)) return false;
  return true;
}

/**
 * 把一段**同字重**的文字断成若干行, 每行都不超过给定宽度。
 *
 * ⚠⚠ **只切分, 不删改任何一个字符** —— 拼回去必须逐字等于原文。
 *
 * @param text      原文
 * @param maxWidth  行宽上限(pt)
 * @param fontSize  字号(pt)
 * @param bold      是否粗体
 * @param measure   测宽函数
 * @param opts.firstLimit 首行的宽度上限(用于「首行缩进两字」: 首行要少掉缩进的宽度)
 * @returns 断好的行(顺序拼接 === 原文)
 */
export function wrapSpan(
  text: string,
  maxWidth: number,
  fontSize: number,
  bold: boolean,
  measure: MeasureFn,
  opts?: { firstLimit?: number },
): string[] {
  const chars = Array.from(text);
  if (chars.length === 0) return [];

  // 每字宽度 + 前缀和
  const prefix: number[] = [0];
  for (let i = 0; i < chars.length; i++) {
    prefix.push(prefix[i] + measure(chars[i], bold, fontSize));
  }

  // 断点表: canBreak[i] = 第 i 个字可以当一行的开头
  const canBreak: boolean[] = new Array(chars.length).fill(false);
  for (let i = 1; i < chars.length; i++) canBreak[i] = canBreakAt(chars, i);

  const out: string[] = [];
  let start = 0;
  let limit = opts?.firstLimit ?? maxWidth;

  while (start < chars.length) {
    // 这一行最多能装到哪个字
    let end = start;
    while (end < chars.length && prefix[end + 1] - prefix[start] <= limit + 0.01) end++;

    if (end >= chars.length) {
      out.push(chars.slice(start).join(''));
      break;
    }

    // 找一个合法的断点(尽量靠后, 但不许违反禁则/英文单词完整性)
    let br = -1;
    for (let i = end; i > start; i--) {
      if (canBreak[i]) {
        br = i;
        break;
      }
    }
    if (br <= start) {
      // 一个字都放不下(超长英文单词 / 首行宽度被压到 0) → 强制断开,
      // 否则会撑出版心。⚠ 至少切出一个字, 否则死循环。
      br = Math.max(end, start + 1);
    }

    out.push(chars.slice(start, br).join(''));
    start = br;
    limit = maxWidth;
  }

  // ---- 复核: 逐行用**精确测宽**再量一遍, 超宽的再切一刀 ----
  // ⚠ 断点是用逐字宽度算的, 而逐字宽度与整串 advance 有零点几 pt 的差
  //   (字体字距调整)。这里用精确测宽兜底, 保证每一行都真的放得下。
  for (let i = 0; i < out.length; i++) {
    const limitOf = i === 0 ? (opts?.firstLimit ?? maxWidth) : maxWidth;
    let guard = 0;
    while (
      out[i].length > 1 &&
      measure(out[i], bold, fontSize) > limitOf + 0.01 &&
      guard < 200
    ) {
      const moved = out[i].slice(-1);
      out[i] = out[i].slice(0, -1);
      const next = out[i + 1];
      out[i + 1] = next === undefined ? moved : moved + next;
      guard++;
    }
  }

  return out;
}

// ------------------------------------------------------------
// 5. 原子装箱(把 token 序列排成一行行的视觉行)
// ------------------------------------------------------------

/**
 * 把一串原子排成若干**视觉行**。
 *
 * ⚠ 为什么要自己装箱(而不是丢给 react-pdf 的 flex-wrap):
 *   flex-wrap 只会**整体**把一个 Text 节点挪到下一行, 它不会切开一个
 *   「没有空格的长中文串」—— 那正是被裁字的元凶。
 *   → 这里逐行算宽度, 自己决定每个字落在哪一行。
 *
 * ⚠ 两条排版纪律:
 *   ① 勾选框与它后面的选项文字**必须同一行**(框不能单独留在行尾);
 *   ② 短标签不许与短值分开(「姓名：」和「王越」要待在一起)。
 *
 * @param atoms  原子序列
 * @param maxWidth 行宽上限(pt)
 * @param fontSize 字号(pt)
 * @param measure  测宽函数
 */
export function packAtoms(
  atoms: PdfAtom[],
  maxWidth: number,
  fontSize: number,
  measure: MeasureFn,
  opts?: { boxWidth?: number; keepTogetherWidth?: number },
): PdfLine[] {
  const boxWidth = opts?.boxWidth ?? BOX_TOTAL_WIDTH;
  const keep = opts?.keepTogetherWidth ?? KEEP_TOGETHER_WIDTH;

  const lines: PdfLine[] = [];
  let cur: PdfAtom[] = [];
  let curW = 0;

  const endLine = () => {
    if (cur.length) lines.push({ atoms: cur, width: curW });
    cur = [];
    curW = 0;
  };
  const widthOf = (a: PdfAtom) =>
    a.kind === 'box' ? boxWidth : measure(a.text, a.bold, fontSize);

  let i = 0;
  while (i < atoms.length) {
    const atom = atoms[i];

    // ---- 勾选框 ----
    if (atom.kind === 'box') {
      const next = atoms[i + 1];
      const hasOption = !!next && next.kind === 'text';
      const avail = maxWidth - curW;

      if (!hasOption) {
        if (boxWidth <= avail) {
          cur.push(atom);
          curW += boxWidth;
          i++;
        } else {
          endLine();
        }
        continue;
      }

      // 框 + 选项文字
      const opt = next as Extract<PdfAtom, { kind: 'text' }>;
      const optW = measure(opt.text, opt.bold, fontSize);
      if (boxWidth + optW <= avail) {
        cur.push(atom);
        curW += boxWidth;
        cur.push(opt);
        curW += optW;
        i += 2;
        continue;
      }
      if (boxWidth > avail) {
        // 这一行连框都放不下 → 换行重来
        endLine();
        continue;
      }
      // ⚠⚠ **框后面连一个字都放不下** → 整组挪到下一行。
      //   否则选项文字会被硬塞进当前行, 这一行就超宽了
      //   (2026-12-05 实测: 左栏「3. 【原告公司存续情况】」后面只差 3.5pt,
      //    「年」被硬塞上去 → 整行超宽 5.5pt, 文字压到相邻栏位上)。
      const optFirst = Array.from(opt.text)[0] ?? '';
      const optFirstW = optFirst ? measure(optFirst, opt.bold, fontSize) : 0;
      if (optFirstW > avail - boxWidth && optFirstW <= maxWidth) {
        endLine();
        continue;
      }
      // 框留在本行, 选项文字断开: 第一段跟在框后面, 其余各占一行
      const pieces = wrapSpan(opt.text, maxWidth, fontSize, opt.bold, measure, {
        firstLimit: avail - boxWidth,
      });
      cur.push(atom);
      curW += boxWidth;
      const first = pieces.shift() ?? '';
      cur.push({ kind: 'text', text: first, bold: opt.bold });
      curW += measure(first, opt.bold, fontSize);
      endLine();
      for (const p of pieces) {
        cur.push({ kind: 'text', text: p, bold: opt.bold });
        curW += measure(p, opt.bold, fontSize);
        endLine();
      }
      i += 2;
      continue;
    }

    // ---- 文字 ----
    const textW = measure(atom.text, atom.bold, fontSize);
    const avail = maxWidth - curW;

    if (textW <= avail) {
      cur.push(atom);
      curW += textW;
      i++;
      continue;
    }

    // 放不下 → 短片段先尝试与前一个短片段一起换行(标签与值不拆散)
    if (textW <= keep && cur.length > 0) {
      const prev = cur[cur.length - 1];
      if (prev.kind === 'text' && measure(prev.text, prev.bold, fontSize) <= keep) {
        const prevW = measure(prev.text, prev.bold, fontSize);
        cur.pop();
        curW -= prevW;
        endLine();
        // ⚠⚠⚠ **这里绝不能把 prev 再 push 回 cur**。
        //   下面 i-- 会让 prev **重新走一遍**上面的装箱逻辑(i-- → continue →
        //   循环体开头再读 atoms[i] = prev → textW <= avail → cur.push(prev))。
        //   如果这里已经 push 过一次, prev 就会被 push **两次** ——
        //   成稿里就会渲染出「其他其他方式」这种**重复文字**
        //   (2026-12-06 实测: 事实与理由第 4 行「以现金□ 转账□ 票据□（写明票据类型）□其他    方式」,
        //    PDF 文本层里「其他」出现两次; 同一份成稿的 Word 通道是正常的
        //    —— 因为 Word 通道不走 packAtoms)。
        //   → 只 pop + 换行 + i-- , 让 prev 在新行里**被排一次**。
        i--; // 前一个片段重新走一遍上面的逻辑(它现在放得下)
        continue;
      }
    }

    // 长片段 → 断开: 第一段塞进当前行剩下的空间, 其余各占一行
    if (avail <= 0) {
      // 当前行已经满了 → 换行重来(这一段会整段从新行开始)
      endLine();
      continue;
    }
    // ⚠⚠ **当前行连一个字都放不下** → 整段挪到下一行。
    //   硬塞进去会让这一行超宽, 文字压到相邻栏位/下一段上
    //   (2026-12-05 实测: 差 3.5pt 时把「年」硬塞进左栏那行, 整行超宽 5.5pt)。
    //   ⚠ 单个字本身比整行还宽时只能硬塞(否则死循环)。
    const firstCh = Array.from(atom.text)[0] ?? '';
    const firstChW = firstCh ? measure(firstCh, atom.bold, fontSize) : 0;
    if (firstChW > avail && firstChW <= maxWidth) {
      endLine();
      continue;
    }
    const pieces = wrapSpan(atom.text, maxWidth, fontSize, atom.bold, measure, {
      firstLimit: avail,
    });
    const first = pieces.shift() ?? '';
    cur.push({ kind: 'text', text: first, bold: atom.bold });
    curW += measure(first, atom.bold, fontSize);
    endLine();
    for (const p of pieces) {
      cur.push({ kind: 'text', text: p, bold: atom.bold });
      curW += measure(p, atom.bold, fontSize);
      endLine();
    }
    i++;
  }

  endLine();
  return lines;
}

// ------------------------------------------------------------
// 6. 工具
// ------------------------------------------------------------

/**
 * 渲染 token → 排版原子。
 * ⚠ 与 fill.ts 的输出严格对齐: box / text / value 三种。
 */
export function tokensToAtoms(
  tokens: { kind: 'text' | 'value' | 'box'; text?: string; checked?: boolean }[],
): PdfAtom[] {
  const out: PdfAtom[] = [];
  for (const t of tokens) {
    if (t.kind === 'box') {
      out.push({ kind: 'box', checked: !!t.checked });
      continue;
    }
    const s = String(t.text ?? '');
    if (!s) continue;
    out.push({ kind: 'text', text: s, bold: t.kind === 'value' });
  }
  return out;
}

/**
 * 判断两个字符之间是否允许断行(导出给守卫做反证用)。
 * @internal
 */
export function _canBreakAt(prev: string, cur: string): boolean {
  return canBreakAt([prev, cur], 1);
}

/**
 * 行首禁则字符集合(导出给守卫做反证用)。
 * @internal
 */
export function _noLineStartChars(): string[] {
  return [...NO_LINE_START];
}
