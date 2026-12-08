/**
 * 首页组合净值曲线缩略图。
 *
 * 只画指数一条线，不画回撤副图：首页要的是形状感知（这月是单边涨还是冲高回落），
 * 完整双面板在 /portfolio。数字一律取后端 curve，前端不重算收益。
 *
 * v0.9 补三样让曲线「能读」的东西：
 *   1. 首日基准线（1.000）——没有参照，读者看不出末端是高于是低于起点；
 *   2. 首 / 中 / 末三个日期刻度——原先 x 轴完全不标，等于没有时间维度；
 *   3. 末点圆点与数值——曲线末端最该被读到，原先只能靠肉眼看高度。
 */

import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useRef } from "react";

import type { PortfolioCurve } from "../../core/api";
import { pct } from "../portfolio-analysis/format";

const INK = "#0f172a";
const MUTED = "#94a3b8";
const GRID = "#e2e8f0";
/** 基准线专用色：比网格线深一档。
 *  基准线用 GRID 时叠在白卡上几乎看不见，而这条线的全部意义
 *  就是让读者一眼判断「末端高于还是低于起点」——看不见等于没画。 */
const BASELINE = "#cbd5e1";
const UP = "#dc2626";
const DOWN = "#059669";

function option(curve: PortfolioCurve): EChartsOption {
  const dates = curve.points.map((point) => point.date);
  const values = curve.points.map((point) => point.index);
  const rising = (curve.total_return ?? 0) >= 0;
  // 涨红跌绿，与全站配色一致
  const color = rising ? UP : DOWN;
  const lastIndex = Math.max(0, values.length - 1);
  const lastValue = values[lastIndex] ?? 1;

  return {
    animation: false,
    // left 30 / right 44：首末日期刻度是居中对齐到端点上的，
    // 留白不足时「11-03」会被裁成「-03」、末端数值标注会顶到卡片边缘。
    // left 比刻度需要再多留一点，是为了给基准线的「1.000」标签让位。
    grid: { left: 30, right: 44, top: 22, bottom: 22 },
    tooltip: {
      trigger: "axis",
      backgroundColor: "rgba(255,255,255,0.96)",
      borderColor: GRID,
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
      axisLabel: {
        show: true,
        color: MUTED,
        fontSize: 10,
        margin: 8,
        hideOverlap: true,
        formatter: (value: string) => value.slice(5),
        // 只标首、中、末三个刻度：日期一多全标就糊成一片
        interval: (index: number) =>
          dates.length <= 3 ||
          index === 0 ||
          index === lastIndex ||
          index === Math.floor(lastIndex / 2),
      },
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
        // 基准线：首日锚定为 1，读者需要一条水平参照才知道现在高于还是低于起点
        markLine: {
          silent: true,
          symbol: "none",
          lineStyle: { color: BASELINE, width: 1.5, type: "dashed" },
          label: {
            show: true,
            position: "insideStartTop",
            // 默认按起点居中排，文字左半会压到绘图区边界外被裁成「1.00(」。
            // 改成左对齐后整段向右排，配合放宽的 grid.left 就完整了。
            align: "left",
            distance: 4,
            formatter: "1.000",
            color: MUTED,
            fontSize: 9,
            // 曲线起点就在基准线上，标签必然与曲线交叠。
            // 描一圈白边，让它在曲线上也读得出来（比给标签找空位可靠：
            // 涨的时候曲线在线上方、跌的时候在下方，没有哪个位置永远空着）。
            textBorderColor: "rgba(255,255,255,0.92)",
            textBorderWidth: 2.5,
          },
          data: [{ yAxis: 1 }],
        },
        // 末点：曲线最末端是最该被读到的一处
        markPoint: {
          symbol: "circle",
          symbolSize: 6,
          itemStyle: { color },
          label: {
            show: true,
            position: "top",
            distance: 4,
            formatter: lastValue.toFixed(4),
            color,
            fontSize: 10,
            fontWeight: 500,
          },
          data: [{ coord: [lastIndex, lastValue] }],
        },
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
        <h2 id="home-curve" className="type-h2 text-ink-900">
          净值走势
        </h2>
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
            aria-label={`组合净值走势，${curve.start} 至 ${curve.end}，首日归一为 1，末值 ${last?.index.toFixed(4) ?? "—"}`}
            className="h-36 w-full"
          />
          <p className="type-caption text-ink-600">
            {curve.start} 至 {curve.end}，首日归一为 1.000（虚线为基准）。
          </p>
        </>
      ) : (
        <p className="type-caption text-ink-600">这次没有可用的组合曲线。</p>
      )}
    </section>
  );
}
