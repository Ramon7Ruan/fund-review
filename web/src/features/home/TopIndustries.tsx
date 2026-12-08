/**
 * 首页行业比重：只显示占比最大的前 5 个行业，其余合并为「其他」。
 *
 * 截断的理由是首页只给结论；但**合并项必须显示占比**——
 * 只画五条杠会让用户以为组合只有这五个行业，看不出集中度。
 *
 * v0.9 配色调整：条形原先用 ink-700 深灰，与「次要文字」同色系，
 * 读者会以为这部分可以跳过；改用强调色后它成为页面上唯一的暖色块，
 * 「哪些行业押得重」一眼可见。「其他」保持中性灰，不让它跟真实行业抢。
 *
 * 口径（v0.9.1 修正）：后端 `coverage = sum(industries)`，而 `industries` 里
 * **含「未映射」这一行**，所以
 *
 *     coverage        = 落到行业上 + 未映射
 *     uncovered       = 1 − cash_weight − coverage      （与未映射不相交）
 *
 * 早先版本把 `coverage` 直接叫「落到行业上」，又在同一句里说「未覆盖里含未映射」，
 * 于是出现过「另有 0.93% 未覆盖，其中 2.26% 未映射」这种 2.26 > 0.93 的自相矛盾。
 * 现在三个量各自有唯一名字，且「未映射」不再参与行业计数与合计。
 *
 * 完整行业列表与对账明细在 /portfolio。
 */

import type { ReactNode } from "react";

import { UNMAPPED_INDUSTRY, type IndustryWeight, type PortfolioExposure } from "../../core/api";
import { pct } from "../portfolio-analysis/format";

const TOP_N = 5;

export type IndustrySlice = { industry: string; weight: number; isOther?: boolean };

/** 排序取前 N，其余合并。导出以便单测直接验证截断口径。 */
export function topIndustries(industries: IndustryWeight[], topN = TOP_N): IndustrySlice[] {
  const sorted = [...industries]
    .filter((item) => Number.isFinite(item.weight))
    .sort((a, b) => b.weight - a.weight);
  if (sorted.length <= topN) return sorted.map((item) => ({ ...item }));
  const head = sorted.slice(0, topN);
  const rest = sorted.slice(topN).reduce((total, item) => total + item.weight, 0);
  return [...head.map((item) => ({ ...item })), { industry: "其他", weight: rest, isOther: true }];
}

/** 落到申万行业上的权重：`coverage` 减去「未映射」那一行。 */
export function mappedWeight(exposure: PortfolioExposure): number {
  return Math.max(exposure.coverage - exposure.unmapped_weight, 0);
}

/** 真实行业个数：「未映射」不是行业，不能计入。 */
export function industryCount(exposure: PortfolioExposure): number {
  return exposure.industries.filter((item) => item.industry !== UNMAPPED_INDUSTRY).length;
}

export function TopIndustries({ exposure }: { exposure: PortfolioExposure | null }) {
  if (!exposure) {
    return (
      <section className="card" aria-labelledby="home-industries">
        <h2 id="home-industries" className="type-h2 text-ink-900">
          行业比重
        </h2>
        <p className="mt-2 type-caption text-ink-600">这次没有取到行业暴露数据。</p>
      </section>
    );
  }

  // 「未映射」在条形图里不占一条：它是映射缺口，不是行业。
  // 它的权重在脚注里单独交代，不丢信息。
  const slices = topIndustries(
    exposure.industries.filter((item) => item.industry !== UNMAPPED_INDUSTRY),
  );
  const head = slices.filter((item) => !item.isOther);
  const headTotal = head.reduce((total, item) => total + item.weight, 0);
  // 条形按最大值归一，视觉上更容易比较；数字仍是真实权重
  const max = Math.max(...slices.map((item) => item.weight), 0.0001);

  // 三段口径各自独立成句，用「；」串起来。
  // 任何一段为 0 就整段不出现——「另有 0.00% 未映射」是纯噪音。
  const parts: ReactNode[] = [];
  if (head.length > 0) {
    parts.push(
      <>
        前 {head.length} 个行业合计 <b className="num">{pct(headTotal)}</b>
      </>,
    );
  }
  if (exposure.unmapped_weight > 0) {
    parts.push(
      <>
        另有 <b className="num">{pct(exposure.unmapped_weight)}</b> 已穿透但未映射到申万行业
      </>,
    );
  }
  if (exposure.uncovered > 0) {
    parts.push(
      <>
        尚有 <b className="num">{pct(exposure.uncovered)}</b> 未覆盖（前十大之外、债券与现金）
      </>,
    );
  }

  return (
    <section className="card space-y-3" aria-labelledby="home-industries">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="home-industries" className="type-h2 text-ink-900">
          行业比重
        </h2>
        <span className="type-caption text-ink-600">
          落到行业上 <b className="num text-ink-900">{pct(mappedWeight(exposure))}</b>
        </span>
      </div>

      {slices.length === 0 ? (
        <p className="type-caption text-ink-600">没有落到申万行业的持仓。</p>
      ) : (
        <ul className="space-y-3">
          {slices.map((item) => (
            <li key={item.industry} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-4">
                <span className={item.isOther ? "type-body text-ink-600" : "type-body text-ink-900"}>
                  {item.industry}
                </span>
                <span className="num type-table text-ink-700">{pct(item.weight)}</span>
              </div>
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-ink-100"
                // 进度条是纯装饰，权重已由右侧数字给出；给读屏用户留一条可跳过的通道
                aria-hidden="true"
              >
                <div
                  className={`h-full rounded-full ${item.isOther ? "bg-ink-300" : "bg-accent-600"}`}
                  style={{ width: `${Math.max(1, (item.weight / max) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {parts.length > 0 && (
        <p data-testid="home-industries-note" className="type-caption leading-relaxed text-ink-600">
          {parts.map((part, index) => (
            <span key={index}>
              {part}
              {index < parts.length - 1 ? "；" : "。"}
            </span>
          ))}
        </p>
      )}
    </section>
  );
}
