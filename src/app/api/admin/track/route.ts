// GET /api/admin/track
// 转化漏斗报表(给脚本/后续看板用)。看板页面直接查库, 这个接口是给外部取数的。
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth-helpers';
import { getTrackReport, clampDays } from '@/lib/track-report';

export async function GET(req: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const url = new URL(req.url);
  const days = clampDays(Number(url.searchParams.get('days') ?? 30));
  const report = await getTrackReport(days);
  return NextResponse.json(report);
}
