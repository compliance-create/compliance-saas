// =====================================================
// 极简 QR 码编码器 (零依赖, 字节模式)
// =====================================================
// 为什么自己写:
//   PC 扫码支付(NATIVE)拿到的是 `code_url` 字符串, 必须变成**二维码图片**
//   用户才能扫。前端之前只把 code_url 原文打出来 —— 用户没法扫, 等于收不到钱。
//   而本项目**不引入新 npm 依赖**(硬约束), node_modules 里也没有现成的 QR 库。
//
// 范围(够用即可, 不做全能):
//   - 字节模式(UTF-8 字节流)
//   - 纠错等级 M
//   - 版本 1~10(字节容量 14~213 字节, 微信的 code_url 大约 40~90 字节)
//   - 8 种掩码全评, 取罚分最低的
//   超长会明确报错, 不静默截断(截断 = 用户扫了另一个内容 = 付错钱)
//
// 实现的正确性怎么保证:
//   ⚠ 光靠"看着像二维码"不算数。
//   验收方式: 在**仓库外**的临时目录装一个解码器(jsQR), 把本模块生成的矩阵
//   还原成像素喂给它, 要求它解出来的文本与输入**逐字节相同**。
//   即"自己编码 → 独立实现解码 → 原文一致", 而不是"自己编码 → 自己解码"。
//
// 参考: ISO/IEC 18004 (QR Code 国际化标准)
// =====================================================

export type QrMatrix = {
  /** 边长(模块数) */
  size: number;
  /** modules[row][col]: true = 深色 */
  modules: boolean[][];
};

// ------------------------------------------------------------
// 1. 版本表(纠错等级 M)
// ------------------------------------------------------------
// totalData: 该版本该等级下的数据码字总数
// numBlocks: 分块数
// eccPerBlock: 每块的纠错码字数
type VersionSpec = { totalData: number; numBlocks: number; eccPerBlock: number };

const VERSION_M: Record<number, VersionSpec> = {
  1: { totalData: 16, numBlocks: 1, eccPerBlock: 10 },
  2: { totalData: 28, numBlocks: 1, eccPerBlock: 16 },
  3: { totalData: 44, numBlocks: 1, eccPerBlock: 26 },
  4: { totalData: 64, numBlocks: 2, eccPerBlock: 18 },
  5: { totalData: 86, numBlocks: 2, eccPerBlock: 24 },
  6: { totalData: 108, numBlocks: 4, eccPerBlock: 16 },
  7: { totalData: 124, numBlocks: 4, eccPerBlock: 18 },
  8: { totalData: 154, numBlocks: 4, eccPerBlock: 22 },
  9: { totalData: 182, numBlocks: 5, eccPerBlock: 22 },
  10: { totalData: 216, numBlocks: 5, eccPerBlock: 26 },
};

/** 校正图形中心坐标 */
const ALIGNMENT_CENTERS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

// ------------------------------------------------------------
// 2. GF(256) 算术(用于 Reed-Solomon 纠错)
// ------------------------------------------------------------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d; // 本原多项式 x^8+x^4+x^3+x^2+1
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gmul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

/** 生成多项式 ∏(x - α^i), i=0..degree-1 (降幂排列) */
function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]; // 乘 x
      next[j + 1] ^= gmul(poly[j], EXP[i]); // 乘 α^i
    }
    poly = next;
  }
  return poly;
}

/** Reed-Solomon 编码: 返回 degree 个纠错码字 */
function rsEncode(data: number[], degree: number): number[] {
  const gen = rsGenerator(degree);
  const res = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ res[0];
    res.shift();
    res.push(0);
    for (let i = 0; i < degree; i++) res[i] ^= gmul(gen[i + 1], factor);
  }
  return res;
}

// ------------------------------------------------------------
// 3. 位工具
// ------------------------------------------------------------
class BitBuffer {
  bits: number[] = [];
  push(value: number, length: number) {
    for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1);
  }
  get length() {
    return this.bits.length;
  }
}

// ------------------------------------------------------------
// 4. 编码主流程
// ------------------------------------------------------------
export function encodeQr(text: string, opts?: { mask?: number }): QrMatrix {
  if (!text) throw new Error('二维码内容为空');

  // UTF-8 字节流
  const bytes = Array.from(Buffer.from(text, 'utf8'));

  // 选版本: 字节模式, 版本 1~9 字符计数 8 位, 版本 10 是 16 位
  let version = 0;
  for (let v = 1; v <= 10; v++) {
    const spec = VERSION_M[v];
    const countBits = v <= 9 ? 8 : 16;
    const needed = 4 + countBits + bytes.length * 8;
    if (needed <= spec.totalData * 8) {
      version = v;
      break;
    }
  }
  if (!version) {
    throw new Error(
      `内容太长, 二维码放不下(${bytes.length} 字节, 最多 ${VERSION_M[10].totalData - 3} 字节)`,
    );
  }

  const spec = VERSION_M[version];
  const countBits = version <= 9 ? 8 : 16;

  // 4.1 数据段: 模式指示符 + 字符计数 + 数据 + 结束符 + 填充
  const bb = new BitBuffer();
  bb.push(0b0100, 4); // 字节模式
  bb.push(bytes.length, countBits);
  for (const b of bytes) bb.push(b, 8);
  // 结束符(最多 4 个 0)
  const capacityBits = spec.totalData * 8;
  const terminator = Math.min(4, capacityBits - bb.length);
  bb.push(0, terminator);
  // 补齐到字节边界
  while (bb.length % 8 !== 0) bb.bits.push(0);
  // 交替填充字节
  const dataCodewords: number[] = [];
  for (let i = 0; i < bb.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bb.bits[i + j];
    dataCodewords.push(v);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataCodewords.length < spec.totalData) {
    dataCodewords.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  // 4.2 分块 + 纠错
  //
  // ⚠ 分块长度的顺序很关键: 标准里是「**短块在前、长块在后**」
  //   (8-M 是 38,38,39,39; 9-M 是 36,36,36,37,37; 10-M 是 43,43,43,43,44)。
  //   写成"长块在前"的话, 只有 v≥8 的混合分块版本会错 ——
  //   v5~v7 全是等长块, 所以单测里 v1~v7 都对, 一到 v8 就解不出来。
  const shortLen = Math.floor(spec.totalData / spec.numBlocks);
  const longBlocks = spec.totalData % spec.numBlocks;
  const blocks: { data: number[]; ecc: number[] }[] = [];
  let offset = 0;
  for (let b = 0; b < spec.numBlocks; b++) {
    const len = shortLen + (b >= spec.numBlocks - longBlocks ? 1 : 0);
    const chunk = dataCodewords.slice(offset, offset + len);
    offset += len;
    blocks.push({ data: chunk, ecc: rsEncode(chunk, spec.eccPerBlock) });
  }

  // 4.3 交织
  const interleaved: number[] = [];
  const maxDataLen = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of blocks) if (i < b.data.length) interleaved.push(b.data[i]);
  }
  for (let i = 0; i < spec.eccPerBlock; i++) {
    for (const b of blocks) interleaved.push(b.ecc[i]);
  }

  // 4.4 画功能图形
  const size = 17 + 4 * version;
  // 0 = 未定, 1 = 浅, 2 = 深
  const grid: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const isFunction: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));

  const setFn = (row: number, col: number, val: number) => {
    if (row < 0 || row >= size || col < 0 || col >= size) return;
    grid[row][col] = val;
    isFunction[row][col] = true;
  };

  // 定位图形 + 分隔符
  const drawFinder = (row: number, col: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const onRing =
          (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
          (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6));
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, onRing || inCore ? 2 : 1);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // 校正图形
  const centers = ALIGNMENT_CENTERS[version];
  for (const r of centers) {
    for (const c of centers) {
      // 跳过与三个定位图形重叠的三个角
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const maxd = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(r + dr, c + dc, maxd === 1 ? 1 : 2);
        }
      }
    }
  }

  // 定时图形
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0 ? 2 : 1;
    setFn(6, i, dark);
    setFn(i, 6, dark);
  }

  // 格式信息区(先占位, 掩码选定后再填)
  //
  // ⚠⚠ 这里踩过一个坑: 最早写成"把 row 8 的 col 0~8 和 col 8 的 row 0~8 全占成浅色",
  //   结果把 (6,8) 和 (8,6) 也占了 —— 可那两个位置是**定时图形**的模块,
  //   标准里恰恰是格式信息的**例外**(不参与格式信息)。
  //   表现: 整张二维码解不出来, 而且肉眼看"像个二维码"。
  //   所以这里**按格式信息的实际位位置**占, 与后面填位一一对应。
  const reserveFormat = (v: number) => {
    for (let i = 0; i <= 5; i++) setFn(i, 8, v); // col 8, row 0-5
    setFn(7, 8, v); // col 8, row 7
    setFn(8, 8, v); // col 8, row 8
    setFn(8, 7, v); // row 8, col 7
    for (let i = 9; i < 15; i++) setFn(8, 14 - i, v); // row 8, col 0-5
    for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, v); // row 8, col size-8..size-1
    for (let i = 8; i < 15; i++) setFn(size - 15 + i, 8, v); // col 8, row size-7..size-1
  };
  reserveFormat(1);
  // 固定的黑模块
  setFn(size - 8, 8, 2);

  // 版本信息区(版本 7 起)
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(b, a, 1);
      setFn(a, b, 1);
    }
  }

  // 4.5 数据填充(之字形)
  let bitIndex = 0;
  const totalBits = interleaved.length * 8;
  const getBit = (codeword: number, i: number) => (codeword >>> (7 - i)) & 1;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // 跳过竖向定时图形所在列
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row][col] && bitIndex < totalBits) {
          const cw = interleaved[bitIndex >>> 3];
          grid[row][col] = getBit(cw, bitIndex & 7) ? 2 : 1;
          bitIndex++;
        }
      }
    }
  }

  // 4.6 选掩码: 8 种全试, 取罚分最低
  const maskFns = [
    (r: number, c: number) => (r + c) % 2 === 0,
    (r: number, c: number) => r % 2 === 0,
    (r: number, c: number) => c % 3 === 0,
    (r: number, c: number) => (r + c) % 3 === 0,
    (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  const applyMask = (m: number) => {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (isFunction[r][c]) continue;
        if (maskFns[m](r, c)) grid[r][c] = grid[r][c] === 2 ? 1 : 2;
      }
    }
  };

  let bestMask = 0;
  let bestPenalty = Infinity;
  if (typeof opts?.mask === 'number' && opts.mask >= 0 && opts.mask <= 7) {
    // 指定掩码(测试用: 用来验证"8 种掩码各自都能解出来")
    bestMask = opts.mask;
  } else {
    for (let m = 0; m < 8; m++) {
      applyMask(m);
      const p = penalty(grid, size);
      if (p < bestPenalty) {
        bestPenalty = p;
        bestMask = m;
      }
      applyMask(m); // 异或两次 = 还原
    }
  }
  applyMask(bestMask);

  // 4.7 填格式信息(纠错等级 M = 0b00)
  const fmtData = (0b00 << 3) | bestMask; // 5 位
  let rem = fmtData;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const fmtBits = ((fmtData << 10) | rem) ^ 0x5412;
  const fmtBit = (i: number) => (fmtBits >>> i) & 1;

  // ⚠⚠ 位值 → 网格值的映射: 网格里 1=浅色, 2=深色, 而位值是 0/1。
  //   直接把位值塞进网格 → 1 被当成浅色、0 变成"未定"(输出时也算浅色)
  //   → 整块格式信息全变浅色 → 二维码解不出来, 肉眼看却完全正常。
  //   这个坑和"格式信息占位把定时图形占了"是同一类: **值的语义搞混了**。
  const setFnBit = (row: number, col: number, bit: number) => setFn(row, col, bit ? 2 : 1);

  for (let i = 0; i <= 5; i++) setFnBit(i, 8, fmtBit(i));
  setFnBit(7, 8, fmtBit(6));
  setFnBit(8, 8, fmtBit(7));
  setFnBit(8, 7, fmtBit(8));
  for (let i = 9; i < 15; i++) setFnBit(8, 14 - i, fmtBit(i));

  for (let i = 0; i < 8; i++) setFnBit(8, size - 1 - i, fmtBit(i));
  for (let i = 8; i < 15; i++) setFnBit(size - 15 + i, 8, fmtBit(i));

  // 4.8 填版本信息
  if (version >= 7) {
    let vrem = version;
    for (let i = 0; i < 12; i++) vrem = (vrem << 1) ^ ((vrem >>> 11) * 0x1f25);
    const vbits = (version << 12) | vrem;
    for (let i = 0; i < 18; i++) {
      const bit = (vbits >>> i) & 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFnBit(b, a, bit);
      setFnBit(a, b, bit);
    }
  }

  // 4.9 输出
  const modules: boolean[][] = grid.map((row) => row.map((v) => v === 2));
  return { size, modules };
}

// ------------------------------------------------------------
// 5. 掩码罚分(ISO 18004 的四条规则)
// ------------------------------------------------------------
function penalty(grid: number[][], size: number): number {
  const isDark = (r: number, c: number) => grid[r][c] === 2;
  let score = 0;

  // 规则 1: 行/列里连续 5 个及以上同色
  const runScore = (get: (i: number) => number) => {
    let total = 0;
    let runLen = 1;
    let prev = get(0);
    for (let i = 1; i < size; i++) {
      const cur = get(i);
      if (cur === prev) {
        runLen++;
      } else {
        if (runLen >= 5) total += 3 + (runLen - 5);
        runLen = 1;
        prev = cur;
      }
    }
    if (runLen >= 5) total += 3 + (runLen - 5);
    return total;
  };
  for (let r = 0; r < size; r++) {
    score += runScore((c) => (isDark(r, c) ? 2 : 1));
  }
  for (let c = 0; c < size; c++) {
    score += runScore((r) => (isDark(r, c) ? 2 : 1));
  }

  // 规则 2: 2×2 同色块
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // 规则 3: 1:1:3:1:1 特征串(前后各留 4 个浅色)
  const P1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const P2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const matches = (get: (i: number) => number, i: number, pat: number[]) => {
    for (let k = 0; k < pat.length; k++) {
      if (get(i + k) !== pat[k]) return false;
    }
    return true;
  };
  for (let r = 0; r < size; r++) {
    for (let c = 0; c + 11 <= size; c++) {
      const get = (i: number) => (isDark(r, i) ? 2 : 1);
      if (matches(get, c, P1) || matches(get, c, P2)) score += 40;
    }
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r + 11 <= size; r++) {
      const get = (i: number) => (isDark(i, c) ? 2 : 1);
      if (matches(get, r, P1) || matches(get, r, P2)) score += 40;
    }
  }

  // 规则 4: 深色比例偏离 50%
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (isDark(r, c)) dark++;
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;

  return score;
}
