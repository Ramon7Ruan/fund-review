/**
 * 组合动量摘要（v0.8）。
 *
 * 一行紧凑卡：交易日、涨跌天数、上涨占比、最佳最差日。
 * 它回答的是「这个月波动如何」，与「赚了多少」是两个问题，所以独立成卡不并入概览。
 */

import type { PortfolioMomentum } from "../../core/api";
import { pct } from "../portfolio-analysis/format";

export function MomentumCard({ momentum }: { momentum: PortfolioMomentum | null }) {
  if (!momentum) {
    return (
      <section className="card" aria-labelledby="portfolio-momentum">
        <h2 id="portfolio-momentum" className="type-h2 text-ink-900">
          波动节奏
        </h2>
        <p className="mt-2 type-caption text-ink-600">
          组合曲线不足两个交易日，算不出日涨跌。
        </p>
      </section>
    );
  }

  const stats = [
    { label: "交易日", value: String(momentum.trading_days), tone: "" },
    { label: "上涨", value: `${momentum.up_days} 天`, tone: "text-red-600" },
    { label: "下跌", value: `${momentum.down_days} 天`, tone: "text-emerald-600" },
    { label: "持平", value: `${momentum.flat_days} 天`, tone: "text-ink-700" },
    { label: "上涨占比", value: pct(momentum.up_ratio, 1), tone: "text-ink-900" },
  ];

  return (
    <section className="card space-y-3" aria-labelledby="portfolio-momentum">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="portfolio-momentum" className="type-h2 text-ink-900">
          波动节奏
        </h2>
        <p className="type-caption text-ink-600">按组合曲线的日收益统计</p>
      </div>

      <dl className="grid grid-cols-3 gap-x-4 gap-y-3 sm:grid-cols-5">
        {stats.map((item) => (
          <div key={item.label}>
            <dt className="label">{item.label}</dt>
            <dd className={`num type-h3 ${item.tone || "text-ink-900"}`}>{item.value}</dd>
          </div>
        ))}
      </dl>

      <dl className="flex flex-wrap gap-x-6 gap-y-1 border-t border-ink-100 pt-3 type-caption text-ink-600">
        <div className="flex items-baseline gap-2">
          <dt>最佳</dt>
          <dd className="num text-ink-700">
            {momentum.best_day.date}{" "}
            <span className="text-red-600">{pct(momentum.best_day.return, 2, true)}</span>
          </dd>
        </div>
        <div className="flex items-baseline gap-2">
          <dt>最差</dt>
          <dd className="num text-ink-700">
            {momentum.worst_day.date}{" "}
            <span className="text-emerald-600">{pct(momentum.worst_day.return, 2, true)}</span>
          </dd>
        </div>
      </dl>
    </section>
  );
}
