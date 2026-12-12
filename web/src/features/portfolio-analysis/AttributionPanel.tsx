/**
 * 组合收益拆解（v0.8）。
 *
 * 穿透到个股：每只股票对组合的贡献 = 穿透权重 × 个股收益。
 *
 * **视觉克制是这个组件的首要约束**：单基金归因卡有 4 张图 + 1 张表，
 * 照搬到组合侧会非常拥挤。这里只留 1 图 1 表：
 *   · 瀑布图只画前 8 大贡献 + 其他 + 残差 + 组合收益（实测 37 只，全画会挤成一片）
 *   · 表格默认 15 行，超出折叠
 *   · 象限图、收益构成图都不做（与瀑布图、曲线卡信息重叠）
 */

import * as echarts from "echarts";
import type { EChartsOption } from "echarts";
import { useEffect, useMemo, useRef, useState } from "react";

import type { PortfolioAttribution, PenetratedPosition } from "../../core/api";
import { pct } from "./format";

const INK = "#334155";
const UP = "#dc2626";
const DOWN = "#059669";
const MUTED = "#94a3b8";

/** 瀑布图最多画几根贡献柱；其余合并成「其他」 */
const WATERFALL_TOP = 8;
/** 表格默认展示行数。卡内要塞下指标 + 瀑布 + 表格 + 口径说明，给 10 行正好一屏 */
const TABLE_PREVIEW = 10;

function signed(value: number, digits = 2): string {
  return pct(value, digits, true);
}

function toneOf(value: number | null): string {
  if (value === null || value === 0) return "text-ink-700";
  return value > 0 ? "text-red-600" : "text-emerald-600";
}

type FlowPoint = { label: string; from: number; to: number; kind: "item" | "other" | "residual" | "total" };

function flowPoints(data: PortfolioAttribution): FlowPoint[] {
  const items = data.items;
  const top = items.slice(0, WATERFALL_TOP);
  const rest = items.slice(WATERFALL_TOP);
  const restSum = rest.reduce((total, item) => total + (item.contribution ?? 0), 0);

  let running = 0;
  const points: FlowPoint[] = [];
  for (const item of top) {
    const value = item.contribution ?? 0;
    points.push({ label: item.name.slice(0, 6), from: running, to: running + value, kind: "item" });
    running += value;
  }
  if (rest.length > 0) {
    points.push({ label: `其他 ${rest.length}`, from: running, to: running + restSum, kind: "other" });
    running += restSum;
  }
  points.push({
    label: "残差",
    from: running,
    to: running + data.residual_return,
    kind: "residual",
  });
  running += data.residual_return;
  points.push({ label: "组合收益", from: 0, to: data.total_return, kind: "total" });
  return points;
}

function waterfallOption(points: FlowPoint[]): EChartsOption {
  const labels = points.map((point) => point.label);
  const colors = points.map((point) => {
    if (point.kind === "total") return INK;
    if (point.kind === "residual") return MUTED;
    return point.to >= point.from ? UP : DOWN;
  });

  // 用 custom series 画矩形：每根的起点与终点完全由数据决定。
  // 试过「透明底座 + 堆叠柱」，但堆叠对透明系列不生效，柱子会全部回到 0 基线，
  // 看起来像独立柱而不是瀑布——这个方案不依赖堆叠行为。
  return {
    animation: false,
    grid: { left: 8, right: 8, top: 26, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "item",
      backgroundColor: "rgba(255,255,255,0.96)",
      borderColor: "#e2e8f0",
      textStyle: { color: "#0f172a", fontSize: 11 },
      formatter: (params: unknown) => {
        const index = (params as { dataIndex?: number })?.dataIndex ?? 0;
        const point = points[index];
        if (!point) return "";
        const value = point.to - point.from;
        return (
          `<div style="font-weight:500;margin-bottom:3px">${point.label}</div>` +
          `<div>${point.kind === "total" ? "组合收益" : "变化"}：<b>${signed(value)}</b></div>`
        );
      },
    },
    xAxis: {
      type: "category",
      data: labels,
      axisLine: { lineStyle: { color: "#e2e8f0" } },
      axisTick: { show: false },
      axisLabel: { color: "#475569", fontSize: 10, interval: 0, rotate: labels.length > 6 ? 32 : 0 },
    },
    yAxis: {
      type: "value",
      splitNumber: 2,
      splitLine: { lineStyle: { color: "#f1f5f9" } },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: "#475569", fontSize: 10, formatter: (value: number) => pct(value, 1) },
    },
    series: [
      {
        type: "custom",
        // 三维度：[序号, 起点, 终点]。必须声明 encode，否则 y 轴只认得第一维（序号），
        // 轴范围算不对，最高的那根「组合收益」会被截断在画布外。
        dimensions: ["index", "from", "to"],
        encode: { x: 0, y: [1, 2] },
        data: points.map((point, index) => [index, point.from, point.to]),
        renderItem: (_params: unknown, api: any) => {
          const index = Number(api.value(0));
          const from = api.coord([index, api.value(1)]);
          const to = api.coord([index, api.value(2)]);
          const half = api.size([1, 0])[0] * 0.3;
          const top = Math.min(from[1], to[1]);
          const height = Math.max(1, Math.abs(to[1] - from[1]));
          const point = points[index];
          const children: any[] = [
            {
              type: "rect",
              shape: { x: from[0] - half, y: top, width: half * 2, height },
              style: { fill: colors[index] },
            },
          ];
          // 只在「其他」与「残差」上标数值：其余柱子的变化都很小，标签会全部挤在 0 轴附近。
          // 精确到小数点的数字看下面的表格，这幅图只负责表达形状。
          if (point.kind === "other" || point.kind === "residual") {
            children.push({
              type: "text",
              style: {
                text: signed(point.to - point.from, 2),
                x: from[0],
                y: top - 6,
                textAlign: "center",
                fill: "#475569",
                font: "10px -apple-system, sans-serif",
              },
            });
          }
          return { type: "group", children };
        },
      },
    ],
  } as EChartsOption;
}

function Waterfall({ points }: { points: FlowPoint[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const option = useMemo(() => waterfallOption(points), [points]);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chart.setOption(option);
    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.dispose();
    };
  }, [option]);

  return (
    <div
      ref={ref}
      role="img"
      data-testid="portfolio-waterfall"
      aria-label="组合收益拆解瀑布图：前八大贡献、其他、残差与组合收益"
      className="h-48 w-full"
    />
  );
}

function TableRow({ item }: { item: PenetratedPosition }) {
  return (
    <tr className="table-body">
      <td className="table-cell">
        <span className="text-ink-900">{item.name}</span>
        <span className="ml-2 font-mono type-caption text-ink-600">{item.code}</span>
      </td>
      <td className="table-cell text-ink-600">{item.industry}</td>
      <td className="table-cell-num num">{pct(item.pen_weight)}</td>
      <td className={`table-cell-num num ${toneOf(item.period_return)}`}>
        {item.period_return === null ? "—" : signed(item.period_return)}
      </td>
      <td className={`table-cell-num num ${toneOf(item.contribution)}`}>
        {item.contribution === null ? "—" : signed(item.contribution)}
      </td>
      <td className={`table-cell-num num ${toneOf(item.excess)}`}>
        {item.excess === null ? "—" : signed(item.excess)}
      </td>
    </tr>
  );
}

/** 「2026年3季度股票投资明细」→「2026Q3」。取不到就返回空串，不编一个期次出来。 */
function quarterLabel(quarter: string): string {
  const match = /(\d{4})\D*?(\d)\s*季度/.exec(quarter);
  return match ? `${match[1]}Q${match[2]}` : "";
}

/** 穿透可能混了不同披露期，用只数最多的那期作说明；真实期次逐只标在表格里。 */
function disclosureLabel(data: PortfolioAttribution): string {
  const entries = Object.entries(data.quarter_mix ?? {});
  if (entries.length === 0) {
    const fromItem = quarterLabel(data.items[0]?.quarter ?? "");
    return fromItem;
  }
  const [quarter, count] = entries.sort((a, b) => b[1] - a[1])[0];
  const label = quarterLabel(quarter);
  if (!label) return "";
  const mixed = entries.length > 1;
  return mixed ? `${label} 披露起（${count} 只）` : `${label} 披露`;
}

export function AttributionPanel({ data }: { data: PortfolioAttribution | null }) {
  const [expanded, setExpanded] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);

  if (!data) {
    return (
      <section className="card" aria-labelledby="portfolio-attribution">
        <h2 id="portfolio-attribution" className="type-h2 text-ink-900">
          收益拆解（穿透）
        </h2>
        <p className="mt-2 type-caption text-ink-600">
          这次没有可拆解的结果：组合可能没有股票持仓（货币、债券基金），
          或持仓与行情数据不可用。后者会在上方列出原因。
        </p>
      </section>
    );
  }

  const points = flowPoints(data);
  const rows = expanded ? data.items : data.items.slice(0, TABLE_PREVIEW);
  // 未解释占比：|残差| ÷ |组合收益|。组合收益为 0 时这个比值没有意义，给占位。
  const unexplained =
    data.total_return === 0
      ? null
      : Math.abs(data.residual_return) / Math.abs(data.total_return);

  return (
    <section className="card space-y-4" aria-labelledby="portfolio-attribution">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="portfolio-attribution" className="type-h2 text-ink-900">
          收益拆解（穿透）
        </h2>
        <p className="flex flex-wrap items-center gap-2 type-caption text-ink-600">
          <span>
            {disclosureLabel(data)} · {data.stock_count} 只个股 · 覆盖披露权重{" "}
            <b className="num">{pct(data.coverage)}</b>
          </span>
          {/* 覆盖率不达标时点明：拆解只看得到前十大，残差会吞掉大部分收益 */}
          {!data.coverage_ok && (
            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
              覆盖不足
            </span>
          )}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <div>
          <dt className="label">组合收益</dt>
          <dd className={`num type-h3 ${toneOf(data.total_return)}`}>{signed(data.total_return)}</dd>
        </div>
        <div>
          <dt className="label">分项合计</dt>
          <dd className={`num type-h3 ${toneOf(data.total_contribution)}`}>
            {signed(data.total_contribution)}
          </dd>
        </div>
        <div>
          <dt className="label">残差</dt>
          <dd className={`num type-h3 ${toneOf(data.residual_return)}`}>
            {signed(data.residual_return)}
          </dd>
        </div>
        <div>
          <dt className="label">未解释占比</dt>
          <dd
            className={`num type-h3 ${
              unexplained !== null && unexplained > 0.5 ? "text-amber-700" : "text-ink-700"
            }`}
            title="|残差| ÷ |组合收益|：越高说明越多收益拆不到个股"
          >
            {unexplained === null ? "—" : pct(unexplained, 0)}
          </dd>
        </div>
      </dl>

      <div>
        <p className="mb-1 type-caption font-medium text-ink-700">
          贡献度瀑布（前 {Math.min(WATERFALL_TOP, data.items.length)} 大
          {data.items.length > WATERFALL_TOP
            ? ` + 其他 ${data.items.length - WATERFALL_TOP}`
            : ""}{" "}
          + 残差）
        </p>
        <Waterfall points={points} />
      </div>

      <div className="overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr className="table-head">
              <th className="table-cell">个股</th>
              <th className="table-cell">行业</th>
              <th className="table-cell-num">穿透权重</th>
              <th className="table-cell-num">个股收益</th>
              <th className="table-cell-num">贡献</th>
              <th className="table-cell-num">超额</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => (
              <TableRow key={item.code} item={item} />
            ))}
          </tbody>
          <tfoot>
            <tr className="table-foot">
              <td className="table-cell" colSpan={4}>
                分项合计 + 残差 = 组合收益
              </td>
              <td className={`table-cell-num num ${toneOf(data.total_contribution)}`}>
                {signed(data.total_contribution)}
              </td>
              <td className="table-cell-num num text-ink-600">{signed(data.residual_return)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {data.items.length > TABLE_PREVIEW && (
        <button
          type="button"
          className="type-caption text-ink-700 underline decoration-ink-300 underline-offset-2 hover:decoration-ink-700"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
        >
          {expanded ? "收起" : `展开全部 ${data.items.length} 只个股`}
        </button>
      )}

      {data.unavailable_items.length > 0 && (
        <div className="space-y-1">
          <button
            type="button"
            className="type-caption text-ink-700 underline decoration-ink-300 underline-offset-2 hover:decoration-ink-700"
            onClick={() => setShowUnavailable((value) => !value)}
            aria-expanded={showUnavailable}
          >
            {showUnavailable ? "收起" : `${data.unavailable_items.length} 只无行情个股（未计入）`}
          </button>
          {showUnavailable && (
            <ul className="space-y-1 rounded-lg bg-ink-100/60 p-3 type-caption text-ink-700">
              {data.unavailable_items.map((item) => (
                <li key={item.code} className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    {item.name}
                    <span className="ml-2 font-mono text-ink-600">{item.code}</span>
                  </span>
                  <span className="num">{pct(item.pen_weight)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 口径说明默认收起：残差含义很重要，但摊开会把卡片顶出一屏。
          第一行是读这张表必须知道的口径，留在 summary 里始终可见。 */}
      <details className="rounded-lg bg-ink-100/60 p-3 type-caption leading-relaxed text-ink-700">
        <summary className="cursor-pointer font-medium text-ink-700">
          穿透权重 = 基金内权重 × 基金组合权重（点开看残差与行情口径）
        </summary>
        <div className="mt-2 space-y-1">
          <p>同一只股票被多只基金持有时合并为一行，权重为各基金贡献之和。</p>
          <p>
            残差是「前十大之外」的持仓（含债券与现金）与调仓的合计。公募基金只披露前十大，
            这部分无法拆到个股，所以残差可能比前十大贡献还大——那是真实情况，不是算错。
          </p>
          <p>
            残差本身是「组合收益 − 分项合计」差出来的，两者相加必然等于组合收益。
            所以这里不拿这条等式当「对账通过」：能否采信看的是覆盖率与未解释占比。
          </p>
          <p>行情为不复权口径，除权除息日会被算进来。本表按贡献绝对值排序。</p>
          {Object.keys(data.quarter_mix).length > 1 && (
            <p>
              持仓来自不同披露期：
              {Object.entries(data.quarter_mix)
                .map(([quarter, count]) => `${quarter}（${count} 只基金）`)
                .join("、")}
            </p>
          )}
        </div>
      </details>
    </section>
  );
}
