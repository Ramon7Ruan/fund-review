import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { PortfolioExposure } from "../../core/api";
import { TopIndustries, topIndustries } from "./TopIndustries";

const exposure = (
  industries: { industry: string; weight: number }[],
  override: Partial<PortfolioExposure> = {},
): PortfolioExposure => ({
  industries,
  coverage: industries.reduce((total, item) => total + item.weight, 0),
  uncovered: 0,
  unmapped_weight: 0,
  cash_weight: 0,
  funds: [],
  notes: [],
  ...override,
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
    expect(screen.getByText(/没有落到申万行业的持仓/)).toBeVisible();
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

/**
 * 「未映射」是穿透到了、但没落到申万分类上的权重，不是行业。
 *
 * 下面的数据取自 512880 在 2026-11 的实测形态，也正是评审时发现口径错误的那一组：
 *   coverage 0.9907（含未映射）  uncovered 0.0093  unmapped_weight 0.0226
 * 早先版本渲染成「前 2 个行业合计 99.07%；另有 0.93% 未覆盖，其中 2.26% 未映射」，
 * 2.26% 落在 0.93% 里面，数字自相矛盾。
 */
describe("「未映射」不计入行业", () => {
  const real = exposure(
    [
      { industry: "非银金融", weight: 0.9681 },
      { industry: "未映射", weight: 0.0226 },
    ],
    { coverage: 0.9907, uncovered: 0.0093, unmapped_weight: 0.0226 },
  );

  it("条形图里不出现「未映射」这一行", () => {
    render(<TopIndustries exposure={real} />);
    expect(screen.getByText("非银金融")).toBeVisible();
    expect(screen.queryByText("未映射")).not.toBeInTheDocument();
  });

  it("「前 N 个行业合计」只算真实行业", () => {
    render(<TopIndustries exposure={real} />);
    // 只有 1 个真行业 → 96.81%，不是把未映射也算进去的 99.07%
    expect(screen.queryByText("99.07%")).not.toBeInTheDocument();
    expect(screen.getByTestId("home-industries-note")).toHaveTextContent("前 1 个行业合计");
    expect(screen.getByTestId("home-industries-note")).toHaveTextContent("96.81%");
  });

  it("「落到行业上」取 coverage − 未映射，不是 coverage", () => {
    render(<TopIndustries exposure={real} />);
    const header = screen.getByText(/落到行业上/);
    expect(header).toHaveTextContent("96.81%");
    // coverage 本身不能出现在标题里，否则同一个数被叫了两个名字
    expect(header).not.toHaveTextContent("99.07%");
  });

  it("未映射与未覆盖分开表述，不再写成「未覆盖其中含未映射」", () => {
    render(<TopIndustries exposure={real} />);
    const note = screen.getByTestId("home-industries-note");
    expect(note).toHaveTextContent("2.26%");
    expect(note).toHaveTextContent("0.93%");
    expect(note).not.toHaveTextContent("其中");
  });

  it("未映射为 0 时不出现那句说明", () => {
    render(
      <TopIndustries
        exposure={exposure([{ industry: "银行", weight: 0.6 }], {
          coverage: 0.6,
          uncovered: 0.4,
          unmapped_weight: 0,
        })}
      />,
    );
    expect(screen.getByTestId("home-industries-note")).not.toHaveTextContent(/未映射/);
    expect(screen.getByTestId("home-industries-note")).toHaveTextContent("40.00%");
  });

  it("未覆盖为 0 时不出现那句说明", () => {
    render(
      <TopIndustries
        exposure={exposure(
          [
            { industry: "银行", weight: 0.6 },
            { industry: "未映射", weight: 0.02 },
          ],
          { coverage: 0.62, uncovered: 0, unmapped_weight: 0.02 },
        )}
      />,
    );
    const note = screen.getByTestId("home-industries-note");
    expect(note).toHaveTextContent(/未映射/);
    expect(note).not.toHaveTextContent(/未覆盖/);
  });

  it("只有未映射、没有真实行业时给出准确提示", () => {
    render(
      <TopIndustries
        exposure={exposure([{ industry: "未映射", weight: 0.3 }], {
          coverage: 0.3,
          uncovered: 0.7,
          unmapped_weight: 0.3,
        })}
      />,
    );
    expect(screen.getByText(/没有落到申万行业的持仓/)).toBeVisible();
  });
});
