/**
 * 首页组合净值曲线缩略图。
 *
 * 只画指数一条线，不画回撤副图：首页要的是形状感知（这月是单边涨还是冲高回落），
 * 完整双面板在 /portfolio。数字一律取后端 curve，前端不重算收益。
 */

import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useRef } from "react";

import type { PortfolioCurve } from "../../core/api";
import { pct } from "../portfolio-analysis/format";

const INK = "#0f172a";

function option(curve: PortfolioCurve): EChartsOption {
  const dates = curve.points.map((point) => point.date);
  const values = curve.points.map((point) => point.index);
  const rising = (curve.total_return ?? 0) >= 0;
  // 涨红跌绿，与全站配色一致
  const color = rising ? "#dc2626" : "#059669";

  return {
    animation: false,
    grid: { left: 8, right: 8, top: 8, bottom: 8 },
    tooltip: {
      trigger: "axis",
      backgroundColor: "rgba(255,255,255,0.96)",
      borderColor: "#e2e8f0",
      textStyle: { color: INK, fontSize: 11 },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [params];
        const first = list[0] as { dataIndex?: number } | undefined;
        const index = first?.dataIndex ?? 0;
        return (
          `<div style="font-weight:600;margin-bottom:3px">${dates[index] ?? ""}</div>` +
          `<div>累计收益：<b>${pct((values[index] ?? 1) - 1, 2, true)}</b></div>`
        );
      },
    },
    xAxis: {
      type: "category",
      data: dates,
      boundaryGap: false,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { show: false },
    },
    yAxis: {
      type: "value",
      scale: true,
      splitNumber: 2,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { show: false },
      splitLine: { show: false },
    },
    series: [
      {
        name: "组合指数",
        type: "line",
        showSymbol: false,
        data: values,
        lineStyle: { width: 2, color },
        itemStyle: { color },
        areaStyle: { color: rising ? "rgba(220,38,38,0.10)" : "rgba(5,150,105,0.10)" },
      },
    ],
  } as EChartsOption;
}

export function MiniCurve({ curve }: { curve: PortfolioCurve | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartOption = useMemo(() => (curve ? option(curve) : null), [curve]);

  useEffect(() => {
    if (!ref.current || !chartOption || !curve || curve.points.length === 0) return;
    const chart = echarts.init(ref.current);
    chart.setOption(chartOption);
    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [chartOption, curve]);

  const usable = curve && curve.points.length > 0;
  const last = usable ? curve.points[curve.points.length - 1] : null;
  const change = last ? last.index - 1 : 0;

  return (
    <section className="card space-y-2" aria-labelledby="home-curve">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="home-curve" className="type-h2 text-ink-900">净值走势</h2>
        {usable && (
          <span className={`num type-h3 ${change >= 0 ? "text-red-600" : "text-emerald-600"}`}>
            {pct(change, 2, true)}
          </span>
        )}
      </div>
      {usable ? (
        <>
          <div
            ref={ref}
            role="img"
            data-testid="home-curve"
            aria-label={`组合净值走势，${curve.start} 至 ${curve.end}`}
            className="h-32 w-full"
          />
          <p className="type-caption text-ink-600">
            {curve.start} 至 {curve.end}，首日归一为 1。
          </p>
        </>
      ) : (
        <p className="type-caption text-ink-600">这次没有可用的组合曲线。</p>
      )}
    </section>
  );
}
