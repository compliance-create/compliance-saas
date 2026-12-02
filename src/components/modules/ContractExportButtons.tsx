'use client';

import { useState } from 'react';
import { FileText, Sheet, FileCheck2, ScrollText, Loader2 } from 'lucide-react';

type Version = 'revised' | 'excel' | 'clean' | 'report';

const OPTIONS: Array<{
  version: Version;
  label: string;
  hint: string;
  icon: typeof FileText;
  primary?: boolean;
}> = [
  {
    version: 'revised',
    label: '审核批注版 Word',
    hint: '原合同完整保留，修改/新增/删除意见全部写在右侧批注里',
    icon: FileText,
    primary: true,
  },
  {
    version: 'excel',
    label: '审核报告 Excel',
    hint: '条款原文 / 修改新增删除建议 / 理由 / 相关法条',
    icon: Sheet,
    primary: true,
  },
  { version: 'report', label: '审核报告 Word', hint: '风险清单摘要版', icon: ScrollText },
  { version: 'clean', label: '清洁版 Word', hint: '不含任何修订痕迹', icon: FileCheck2 },
];

export function ContractExportButtons({
  contractName,
  contractText,
  review,
  sourceDocxId,
  compact = false,
}: {
  contractName: string;
  contractText: string;
  review: unknown;
  sourceDocxId?: string | null;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState<Version | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download(version: Version) {
    setBusy(version);
    setError(null);
    try {
      const res = await fetch('/api/ai/contract-review/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version, contractName, contractText, sourceDocxId, review }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `导出失败 (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const m = cd.match(/filename\*=UTF-8''([^;]+)/i) || cd.match(/filename="([^"]+)"/i);
      const filename = m ? decodeURIComponent(m[1]) : `合同审核_${version}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : '导出失败');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={compact ? '' : 'card p-6'}>
      {!compact && (
        <div className="mb-1 text-base font-semibold">导出审核产物</div>
      )}
      <div className={`flex flex-wrap gap-2 ${compact ? '' : 'mt-3'}`}>
        {OPTIONS.map((o) => {
          const Icon = busy === o.version ? Loader2 : o.icon;
          return (
            <button
              key={o.version}
              onClick={() => download(o.version)}
              disabled={busy !== null || contractText.length < 50}
              title={o.hint}
              className={o.primary ? 'btn-primary' : 'btn-secondary'}
            >
              <Icon className={`mr-1.5 inline h-4 w-4 ${busy === o.version ? 'animate-spin' : ''}`} />
              {o.label}
            </button>
          );
        })}
      </div>
      {!compact && (
        <p className="mt-2 text-xs text-slate-500">
          审核批注版<strong>不改动原合同任何文字</strong>, 表格与排版原样保留, 修改/新增/删除三类意见都以批注形式挂在对应条款右侧,
          批注内含建议怎么改、理由与法律依据。Excel「建议」列黑色为保留、蓝色为新增、蓝色删除线为删除。
        </p>
      )}
      {error && <p className="mt-2 text-xs text-risk-high">{error}</p>}
    </div>
  );
}
