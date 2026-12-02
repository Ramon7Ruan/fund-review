/**
 * 分项贡献：每只基金对组合收益的加权贡献。
 *
 * 数字全部来自后端 contributions（契约 4.6），前端只做展示与合计校验：
 * Σ available 贡献 + 现金 0 = total_return，差额应为 0。
 * 不可用基金保留成行并标注原因，不隐藏、不用 0 顶替。
 */

import { TermNote } from "../../components/TermNote";
import type { PortfolioContribution } from "../../core/api";

import { pct, toneOf, TONE_CLASS } from "./format";

export function ContributionTable({
  contributions,
  totalReturn,
}: {
  contributions: PortfolioContribution[];
  totalReturn: number;
}) {
  const invested = contributions.reduce(
    (total, item) => total + (item.available ? item.contribution ?? 0 : 0),
    0,
  );
  const gap = invested - totalReturn;
  const missing = contributions.filter((item) => !item.available);

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <caption className="pb-2 text-left text-xs text-ink-500">
            <TermNote term="portfolioReturn">组合区间收益</TermNote>
            {" "}按基金权重加权；现金收益记 0。
          </caption>
          <thead>
            <tr className="border-b border-ink-100 text-left text-xs text-ink-500">
              <th scope="col" className="py-2 pr-3 font-medium">基金代码</th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                <TermNote term="portfolioWeight">权重</TermNote>
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">区间收益</th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">收益贡献</th>
              <th scope="col" className="py-2 font-medium">状态</th>
            </tr>
          </thead>
          <tbody>
            {contributions.map((item) => (
              <tr key={item.fund_code} className="border-b border-ink-100/70">
                <td className="py-2 pr-3 font-mono">{item.fund_code}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{pct(item.weight)}</td>
                <td
                  className={`py-2 pr-3 text-right tabular-nums ${
                    item.available ? TONE_CLASS[toneOf(item.period_return)] : "text-ink-300"
                  }`}
                >
                  {item.available ? pct(item.period_return, 2, true) : "—"}
                </td>
                <td
                  className={`py-2 pr-3 text-right tabular-nums ${
                    item.available ? TONE_CLASS[toneOf(item.contribution)] : "text-ink-300"
                  }`}
                >
                  {item.available ? pct(item.contribution, 2, true) : "—"}
                </td>
                <td className={`py-2 text-xs ${item.available ? "text-ink-500" : "text-amber-700"}`}>
                  {item.available ? "可用" : "净值不可用，未计入"}
                </td>
              </tr>
            ))}
            <tr className="font-medium">
              <td className="py-2 pr-3" colSpan={3}>
                合计（可用项）
              </td>
              <td className={`py-2 pr-3 text-right tabular-nums ${TONE_CLASS[toneOf(invested)]}`}>
                {pct(invested, 2, true)}
              </td>
              <td className="py-2 text-xs text-ink-500">
                {Math.abs(gap) < 1e-8 ? "与组合收益一致" : `与组合收益差 ${pct(gap)}`}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {missing.length > 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs leading-relaxed text-amber-800">
          <TermNote term="unavailableWeight">不可用权重</TermNote>
          {" "}合计 {pct(missing.reduce((total, item) => total + item.weight, 0))}：
          {missing.map((item) => item.fund_code).join("、")} 的净值没取到，
          这部分收益缺失，未摊到其他基金，组合定义保持不变。
        </p>
      )}
    </div>
  );
}
