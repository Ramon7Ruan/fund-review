import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PortfolioAttribution, PenetratedPosition } from "../../core/api";

const { setOption } = vi.hoisted(() => ({ setOption: vi.fn() }));
vi.mock("echarts", () => ({
  init: () => ({ setOption, resize: vi.fn(), dispose: vi.fn() }),
  graphic: { LinearGradient: class {} },
}));

const { AttributionPanel } = await import("./AttributionPanel");

const position = (overrides: Partial<PenetratedPosition> = {}): PenetratedPosition => ({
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

const data = (overrides: Partial<PortfolioAttribution> = {}): PortfolioAttribution => ({
  method: "penetrated",
  total_return: 0.024851,
  total_contribution: 0.013194,
  residual_return: 0.011657,
  reconcile_gap: 0,
  reconciled: true,
  coverage_ok: true,
  coverage_floor: 0.6,
  coverage: 0.79056,
  uncovered: 0.20944,
  stock_count: 37,
  fund_count: 2,
  shown_count: 1,
  hidden_count: 0,
  items: [position()],
  industries: [{ industry: "食品饮料", weight: 0.2192, contribution: 0.0031 }],
  unavailable_items: [],
  quarter_mix: { "2026年1季度股票投资明细": 2 },
  notes: [],
  ...overrides,
});

describe("组合收益拆解", () => {
  it("data 为 null 时说明原因，且不指向可能不存在的报错", () => {
    render(<AttributionPanel data={null} />);
    // 货币/债券基金没有股票持仓，此时 errors 是空的——
    // 文案不能只说「见上方错误提示」，否则用户会去找一个不存在的报错
    expect(screen.getByText(/没有可拆解的结果/)).toBeVisible();
    expect(screen.getByText(/货币、债券基金/)).toBeVisible();
  });

  it("头部标明用的是哪一期披露，读者才能判断数据时点", () => {
    render(<AttributionPanel data={data()} />);
    expect(screen.getByText(/2026Q1 披露/)).toBeVisible();
  });

  it("混了两个披露期时写「披露起」并给只数，不假装只有一期", () => {
    render(
      <AttributionPanel
        data={data({
          quarter_mix: { "2026年3季度股票投资明细": 3, "2026年2季度股票投资明细": 1 },
        })}
      />,
    );
    expect(screen.getByText(/2026Q3 披露起（3 只）/)).toBeVisible();
  });

  it("期次解析不出来时不编标签", () => {
    render(
      <AttributionPanel
        data={data({ quarter_mix: {}, items: [{ ...position(), quarter: "" }] })}
      />,
    );
    // 只断言「期次标签」这种形状不出现，页面别处仍有「只披露前十大」的说明文字
    expect(screen.queryByText(/^\d{4}Q\d 披露/)).not.toBeInTheDocument();
  });

  it("四个指标齐全：收益、分项合计、残差、未解释占比", () => {
    render(<AttributionPanel data={data()} />);
    expect(screen.getByText("组合收益")).toBeVisible();
    expect(screen.getByText("分项合计")).toBeVisible();
    expect(screen.getByText("残差")).toBeVisible();
    expect(screen.getByText("未解释占比")).toBeVisible();
  });

  it("未解释占比按 |残差| ÷ |收益| 显示", () => {
    render(<AttributionPanel data={data()} />);
    // 残差 1.1657% ÷ 收益 2.4851% ≈ 47%
    expect(screen.getByText("47%")).toBeVisible();
  });

  it("未解释占比过半时标黄，提示拆解不可尽信", () => {
    render(<AttributionPanel data={data({ residual_return: 0.02, total_return: 0.024851 })} />);
    const cell = screen.getByText("80%");
    expect(cell).toHaveClass("text-amber-700");
  });

  it("组合收益为 0 时占比给占位而不是 NaN", () => {
    render(<AttributionPanel data={data({ total_return: 0, residual_return: 0 })} />);
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.getByText("—")).toBeVisible();
  });

  it("覆盖率不足时打「覆盖不足」标记，不给绿勾", () => {
    render(
      <AttributionPanel
        data={data({ coverage_ok: false, reconciled: false, coverage: 0.1, uncovered: 0.9 })}
      />,
    );
    const chip = screen.getByText("覆盖不足");
    expect(chip).toHaveClass("text-amber-700");
    // 旧的「对账通过」绿勾必须消失：那个等式恒成立，绿勾是假的
    expect(screen.queryByText(/^通过$/)).not.toBeInTheDocument();
  });

  it("表格展示穿透权重、收益、贡献与超额", () => {
    render(<AttributionPanel data={data()} />);
    expect(screen.getByText("贵州茅台")).toBeVisible();
    expect(screen.getByText("600519")).toBeVisible();
    expect(screen.getByText("5.94%")).toBeVisible();
    expect(screen.getByText("+4.12%")).toBeVisible();
    expect(screen.getByText("+0.24%")).toBeVisible();
  });

  it("涨红跌绿", () => {
    render(
      <AttributionPanel
        data={data({
          items: [
            position({ code: "A", name: "涨的", contribution: 0.01, period_return: 0.05, excess: 0.01 }),
            position({ code: "B", name: "跌的", contribution: -0.01, period_return: -0.05, excess: -0.01 }),
          ],
          shown_count: 2,
        })}
      />,
    );
    expect(screen.getByText("+5.00%")).toHaveClass("text-red-600");
    expect(screen.getByText("-5.00%")).toHaveClass("text-emerald-600");
  });

  it("有隐藏条目时提供展开入口，展开后显示全部", () => {
    const items = Array.from({ length: 20 }, (_, i) =>
      position({ code: `60000${i}`, name: `标的${i}` }),
    );
    render(<AttributionPanel data={data({ items, shown_count: 15, hidden_count: 5 })} />);
    expect(screen.queryByText("标的19")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /展开全部/ }));
    expect(screen.getByText("标的19")).toBeVisible();
    expect(screen.getByRole("button", { name: "收起" })).toBeVisible();
  });

  it("无行情个股单独折叠，默认不展示", () => {
    render(
      <AttributionPanel
        data={data({
          unavailable_items: [position({ code: "999999", name: "无行情", available: false, contribution: null })],
        })}
      />,
    );
    expect(screen.queryByText("无行情")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /1 只无行情个股/ }));
    expect(screen.getByText("无行情")).toBeVisible();
  });

  it("表尾对账行把分项合计与残差并列", () => {
    render(<AttributionPanel data={data()} />);
    expect(screen.getByText("分项合计 + 残差 = 组合收益")).toBeVisible();
  });

  it("口径说明可折叠，第一行始终可见", () => {
    render(<AttributionPanel data={data()} />);
    // summary 里始终能看到最关键的公式
    expect(screen.getByText(/穿透权重 = 基金内权重 × 基金组合权重/)).toBeVisible();
    // 展开后才看到残差与行情口径
    fireEvent.click(screen.getByText(/点开看残差与行情口径/));
    expect(screen.getByText(/公募基金只披露前十大/)).toBeVisible();
    expect(screen.getByText(/不复权口径/)).toBeVisible();
  });

  it("披露期不一致时给出提示", () => {
    render(
      <AttributionPanel
        data={data({
          quarter_mix: { "2026年1季度股票投资明细": 1, "2025年4季度股票投资明细": 1 },
        })}
      />,
    );
    fireEvent.click(screen.getByText(/点开看残差与行情口径/));
    expect(screen.getByText(/持仓来自不同披露期/)).toBeVisible();
  });

  it("瀑布图用 custom series，每根的起点终点由数据决定", () => {
    render(<AttributionPanel data={data()} />);
    const option = setOption.mock.calls.at(-1)?.[0] as {
      series: { type: string; data: number[][] }[];
    };
    expect(option.series).toHaveLength(1);
    expect(option.series[0].type).toBe("custom");
    // 每项是 [序号, 起点, 终点]，不是单值——单值柱画不出累积效果
    expect(option.series[0].data[0]).toHaveLength(3);
    expect(screen.getByTestId("portfolio-waterfall")).toBeVisible();
  });
});
