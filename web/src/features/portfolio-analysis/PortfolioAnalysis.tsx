/**
 * 组合分析结果区（#38）。
 *
 * 信息顺序参考 portfolio-ui-preview 的原型：概览 → 净值与回撤 → 分项贡献 → 行业暴露，
 * 但视觉与交互全部走主应用的设计系统（浅色、卡片、ink 色阶），不复用原型的深色光效。
 *
 * 桌面双栏：左列概览与来源，右列图表与明细；窄屏单列，表格容器可横向滚动。
 * 状态约定：空组合、全部不可用、部分失败各走各的展示，不把「失败」画成「收益为 0」。
 */

import type { ReactNode } from "react";

import { TermNote } from "../../components/TermNote";
import type { PortfolioResponse } from "../../core/api";
import type { ReviewTerm } from "../../core/reviewTerms";

import { ContributionTable } from "./ContributionTable";
import { AttributionPanel } from "./AttributionPanel";
import { CurvePanel } from "./CurvePanel";
import { HoldingsDetail } from "./HoldingsDetail";
import { MomentumCard } from "./MomentumCard";
import { ExposurePanel } from "./ExposurePanel";
import { StyleMatchCard } from "../style/StyleMatchCard";
import { num, pct, toneOf, TONE_CLASS } from "./format";
import { PortfolioExport } from "./PortfolioExport";

function Kpi({
  label,
  term,
  value,
  tone = "base",
  hint,
}: {
  label: string;
  term?: ReviewTerm;
  value: string;
  tone?: "up" | "down" | "base";
  hint?: string;
}) {
  return (
    <div>
      <dt className="text-xs text-ink-500">
        {term ? <TermNote term={term}>{label}</TermNote> : label}
      </dt>
      <dd className={`text-xl font-semibold tabular-nums ${TONE_CLASS[tone]}`}>{value}</dd>
      {hint && <p className="mt-0.5 text-xs text-ink-500">{hint}</p>}
    </div>
  );
}

function Card({
  title,
  description,
  children,
  labelledBy,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  labelledBy?: string;
}) {
  return (
    <section className="card space-y-3" aria-labelledby={labelledBy}>
      <div>
        <h2 id={labelledBy} className="type-h2 text-ink-900">
          {title}
        </h2>
        {description && <p className="mt-1 text-xs leading-relaxed text-ink-500">{description}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * 「组合口径 + 逐只权重」标签条（#35 要求前端标注组合口径与各基金权重）。
 *
 * 放在曲线卡片里而不是只留在上方的确认卡：结果区可能被单独截图或打印，
 * 权重离开配置区就跟曲线对不上了。不可用基金用琥珀色标出，避免被当成正常权重。
 */
function WeightStrip({ data }: { data: PortfolioResponse }) {
  const unavailable = new Set(
    data.contributions.filter((item) => !item.available).map((item) => item.fund_code),
  );
  return (
    <ul
      aria-label="组合口径与各基金权重"
      className="flex flex-wrap items-center gap-1.5 text-xs"
    >
      <li className="rounded-sm bg-ink-900 px-1.5 py-0.5 font-medium text-white">组合口径</li>
      {Object.entries(data.weights).map(([code, weight]) => {
        const marked = unavailable.has(code);
        return (
          <li
            key={code}
            className={`rounded-sm border px-1.5 py-0.5 font-mono tabular-nums ${
              marked
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-ink-100 bg-white text-ink-700"
            }`}
            title={marked ? `${code} 净值不可用，曲线中按不变处理` : undefined}
          >
            {code} <span className="font-sans">{pct(weight)}</span>
            {marked && <span className="ml-1 font-sans">不可用</span>}
          </li>
        );
      })}
      {data.cash_weight > 0 && (
        <li className="rounded-sm border border-ink-100 bg-white px-1.5 py-0.5 text-ink-500">
          现金 <span className="tabular-nums">{pct(data.cash_weight)}</span>
        </li>
      )}
    </ul>
  );
}

/** 逐只基金的净值来源，折叠在侧栏里，需要时再展开。 */
function SourceList({ data }: { data: PortfolioResponse }) {  const rows = Object.entries(data.weights).map(([code]) => {
    const meta = (data.meta[code] ?? {}) as Record<string, unknown>;
    const parts = [
      meta.source ? `净值 ${String(meta.source)}` : "净值来源未提供",
      meta.dividend_source ? `分红 ${String(meta.dividend_source)}` : "",
      meta.stale ? `过期缓存，截至 ${String(meta.as_of ?? "未知")}` : "",
      meta.fallback && !meta.stale ? `降级数据，截至 ${String(meta.as_of ?? "未知")}` : "",
      meta.cached ? "命中缓存" : "",
    ].filter(Boolean);
    return { code, text: parts.join("；") };
  });

  return (
    <details className="text-xs text-ink-700">
      <summary className="cursor-pointer select-none rounded-sm py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-700">
        数据来源与口径（{rows.length} 只基金）
      </summary>
      <dl className="mt-2 space-y-1.5">
        {rows.map((row) => (
          <div key={row.code} className="flex flex-wrap gap-x-2">
            <dt className="font-mono text-ink-900">{row.code}</dt>
            <dd className="text-ink-500">{row.text}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 leading-relaxed text-ink-500">
        组合收益、曲线与行业暴露都来自同一次请求；行业暴露为披露持仓口径，不是实时持仓。
      </p>
    </details>
  );
}

export function PortfolioAnalysis({ data }: { data: PortfolioResponse }) {
  const empty = data.status === "empty";
  const curve = data.curve;
  const coverageGap = data.exposure
    ? data.exposure.coverage + data.exposure.uncovered - (1 - data.exposure.cash_weight)
    : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="type-h2 text-ink-900">{data.month} 组合月度回顾</h2>
          <p className="mt-1 text-sm text-ink-500">
            {Object.keys(data.weights).length} 只基金 ·{" "}
            {curve
              ? curve.start && curve.end
                ? `区间 ${curve.start} 至 ${curve.end}`
                : "区间不可用（无共同首末交易日）"
              : "未加载组合曲线"}
          </p>
        </div>
        <PortfolioExport data={data} />
      </div>

      {empty && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          组合内所有基金都没有可用净值，收益按空组合处理。
          这不等于「本月收益为 0」，请检查基金代码或稍后重试。
        </p>
      )}

      {/* 风格适配前置到页面最上方：先回答「持仓风格 vs 你的风格合不合适」，
          再看收益、回撤与拆解（用户要求把结果放在显眼位置；覆盖 PRD §7.2 原顺序）。
          无档案时组件自身降级为引导卡，不影响本页其余分析。 */}
      <StyleMatchCard
        weights={data.weights}
        profiles={data.fund_profiles}
        meta={data.meta}
        fundDetails={data.fund_details}
        industryContext={data.industry_context}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <section className="card space-y-4" aria-labelledby="portfolio-summary">
            <h2 id="portfolio-summary" className="type-h2 text-ink-900">
              组合概览
            </h2>
            <dl className="space-y-3">
              <Kpi
                label="组合区间收益"
                term="portfolioReturn"
                value={pct(data.total_return, 2, true)}
                tone={toneOf(data.total_return)}
                hint={empty ? "全部基金不可用，不代表收益为 0" : undefined}
              />
              <div className="grid grid-cols-2 gap-3">
                <Kpi
                  label="最大回撤"
                  term="portfolioDrawdown"
                  value={curve ? pct(curve.max_drawdown) : "—"}
                  tone={curve ? toneOf(curve.max_drawdown) : "base"}
                />
                <Kpi label="基金权重和" value={pct(1 - data.cash_weight)} />
                <Kpi label="现金权重" term="portfolioWeight" value={pct(data.cash_weight)} />
                <Kpi
                  label="不可用权重"
                  term="unavailableWeight"
                  value={pct(data.unavailable_weight)}
                  tone={data.unavailable_weight > 0 ? "down" : "base"}
                />
              </div>
              {curve && curve.points.length > 0 && (
                <Kpi
                  label="曲线末值指数"
                  term="portfolioCurve"
                  value={num(curve.points.at(-1)?.index)}
                  hint={`末值 − 1 = ${pct(curve.total_return, 2, true)}，与区间收益一致`}
                />
              )}
            </dl>
            <SourceList data={data} />
          </section>
        </div>

        <div className="min-w-0 space-y-4">
          {/* 动量摘要放在净值曲线之前：先看「波动如何」，再看「净值怎么走」 */}
          <MomentumCard momentum={data.momentum} />

          <Card
            title="净值与回撤"
            labelledBy="portfolio-curve-heading"
            description="上格为组合复权指数（首日 = 1），下格为相对区间高点的回撤。用复权序列，分红月不会出现假跌。"
          >
            <WeightStrip data={data} />
            {curve ? (
              <>
                <CurvePanel curve={curve} />
                <ul className="space-y-1 text-xs leading-relaxed text-ink-500">
                  {curve.points.length > 0 ? (
                    <li>
                      <TermNote term="portfolioCurve">组合曲线</TermNote>
                      {" "}末值 {num(curve.points.at(-1)?.index)}，减 1 后为{" "}
                      {pct(curve.total_return, 2, true)}，与组合区间收益{" "}
                      {pct(data.total_return, 2, true)} 同源。
                    </li>
                  ) : (
                    <li className="text-amber-700">
                      这段区间没有可共同对齐的交易日，画不出组合曲线。上方的组合区间收益是按各基金自身区间加权算的，
                      <strong>不能用曲线末值去核对它</strong>——两者口径不同，不是算错了。
                    </li>
                  )}
                  {curve.filled_days.length > 0 && (
                    <li>
                      <TermNote term="filledDay">前值填充</TermNote>
                      {` ${curve.filled_days.length} 个交易日：${curve.filled_days.slice(0, 5).join("、")}`}
                      {curve.filled_days.length > 5 ? " 等" : ""}。只用于时间轴对齐，不参与收益计算。
                    </li>
                  )}
                  {curve.unavailable_weight > 0 && (
                    <li className="text-amber-700">
                      不可用基金权重 {pct(curve.unavailable_weight)} 在曲线中按不变处理。
                    </li>
                  )}
                </ul>
              </>
            ) : (
              <p className="rounded-lg bg-ink-100 p-3 text-sm">
                本次没有组合曲线。可能是没请求曲线数据，或曲线与收益对不上被后端拒绝——
                后者会写进下方的取数说明。
              </p>
            )}
          </Card>

          <Card
            title="分项贡献"
            labelledBy="portfolio-contribution-heading"
            description="每只基金按权重贡献的收益百分点。分项之和应等于组合区间收益。"
          >
            <ContributionTable
              contributions={data.contributions}
              totalReturn={data.total_return}
            />
          </Card>

          {/* v0.8：穿透到个股的收益拆解与持仓明细。共用后端同一份穿透结果，
              拆解按贡献排、明细按权重排，不重复展示同一批数字。 */}
          <AttributionPanel data={data.attribution} />

          <HoldingsDetail data={data.holdings_detail} />

          <Card
            title="行业暴露"
            labelledBy="portfolio-exposure-heading"
            description="Σ(基金权重 × 该基金披露行业权重)，取最近一期披露持仓，逐只标注披露期。"
          >
            {data.exposure ? (
              <>
                <ExposurePanel exposure={data.exposure} profiles={data.fund_profiles} />
                {Math.abs(coverageGap) > 1e-6 && (
                  <p className="text-xs text-amber-700">
                    覆盖 + 未覆盖与 1 − 现金权重相差 {pct(coverageGap)}，属数据异常，已按原样展示。
                  </p>
                )}
              </>
            ) : (
              <p className="rounded-lg bg-ink-100 p-3 text-sm">
                本次没有行业暴露。可能是没请求该部分，或持仓与行业映射都没取到。
              </p>
            )}
          </Card>

          {(data.errors.length > 0 || data.notes.length > 0) && (
            <Card title="取数与口径说明" labelledBy="portfolio-notes-heading">
              {data.errors.length > 0 && (
                <div>
                  <h3 className="type-h3 text-amber-800">降级与失败</h3>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs leading-relaxed text-amber-800">
                    {data.errors.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {data.notes.length > 0 && (
                <div>
                  <h3 className="type-h3 text-ink-700">口径</h3>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-500">
                    {data.notes.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
