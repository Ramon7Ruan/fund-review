/**
 * 组合行业暴露面板的组件测试（#36 验收：前端要能看懂覆盖范围与披露期差异）。
 *
 * echarts 打桩，只断言「交给 echarts 的数据」与表格/对账文案——
 * 视觉是否好看归设计走查，不在单测里。
 */

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PortfolioExposure } from "../../core/api";

const { setOption } = vi.hoisted(() => ({ setOption: vi.fn() }));

vi.mock("echarts", () => ({
  init: () => ({ setOption, resize: vi.fn(), dispose: vi.fn() }),
}));

const { ExposurePanel } = await import("./ExposurePanel");

const EXPOSURE: PortfolioExposure = {
  industries: [
    { industry: "食品饮料", weight: 0.1 },
    { industry: "医药生物", weight: 0.08 },
    { industry: "未映射", weight: 0.02 },
  ],
  coverage: 0.2,
  uncovered: 0.8,
  unmapped_weight: 0.02,
  cash_weight: 0,
  funds: [
    {
      fund_code: "110022",
      weight: 0.4,
      quarter: "2026年3季度股票投资明细",
      coverage: 0.25,
      available: true,
    },
    {
      fund_code: "003095",
      weight: 0.4,
      quarter: "2026年1季度股票投资明细",
      coverage: 0.25,
      available: true,
    },
    {
      fund_code: "519674",
      weight: 0.2,
      quarter: "",
      coverage: 0,
      available: false,
      note: "净值不可用，权重计入未覆盖部分",
    },
  ],
  notes: ["行业暴露为最近一期披露持仓口径，不等于实时持仓"],
};

describe("组合行业暴露面板", () => {
  it("把行业权重与股票权重的差额摊开讲清楚", () => {
    render(<ExposurePanel exposure={EXPOSURE} />);

    // 覆盖 20% − 未映射 2% = 落到行业 18%；股票权重 100%；差额 82% = 2% + 80%
    const reconcile = screen.getByTestId("exposure-reconcile");
    expect(reconcile).toHaveTextContent(/落到行业上的权重\s*18\.00%/);
    expect(reconcile).toHaveTextContent(/组合股票权重\s*100\.00%/);
    expect(reconcile).toHaveTextContent(/差额\s*82\.00%/);
    expect(reconcile).toHaveTextContent(/未映射\s*2\.00%/);
    expect(reconcile).toHaveTextContent(/未覆盖\s*80\.00%/);
  });

  it("未映射单列，条形图按后端给的权重画", () => {
    render(<ExposurePanel exposure={EXPOSURE} />);

    expect(screen.getByTestId("portfolio-exposure-chart")).toBeInTheDocument();
    const option = setOption.mock.calls.at(-1)?.[0] as {
      series: { data: number[] }[];
      yAxis: { data: string[] };
    };
    // echarts 类目轴自下而上，组件里先反转一次
    expect(option.yAxis.data).toEqual(["未映射", "医药生物", "食品饮料"]);
    expect(option.series[0].data).toEqual([0.02, 0.08, 0.1]);

    const table = screen.getAllByRole("table")[0];
    expect(within(table).getByText("未映射")).toBeVisible();
  });

  it("逐只标注披露期，不可用基金写明原因而不是留空", () => {
    render(<ExposurePanel exposure={EXPOSURE} />);

    const funds = screen.getAllByRole("table")[1];
    expect(within(funds).getByText("2026年3季度股票投资明细")).toBeVisible();
    expect(within(funds).getByText("2026年1季度股票投资明细")).toBeVisible();
    expect(within(funds).getByText("净值不可用，权重计入未覆盖部分")).toBeVisible();
  });
});
