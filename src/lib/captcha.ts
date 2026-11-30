// =====================================================
// 图形验证码 (2026-11-08, 问题 #5)
// =====================================================
// 目的: 给「注册」加一道真人验证, 挡住批量自动注册薅试用。
//
// 为什么是图形码而不是邮件验证码:
//   邮件验证码需要先打通邮件服务(SMTP/第三方), 当前腾讯云轻量服务器还没配邮件通道,
//   加上备案/域名邮箱这些前置条件还没齐。图形码零依赖、零外部服务、立刻能用。
//   后续真要接邮件码, 只要把 verifyCaptcha 换成验邮件 token 即可, 前端结构不变。
//
// 为什么手写 PNG 编码:
//   引入 canvas / sharp 这类原生依赖会让部署变复杂(轻量服务器还要装系统包),
//   而验证码只需要 5x7 点阵数字 + 噪点。直接用 Node 内置 zlib 手写 PNG 最省事:
//   ~60 行, 零依赖, 体积小。
//
// 安全性说明:
//   - 答案只以 SHA-256 哈希存在数据库, 不存明文
//   - 校验通过即删除该条记录 → 天然一次性, 且跨进程安全(不像内存 Map)
//   - 有效期 5 分钟
//   - 图形刻意加噪点/干扰线/字符抖动, 提高自动识别成本
// =====================================================
import { createHash, randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { prisma } from './prisma';

/** 验证码有效期(秒) */
export const CAPTCHA_TTL_SECONDS = 300;

/** 5x7 点阵数字字体 */
const DIGIT_FONT: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

const IMG_W = 128;
const IMG_H = 44;
const SCALE = 5;          // 每个点阵像素放大倍数
const CELL_W = 5 * SCALE;
const CELL_H = 7 * SCALE;
const PADDING_X = 6;

// =====================================================
// 最小 PNG 编码器 (8bit RGB, 无滤波)
// =====================================================

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** 把 RGB 像素缓冲编码成 PNG */
function encodePng(width: number, height: number, rgb: Buffer): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // color type: truecolor RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  // 每行前置 filter byte 0 (None)
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// =====================================================
// 绘制
// =====================================================

type Rgb = [number, number, number];

function randInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/**
 * 生成验证码图片
 * @returns { png: Buffer, answer: string }
 */
export function renderCaptcha(code: string): { png: Buffer; answer: string } {
  const rgb = Buffer.alloc(IMG_W * IMG_H * 3);

  // 背景: 浅灰白 + 轻微噪点
  const bg: Rgb = [245, 246, 248];
  for (let i = 0; i < IMG_W * IMG_H; i++) {
    const v = randInt(-6, 6);
    rgb[i * 3] = Math.max(0, Math.min(255, bg[0] + v));
    rgb[i * 3 + 1] = Math.max(0, Math.min(255, bg[1] + v));
    rgb[i * 3 + 2] = Math.max(0, Math.min(255, bg[2] + v));
  }

  const put = (x: number, y: number, c: Rgb) => {
    if (x < 0 || y < 0 || x >= IMG_W || y >= IMG_H) return;
    const i = (y * IMG_W + x) * 3;
    rgb[i] = c[0];
    rgb[i + 1] = c[1];
    rgb[i + 2] = c[2];
  };

  // 干扰线
  const lineColors: Rgb[] = [
    [190, 200, 215],
    [210, 195, 190],
    [180, 205, 195],
  ];
  for (let n = 0; n < 4; n++) {
    const c = lineColors[n % lineColors.length];
    const x0 = randInt(0, IMG_W - 1);
    const y0 = randInt(0, IMG_H - 1);
    const x1 = randInt(0, IMG_W - 1);
    const y1 = randInt(0, IMG_H - 1);
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps;
      put(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), c);
    }
  }

  // 干扰点
  for (let n = 0; n < 90; n++) {
    const c: Rgb = [randInt(150, 225), randInt(150, 225), randInt(150, 225)];
    put(randInt(0, IMG_W - 1), randInt(0, IMG_H - 1), c);
  }

  // 数字: 每个字符随机上下抖动 + 随机深浅
  const textW = code.length * CELL_W;
  let cursorX = Math.max(PADDING_X, Math.floor((IMG_W - textW) / 2));

  for (const ch of code) {
    const glyph = DIGIT_FONT[ch];
    if (!glyph) continue;
    const jitterY = randInt(-4, 4);
    const shade = randInt(30, 90);
    const fg: Rgb = [shade, randInt(20, 70), randInt(40, 110)];

    for (let gy = 0; gy < glyph.length; gy++) {
      const row = glyph[gy];
      for (let gx = 0; gx < row.length; gx++) {
        if (row[gx] !== '1') continue;
        for (let sy = 0; sy < SCALE; sy++) {
          for (let sx = 0; sx < SCALE; sx++) {
            put(
              cursorX + gx * SCALE + sx,
              6 + jitterY + gy * SCALE + sy,
              fg,
            );
          }
        }
      }
    }
    cursorX += CELL_W + randInt(2, 6);
  }

  return { png: encodePng(IMG_W, IMG_H, rgb), answer: code };
}

/** 生成 4 位数字验证码并落库 */
export async function createCaptcha(): Promise<{ id: string; imageDataUrl: string }> {
  const code = String(randInt(1000, 9999));
  const { png, answer } = renderCaptcha(code);

  const id = randomBytes(16).toString('hex');
  await prisma.captcha.create({
    data: {
      id,
      answerHash: hashAnswer(answer),
      expiresAt: new Date(Date.now() + CAPTCHA_TTL_SECONDS * 1000),
    },
  });

  return {
    id,
    imageDataUrl: `data:image/png;base64,${png.toString('base64')}`,
  };
}

function hashAnswer(answer: string): string {
  return createHash('sha256').update(answer.trim().toLowerCase()).digest('hex');
}

/**
 * 校验验证码
 * @returns 通过返回 true; 不通过(答案错/已用/过期)返回 false
 *
 * 实现要点: 用 deleteMany 带 answerHash 条件做「原子消费」——
 * 只有答案正确的那一次 delete 会命中(count=1), 并发的第二次会拿到 count=0,
 * 从而天然实现一次性, 且不需要额外的事务或锁。
 */
export async function verifyCaptcha(id: string, answer: string): Promise<boolean> {
  if (!id || !answer) return false;
  const hash = hashAnswer(answer);
  const res = await prisma.captcha.deleteMany({
    where: {
      id,
      answerHash: hash,
      expiresAt: { gt: new Date() },
    },
  });
  return res.count === 1;
}

/**
 * 清理过期验证码 (由定时任务调用)
 */
export async function pruneCaptchas(): Promise<number> {
  const res = await prisma.captcha.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return res.count;
}

/**
 * 把验证码图片写到临时目录(调试用)
 *
 * ⚠ 仅在 Node 脚本里用 (会引入 node:fs), 不要从 Next 的
 *   instrumentation / edge runtime 里调用 —— 那会导致 webpack 构建失败
 *   (UnhandledSchemeError: Reading from "node:fs" is not handled by plugins)。
 */
export async function writeCaptchaForDebug(code: string, filePath: string): Promise<void> {
  const { promises: fsp } = await import('node:fs');
  const { png } = renderCaptcha(code);
  await fsp.writeFile(filePath, png);
}
