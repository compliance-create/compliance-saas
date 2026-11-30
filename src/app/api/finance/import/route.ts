// =====================================================
// POST /api/finance/import   上传 Excel → 识别科目 → 返回预览
// =====================================================
// 只做**识别与预览**, 不落库。用户在预览界面确认/调整科目归属后,
// 再调 POST /api/finance/models 把数据存进去。
//
// 安全:
//   - 只接受 .xlsx (不接受 .xls/.xlsm/.csv —— 我们的解析器只认 OOXML)
//   - 文件大小上限 8MB
//   - 解析失败只回一句人话, 不把堆栈甩给前端
// =====================================================
import { NextResponse } from 'next/server';
import { checkPaidAccess, requireUser } from '@/lib/auth-helpers';
import { parseXlsx } from '@/lib/xlsx/read';
import { importSheet, importWorkbook } from '@/lib/finance/import';
import { FINANCE_ACCOUNTS } from '@/lib/finance/accounts';
import { trackEvent } from '@/lib/track-server';
import { guardWrite } from '@/lib/api-guard';

const MAX_SIZE = 8 * 1024 * 1024;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  // ⚠ 2026-11-19 低风险 #14: 业务写接口的通用限流(见 src/lib/api-guard.ts)
  const limited = await guardWrite(req, 'finance', user.id);
  if (limited) return limited;
  const denied = await checkPaidAccess(user.id, 'finance');
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json(
      { error: 'invalid_form', message: '请用表单方式上传文件' },
      { status: 400 },
    );
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: 'no_file', message: '没有收到文件' },
      { status: 400 },
    );
  }
  if (file.size === 0) {
    return NextResponse.json({ error: 'empty_file', message: '文件是空的' }, { status: 400 });
  }
  if (file.size > MAX_SIZE) {
    return NextResponse.json(
      { error: 'too_large', message: '文件超过 8MB, 请删掉无关工作表后再传' },
      { status: 400 },
    );
  }
  const name = file.name || '';
  if (!/\.xlsx$/i.test(name)) {
    return NextResponse.json(
      { error: 'bad_format', message: '只支持 .xlsx 文件(Excel 2007 及以后)。请在 Excel 里另存为 .xlsx 再上传。' },
      { status: 400 },
    );
  }

  let parsed;
  try {
    const buf = Buffer.from(await file.arrayBuffer());
    parsed = await parseXlsx(buf);
  } catch {
    return NextResponse.json(
      { error: 'parse_failed', message: '这个 Excel 读不出来。请确认文件没有损坏、没有加密, 且是 .xlsx 格式。' },
      { status: 400 },
    );
  }

  if (!parsed.sheets.length) {
    return NextResponse.json(
      { error: 'no_sheets', message: '这个文件里没有工作表' },
      { status: 400 },
    );
  }

  const requested = form.get('sheetName');
  const sheetName = typeof requested === 'string' && requested ? requested : undefined;

  // 逐表识别, 让前端可以切换工作表
  const perSheet = parsed.sheets.map((s) => {
    const r = importSheet(s);
    return {
      sheetName: s.name,
      rowCount: s.rowCount,
      colCount: s.colCount,
      years: r.years,
      forecastYearsInFile: r.forecastYearsInFile,
      accounts: r.accounts,
      unmatched: r.unmatched.slice(0, 40),
      unmatchedTotal: r.unmatched.length,
      unitHint: r.unitHint,
      headerRow: r.headerRow,
      notes: r.notes,
    };
  });

  const best = sheetName
    ? (perSheet.find((s) => s.sheetName === sheetName) ?? perSheet[0])
    : (() => {
        const core = perSheet.filter((s) => {
          const keys = new Set(s.accounts.map((a) => a.key));
          return keys.has('revenue') && keys.has('cogs');
        });
        const pool = core.length ? core : perSheet;
        return [...pool].sort((a, b) => b.accounts.length - a.accounts.length)[0];
      })();

  // 转化漏斗: 方式一(Excel 导入)真的用上了
  await trackEvent({
    event: 'finance_imported',
    userId: user.id,
    slug: 'finance',
    props: {
      matched: best.accounts.length,
      unmatched: best.unmatchedTotal,
      sheets: parsed.sheets.length,
    },
  });

  return NextResponse.json({
    fileName: name,
    sheetNames: parsed.sheetNames,
    bestSheetName: best.sheetName,
    result: best,
    sheets: perSheet,
    /** 全部科目字典, 供前端渲染「改归属」下拉 */
    accountDict: FINANCE_ACCOUNTS.map((a) => ({
      key: a.key,
      label: a.label,
      group: a.group,
      section: a.section,
      kind: a.kind,
    })),
  });
}
