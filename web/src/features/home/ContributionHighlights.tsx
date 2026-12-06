/**
 * 首页「谁贡献、谁拖累」：只取贡献最大与拖累最大的各一只。
 *
 * 完整贡献表在 /portfolio；首页要的是「亏在哪」这个答案，
 * 所以只给极值，不铺开全部基金。
 *
 * 不可用基金（available=false）不参与排序——它的 contribution 是 null，
 * 排进去等于用 0 假装有数据。它由 HeadlineMetrics 的未计入提示统一交代。
 */

import type { PortfolioContribution } from "../../core/api";
import { pct, toneOf, TONE_CLASS } from "../portfolio-analysis/format";

function pick(contributions: PortfolioContribution[]) {
  const usable = contributions.filter(
    (item) => item.available && typeof item.contribution === "number",
  );
  const best = usable.reduce<PortfolioContribution | undefined>(
    (top, item) => (!top || (item.contribution ?? 0) > (top.contribution ?? 0) ? item : top),
    undefined,
  );
  const worst = usable.reduce<PortfolioContribution | undefined>(
    (bottom, item) =>
      !bottom || (item.contribution ?? 0) < (bottom.contribution ?? 0) ? item : bottom,
    undefined,
  );
  return { best, worst };
}

/**
 * 标签要跟着数值的符号走。
 *
 * 全为正时，贡献最少的那只并不是「拖累」——写「拖累最大 +0.86%」会让用户
 * 以为是自己看错了。反过来全为负时，最不亏的那只也不叫「贡献最大」。
 */
function bestLabel(contribution: number | null): string {
  return (contribution ?? 0) >= 0 ? "贡献最大" : "跌幅最小";
}

function worstLabel(contribution: number | null): string {
  return (contribution ?? 0) <= 0 ? "拖累最大" : "贡献最小";
}

function Row({
  label,
  item,
  testId,
  name,
}: {
  label: string;
  item: PortfolioContribution;
  testId: string;
  /** 基金名称，来自 meta；拿不到时只显示代码 */
  name?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <div className="min-w-0">
        <dt className="label">{label}</dt>
        <dd className="mt-0.5">
          <p className="truncate text-sm text-ink-900">
            {name ?? item.fund_code}
            {name && <span className="ml-2 font-mono type-caption text-ink-600">{item.fund_code}</span>}
          </p>
          <p className="type-caption text-ink-600">
            权重 <span className="num">{pct(item.weight)}</span> · 自身涨跌{" "}
            <span className={`num ${TONE_CLASS[toneOf(item.period_return)]}`}>
              {pct(item.period_return, 2, true)}
            </span>
          </p>
        </dd>
      </div>
      <span
        data-testid={testId}
        className={`type-h2 num ${TONE_CLASS[toneOf(item.contribution)]}`}
      >
        {pct(item.contribution, 2, true)}
      </span>
    </div>
  );
}

export function ContributionHighlights({
  contributions,
  names,
}: {
  contributions: PortfolioContribution[];
  /** `{代码: 名称}`，来自响应的 meta；缺了就只显示代码 */
  names?: Record<string, string>;
}) {
  const { best, worst } = pick(contributions);
  // 只有一只基金时它同时是「最大贡献」和「最大拖累」，重复展示没有信息量
  const sameFund = best && worst && best.fund_code === worst.fund_code;

  if (!best) {
    return (
      <section className="card" aria-labelledby="home-contribution">
        <h2 id="home-contribution" className="type-h2 text-ink-900">贡献与拖累</h2>
        <p className="mt-2 type-caption text-ink-600">没有可用的基金收益，无法比较贡献。</p>
      </section>
    );
  }

  return (
    <section className="card space-y-3" aria-labelledby="home-contribution">
      <h2 id="home-contribution" className="type-h2 text-ink-900">贡献与拖累</h2>
      <dl className="space-y-3">
        <Row
          label={bestLabel(best.contribution)}
          item={best}
          testId="home-best-contribution"
          name={names?.[best.fund_code]}
        />
        {!sameFund && worst && (
          <Row
            label={worstLabel(worst.contribution)}
            item={worst}
            testId="home-worst-contribution"
            name={names?.[worst.fund_code]}
          />
        )}
      </dl>
    </section>
  );
}
