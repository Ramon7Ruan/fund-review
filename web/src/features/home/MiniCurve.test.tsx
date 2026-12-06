/**
 * 首页净值走势的组件测试。
 *
 * echarts 在 jsdom 里没有 canvas，按 CurvePanel 的做法打桩，
 * 只断言「交给 echarts 的 option 对不对」与无障碍名。
 */

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PortfolioCurve } from "../../core/api";

const { setOption } = vi.hoisted(() => ({ setOption: vi.fn() }));

vi.mock("echarts", () => ({
  init: () => ({ setOption, resize: vi.fn(), dispose: vi.fn() }),
  graphic: { LinearGradient: class {} },
}));

const { MiniCurve } = await import("./MiniCurve");

const CURVE: PortfolioCurve = {
  points: [
    { date: "2026-10-08", index: 1.0 },
    { date: "2026-10-15", index: 1.02 },
    { date: "2026-10-30", index: 0.98729837 },
  ],
  total_return: -0.01270163,
  max_drawdown: -0.033,
  filled_days: [],
  start: "2026-10-08",
  end: "2026-10-30",
  unavailable_weight: 0,
  notes: [],
};

describe("首页净值走势", () => {
  it("渲染单条指数线并标注区间", () => {
    render(<MiniCurve curve={CURVE} />);

    expect(screen.getByTestId("home-curve")).toBeVisible();
    expect(screen.getByText(/2026-10-08 至 2026-10-30/)).toBeVisible();

    const option = setOption.mock.calls.at(-1)?.[0] as {
      series: { data: number[] }[];
    };
    // 首页只画指数一条线，回撤副图在 /portfolio
    expect(option.series).toHaveLength(1);
    expect(option.series[0].data).toEqual([1, 1.02, 0.98729837]);
  });

  it("下跌用绿色线条", () => {
    render(<MiniCurve curve={CURVE} />);
    const option = setOption.mock.calls.at(-1)?.[0] as {
      series: { lineStyle: { color: string } }[];
    };
    expect(option.series[0].lineStyle.color).toBe("#059669");
  });

  it("上涨用红色线条", () => {
    render(<MiniCurve curve={{ ...CURVE, total_return: 0.021 }} />);
    const option = setOption.mock.calls.at(-1)?.[0] as {
      series: { lineStyle: { color: string } }[];
    };
    expect(option.series[0].lineStyle.color).toBe("#dc2626");
  });

  it("curve 为 null 时说明原因", () => {
    render(<MiniCurve curve={null} />);
    expect(screen.getByText(/没有可用的组合曲线/)).toBeVisible();
    expect(screen.queryByTestId("home-curve")).not.toBeInTheDocument();
  });

  it("曲线没有交易点时同样降级", () => {
    render(<MiniCurve curve={{ ...CURVE, points: [] }} />);
    expect(screen.getByText(/没有可用的组合曲线/)).toBeVisible();
  });

  it("无障碍标签包含区间", () => {
    render(<MiniCurve curve={CURVE} />);
    expect(screen.getByRole("img")).toHaveAccessibleName(/2026-10-08 至 2026-10-30/);
  });
});
