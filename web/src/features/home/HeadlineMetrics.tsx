/**
 * 首页头部指标：区间涨跌、最大回撤、现金权重。
 *
 * 首页只给结论，所以这三个数字用大字号并列，一眼能读完。
 * 配色沿用 `format.ts` 的红涨绿跌，不在这里另立一套。
 */

import type { PortfolioResponse } from "../../core/api";
import { pct, toneOf, TONE_CLASS } from "../portfolio-analysis/format";

export function HeadlineMetrics({ data }: { data: PortfolioResponse }) {
  const unavailable = data.unavailable_weight > 0;

  return (
    <section className="card space-y-3" aria-labelledby="home-headline">
      <h2 id="home-headline" className="type-h2 text-ink-900">
        {data.month} 组合回顾
      </h2>

      <dl className="flex flex-wrap items-end gap-x-10 gap-y-4">
        <div>
          <dt className="label">区间涨跌</dt>
          <dd
            data-testid="home-total-return"
            className={`type-display ${TONE_CLASS[toneOf(data.total_return)]}`}
          >
            {pct(data.total_return, 2, true)}
          </dd>
        </div>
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
      </dl>

      {unavailable && (
        <p role="status" className="rounded-lg bg-amber-50 p-3 type-caption leading-relaxed text-amber-800">
          有 <b className="num">{pct(data.unavailable_weight)}</b> 的权重未计入：
          对应基金的净值没取到，这部分收益缺失，未摊到其他基金。
          上面的涨跌只反映已计入的部分。
        </p>
      )}
    </section>
  );
}
