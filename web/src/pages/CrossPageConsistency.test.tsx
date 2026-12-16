/**
 * 跨页数字一致性（PRD §9 第 7 条）。
 *
 * 首页与组合分析页调用同一个接口、拿同一份响应，但各自渲染。
 * 只要有一侧自己重算或用了不同的格式化，页面之间就会出现「同一个数两个值」，
 * 用户会怀疑整个工具。所以这里把关键数字逐项比对。
 *
 * 比对的是**渲染出来的文本**，不是内部状态——用户看到什么才是关键。
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type PortfolioResponse } from "../core/api";
import { HomePage } from "./HomePage";
import { PortfolioPage } from "./PortfolioPage";

const { setOption } = vi.hoisted(() => ({ setOption: vi.fn() }));
vi.mock("echarts", () => ({
  init: () => ({ setOption, resize: vi.fn(), dispose: vi.fn() }),
  graphic: { LinearGradient: class {} },
}));

const SNAPSHOT: PortfolioResponse = {
  month: "2026-11",
  status: "ready",
  weights: { "510300": 0.5, "110022": 0.3, "003095": 0.2 },
  total_return: 0.02454412,
  contributions: [
    { fund_code: "510300", weight: 0.5, period_return: 0.02423768, contribution: 0.01211884, available: true },
    { fund_code: "110022", weight: 0.3, period_return: 0.01435407, contribution: 0.00430622, available: true },
    { fund_code: "003095", weight: 0.2, period_return: 0.04059545, contribution: 0.00811909, available: true },
  ],
  cash_weight: 0,
  unavailable_weight: 0,
  residual_return: 0,
  notes: [],
  errors: [],
  meta: { "510300": { name: "沪深300ETF华泰柏瑞", type: "指数型-股票" } },
  curve: {
    points: [
      { date: "2026-11-02", index: 1 },
      { date: "2026-11-30", index: 1.02454412 },
    ],
    total_return: 0.02454412,
    max_drawdown: -0.052677,
    filled_days: [],
    start: "2026-11-02",
    end: "2026-11-30",
    unavailable_weight: 0,
    notes: [],
  },
  exposure: {
    industries: [
      { industry: "医药生物", weight: 0.1644 },
      { industry: "食品饮料", weight: 0.1278 },
    ],
    coverage: 0.6501,
    uncovered: 0.3499,
    unmapped_weight: 0,
    cash_weight: 0,
    funds: [],
    notes: [],
  },
  anomalies: null,
  attribution: null,
  holdings_detail: null,
  momentum: null,
  fund_profiles: [],
};

function fillAndSubmit(submitLabel: string) {
  fireEvent.click(screen.getByRole("button", { name: "添加基金" }));
  fireEvent.change(screen.getByLabelText("基金代码 1"), { target: { value: "510300" } });
  fireEvent.change(screen.getByLabelText(/^期初权重.* 1$/), { target: { value: "50" } });
  fireEvent.click(screen.getByRole("button", { name: submitLabel }));
}

async function renderBoth() {
  const home = render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );
  fillAndSubmit("生成回顾");
  await screen.findByTestId("home-total-return");
  const homeText = home.container.textContent ?? "";
  home.unmount();

  // 首页已把持仓写进本地存储；清掉后组合页才是空态，两侧从同一份输入出发
  window.localStorage.clear();

  render(
    <MemoryRouter>
      <PortfolioPage />
    </MemoryRouter>,
  );
  fillAndSubmit("确认组合配置");
  await screen.findByRole("heading", { name: "组合概览" });
  const portfolioText = document.body.textContent ?? "";

  return { homeText, portfolioText };
}

describe("首页与组合分析页数字一致", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(api, "fund").mockResolvedValue({
      code: "510300",
      name: "沪深300ETF华泰柏瑞",
      type: "指数型-股票",
    });
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("区间涨跌两侧显示完全相同", async () => {
    const { homeText, portfolioText } = await renderBoth();
    // +2.45% 必须同时出现在两页
    expect(homeText).toContain("+2.45%");
    expect(portfolioText).toContain("+2.45%");
  });

  it("最大回撤两侧显示完全相同", async () => {
    const { homeText, portfolioText } = await renderBoth();
    expect(homeText).toContain("-5.27%");
    expect(portfolioText).toContain("-5.27%");
  });

  it("贡献最大的基金与数值两侧一致", async () => {
    const { homeText, portfolioText } = await renderBoth();
    // 首页的「贡献最大」是 510300 的 +1.21%，组合页的贡献表里同一只也是这个值
    expect(homeText).toContain("+1.21%");
    expect(portfolioText).toContain("+1.21%");
  });

  it("行业权重两侧一致", async () => {
    const { homeText, portfolioText } = await renderBoth();
    expect(homeText).toContain("医药生物");
    expect(portfolioText).toContain("医药生物");
    expect(homeText).toContain("16.44%");
    expect(portfolioText).toContain("16.44%");
  });

  it("两侧用同一份月份与权重", async () => {
    // 两页都要 anomalies（首页截取、组合页给完整清单），但收益口径必须同源，
    // 所以 month 与 weights 必须完全一致。
    const spy = vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    await renderBoth();
    const calls = spy.mock.calls.map((call) => call[0]);
    expect(calls).toHaveLength(2);
    expect(calls[0].month).toBe(calls[1].month);
    expect(calls[0].weights).toEqual(calls[1].weights);
    expect(calls[0].include).toContain("anomalies");
    expect(calls[1].include).toContain("anomalies");
    // 详细解读只在组合页请求；首页保持 30 秒速览，不新增抓取
    expect(calls[0].include).not.toContain("style_detail");
    expect(calls[1].include).toContain("style_detail");
  });
});
