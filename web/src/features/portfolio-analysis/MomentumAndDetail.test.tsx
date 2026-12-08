import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { PortfolioMomentum } from "../../core/api";
import { HoldingsDetail } from "./HoldingsDetail";
import { MomentumCard } from "./MomentumCard";

const momentum: PortfolioMomentum = {
  trading_days: 20,
  up_days: 9,
  down_days: 11,
  flat_days: 0,
  up_ratio: 0.45,
  best_day: { date: "2026-11-27", return: 0.0233 },
  worst_day: { date: "2026-11-11", return: -0.0153 },
};

describe("动量摘要", () => {
  it("展示交易日、涨跌天数与占比", () => {
    render(<MomentumCard momentum={momentum} />);
    expect(screen.getByText("交易日")).toBeVisible();
    expect(screen.getByText("20")).toBeVisible();
    expect(screen.getByText("9 天")).toHaveClass("text-red-600");
    expect(screen.getByText("11 天")).toHaveClass("text-emerald-600");
    expect(screen.getByText("45.0%")).toBeVisible();
  });

  it("展示最佳与最差日", () => {
    render(<MomentumCard momentum={momentum} />);
    expect(screen.getByText("2026-11-27")).toBeVisible();
    expect(screen.getByText("+2.33%")).toHaveClass("text-red-600");
    expect(screen.getByText("2026-11-11")).toBeVisible();
    expect(screen.getByText("-1.53%")).toHaveClass("text-emerald-600");
  });

  it("momentum 为 null 时说明算不出的原因", () => {
    render(<MomentumCard momentum={null} />);
    expect(screen.getByText(/不足两个交易日/)).toBeVisible();
  });
});

describe("持仓明细", () => {
  const item = (overrides = {}) => ({
    code: "600519",
    name: "贵州茅台",
    industry: "食品饮料",
    pen_weight: 0.0594,
    period_return: 0.0412,
    contribution: 0.002448,
    industry_return: 0.0128,
    industry_part: 0.00076,
    excess: 0.001688,
    available: true,
    quarter: "2026年1季度股票投资明细",
    note: "",
    sources: [{ fund_code: "110022", weight_in_fund: 0.099, fund_weight: 0.6 }],
    ...overrides,
  });

  const detail = (overrides = {}) => ({
    items: [item()],
    stock_count: 37,
    fund_count: 2,
    coverage: 0.79056,
    uncovered: 0.20944,
    quarter_mix: {},
    notes: [],
    ...overrides,
  });

  it("data 为 null 时说明原因，且区分「没有股票持仓」", () => {
    render(<HoldingsDetail data={null} />);
    expect(screen.getByText(/没有可穿透的持仓/)).toBeVisible();
    expect(screen.getByText(/货币、债券基金/)).toBeVisible();
  });

  it("空持仓时给出说明", () => {
    render(<HoldingsDetail data={detail({ items: [], stock_count: 0 })} />);
    expect(screen.getByText(/没有可穿透的披露持仓/)).toBeVisible();
  });

  it("展示穿透权重、来源基金与披露期", () => {
    render(<HoldingsDetail data={detail()} />);
    expect(screen.getByText("贵州茅台")).toBeVisible();
    expect(screen.getByText("5.94%")).toBeVisible();
    expect(screen.getByText("110022")).toBeVisible();
    expect(screen.getByText("2026年1季度股票投资明细")).toBeVisible();
  });

  it("多只基金持有时显示基金只数", () => {
    render(
      <HoldingsDetail
        data={detail({
          items: [
            item({
              sources: [
                { fund_code: "110022", weight_in_fund: 0.05, fund_weight: 0.6 },
                { fund_code: "003095", weight_in_fund: 0.03, fund_weight: 0.4 },
              ],
            }),
          ],
        })}
      />,
    );
    expect(screen.getByText("2 只基金")).toBeVisible();
  });

  it("表尾给出穿透合计与未覆盖", () => {
    render(<HoldingsDetail data={detail()} />);
    expect(screen.getByText("穿透合计")).toBeVisible();
    expect(screen.getByText(/未覆盖 20\.94%/)).toBeVisible();
  });

  it("超过预览行数时提供展开", () => {
    const items = Array.from({ length: 25 }, (_, i) => item({ code: `6000${i}`, name: `标的${i}` }));
    render(<HoldingsDetail data={detail({ items, stock_count: 25 })} />);
    expect(screen.queryByText("标的24")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /展开全部 25 只/ }));
    expect(screen.getByText("标的24")).toBeVisible();
  });

  it("不重复展示收益与贡献（与拆解分工）", () => {
    render(<HoldingsDetail data={detail()} />);
    expect(screen.queryByText("个股收益")).not.toBeInTheDocument();
    expect(screen.queryByText("贡献")).not.toBeInTheDocument();
    expect(screen.getByText(/收益与贡献见上方/)).toBeVisible();
  });
});
