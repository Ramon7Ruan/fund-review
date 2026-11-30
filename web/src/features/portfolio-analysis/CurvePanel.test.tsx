/**
 * 组合曲线面板的组件测试（#35 验收：有前端组件测试）。
 *
 * echarts 在 jsdom 里没有 canvas，按 monthly-review 的做法打桩，
 * 只断言「交给 echarts 的 option 对不对」与无障碍名——图长什么样不是这层的责任。
 */

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PortfolioCurve } from "../../core/api";

const { setOption } = vi.hoisted(() => ({ setOption: vi.fn() }));

vi.mock("echarts", () => ({
  init: () => ({ setOption, resize: vi.fn(), dispose: vi.fn() }),
  graphic: {
    LinearGradient: class {
      stops: unknown[];
      constructor(_x0: number, _y0: number, _x1: number, _y1: number, stops: unknown[]) {
        this.stops = stops;
      }
    },
  },
}));

const { CurvePanel } = await import("./CurvePanel");

const CURVE: PortfolioCurve = {
  points: [
    { date: "2026-10-08", index: 1.0 },
    { date: "2026-10-09", index: 1.012 },
    { date: "2026-10-30", index: 0.98729837 },
  ],
  total_return: -0.01270163,
  max_drawdown: -0.05,
  filled_days: [],
  start: "2026-10-08",
  end: "2026-10-30",
  unavailable_weight: 0,
  notes: [],
};

describe("组合曲线面板", () => {
  it("双面板：上格组合指数、下格回撤，区间与最大回撤写进无障碍名", () => {
    render(<CurvePanel curve={CURVE} />);

    const chart = screen.getByRole("img");
    expect(chart).toHaveAccessibleName(/2026-10-08 至 2026-10-30/);
    expect(chart).toHaveAccessibleName(/-5\.00%/);

    const option = setOption.mock.calls.at(-1)?.[0] as {
      series: { data: number[] }[];
    };
    expect(option.series).toHaveLength(2);
    expect(option.series[0].data).toEqual([1, 1.012, 0.98729837]);
    // 回撤由指数派生：末点 = 0.98729837 / 1.012 − 1
    expect(option.series[1].data.at(-1)).toBeCloseTo(0.98729837 / 1.012 - 1, 4);
  });

  it("没有交易点时给一句话，不画空图", () => {
    render(<CurvePanel curve={{ ...CURVE, points: [] }} />);

    expect(screen.getByText(/没有可用的交易点/)).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
