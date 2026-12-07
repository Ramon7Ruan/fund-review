import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { PortfolioResponse } from "../../core/api";
import { HeadlineMetrics } from "./HeadlineMetrics";

function snapshot(overrides: Partial<PortfolioResponse> = {}): PortfolioResponse {
  return {
    month: "2026-10",
    status: "ready",
    weights: { "110022": 0.6, "003095": 0.4 },
    total_return: 0.0239,
    contributions: [],
    cash_weight: 0,
    unavailable_weight: 0,
    residual_return: 0,
    notes: [],
    errors: [],
    meta: {},
    curve: {
      points: [{ date: "2026-10-08", index: 1 }],
      total_return: 0.0239,
      max_drawdown: -0.0312,
      filled_days: [],
      start: "2026-10-08",
      end: "2026-10-30",
      unavailable_weight: 0,
      notes: [],
    },
    exposure: null,
    anomalies: null,
    attribution: null,
    holdings_detail: null,
    momentum: null,
    ...overrides,
  };
}

describe("首页头部指标", () => {
  it("上涨用红色并带正号", () => {
    render(<HeadlineMetrics data={snapshot({ total_return: 0.0239 })} />);
    const value = screen.getByTestId("home-total-return");
    expect(value).toHaveTextContent("+2.39%");
    expect(value).toHaveClass("text-red-600");
  });

  it("下跌用绿色且不带正号", () => {
    render(<HeadlineMetrics data={snapshot({ total_return: -0.0127 })} />);
    const value = screen.getByTestId("home-total-return");
    expect(value).toHaveTextContent("-1.27%");
    expect(value).toHaveClass("text-emerald-600");
  });

  it("零收益用中性色", () => {
    render(<HeadlineMetrics data={snapshot({ total_return: 0 })} />);
    const value = screen.getByTestId("home-total-return");
    expect(value).toHaveTextContent("0.00%");
    expect(value).toHaveClass("text-ink-900");
  });

  it("最大回撤取 curve 的值", () => {
    render(<HeadlineMetrics data={snapshot()} />);
    expect(screen.getByTestId("home-max-drawdown")).toHaveTextContent("-3.12%");
  });

  it("curve 为 null 时回撤显示占位而不是 0", () => {
    render(<HeadlineMetrics data={snapshot({ curve: null })} />);
    expect(screen.getByTestId("home-max-drawdown")).toHaveTextContent("—");
  });

  it("现金权重照实显示", () => {
    render(<HeadlineMetrics data={snapshot({ cash_weight: 0.15 })} />);
    expect(screen.getByTestId("home-cash-weight")).toHaveTextContent("15.00%");
  });

  it("没有不可用基金时不显示未计入提示", () => {
    render(<HeadlineMetrics data={snapshot()} />);
    expect(screen.queryByText(/未计入/)).not.toBeInTheDocument();
  });

  it("有不可用基金时必须标注未计入权重", () => {
    render(<HeadlineMetrics data={snapshot({ unavailable_weight: 0.2 })} />);
    const note = screen.getByRole("status");
    expect(note).toHaveTextContent("20.00%");
    expect(note).toHaveTextContent(/未计入/);
  });
});
