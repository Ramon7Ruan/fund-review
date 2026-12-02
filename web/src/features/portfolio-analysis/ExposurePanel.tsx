/**
 * 组合行业暴露：条形图 + 明细表 + 逐只披露期。
 *
 * 口径来自后端 exposure（契约 4.8）：Σ(基金权重 × 该基金披露行业权重)，
 * 「未映射」单列，coverage + uncovered = 1 − cash_weight。
 * 披露期可能各基金不同，所以逐只标注，不做「同期」合并。
 */

import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useRef } from "react";

import { TermNote } from "../../components/TermNote";
import type { PortfolioExposure } from "../../core/api";

import { pct } from "./format";

const INK = "#0f172a";

function barOption(exposure: PortfolioExposure): EChartsOption {
  // echarts 的类目轴从下往上排，先反转一次，让权重最大的行业显示在最上方
  const rows = [...exposure.industries].reverse();
  return {
    animation: false,
    grid: { left: 92, right: 64, top: 8, bottom: 8 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      backgroundColor: "rgba(255,255,255,0.96)",
      borderColor: "#e2e8f0",
      textStyle: { color: INK, fontSize: 11 },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [params];
        const first = list[0] as { dataIndex?: number } | undefined;
        const row = rows[first?.dataIndex ?? 0];
        if (!row) return "";
        return `<div style="font-weight:600;margin-bottom:3px">${row.industry}</div>
          <div>组合权重：<b>${pct(row.weight)}</b></div>`;
      },
    },
    xAxis: {
      type: "value",
      max: Math.max(...exposure.industries.map((item) => item.weight), 0.01) * 1.15,
      splitLine: { lineStyle: { color: "#f1f5f9" } },
      axisLabel: { color: "#64748b", fontSize: 10, formatter: (v: number) => pct(v, 1) },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    yAxis: {
      type: "category",
      data: rows.map((item) => item.industry),
      axisLine: { lineStyle: { color: "#e2e8f0" } },
      axisTick: { show: false },
      axisLabel: { color: "#334155", fontSize: 11 },
    },
    series: [
      {
        type: "bar",
        data: rows.map((item) => item.weight),
        barMaxWidth: 16,
        itemStyle: { color: "rgba(15,23,42,0.82)", borderRadius: [0, 3, 3, 0] },
        label: {
          show: true,
          position: "right",
          fontSize: 10,
          color: "#475569",
          formatter: (params: { value?: number }) => pct(params.value, 2),
        },
      },
    ],
  } as EChartsOption;
}

function ExposureChart({ exposure }: { exposure: PortfolioExposure }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartOption = useMemo(() => barOption(exposure), [exposure]);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chart.setOption(chartOption);
    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [chartOption]);

  const height = Math.max(120, exposure.industries.length * 26 + 20);
  return (
    <div
      ref={ref}
      role="img"
      data-testid="portfolio-exposure-chart"
      aria-label="组合行业权重条形图，明细见下方表格"
      style={{ height }}
      className="w-full"
    />
  );
}

export function ExposurePanel({ exposure }: { exposure: PortfolioExposure }) {
  const stockWeight = 1 - exposure.cash_weight;
  const mapped = Math.max(exposure.coverage - exposure.unmapped_weight, 0);

  return (
    <div className="space-y-4">
      <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
        <div>
          <dt className="text-xs text-ink-500">
            <TermNote term="exposureCoverage">已覆盖行业权重</TermNote>
          </dt>
          <dd className="text-lg font-semibold tabular-nums">{pct(exposure.coverage)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">
            <TermNote term="exposureUncovered">未覆盖部分</TermNote>
          </dt>
          <dd className="text-lg font-semibold tabular-nums">{pct(exposure.uncovered)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">显式现金</dt>
          <dd className="text-lg font-semibold tabular-nums">{pct(exposure.cash_weight)}</dd>
        </div>
      </dl>

      {/* 验收点：行业权重之和不超过组合股票权重，差额可解释。把三项差额直接摊开。 */}
      <div
        data-testid="exposure-reconcile"
        className="space-y-1 rounded-lg bg-ink-100/60 p-3 text-xs leading-relaxed text-ink-700"
      >
        <p>
          落到行业上的权重 <b className="tabular-nums">{pct(mapped)}</b> ≤ 组合股票权重{" "}
          <b className="tabular-nums">{pct(stockWeight)}</b>（1 − 现金）。
        </p>
        <p className="text-ink-500">
          差额 <span className="tabular-nums">{pct(stockWeight - mapped)}</span> = 未映射{" "}
          <span className="tabular-nums">{pct(exposure.unmapped_weight)}</span> + 未覆盖{" "}
          <span className="tabular-nums">{pct(exposure.uncovered)}</span>；
          前十大之外、债券与现金仓位都落在「未覆盖」，不做二次归一。
        </p>
      </div>

      <p className="text-xs leading-relaxed text-ink-500">
        覆盖 + 未覆盖 = {pct(stockWeight)}（1 − 现金权重）。
        <span className="ml-1 align-middle">
          <TermNote term="exposure">行业暴露是什么</TermNote>
        </span>
      </p>

      {exposure.industries.length === 0 ? (
        <p className="rounded-lg bg-ink-100 p-3 text-sm">
          本次没有可汇总的行业权重。可能是各基金都没有披露持仓，或披露数据还没抓到。
        </p>
      ) : (
        <>
          <ExposureChart exposure={exposure} />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[26rem] text-sm">
              <caption className="sr-only">组合行业权重明细</caption>
              <thead>
                <tr className="border-b border-ink-100 text-left text-xs text-ink-500">
                  <th scope="col" className="py-2 pr-3 font-medium">行业</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">组合权重</th>
                  <th scope="col" className="py-2 text-right font-medium">占已覆盖比重</th>
                </tr>
              </thead>
              <tbody>
                {exposure.industries.map((item) => (
                  <tr key={item.industry} className="border-b border-ink-100/70">
                    <td className="py-2 pr-3">{item.industry}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{pct(item.weight)}</td>
                    <td className="py-2 text-right tabular-nums text-ink-500">
                      {exposure.coverage > 0 ? pct(item.weight / exposure.coverage) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[30rem] text-sm">
          <caption className="pb-2 text-left text-xs text-ink-500">
            <TermNote term="disclosureQuarter">逐只基金的披露期与覆盖度</TermNote>
          </caption>
          <thead>
            <tr className="border-b border-ink-100 text-left text-xs text-ink-500">
              <th scope="col" className="py-2 pr-3 font-medium">基金代码</th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">组合权重</th>
              <th scope="col" className="py-2 pr-3 font-medium">披露期</th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">该基金覆盖度</th>
              <th scope="col" className="py-2 font-medium">状态</th>
            </tr>
          </thead>
          <tbody>
            {exposure.funds.map((fund) => (
              <tr key={fund.fund_code} className="border-b border-ink-100/70">
                <td className="py-2 pr-3 font-mono">{fund.fund_code}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{pct(fund.weight)}</td>
                <td className="py-2 pr-3 text-xs text-ink-700">
                  {fund.quarter || "披露期未提供"}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">{pct(fund.coverage)}</td>
                <td className={`py-2 text-xs ${fund.available ? "text-ink-500" : "text-amber-700"}`}>
                  {fund.available ? "可用" : fund.note || "不可用"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {exposure.notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-500">
          {exposure.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
