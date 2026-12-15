/**
 * 单只基金风格徽章：`狼档 · 权益约 80%（按类型估算） · 持仓集中度中`。
 *
 * 依据 PRD v0.9 §5.3。挂在组合页行业暴露那张表的每只基金上——
 * 徽章要能一眼回答「这只在什么档、权益多重、是不是押得集中」，
 * 细节（波动率、回撤、前十大合计）放 title，需要时悬停看，不占版面。
 *
 * 文案全部来自 `describeFundProfile`，组件只负责排版：
 * 三种 null 的说法在纯函数里已经分开，界面不重新判断，避免两边口径漂移。
 */

import type { FundProfile } from "../../core/api";

import { describeFundProfile } from "./match";

export function FundBadge({ profile }: { profile: FundProfile }) {
  const badge = describeFundProfile(profile);
  return (
    <span
      data-testid={`fund-badge-${profile.fund_code}`}
      title={badge.title}
      className="inline-flex flex-col items-start rounded-sm bg-ink-100/70 px-2 py-1 type-caption leading-snug text-ink-700"
    >
      {/* 拆两行是为了挂在窄表格的代码格里不折成三行：第一行说档位和权益，第二行是口径和集中度。 */}
      <span className="whitespace-nowrap font-medium text-ink-900">
        {badge.tier} · {badge.equityShort}
      </span>
      <span className="whitespace-nowrap text-ink-500">
        {badge.equityNote ? `${badge.equityNote} · ` : ""}
        {badge.concentration}
      </span>
    </span>
  );
}