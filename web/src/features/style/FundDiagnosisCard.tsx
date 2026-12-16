/**
 * 单只基金的解读卡（v0.10 M4）。
 *
 * 信息顺序按 PRD §4.2 / §5.8：
 *   头部（名称/代码/权重/风格/偏离标签）
 *   → 为什么与你的风格不匹配（或相符事实）
 *   → 关键指标
 *   → 重仓在哪里（前十大个股 + 行业分布）
 *   → 行业本身在波动吗（仅偏离基金）
 *   → 对组合意味着什么（静态折算，仅偏离基金）
 *   → 口径与限制
 *
 * 组件只负责排版：状态判断、文案与阈值都在 `diagnose.ts` 里，缺失态不二次编造。
 */

import { useState } from "react";

import { UNMAPPED_INDUSTRY } from "../../core/api";

import type { FundDiagnosis, IndustryComparison } from "./diagnose";
import { tierAlias } from "./match";

interface FundDiagnosisCardProps {
  diagnosis: FundDiagnosis;
  expanded: boolean;
  onToggle: () => void;
}

const pct = (ratio: number): string => `${(ratio * 100).toFixed(2)}%`;

const CONCENTRATION_WORDS: Record<"low" | "mid" | "high", string> = {
  low: "低",
  mid: "中",
  high: "高",
};

const STATUS_LABEL: Record<IndustryComparison["status"], string> = {
  similar: "与行业波动接近",
  lower: "低于基金波动",
  much_lower: "明显低于基金波动",
  unavailable: "不可比",
};

function fundLabel(diagnosis: FundDiagnosis): string {
  return diagnosis.name ? `${diagnosis.name}（${diagnosis.fund_code}）` : diagnosis.fund_code;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-ink-100/60 px-3 py-2">
      <dt className="label">{label}</dt>
      <dd className="mt-1 text-sm tabular-nums text-ink-900">{value}</dd>
    </div>
  );
}

function IndustryTable({ comparisons }: { comparisons: IndustryComparison[] }) {
  if (comparisons.length === 0) {
    return <p className="text-xs leading-relaxed text-ink-500">前十大中没有可对照的已映射行业。</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] border-collapse text-left text-xs">
        <caption className="sr-only">行业行情对照表</caption>
        <thead>
          <tr className="border-b border-ink-200 text-ink-500">
            <th scope="col" className="py-1 pr-3 font-medium">行业</th>
            <th scope="col" className="py-1 pr-3 font-medium">占基金净值</th>
            <th scope="col" className="py-1 pr-3 font-medium">行业年化波动</th>
            <th scope="col" className="py-1 pr-3 font-medium">行业最大回撤</th>
            <th scope="col" className="py-1 pr-3 font-medium">近 1 年涨跌</th>
            <th scope="col" className="py-1 font-medium">近 3 个月涨跌</th>
          </tr>
        </thead>
        <tbody>
          {comparisons.map((item) => (
            <tr key={item.industry} className="border-b border-ink-100 align-top">
              <th scope="row" className="py-1.5 pr-3 font-medium text-ink-900">
                {item.industry}
                <span className="ml-1 type-caption text-ink-500">
                  {STATUS_LABEL[item.status]}
                </span>
              </th>
              <td className="py-1.5 pr-3 tabular-nums text-ink-700">{pct(item.weightInFund)}</td>
              <td className="py-1.5 pr-3 tabular-nums text-ink-700">
                {item.volatility === null ? "数据不足" : pct(item.volatility)}
              </td>
              <td className="py-1.5 pr-3 tabular-nums text-ink-700">
                {item.maxDrawdown === null ? "数据不足" : pct(item.maxDrawdown)}
              </td>
              <td className="py-1.5 pr-3 tabular-nums text-ink-700">
                {item.return1y === null ? "—" : pct(item.return1y)}
              </td>
              <td className="py-1.5 tabular-nums text-ink-700">
                {item.return3m === null ? "—" : pct(item.return3m)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FundDiagnosisCard({ diagnosis, expanded, onToggle }: FundDiagnosisCardProps) {
  const [showAllHoldings, setShowAllHoldings] = useState(false);
  const {
    fund_code,
    weight,
    risk_level,
    equity_exposure,
    volatility,
    maxDrawdown,
    holdingConcentration,
    holdingConcentrationBand,
    holdingsStatus,
    holdings,
    deviations,
    isDeviating,
  } = diagnosis;
  const code = fund_code;
  const panelId = `style-fund-panel-${code}`;
  const holdingsRows = holdings?.top_holdings ?? [];
  const visibleHoldings = showAllHoldings ? holdingsRows.slice(0, 10) : holdingsRows.slice(0, 5);
  const mappedIndustries = (holdings?.industries ?? []).filter(
    (item) => item.industry !== UNMAPPED_INDUSTRY,
  );
  const unmapped = (holdings?.industries ?? []).find((item) => item.industry === UNMAPPED_INDUSTRY);
  const statusLabel = isDeviating
    ? null
    : risk_level === null && equity_exposure === null
      ? "无法判断"
      : "相符";
  const concentrationText =
    holdingConcentrationBand === null
      ? "不可测"
      : `${CONCENTRATION_WORDS[holdingConcentrationBand]}${
          holdingConcentration
            ? `（前十大 ${pct(holdingConcentration.top10_weight)}）`
            : ""
        }`;

  return (
    <article
      id={`style-fund-${code}`}
      data-testid={`style-fund-card-${code}`}
      className="scroll-mt-4 rounded-lg border border-ink-100 bg-white"
    >
      <button
        type="button"
        data-testid={`style-fund-toggle-${code}`}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2.5 text-left hover:bg-ink-100/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-700"
      >
        <span aria-hidden className="text-ink-500">
          {expanded ? "▾" : "▸"}
        </span>
        <span className="font-medium text-ink-900">{fundLabel(diagnosis)}</span>
        <span className="text-xs tabular-nums text-ink-600">占组合 {pct(weight)}</span>
        <span className="text-xs text-ink-600">
          风格 {risk_level === null ? "无法判断" : tierAlias(risk_level)}
        </span>
        <span className="flex flex-wrap gap-1">
          {deviations.map((item) => (
            <span
              key={item.kind}
              data-testid={`fund-tag-${code}-${item.kind}`}
              className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 type-caption font-medium text-amber-800"
            >
              {item.label}
            </span>
          ))}
          {statusLabel && (
            <span
              data-testid={`fund-tag-${code}`}
              className="rounded-full border border-ink-200 bg-white px-2 py-0.5 type-caption text-ink-700"
            >
              {statusLabel}
            </span>
          )}
        </span>
        <span className="ml-auto type-caption text-ink-500">{expanded ? "收起" : "展开"}</span>
      </button>

      {expanded && (
        <div id={panelId} data-testid={`style-fund-panel-${code}`} className="space-y-3 px-3 pb-3">
          <section className="space-y-1">
            <h4 className="type-h3 text-ink-900">
              {isDeviating ? "为什么与你的风格不匹配" : "这只基金与你的风格"}
            </h4>
            {isDeviating ? (
              <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-ink-700">
                {diagnosis.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs leading-relaxed text-ink-700">{diagnosis.summary}</p>
            )}
          </section>

          <section className="space-y-1.5">
            <h4 className="type-h3 text-ink-900">关键指标</h4>
            <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <Metric
                label="年化波动"
                value={volatility === null ? "不可用" : pct(volatility)}
              />
              <Metric
                label="最大回撤"
                value={maxDrawdown === null ? "不可用" : pct(maxDrawdown)}
              />
              <Metric
                label="权益敞口"
                value={
                  equity_exposure === null
                    ? "未知"
                    : `${pct(equity_exposure)}（按基金类型估算）`
                }
              />
              <Metric label="持仓集中度" value={concentrationText} />
            </dl>
          </section>

          <section className="space-y-1.5" data-testid={`fund-holdings-${code}`}>
            <h4 className="type-h3 text-ink-900">重仓在哪里</h4>

            {holdingsStatus === "not_loaded" && (
              <p className="text-xs leading-relaxed text-ink-500">
                持仓明细未加载（旧版响应或未请求详细数据）。
              </p>
            )}
            {holdingsStatus === "no_disclosure" && (
              <p className="text-xs leading-relaxed text-ink-600">
                这只基金没有股票持仓披露（债券 / 货币类常见），不做行业穿透。
              </p>
            )}
            {holdingsStatus === "unavailable" && (
              <p className="text-xs leading-relaxed text-ink-600">
                这只基金的持仓披露暂不可用，无法展示重仓；其余指标照常。
              </p>
            )}

            {holdingsStatus === "available" && holdings && (
              <>
                <p className="type-caption leading-relaxed text-ink-500">
                  {holdings.quarter ? `${holdings.quarter} · ` : ""}
                  前十大披露，合计 {pct(holdings.total_weight)}，不等于全部持仓。
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[30rem] border-collapse text-left text-xs">
                    <caption className="sr-only">前十大披露持仓</caption>
                    <thead>
                      <tr className="border-b border-ink-200 text-ink-500">
                        <th scope="col" className="py-1 pr-3 font-medium">股票</th>
                        <th scope="col" className="py-1 pr-3 font-medium">行业</th>
                        <th scope="col" className="py-1 pr-3 font-medium">占基金净值</th>
                        <th scope="col" className="py-1 font-medium">占组合（折算）</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleHoldings.map((item) => (
                        <tr key={item.code} className="border-b border-ink-100">
                          <td className="py-1.5 pr-3 text-ink-900">
                            <span className="font-medium">{item.name || item.code}</span>
                            <span className="ml-1 font-mono text-ink-500">{item.code}</span>
                          </td>
                          <td className="py-1.5 pr-3 text-ink-700">
                            {item.industry === UNMAPPED_INDUSTRY ? "未映射" : item.industry}
                          </td>
                          <td className="py-1.5 pr-3 tabular-nums text-ink-700">
                            {pct(item.weight_in_fund)}
                          </td>
                          <td className="py-1.5 tabular-nums text-ink-700">
                            {pct(item.weight_in_portfolio)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {holdingsRows.length > 5 && (
                  <button
                    type="button"
                    data-testid={`fund-holdings-more-${code}`}
                    onClick={() => setShowAllHoldings((value) => !value)}
                    className="type-caption text-ink-700 underline underline-offset-2 hover:text-ink-900"
                  >
                    {showAllHoldings ? "收起至前 5 只" : "查看全部 10 只"}
                  </button>
                )}
                <p className="text-xs leading-relaxed text-ink-700">
                  行业分布：
                  {mappedIndustries.length > 0
                    ? mappedIndustries
                        .slice(0, 3)
                        .map((item) => `${item.industry} ${pct(item.weight_in_fund)}`)
                        .join(" · ")
                    : "没有已映射行业"}
                  {unmapped ? `；未映射 ${pct(unmapped.weight_in_fund)}` : ""}
                </p>
              </>
            )}
          </section>

          {isDeviating && (
            <section className="space-y-1.5" data-testid={`fund-industry-${code}`}>
              <h4 className="type-h3 text-ink-900">行业本身在波动吗（近一年，与风险档同窗口）</h4>
              <IndustryTable comparisons={diagnosis.industryComparisons} />
              {diagnosis.industryComparisons.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-ink-700">
                  {diagnosis.industryComparisons.map((item) => (
                    <li key={item.industry}>{`${item.industry}：${item.sentence}`}</li>
                  ))}
                </ul>
              )}
              <p className="type-caption leading-relaxed text-ink-500">
                行业对照只围绕偏离基金的前三大已映射行业；近一年窗口与基金风险档同窗口；
                行业指数不是基金业绩基准。
              </p>
            </section>
          )}
          {!isDeviating && (
            <p className="text-xs leading-relaxed text-ink-500">
              行业行情对照只对偏离基金展开。
            </p>
          )}

          {isDeviating && (
            <section className="space-y-1">
              <h4 className="type-h3 text-ink-900">对组合意味着什么</h4>
              <p className="text-xs leading-relaxed text-ink-700">
                它占组合 {pct(weight)}。按当前权重静态折算，基金净值每变动 10%，组合收益约同向变动{" "}
                {diagnosis.staticImpact10Pts.toFixed(2)} 个百分点
                （未计其他持仓同向变动、相关性与后续调仓，不是预测）。
              </p>
              {diagnosis.riskContribution !== null && (
                <p className="text-xs leading-relaxed text-ink-700">
                  对组合加权风险档的贡献约{" "}
                  {diagnosis.riskContribution > 0 ? "+" : ""}
                  {diagnosis.riskContribution.toFixed(2)} 档（按已知档位权重归一化）。
                </p>
              )}
            </section>
          )}

          <p className="type-caption leading-relaxed text-ink-500">
            口径与限制：持仓为最近一期披露的前十大，不等于全部持仓；行业按申万一级；
            权益敞口按基金类型估算；未计持仓相关性；本卡不构成投资建议。
          </p>
        </div>
      )}
    </article>
  );
}
