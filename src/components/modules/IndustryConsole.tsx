'use client';
// =====================================================
// 模块页的「行业 → 统计 → 清单」联动容器 (2026-12-07 第三十五版)
// =====================================================
//
// ⚠⚠⚠ **这个组件存在的唯一理由**: 修「选不同行业时, 专属审核点数字不变」。
//   根因: 统计卡片是服务端组件(按 query/cookie/资料算), 下拉框是客户端 state ——
//   两个「行业」各说各话。现在**行业只有一个**:
//     · 服务端把**所有行业**的统计一次算好传下来;
//     · 本组件持有「当前选中的行业」这一份 state;
//     · 卡片按它渲染, 表单按它提交 —— **同一份真相**。
//
// ⚠ 下拉框切换时**只写 cookie**(记住「最近选择的行业」), 不改 URL:
//   · 改 URL 会触发服务端重渲染, 反而可能让用户填到一半的表单被重置;
//   · cookie 让下次进模块页时, 服务端算出的初始行业 = 用户上次选的行业,
//     卡片与表单从第一帧就一致。
import { useState } from 'react';
import { getIndustryLabel } from '@/lib/industry-codes';
import { writeIndustryCookie } from '@/lib/industry-cookie';
import { statsForIndustry, type StatsByIndustry } from '@/lib/industry-stats';
import { IndustryStatsCards, IndustryStatsNote } from './IndustryStatsCards';
import { NewAuditForm } from './NewAuditForm';

export function IndustryConsole({
  moduleSlug,
  statsByIndustry,
  initialIndustryCode,
}: {
  moduleSlug: string;
  statsByIndustry: StatsByIndustry;
  /** 服务端按 query → cookie → 用户资料 算出的初始行业 */
  initialIndustryCode: string;
}) {
  const [industryCode, setIndustryCode] = useState(initialIndustryCode);

  // ⚠ 数字只来自 props(服务端算好的), 这里不重算 —— 避免两套算法算出两个数。
  const stats = statsForIndustry(statsByIndustry, industryCode);
  const industryLabel = getIndustryLabel(industryCode);

  function onIndustryChange(code: string) {
    // ⚠⚠ 先换 state 再写 cookie: 卡片立刻变是用户看得见的反馈;
    //   cookie 只是「下次进来还记得」。
    setIndustryCode(code);
    writeIndustryCookie(code);
  }

  return (
    <>
      <IndustryStatsCards stats={stats} industryLabel={industryLabel} />
      <IndustryStatsNote stats={stats} industryLabel={industryLabel} />
      <NewAuditForm
        moduleSlug={moduleSlug}
        industryCode={industryCode}
        onIndustryChange={onIndustryChange}
      />
    </>
  );
}
