// GET /api/auth/captcha - 生成图形验证码 (2026-11-08, 问题 #5)
// 供注册页使用。返回 { id, imageDataUrl }。
import { NextResponse } from 'next/server';
import { createCaptcha } from '@/lib/captcha';
import { checkRateLimit, getClientIp, CAPTCHA_RULE } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';
// 必须显式声明 nodejs: captcha.ts 用了 node:zlib 手写 PNG 编码,
// edge runtime 下 webpack 无法解析 node: scheme, 构建会失败。
export const runtime = 'nodejs';

export async function GET(req: Request) {
  const ip = getClientIp(req);

  // 限流检查放在 try 里: 限流计数本身要写数据库,
  // 数据库异常时不能让它把整个接口变成 500(未捕获异常),
  // 应该降级成「不限流但能出验证码」, 由下面的 createCaptcha 兜底报错。
  let limited = null;
  try {
    limited = await checkRateLimit(`captcha:${ip}`, CAPTCHA_RULE);
  } catch (e) {
    console.error('captcha rate limit check failed (降级: 本次不限流)', e);
  }
  if (limited && !limited.ok) {
    return NextResponse.json(
      { error: 'rate_limited', message: limited.message },
      { status: 429 },
    );
  }

  try {
    const { id, imageDataUrl } = await createCaptcha();
    return NextResponse.json({ id, imageDataUrl });
  } catch (e) {
    console.error('captcha create error', e);
    return NextResponse.json(
      { error: 'captcha_unavailable', message: '验证码服务暂不可用, 请稍后再试。' },
      { status: 503 },
    );
  }
}
