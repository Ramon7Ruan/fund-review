/**
 * 首页摘要区：区间涨跌、最大回撤、现金权重。
 *
 * 视觉主次：涨跌是唯一的大数字（display 级），回撤与现金降一级并用中性色，
 * 避免三个数字抢注意力。首页是 30 秒速览，只能有一个主角。
 *
 * 配色沿用 `format.ts` 的红涨绿跌，不在这里另立一套。
 */

import type { PortfolioResponse } from "../../core/api";
import { pct, toneOf, TONE_CLASS } from "../portfolio-analysis/format";

export function HeadlineMetrics({ data }: { data: PortfolioResponse }) {
  const unavailable = data.unavailable_weight > 0;

  return (
    <section className="card space-y-4" aria-labelledby="home-headline">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="home-headline" className="type-h2 text-ink-900">
          {data.month} 组合回顾
        </h2>
        <p className="type-caption text-ink-600">
          {Object.keys(data.weights).length} 只基金
        </p>
      </div>

      <dl className="grid grid-cols-1 gap-6 sm:grid-cols-[auto_1fr] sm:items-end sm:gap-x-10">
        <div>
          <dt className="label">区间涨跌</dt>
          <dd
            data-testid="home-total-return"
            className={`type-display ${TONE_CLASS[toneOf(data.total_return)]}`}
          >
            {pct(data.total_return, 2, true)}
          </dd>
        </div>

        <div className="flex flex-wrap gap-x-8 gap-y-4">
          <div>
            <dt className="label">最大回撤</dt>
            <dd data-testid="home-max-drawdown" className="type-h1 num text-ink-700">
              {data.curve ? pct(data.curve.max_drawdown) : "—"}
            </dd>
          </div>
          <div>
            <dt className="label">现金权重</dt>
            <dd data-testid="home-cash-weight" className="type-h1 num text-ink-700">
              {pct(data.cash_weight)}
            </dd>
          </div>
        </div>
      </dl>

      {unavailable && (
        <p
          role="status"
          className="rounded-lg bg-amber-50 p-3 type-caption leading-relaxed text-amber-800"
        >
          有 <b className="num">{pct(data.unavailable_weight)}</b> 的权重未计入：
          对应基金的净值没取到，这部分收益缺失，未摊到其他基金。
          上面的涨跌只反映已计入的部分。
        </p>
      )}
    </section>
  );
}
