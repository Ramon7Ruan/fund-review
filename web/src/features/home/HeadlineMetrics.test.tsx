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
    fund_profiles: [],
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

describe("首页指标砖里的行业口径", () => {
  // 与后端一致的真实形态：industries 之和 === coverage，且「未映射」占一行。
  //   0.3 + 0.2 + 0.0412 = 0.5412 = coverage
  //   coverage + uncovered = 0.5412 + 0.4588 = 1 = 1 − cash_weight
  const exposure = {
    industries: [
      { industry: "食品饮料", weight: 0.3 },
      { industry: "医药生物", weight: 0.2 },
      { industry: "未映射", weight: 0.0412 },
    ],
    coverage: 0.5412,
    uncovered: 0.4588,
    unmapped_weight: 0.0412,
    cash_weight: 0,
    funds: [],
    notes: [],
  };

  it("落到行业要扣掉未映射，不能直接把 coverage 叫成「落到行业上」", () => {
    render(<HeadlineMetrics data={snapshot({ exposure })} />);
    expect(screen.getByText("落到行业")).toBeVisible();
    // 0.5412 − 0.0412 = 0.5
    expect(screen.getByText("50.00%")).toBeVisible();
    // coverage 本身不该出现在砖里，否则同一个数被叫了两个名字
    expect(screen.queryByText("54.12%")).not.toBeInTheDocument();
  });

  it("「未映射」不算一个行业", () => {
    render(<HeadlineMetrics data={snapshot({ exposure })} />);
    // industries 有 3 行，但只有 2 个是真行业
    expect(screen.getByText("2 个")).toBeVisible();
    expect(screen.queryByText("3 个")).not.toBeInTheDocument();
  });

  it("没有暴露时两块砖都显示占位，不显示 0", () => {
    render(<HeadlineMetrics data={snapshot({ exposure: null })} />);
    const placeholders = screen.getAllByText("—");
    // 曲线在，回撤有值；只有「落到行业」和「持仓行业」两块是占位
    expect(placeholders.length).toBe(2);
  });

  it("区间说明取曲线的起止，不用自然月措辞", () => {
    render(<HeadlineMetrics data={snapshot()} />);
    expect(screen.getByText(/2026-10-08 至 2026-10-30/)).toBeVisible();
    expect(screen.queryByText(/本月/)).not.toBeInTheDocument();
  });
});


describe("全部基金取不到净值时的占位", () => {
  it("显示「—」而不是 0.00%，避免被读成「不涨不跌」", () => {
    render(
      <HeadlineMetrics data={snapshot({ unavailable_weight: 1, total_return: 0, curve: null })} />,
    );
    expect(screen.getByTestId("home-total-return")).toHaveTextContent("—");
    expect(screen.getByTestId("home-total-return")).not.toHaveTextContent("0.00%");
  });

  it("占位时说明原因，不写「暂无区间」这种含糊话", () => {
    render(
      <HeadlineMetrics data={snapshot({ unavailable_weight: 1, total_return: 0, curve: null })} />,
    );
    expect(screen.getByText(/未取到净值/)).toBeVisible();
  });

  it("部分基金不可用时仍显示真实收益，只有全不可用才占位", () => {
    render(<HeadlineMetrics data={snapshot({ unavailable_weight: 0.3 })} />);
    expect(screen.getByTestId("home-total-return")).not.toHaveTextContent("—");
  });
});
