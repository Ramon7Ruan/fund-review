/**
 * 首页摘要区：一个主数字 + 四块次级指标。
 *
 * 排版规则（v0.9）：
 *   主数字（区间涨跌）独占 52px 的 display 档，其余全部降到 11px 标签 + 20px 数字。
 *   首页是 30 秒速览，只允许一个主角——三个数字同档位的结果就是没有主角。
 *
 * 四块次级指标的选择标准是「能改变结论」：回撤决定拿不拿得住，
 * 现金解释收益为什么没跟上，行业覆盖与行业数决定后面的行业图该看多重。
 * 不可用权重不占砖位——它出现时一定是异常状态，用整行告警更合适。
 *
 * 配色沿用 `format.ts` 的红涨绿跌，不在这里另立一套。
 */

import type { PortfolioResponse } from "../../core/api";
import { pct, toneOf, TONE_CLASS } from "../portfolio-analysis/format";
import { industryCount, mappedWeight } from "./TopIndustries";

/** 次级指标砖：标签在上、数值在下，数值等宽对齐。 */
function Tile({
  label,
  value,
  testId,
  muted = false,
}: {
  label: string;
  value: string;
  testId?: string;
  muted?: boolean;
}) {
  return (
    <div className="tile">
      <dt className="label">{label}</dt>
      <dd
        data-testid={testId}
        className={`type-h1 num mt-1 ${muted ? "text-ink-500" : "text-ink-700"}`}
      >
        {value}
      </dd>
    </div>
  );
}

export function HeadlineMetrics({ data }: { data: PortfolioResponse }) {
  const unavailable = data.unavailable_weight > 0;
  const curve = data.curve;
  const exposure = data.exposure;
  const fundCount = Object.keys(data.weights).length;

  // 全部基金都没取到净值时，total_return 是 0，但那是「空组合」不是「不涨不跌」。
  // 显示成 0.00% 会被读成真实结论（REITs 曾这样显示），所以显式给占位。
  const noData = data.unavailable_weight >= 1 - 1e-9;

  // 区间说明优先用曲线自带的起止。不写「本月」这种模糊说法——
  // 净值区间常常不等于自然月（首末交易日、停牌、净值延迟都会让它偏移）。
  const period = curve ? `${curve.start} 至 ${curve.end}` : "";
  const points = curve && curve.points.length > 0 ? curve.points.length : 0;

  return (
    <section className="card" aria-labelledby="home-headline">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="home-headline" className="type-h2 text-ink-900">
          {data.month} 组合回顾
        </h2>
        <p className="type-caption text-ink-600">{fundCount} 只基金</p>
      </div>

      <div className="mt-5 grid grid-cols-1 items-end gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div>
          <p className="label">区间涨跌</p>
          <p
            data-testid="home-total-return"
            className={`type-display mt-0.5 ${
              noData ? "text-ink-500" : TONE_CLASS[toneOf(data.total_return)]
            }`}
          >
            {noData ? "—" : pct(data.total_return, 2, true)}
          </p>
          <p className="mt-2 type-caption text-ink-600">
            {noData ? "未取到净值，收益与区间暂不可用" : period || "暂无区间"}
            {!noData && points > 0 ? ` · ${points} 个净值点` : ""}
          </p>
        </div>

        <dl className="grid grid-cols-2 gap-3">
          <Tile
            label="最大回撤"
            testId="home-max-drawdown"
            value={curve ? pct(curve.max_drawdown) : "—"}
          />
          <Tile label="现金权重" testId="home-cash-weight" value={pct(data.cash_weight)} />
          <Tile
            label="落到行业"
            value={exposure ? pct(mappedWeight(exposure)) : "—"}
            muted={!exposure}
          />
          <Tile
            label="持仓行业"
            value={exposure ? `${industryCount(exposure)} 个` : "—"}
            muted={!exposure}
          />
        </dl>
      </div>

      {unavailable && (
        <p
          role="status"
          className="mt-4 rounded-lg bg-amber-50 p-3 type-caption leading-relaxed text-amber-800"
        >
          有 <b className="num">{pct(data.unavailable_weight)}</b> 的权重未计入：
          对应基金的净值没取到，这部分收益缺失，未摊到其他基金。
          上面的涨跌只反映已计入的部分。
        </p>
      )}
    </section>
  );
}
