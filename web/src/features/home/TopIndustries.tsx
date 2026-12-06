/**
 * 首页行业比重：只显示占比最大的前 5 个行业，其余合并为「其他」。
 *
 * 截断的理由是首页只给结论；但**合并项必须显示占比**——
 * 只画五条杠会让用户以为组合只有这五个行业，看不出集中度。
 *
 * 完整行业列表与 coverage / uncovered / unmapped 的口径说明在 /portfolio。
 */

import type { IndustryWeight, PortfolioExposure } from "../../core/api";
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

export function TopIndustries({ exposure }: { exposure: PortfolioExposure | null }) {
  if (!exposure) {
    return (
      <section className="card" aria-labelledby="home-industries">
        <h2 id="home-industries" className="type-h2 text-ink-900">行业比重</h2>
        <p className="mt-2 type-caption text-ink-600">这次没有取到行业暴露数据。</p>
      </section>
    );
  }

  const slices = topIndustries(exposure.industries);
  const shown = slices.reduce((total, item) => total + item.weight, 0);
  // 条形按最大值归一，视觉上更容易比较；数字仍是真实权重
  const max = Math.max(...slices.map((item) => item.weight), 0.0001);

  return (
    <section className="card space-y-3" aria-labelledby="home-industries">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="home-industries" className="type-h2 text-ink-900">行业比重</h2>
        <span className="type-caption text-ink-600">
          落到行业上 <b className="num text-ink-900">{pct(exposure.coverage)}</b>
        </span>
      </div>

      {slices.length === 0 ? (
        <p className="type-caption text-ink-600">没有可归到行业的持仓。</p>
      ) : (
        <ul className="space-y-2.5">
          {slices.map((item) => (
            <li key={item.industry} className="space-y-1">
              <div className="flex items-baseline justify-between gap-4 text-sm">
                <span className={item.isOther ? "text-ink-600" : "text-ink-900"}>
                  {item.industry}
                </span>
                <span className="num text-ink-700">{pct(item.weight)}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-ink-100">
                <div
                  className={`h-full rounded-full ${item.isOther ? "bg-ink-300" : "bg-ink-700"}`}
                  style={{ width: `${Math.max(1, (item.weight / max) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="type-caption leading-relaxed text-ink-600">
        前 {Math.min(TOP_N, exposure.industries.length)} 个行业合计{" "}
        <b className="num">{pct(shown - (slices.at(-1)?.isOther ? slices.at(-1)!.weight : 0))}</b>
        ；另有 <b className="num">{pct(exposure.uncovered)}</b> 未覆盖（前十大之外、债券与现金）。
      </p>
    </section>
  );
}
