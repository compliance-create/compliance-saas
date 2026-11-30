# 交付包自带的中文字体

导出 PDF（合规报告摘要）用的中文字体，**随交付包一起分发**，不再依赖服务器上装什么字体包。

## 文件

| 文件 | 说明 |
| --- | --- |
| `NotoSansSC-Regular.otf` | 常规字重（400）。静态 OTF / CFF 轮廓 |
| `NotoSansSC-Bold.otf` | 粗体字重（700）。静态 OTF / CFF 轮廓 |
| `OFL.txt` | SIL Open Font License 1.1 全文（**必须随字体一起分发**） |

## 来源与授权

- 字体：**Noto Sans SC**（思源黑体简体中文版），Google / Adobe 联合发布
- 上游仓库：<https://github.com/notofonts/noto-cjk>
- 授权：**SIL Open Font License 1.1**（见 `OFL.txt`）

OFL 1.1 允许自由使用、修改、再分发，包括嵌入到 PDF 里；要求随字体附带许可证，且不得单独售卖字体本身。本目录保留 `OFL.txt` 就是为了满足这一条。

## 为什么是这两个文件（2026-11-21 实测）

渲染器 `@react-pdf/renderer` v4 对字体格式有硬限制，挑错格式会**在渲染那一刻炸掉**，导出接口直接 500：

| 格式 | 结果 |
| --- | --- |
| `.ttc` 字体集 | ❌ 抛 `Font collection is not supported`（Ubuntu 的 `fonts-noto-cjk` 只有 `.ttc`，装了也没用） |
| 可变字体 `.ttf`（带 `fvar`/`gvar`） | ❌ `fontkit` 2.0.4 与 `restructure` 3.0.2 的 API 不兼容，重编码 `glyf` 表时抛 `First argument to DataView constructor must be an ArrayBuffer` |
| 静态 `.ttf` | ✅ 走 `FontFile2` / `Identity-H` |
| **静态 `.otf`（CFF）** | ✅ 走 `FontFile3` / `CIDFontType0C`，本目录用的是这个 |

所以选 **静态 `.otf`**：来源是官方上游、授权清晰、渲染实测通过。

另外 Noto Sans SC 的可变字体**默认实例是 Thin（wght=100）**，如果哪天改用可变字体，务必显式取 `wght=400` 实例，否则会把细体发给客户。

## 代码里怎么用

`src/lib/pdf-font.ts` 负责挑选字体路径（自带字体优先，系统字体兜底），
`src/lib/pdf-report.tsx` 负责注册四个变体（normal/italic × 400/700）。

斜体没有真斜体可用（中文字体基本不做斜体），指向常规体即可 —— 中文标题粗细不明显，但绝不会渲染失败。

## 换字体时必须验的 4 件事

1. 文件是**静态** `.ttf` / `.otf`，不是 `.ttc`、不是可变字体
2. 真实渲染一份 PDF，**文本层**里的中文要正常（不是空白、也不是 `-‡: Æpn:1` 这种拉丁乱码）
3. PDF 里能看到 `FontFile2` 或 `FontFile3`，以及 `Identity-H`
4. 许可证文件一并换上，且 `assets/fonts/OFL.txt` 仍然存在
