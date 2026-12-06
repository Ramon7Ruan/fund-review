import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { PortfolioExposure } from "../../core/api";
import { TopIndustries, topIndustries } from "./TopIndustries";

const exposure = (industries: { industry: string; weight: number }[]): PortfolioExposure => ({
  industries,
  coverage: industries.reduce((total, item) => total + item.weight, 0),
  uncovered: 0,
  unmapped_weight: 0,
  cash_weight: 0,
  funds: [],
  notes: [],
});

describe("前五行业截断口径", () => {
  it("行业多于 5 个时取前 5 并合并其余", () => {
    const result = topIndustries([
      { industry: "食品饮料", weight: 0.3 },
      { industry: "电力设备", weight: 0.2 },
      { industry: "医药生物", weight: 0.15 },
      { industry: "银行", weight: 0.1 },
      { industry: "电子", weight: 0.08 },
      { industry: "计算机", weight: 0.05 },
      { industry: "传媒", weight: 0.02 },
    ]);
    expect(result).toHaveLength(6);
    expect(result.slice(0, 5).map((item) => item.industry)).toEqual([
      "食品饮料", "电力设备", "医药生物", "银行", "电子",
    ]);
    const other = result[5];
    expect(other.industry).toBe("其他");
    expect(other.isOther).toBe(true);
    // 0.05 + 0.02
    expect(other.weight).toBeCloseTo(0.07, 10);
  });

  it("恰好 5 个行业时不出现「其他」", () => {
    const result = topIndustries([
      { industry: "A", weight: 0.3 },
      { industry: "B", weight: 0.2 },
      { industry: "C", weight: 0.15 },
      { industry: "D", weight: 0.1 },
      { industry: "E", weight: 0.08 },
    ]);
    expect(result).toHaveLength(5);
    expect(result.some((item) => item.isOther)).toBe(false);
  });

  it("不足 5 个行业时全部展示", () => {
    const result = topIndustries([
      { industry: "A", weight: 0.3 },
      { industry: "B", weight: 0.2 },
    ]);
    expect(result.map((item) => item.industry)).toEqual(["A", "B"]);
  });

  it("乱序输入也按权重降序", () => {
    const result = topIndustries([
      { industry: "小", weight: 0.01 },
      { industry: "大", weight: 0.5 },
      { industry: "中", weight: 0.2 },
    ]);
    expect(result.map((item) => item.industry)).toEqual(["大", "中", "小"]);
  });

  it("不修改传入的数组", () => {
    const input = [
      { industry: "小", weight: 0.01 },
      { industry: "大", weight: 0.5 },
    ];
    topIndustries(input);
    expect(input.map((item) => item.industry)).toEqual(["小", "大"]);
  });
});

describe("首页行业比重", () => {
  it("展示前五行业与「其他」的占比", () => {
    render(
      <TopIndustries
        exposure={exposure([
          { industry: "食品饮料", weight: 0.3 },
          { industry: "电力设备", weight: 0.2 },
          { industry: "医药生物", weight: 0.15 },
          { industry: "银行", weight: 0.1 },
          { industry: "电子", weight: 0.08 },
          { industry: "计算机", weight: 0.05 },
        ])}
      />,
    );
    expect(screen.getByText("食品饮料")).toBeVisible();
    expect(screen.getByText("其他")).toBeVisible();
    expect(screen.getByText("5.00%")).toBeVisible();
  });

  it("exposure 为 null 时说明原因而不是显示空表", () => {
    render(<TopIndustries exposure={null} />);
    expect(screen.getByText(/没有取到行业暴露数据/)).toBeVisible();
  });

  it("没有行业时不渲染条形", () => {
    render(<TopIndustries exposure={exposure([])} />);
    expect(screen.getByText(/没有可归到行业的持仓/)).toBeVisible();
  });

  it("全部权重为 0 时不因除零出错", () => {
    render(
      <TopIndustries
        exposure={exposure([
          { industry: "A", weight: 0 },
          { industry: "B", weight: 0 },
        ])}
      />,
    );
    expect(screen.getByText("A")).toBeVisible();
    expect(screen.getAllByText("0.00%").length).toBeGreaterThan(0);
  });
});
