import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type PortfolioResponse } from "../core/api";
import { STORAGE_KEY as STYLE_STORAGE_KEY } from "../features/style/profile";

// echarts 在 jsdom 里没有 canvas，按 monthly-review 的测试做法打桩
vi.mock("echarts", () => ({
  init: () => ({ setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }),
  graphic: {
    LinearGradient: class {
      stops: unknown[];
      constructor(_x0: number, _y0: number, _x1: number, _y1: number, stops: unknown[]) {
        this.stops = stops;
      }
    },
  },
}));

const { PortfolioPage } = await import("./PortfolioPage");

const SNAPSHOT: PortfolioResponse = {
  month: "2026-10",
  status: "ready",
  weights: { "110022": 0.4, "003095": 0.4, "519674": 0.2 },
  total_return: -0.01270163,
  contributions: [
    {
      fund_code: "110022",
      weight: 0.4,
      period_return: 0.03984064,
      contribution: 0.01593626,
      available: true,
    },
    {
      fund_code: "003095",
      weight: 0.4,
      period_return: -0.07159473,
      contribution: -0.02863789,
      available: true,
    },
    { fund_code: "519674", weight: 0.2, period_return: null, contribution: null, available: false },
  ],
  cash_weight: 0,
  unavailable_weight: 0.2,
  residual_return: 0,
  notes: ["组合曲线为标准复权指数加权，首日归一为 1，与组合收益同口径"],
  errors: ["519674 净值不可用：数据源超时"],
  meta: { "110022": { source: "akshare.eastmoney", dividend_source: "eastmoney", cached: true } },
  curve: {
    points: [
      { date: "2026-10-08", index: 1.0 },
      { date: "2026-10-09", index: 1.012 },
      { date: "2026-10-30", index: 0.98729837 },
    ],
    total_return: -0.01270163,
    max_drawdown: -0.05,
    filled_days: ["2026-10-09"],
    start: "2026-10-08",
    end: "2026-10-30",
    unavailable_weight: 0.2,
    notes: ["以下基金不可用，曲线中该部分按不变处理：519674"],
  },
  exposure: {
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
  },
  anomalies: null,
  attribution: null,
  holdings_detail: null,
  momentum: null,
  fund_profiles: [],
};

function fillPortfolio() {
  fireEvent.click(screen.getByRole("button", { name: "添加基金" }));
  fireEvent.change(screen.getByLabelText("基金代码 1"), { target: { value: "110022" } });
  fireEvent.change(screen.getByLabelText(/^期初权重.* 1$/), { target: { value: "40" } });
  fireEvent.click(screen.getByRole("button", { name: "添加基金" }));
  fireEvent.change(screen.getByLabelText("基金代码 2"), { target: { value: "003095" } });
  fireEvent.change(screen.getByLabelText(/^期初权重.* 2$/), { target: { value: "60" } });
}

function renderPortfolio() {
  return render(
    <MemoryRouter>
      <PortfolioPage />
    </MemoryRouter>,
  );
}

describe("组合分析结果区", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(api, "fund").mockImplementation(async (code) => ({ code, name: code }));
  });
  afterEach(() => vi.restoreAllMocks());

  it("确认后展示组合概览、曲线与行业暴露", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const summary = (await screen.findByRole("heading", { name: "组合概览" })).closest(
      "section",
    )!;
    expect(within(summary).getByText("-1.27%")).toBeVisible();
    expect(within(summary).getByText("-5.00%")).toBeVisible();
    expect(within(summary).getByText("20.00%")).toBeVisible();
    expect(screen.getByRole("heading", { name: "分项贡献" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "行业暴露" })).toBeVisible();
    expect(screen.getByTestId("portfolio-curve")).toBeInTheDocument();
    expect(screen.getByTestId("portfolio-exposure-chart")).toBeInTheDocument();
  });

  it("行业明细逐只标注披露期差异，未映射单列", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const exposure = (await screen.findByRole("heading", { name: "行业暴露" })).closest("section")!;
    expect(within(exposure).getByText("食品饮料")).toBeVisible();
    expect(within(exposure).getByText("未映射")).toBeVisible();
    expect(within(exposure).getByText("2026年3季度股票投资明细")).toBeVisible();
    expect(within(exposure).getByText("2026年1季度股票投资明细")).toBeVisible();
  });

  it("净值与回撤卡片标出组合口径与逐只权重", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const strip = await screen.findByRole("list", { name: "组合口径与各基金权重" });
    const chips = within(strip)
      .getAllByRole("listitem")
      .map((item) => (item.textContent ?? "").replace(/\s+/g, " ").trim());
    expect(chips).toContain("组合口径");
    expect(chips).toContain("110022 40.00%");
    expect(chips).toContain("003095 40.00%");
    // 不可用基金不能混在正常权重里，必须带标记
    expect(chips.some((text) => /^519674 20\.00% ?不可用$/.test(text))).toBe(true);
  });

  it("行业暴露把行业权重与股票权重的差额摊开讲清楚", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const exposure = (await screen.findByRole("heading", { name: "行业暴露" })).closest(
      "section",
    )!;
    // 覆盖 20%、未映射 2% → 落到行业 18%，股票权重 100%，差额 82% = 未映射 2% + 未覆盖 80%
    const reconcile = within(exposure).getByTestId("exposure-reconcile");
    expect(reconcile).toHaveTextContent(/落到行业上的权重\s*18\.00%/);
    expect(reconcile).toHaveTextContent(/组合股票权重\s*100\.00%/);
    expect(reconcile).toHaveTextContent(/差额\s*82\.00%/);
    expect(reconcile).toHaveTextContent(/未映射\s*2\.00%/);
    expect(reconcile).toHaveTextContent(/未覆盖\s*80\.00%/);
  });

  it("不可用基金保留成行并写明原因，不显示为 0", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const contribution = (await screen.findByRole("heading", { name: "分项贡献" })).closest(
      "section",
    )!;
    expect(within(contribution).getByText("519674")).toBeVisible();
    expect(within(contribution).getByText("净值不可用，未计入")).toBeVisible();
    expect(within(contribution).getByText(/净值没取到/)).toBeVisible();
    expect(screen.getByText(/519674 净值不可用：数据源超时/)).toBeVisible();
  });

  it("术语注解可点击展开并收起", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const triggers = await screen.findAllByRole("button", { name: "查看组合区间收益的解释" });
    const trigger = triggers[0];
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAccessibleDescription(/现金收益记 0，净值不可用的基金不重新归一/);
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).not.toHaveAccessibleDescription(/现金收益记 0/);
  });

  it("曲线没有可用交易点时，不给「末值 − 1」这类无意义断语", async () => {
    // 有收益、但两只基金没有共同交易日：curve 存在而 points 为空
    vi.spyOn(api, "portfolio").mockResolvedValue({
      ...SNAPSHOT,
      curve: {
        points: [],
        total_return: 0,
        max_drawdown: 0,
        filled_days: [],
        start: "",
        end: "",
        unavailable_weight: 0,
        notes: ["没有共同首末交易日，无法绘制组合曲线"],
      },
    });
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    // 降级文案要点明「没有曲线」而不是拿 0 去凑一个核对
    expect(await screen.findByText(/没有可共同对齐的交易日/)).toBeVisible();
    expect(screen.queryByText(/末值 − 1/)).toBeNull();
    expect(screen.queryByText(/与区间收益一致/)).toBeNull();
    expect(screen.queryByText(/曲线末值指数/)).toBeNull();
  });

  it("区间为空时标题行给出降级文案，不留「区间  至」", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue({
      ...SNAPSHOT,
      curve: {
        points: [],
        total_return: 0,
        max_drawdown: 0,
        filled_days: [],
        start: "",
        end: "",
        unavailable_weight: 0,
        notes: [],
      },
    });
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    expect(await screen.findByText(/区间不可用（无共同首末交易日）/)).toBeVisible();
    expect(screen.queryByText(/区间\s+至/)).toBeNull();
  });

  it("全部基金不可用时按失败展示，而不是收益为 0", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue({
      ...SNAPSHOT,
      status: "empty",
      total_return: 0,
      unavailable_weight: 1,
      contributions: [
        { fund_code: "110022", weight: 1, period_return: null, contribution: null, available: false },
      ],
      curve: null,
      exposure: null,
    });
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/这不等于「本月收益为 0」/)).toBeVisible();
    expect(screen.getByText(/本次没有组合曲线/)).toBeVisible();
    expect(screen.getByText(/本次没有行业暴露/)).toBeVisible();
  });

  it("分析请求失败给出原因与重试入口", async () => {
    const spy = vi.spyOn(api, "portfolio").mockRejectedValue(new Error("无法连接后端服务"));
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/无法连接后端服务/)).toBeVisible();
    spy.mockResolvedValue(SNAPSHOT);
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("heading", { name: "组合概览" })).toBeVisible();
  });

  it("导出按钮把同一份快照交给后端渲染", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    const report = vi.spyOn(api, "portfolioReport").mockResolvedValue("<!DOCTYPE html>");
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    fireEvent.click(await screen.findByRole("button", { name: "导出 PDF" }));
    await waitFor(() => expect(report).toHaveBeenCalledWith(SNAPSHOT));
  });

  it("窄屏下每张表都在自己的滚动容器里，不把页面撑宽", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    const { container } = renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));
    await screen.findByRole("heading", { name: "组合概览" });

    const tables = screen.getAllByRole("table");
    expect(tables.length).toBeGreaterThanOrEqual(3);
    // min-w-[..] 只在 overflow-x-auto 里才安全：表格自己滚，页面不滚
    for (const table of tables) {
      expect(table.parentElement?.className).toContain("overflow-x-auto");
    }
    // 双栏只在 lg 断点生效，窄屏退回单列（minmax(0,…) 防止内容把栅格撑开）
    expect(container.innerHTML).toContain("lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]");
  });

  it("录入 → 分析可以用键盘完成（原生表单提交）", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    const { container } = renderPortfolio();
    fillPortfolio();

    const form = container.querySelector("form")!;
    const submit = screen.getByRole("button", { name: "确认组合配置" });
    expect(submit).toHaveAttribute("type", "submit");
    // 焦点在表单内按下回车等价于提交，不依赖鼠标事件
    fireEvent.submit(form);

    expect(await screen.findByRole("heading", { name: "组合概览" })).toBeVisible();
  });

  it("风格适配卡前置在页面顶部（组合概览之前）；无档案时给引导入口", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const card = (await screen.findByRole("heading", { name: "风格适配" })).closest("section")!;
    // 无档案：引导卡，不影响本页其余分析
    expect(within(card).getByRole("link", { name: "开始风格问卷" })).toBeVisible();

    const summary = screen.getByRole("heading", { name: "组合概览" }).closest("section")!;
    const contribution = screen.getByRole("heading", { name: "分项贡献" }).closest("section")!;
    const attribution = screen.getByRole("heading", { name: "收益拆解（穿透）" }).closest("section")!;
    const follows = (a: Node, b: Node) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // 显眼位置：页面标题之下、组合概览（分析网格）之前，也在分项贡献与收益拆解之前
    expect(follows(card, summary)).toBe(true);
    expect(follows(card, contribution)).toBe(true);
    expect(follows(card, attribution)).toBe(true);
  });

  it("fund_profiles 带入页面：行业暴露表每只基金出徽章", async () => {
    const withProfiles: PortfolioResponse = {
      ...SNAPSHOT,
      fund_profiles: [
        {
          fund_code: "110022",
          risk_level: 4,
          risk_basis: { vol: 0.1618, max_drawdown: -0.2731, days: 242 },
          equity_exposure: 0.9,
          equity_source: "type_estimate",
          holding_concentration: { top10_weight: 0.72, top3_industry_share: 0.5 },
          holding_concentration_band: "high",
        },
        {
          fund_code: "003095",
          risk_level: 5,
          risk_basis: { vol: 0.3364, max_drawdown: -0.2337, days: 242 },
          equity_exposure: 0.8,
          equity_source: "type_estimate",
          holding_concentration: null,
          holding_concentration_band: null,
        },
      ],
    };
    vi.spyOn(api, "portfolio").mockResolvedValue(withProfiles);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    const badge = await screen.findByTestId("fund-badge-110022");
    expect(badge).toHaveTextContent("狼");
    expect(badge).toHaveTextContent("按类型估算");
    expect(screen.getByTestId("fund-badge-003095")).toHaveTextContent("狮子");
    // 519674 没有画像（不在 fund_profiles 里）→ 不出徽章，但代码照常显示
    expect(screen.queryByTestId("fund-badge-519674")).toBeNull();
    // 页面别处（分项贡献、暴露表）也出现该代码，所以按数量断言而不是取唯一元素
    expect(screen.getAllByText("519674").length).toBeGreaterThan(0);
  });

  it("fund_details 与 industry_context 传入风格适配卡：显示逐只解读与重仓透视", async () => {
    localStorage.setItem(
      STYLE_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        answers: {},
        scores: { capacity: 0, willingness: 0, behavior: null },
        capacityTier: "R1",
        willingnessTier: "R1",
        tier: "R1",
        tension: null,
        constraints: { equityRange: [0, 20], maxDrawdown: 3, singleFundCap: 20 },
        behaviorLabel: null,
        answeredAt: "2026-12-01T10:00:00.000Z",
        previous: null,
      }),
    );
    const withDetails: PortfolioResponse = {
      ...SNAPSHOT,
      meta: {
        ...SNAPSHOT.meta,
        "110022": { name: "样本权益基金" },
      },
      fund_profiles: [
        {
          fund_code: "110022",
          risk_level: 4,
          risk_basis: { vol: 0.1618, max_drawdown: -0.2731, days: 242 },
          equity_exposure: 0.9,
          equity_source: "type_estimate",
          holding_concentration: { top10_weight: 0.72, top3_industry_share: 0.5 },
          holding_concentration_band: "high",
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
                weight_in_portfolio: 0.04,
              },
            ],
            industries: [{ industry: "食品饮料", weight_in_fund: 0.1 }],
            total_weight: 0.1,
            mapped_weight: 0.1,
            unmapped_weight: 0,
          },
        },
        {
          fund_code: "003095",
          holdings_status: "no_disclosure",
          holdings_note: null,
          holdings: null,
        },
        {
          fund_code: "519674",
          holdings_status: "unavailable",
          holdings_note: "抓取失败",
          holdings: null,
        },
      ],
      industry_context: {
        window: { start: "2025-10-31", end: "2026-10-31" },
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
        notes: [],
      },
    };
    vi.spyOn(api, "portfolio").mockResolvedValue(withDetails);
    renderPortfolio();
    fillPortfolio();
    fireEvent.click(screen.getByRole("button", { name: "确认组合配置" }));

    expect(await screen.findByTestId("style-fund-section")).toBeVisible();
    expect(screen.getByTestId("style-top-driver")).toHaveTextContent("样本权益基金");
    const panel = screen.getByTestId("style-fund-panel-110022");
    expect(panel).toHaveTextContent("为什么与你的风格不匹配");
    expect(panel).toHaveTextContent("贵州茅台");
    expect(panel).toHaveTextContent("食品饮料");
    localStorage.removeItem(STYLE_STORAGE_KEY);
  });
});
