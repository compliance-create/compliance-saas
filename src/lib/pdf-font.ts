// =====================================================
// 导出 PDF 的中文字体解析 (2026-11-21 初版, 2026-11-21 改为「字体自带」)
// =====================================================
// 为什么单独一个文件:
//   `src/lib/pdf-report.tsx` 是 .tsx, 里面 import 了 @react-pdf/renderer
//   (v4 是 **ESM only**), 没法用 tsc 编译成 CommonJS 再 require 实跑 ——
//   本地守卫就只剩「扫源码」这一种, 验不了行为。
//   所以把**纯逻辑**拆到这里: 不 import 任何东西, 编译后能真跑, 行为可测。
//
// 背景 (2026-11-21 实测):
//   @react-pdf/renderer 不注册字体时, 只用标准 14 字体(Helvetica),
//   它的编码是 WinAnsi —— **没有汉字字形**。中文会被当成 UTF-8 字节
//   逐字节写进 PDF, 阅读器里显示成 `-‡: Æpn:1` 这种乱码,
//   不是空白, 是**一串拉丁乱码**(实测: 文本层抽出来就是乱码)。
//   也就是说: 导出的 PDF 摘要里**所有中文**都是坏的, 只有 ASCII 正常。
//
// ⚠ 2026-11-21 改版: 字体**自带**, 不再依赖服务器系统字体。
//   原方案是「服务器上装 fonts-droid-fallback, 代码去系统路径找」。
//   问题: 字体是**运行时依赖**, 换台机器/换个容器就又乱码了, 而且
//   部署脚本只能在日志里 warn 一句, 拦不住。字体既然是 SIL OFL 授权,
//   直接随交付包带上最省心 —— 导出的 PDF 与服务器环境彻底解耦。
//
// ⚠⚠ 字体文件格式的选择(2026-11-21 实测踩坑, 别乱换):
//   1) **.ttc 字体集不行** —— 渲染器直接抛 "Font collection is not supported"。
//      Ubuntu 上最常见的 `fonts-noto-cjk` **只有 .ttc**, 光装它没用。
//   2) **可变字体(.ttf + fvar/gvar)更不行** —— 渲染器嵌入字体时用 fontkit
//      重编码 glyf 表, 而 fontkit 2.0.4 与 restructure 3.0.2 的 API 不兼容
//      (fontkit 调 `new EncodeStream(size)`, restructure 3.0.2 只收 Uint8Array),
//      **只在变量字体上触发** → 渲染直接抛
//      "First argument to DataView constructor must be an ArrayBuffer"。
//      静态 .ttf 不走这条分支, 所以没事。
//   3) **.otf(CFF)可以** —— 走 FontFile3 / CIDFontType0C 分支, 不碰 glyf 重编码。
//      本机实测: FontFile3 ✓、Identity-H ✓、PDF 文本层中文完全正常。
//   → 所以自带字体选 **静态 .otf**。
// =====================================================

/** 注册进渲染器的字体族名 */
export const PDF_CJK_FONT_FAMILY = 'CJK';

/** 没有中文字体时用的字体族(现状: 中文会乱码, 但至少不崩) */
export const PDF_FALLBACK_FONT_FAMILY = 'Helvetica';

/**
 * 渲染器支持的字体文件扩展名。
 *
 * ⚠ **不含 .ttc**: 字体集会让渲染器抛 "Font collection is not supported"。
 */
export const PDF_FONT_EXTENSIONS = ['.ttf', '.otf'] as const;

/** 交付包内自带字体的目录(相对项目根) */
export const PDF_BUNDLED_FONT_DIR = 'assets/fonts';

/** 自带的常规字重字体(Noto Sans SC, SIL OFL 1.1) */
export const PDF_BUNDLED_FONT_REGULAR = 'assets/fonts/NotoSansSC-Regular.otf';

/** 自带的粗体字重字体(Noto Sans SC, SIL OFL 1.1) */
export const PDF_BUNDLED_FONT_BOLD = 'assets/fonts/NotoSansSC-Bold.otf';

/** 自带字体的许可证(必须随字体一起分发) */
export const PDF_BUNDLED_FONT_LICENSE = 'assets/fonts/OFL.txt';

/**
 * 判断一个路径是不是渲染器支持的字体文件。
 *
 * ⚠ .ttc 不在其中 —— 必须在**注册前**就排除,
 *   否则要到渲染那一刻才炸, 整个导出 500。
 */
export function isSupportedFontFile(p: string): boolean {
  if (!p) return false;
  const lower = p.toLowerCase();
  return PDF_FONT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** 去掉路径末尾的斜杠(Windows 的 `\` 和 POSIX 的 `/` 都算) */
function trimBase(cwd: string): string {
  return cwd ? cwd.replace(/[\\/]+$/, '') : '';
}

/**
 * 常规字重的候选路径(按优先级)。
 *
 * 顺序 = 自带字体 > 系统字体。
 * 自带的排在前面, 因为它跟服务器环境解耦; 系统字体只是兜底
 * (万一有人手工删了 assets/fonts, 至少还能用系统里的那份)。
 */
export function getPdfCjkFontCandidates(
  env: Record<string, string | undefined> = {},
  cwd: string = '',
): string[] {
  const base = trimBase(cwd);
  const list: (string | undefined)[] = [
    env.PDF_CJK_FONT_PATH,
    base ? base + '/' + PDF_BUNDLED_FONT_REGULAR : undefined,
    '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
    '/usr/share/fonts/truetype/arphic-gbsn00lp.ttf',
    // ⚠ 这条只是**留个记录**: .ttc 是字体集, 渲染器不支持, 装了也没用。
    //   写在这里是为了以后有人只装 fonts-noto-cjk 时, 不用再来问「为什么还是乱码」。
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  ];
  return list.filter((x): x is string => typeof x === 'string' && x.length > 0);
}

/**
 * 粗体字重的候选路径(按优先级)。
 *
 * ⚠ Ubuntu 上没有第二个 Droid 字重, 所以系统字体**没有粗体候选** ——
 *   找不到粗体时会自动退回常规体(标题只是不粗, 不会渲染失败)。
 */
export function getPdfCjkBoldCandidates(
  env: Record<string, string | undefined> = {},
  cwd: string = '',
): string[] {
  const base = trimBase(cwd);
  const list: (string | undefined)[] = [
    env.PDF_CJK_BOLD_FONT_PATH,
    base ? base + '/' + PDF_BUNDLED_FONT_BOLD : undefined,
  ];
  return list.filter((x): x is string => typeof x === 'string' && x.length > 0);
}

/**
 * 从候选里挑一个**真的存在**且渲染器支持的字体文件。
 *
 * @param exists 判断文件是否存在的函数(传进来是为了能单测)
 * @returns 字体路径; 没有可用字体时返回 null
 */
export function pickCjkFontPath(
  candidates: string[],
  exists: (p: string) => boolean,
): string | null {
  for (const c of candidates) {
    if (!c) continue;
    if (!isSupportedFontFile(c)) continue;
    try {
      if (exists(c)) return c;
    } catch {
      /* 权限/IO 出错就当没有, 不让探测失败影响导出 */
    }
  }
  return null;
}

/** 常规体 + 粗体的搭配结果 */
export interface CjkFontPair {
  /** 常规字重字体; null 表示一个都没有 → 退回兜底字体族 */
  regular: string | null;
  /** 粗体字重字体; 找不到时与 regular 相同(标题不粗, 但绝不渲染失败) */
  bold: string | null;
}

/**
 * 同时挑出常规体与粗体。
 *
 * ⚠ 粗体找不到就退回常规体 —— 绝不能因为「没有粗体」就让整份 PDF 渲染失败。
 */
export function pickCjkFontPair(
  regularCandidates: string[],
  boldCandidates: string[],
  exists: (p: string) => boolean,
): CjkFontPair {
  const regular = pickCjkFontPath(regularCandidates, exists);
  if (!regular) return { regular: null, bold: null };
  const bold = pickCjkFontPath(boldCandidates, exists);
  return { regular, bold: bold ?? regular };
}
