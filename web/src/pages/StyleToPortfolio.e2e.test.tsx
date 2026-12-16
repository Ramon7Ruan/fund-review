/**
 * v0.9 M6 端到端（#53）：12 题答完 → 结果 → 组合页适配卡 → 刷新后档案仍在。
 *
 * 用组件级 e2e 而非真实浏览器：覆盖跨页 localStorage 与渲染链路，
 * 同时不引入网络与截图依赖。
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type PortfolioResponse } from "../core/api";
import { loadStyleProfile } from "../features/style/profile";
import { PortfolioPage } from "./PortfolioPage";
import { StylePage } from "./StylePage";

vi.mock("echarts", () => ({
  init: () => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }),
  graphic: { LinearGradient: class {} },
}));

const RESPONSE: PortfolioResponse = {
  month: "2026-11",
  status: "ready",
  weights: { "110022": 1 },
  total_return: 0.01,
  contributions: [
    { fund_code: "110022", weight: 1, period_return: 0.01, contribution: 0.01, available: true },
  ],
  cash_weight: 0,
  unavailable_weight: 0,
  residual_return: 0,
  notes: [],
  errors: [],
  meta: { "110022": { name: "易方达消费行业" } },
  curve: null,
  exposure: null,
  anomalies: null,
  attribution: null,
  holdings_detail: null,
  momentum: null,
  fund_profiles: [
    {
      fund_code: "110022",
      risk_level: 4,
      risk_basis: { vol: 0.16, max_drawdown: -0.27, days: 252 },
      equity_exposure: 0.9,
      equity_source: "type_estimate",
      holding_concentration: { top10_weight: 0.45, top3_industry_share: 0.3 },
      holding_concentration_band: "mid",
    },
  ],
  fund_details: [
    {
      fund_code: "110022",
      holdings_status: "available",
      holdings_note: null,
      holdings: {
        quarter: "2026Q3",
        disclosure_scope: "top10",
        source: "fake",
        as_of: null,
        top_holdings: [
          {
            code: "600519",
            name: "贵州茅台",
            industry: "食品饮料",
            weight_in_fund: 0.1,
            weight_in_portfolio: 0.1,
          },
        ],
        industries: [{ industry: "食品饮料", weight_in_fund: 0.1 }],
        total_weight: 0.1,
        mapped_weight: 0.1,
        unmapped_weight: 0,
      },
    },
  ],
  industry_context: {
    window: { start: "2025-11-30", end: "2026-11-30" },
    min_days: 200,
    industries: [
      {
        industry: "食品饮料",
        volatility: 0.12,
        max_drawdown: -0.1,
        return_1y: 0.02,
        return_3m: 0.01,
        days: 240,
        source: "fake",
        as_of: null,
      },
    ],
    missing: [],
    notes: ["行业指数不是基金业绩基准。"],
  },
};

function answerAllQuestions() {
  // 每题选第一个可见选项；行为三题也作答，走完整 12 题路径
  for (let index = 1; index <= 12; index += 1) {
    const group = screen.getByRole("radiogroup");
    const choices = group.querySelectorAll('[role="radio"]');
    fireEvent.click(choices[0]);
    if (index < 12) fireEvent.click(screen.getByRole("button", { name: "下一题" }));
  }
  fireEvent.click(screen.getByRole("button", { name: "生成结果" }));
}

function fillPortfolioAndSubmit() {
  fireEvent.click(screen.getByRole("button", { name: "添加基金" }));
  fireEvent.change(screen.getByLabelText("基金代码 1"), { target: { value: "110022" } });
  fireEvent.change(screen.getByLabelText(/^期初权重.* 1$/), { target: { value: "100" } });
  fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));
}

describe("v0.9 M6 端到端", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(api, "fund").mockImplementation(async (code) => ({ code, name: "易方达消费行业", type: "股票型" }));
    vi.spyOn(api, "portfolio").mockResolvedValue(RESPONSE);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("12 题答完生成结果后，组合页出现适配卡，刷新后档案仍在", async () => {
    const style = render(
      <MemoryRouter>
        <StylePage />
      </MemoryRouter>,
    );
    answerAllQuestions();

    const saved = loadStyleProfile();
    expect(saved).not.toBeNull();
    expect(saved?.tier).toBeTruthy();
    style.unmount();

    const portfolio = render(
      <MemoryRouter>
        <PortfolioPage />
      </MemoryRouter>,
    );
    fillPortfolioAndSubmit();
    expect(await screen.findByRole("heading", { name: "风格适配" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "开始风格问卷" })).not.toBeInTheDocument();
    expect(screen.getAllByText(/组合比你/)[0]).toBeVisible();
    // v0.10：详细解读随 style_detail 返回，偏离基金默认展开到重仓与行业对照
    expect(screen.getByTestId("style-fund-section")).toBeVisible();
    const panel = screen.getByTestId("style-fund-panel-110022");
    expect(panel).toHaveTextContent("为什么与你的风格不匹配");
    expect(panel).toHaveTextContent("贵州茅台");
    expect(panel).toHaveTextContent("行业本身在波动吗");
    portfolio.unmount();

    // 刷新等价于重新挂载：档案应从 localStorage 读回，不是空态引导
    render(
      <MemoryRouter>
        <PortfolioPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(loadStyleProfile()?.answeredAt).toBe(saved?.answeredAt));
    expect(screen.queryByRole("link", { name: "开始风格问卷" })).not.toBeInTheDocument();
  });
});
