/**
 * 组合口径的净值 + 回撤双面板。
 *
 * 上格是组合复权指数（首日 = 1），下格是相对区间高点的回撤，两格共用时间轴。
 * 数据全部来自后端 curve（契约 4.9），前端不重算收益——只把回撤按指数派生用于绘图，
 * 最大回撤数字直接取 curve.max_drawdown，避免出现「图上一个数、卡里另一个数」。
 */

import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useRef } from "react";

import type { PortfolioCurve } from "../../core/api";

import { num, pct } from "./format";

const INK = "#0f172a";
const WATER = "#059669";

function drawdowns(points: { index: number }[]): number[] {
  let peak = points[0]?.index ?? 1;
  return points.map((point) => {
    peak = Math.max(peak, point.index);
    return peak === 0 ? 0 : point.index / peak - 1;
  });
}

function option(curve: PortfolioCurve): EChartsOption {
  const dates = curve.points.map((point) => point.date);
  const values = curve.points.map((point) => point.index);
  const depths = drawdowns(curve.points);
  const worst = Math.min(...depths, 0);

  return {
    animation: false,
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: {
      trigger: "axis",
      backgroundColor: "rgba(255,255,255,0.96)",
      borderColor: "#e2e8f0",
      textStyle: { color: INK, fontSize: 11 },
      formatter: (params: unknown) => {
        const list = Array.isArray(params) ? params : [params];
        const first = list[0] as { dataIndex?: number } | undefined;
        const index = first?.dataIndex ?? 0;
        const date = dates[index] ?? "";
        const value = values[index] ?? 0;
        const depth = depths[index] ?? 0;
        return (
          `<div style="font-weight:600;margin-bottom:3px">${date}</div>` +
          `<div>组合指数：<b>${num(value)}</b></div>` +
          `<div>累计收益：<b>${pct(value - 1, 2, true)}</b></div>` +
          `<div>距区间高点：<b>${depth === 0 ? "处于新高" : pct(depth)}</b></div>`
        );
      },
    },
    grid: [
      { left: 56, right: 18, top: 18, height: "46%" },
      { left: 56, right: 18, bottom: 40, height: "20%" },
    ],
    xAxis: [
      {
        type: "category",
        data: dates,
        gridIndex: 0,
        boundaryGap: false,
        axisLine: { lineStyle: { color: "#e2e8f0" } },
        axisTick: { show: false },
        axisLabel: { show: false },
      },
      {
        type: "category",
        data: dates,
        gridIndex: 1,
        boundaryGap: false,
        axisLine: { lineStyle: { color: "#e2e8f0" } },
        axisTick: { show: false },
        axisLabel: { color: "#64748b", fontSize: 10, hideOverlap: true },
      },
    ],
    yAxis: [
      {
        type: "value",
        gridIndex: 0,
        scale: true,
        splitNumber: 3,
        splitLine: { lineStyle: { color: "#f1f5f9" } },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748b", fontSize: 10, formatter: (v: number) => v.toFixed(3) },
      },
      {
        type: "value",
        gridIndex: 1,
        max: 0,
        min: Math.min(-0.01, Math.floor(worst * 100) / 100 - 0.01),
        splitNumber: 2,
        splitLine: { lineStyle: { color: "#f1f5f9" } },
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: "#64748b", fontSize: 10, formatter: (v: number) => pct(v, 0) },
      },
    ],
    series: [
      {
        name: "组合指数",
        type: "line",
        xAxisIndex: 0,
        yAxisIndex: 0,
        showSymbol: false,
        data: values,
        lineStyle: { width: 2, color: INK },
        itemStyle: { color: INK },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: "rgba(15,23,42,0.14)" },
            { offset: 1, color: "rgba(15,23,42,0.01)" },
          ]),
        },
      },
      {
        name: "回撤",
        type: "line",
        xAxisIndex: 1,
        yAxisIndex: 1,
        showSymbol: false,
        data: depths.map((value) => Number(value.toFixed(4))),
        lineStyle: { width: 1.5, color: WATER },
        itemStyle: { color: WATER },
        areaStyle: { color: "rgba(5,150,105,0.16)" },
      },
    ],
  } as EChartsOption;
}

export function CurvePanel({ curve }: { curve: PortfolioCurve }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartOption = useMemo(() => option(curve), [curve]);

  useEffect(() => {
    if (!ref.current || curve.points.length === 0) return;
    const chart = echarts.init(ref.current);
    chart.setOption(chartOption);
    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [chartOption, curve]);

  if (curve.points.length === 0) {
    return <p className="py-6 text-center text-sm text-ink-500">组合曲线没有可用的交易点。</p>;
  }

  return (
    <div
      ref={ref}
      role="img"
      data-testid="portfolio-curve"
      aria-label={`组合指数曲线，${curve.start} 至 ${curve.end}，最大回撤 ${pct(curve.max_drawdown)}`}
      className="h-72 w-full"
    />
  );
}
