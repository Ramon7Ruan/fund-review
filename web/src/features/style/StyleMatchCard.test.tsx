/**
 * 风格适配卡（v0.9 M4）的渲染测试。
 *
 * 覆盖：
 *   1. 无档案 → 引导卡，不出结果（PRD §6.3：不白屏、不影响本页其他分析）
 *   2. 有档案 → 「3 项中 N 项通过」+ 三项状态 + 偏离条目
 *   3. 画像缺失（旧后端 / 未请求）时能判定的项照常判定，其余「无法判断」
 *   4. 敞口未知时的覆盖率文案：全知时不能出现「空出来的部分是类型未知」
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import type {
  FundDetail,
  FundProfile,
  IndustryContext,
  PortfolioResponse,
} from "../../core/api";

import { StyleMatchCard } from "./StyleMatchCard";
import type { StyleProfile } from "./profile";
import { TIER_CONSTRAINTS, type Tier } from "./scoring";

function fund(overrides: Partial<FundProfile> = {}): FundProfile {
  return {
    fund_code: "110022",
    risk_level: 4,
    risk_basis: { vol: 0.1618, max_drawdown: -0.2731, days: 242 },
    equity_exposure: 0.9,
    equity_source: "type_estimate",
    holding_concentration: { top10_weight: 0.72, top3_industry_share: 0.5 },
    holding_concentration_band: "high",
    ...overrides,
  };
}

function profile(tier: Tier = "R2", overrides: Partial<StyleProfile> = {}): StyleProfile {
  return {
    version: 1,
    answers: {},
    scores: { capacity: 50, willingness: 50, behavior: null },
    capacityTier: tier,
    willingnessTier: tier,
    tier,
    tension: null,
    constraints: { ...TIER_CONSTRAINTS[tier], singleFundCap: 30 },
    behaviorLabel: null,
    answeredAt: "2026-12-01T10:00:00.000Z",
    previous: null,
    ...overrides,
  };
}

function detail(
  fund_code: string,
  industries: { industry: string; weight: number }[] = [
    { industry: "医药生物", weight: 0.3 },
    { industry: "未映射", weight: 0.05 },
  ],
): FundDetail {
  const mapped = industries.filter((item) => item.industry !== "未映射");
  const mappedWeight = mapped.reduce((sum, item) => sum + item.weight, 0);
  const total = industries.reduce((sum, item) => sum + item.weight, 0);
  return {
    fund_code,
    holdings_status: "available",
    holdings_note: null,
    holdings: {
      quarter: "2026Q3",
      disclosure_scope: "top10",
      source: "fake",
      as_of: null,
      top_holdings: industries.map((item, index) => ({
        code: `60000${index}`,
        name: `样本股票${index}`,
        industry: item.industry,
        weight_in_fund: item.weight,
        weight_in_portfolio: item.weight * 0.25,
      })),
      industries: industries.map((item) => ({
        industry: item.industry,
        weight_in_fund: item.weight,
      })),
      total_weight: total,
      mapped_weight: mappedWeight,
      unmapped_weight: total - mappedWeight,
    },
  };
}

function context(items: { industry: string; volatility: number }[]): IndustryContext {
  return {
    window: { start: "2025-10-31", end: "2026-10-31" },
    min_days: 200,
    industries: items.map((item) => ({
      industry: item.industry,
      volatility: item.volatility,
      max_drawdown: -0.2,
      return_1y: 0.03,
      return_3m: 0.01,
      days: 240,
      source: "fake",
      as_of: null,
    })),
    missing: [],
    notes: [],
  };
}

function renderCard(
  weights: Record<string, number>,
  profiles: FundProfile[],
  style: StyleProfile | null,
  extras: {
    meta?: PortfolioResponse["meta"];
    fundDetails?: FundDetail[] | null;
    industryContext?: IndustryContext | null;
  } = {},
) {
  return render(
    <MemoryRouter>
      <StyleMatchCard
        weights={weights}
        profiles={profiles}
        profile={style}
        meta={extras.meta}
        fundDetails={extras.fundDetails}
        industryContext={extras.industryContext}
      />
    </MemoryRouter>,
  );
}

describe("风格适配卡", () => {
  beforeEach(() => window.localStorage.clear());

  it("无档案时降级为引导卡，不出现任何检查结果", () => {
    renderCard({ "110022": 1 }, [fund()], null);

    expect(screen.getByRole("link", { name: "开始风格问卷" })).toBeVisible();
    expect(screen.queryByTestId("style-match-count")).toBeNull();
    expect(screen.queryByTestId("style-check-risk")).toBeNull();
  });

  it("有档案时显示「3 项中 N 项通过」、三项状态与偏离条目", () => {
    // R2（权益 20–40%、单基上限 30%）× 全仓 110022（狼、权益 90%）→ 三项都偏
    renderCard({ "110022": 1 }, [fund()], profile("R2"));

    expect(screen.getByTestId("style-match-count")).toHaveTextContent("3 项中 0 项通过");
    expect(screen.getByTestId("style-check-risk")).toHaveTextContent("高于");
    expect(screen.getByTestId("style-check-equity")).toHaveTextContent("高于");
    expect(screen.getByTestId("style-check-single")).toHaveTextContent("超标");
    // 检查项与偏离条目都会写这句结论；两处都应出现
    expect(screen.getAllByText(/组合比你敢扛 2 档/).length).toBeGreaterThanOrEqual(2);
  });

  it("画像缺失（旧后端）时不抛错，能判定的项照常判定", () => {
    // 25% + 25%：单基（上限 30%）可判定并通过；风险与权益没有画像 → 无法判断
    renderCard({ "110022": 0.25, "003095": 0.25 }, [], profile("R2"));

    expect(screen.getByTestId("style-match-count")).toHaveTextContent(
      "3 项中 1 项通过，2 项无法判断",
    );
    expect(screen.getByTestId("style-check-risk")).toHaveTextContent("无法判断");
    expect(screen.getByTestId("style-check-equity")).toHaveTextContent("无法判断");
  });

  it("敞口全部已知时不出现「空出来的部分是类型未知」", () => {
    renderCard({ "110022": 1 }, [fund({ equity_exposure: 0.3 })], profile("R2"));

    const note = screen.getByTestId("style-equity-coverage");
    expect(note).toHaveTextContent("权益合计基于 100.00% 的权重估算");
    expect(note).toHaveTextContent("全部持仓都有可用的类型映射");
    // 没有未知敞口时，不能自相矛盾地说「空出来的部分是类型未知」
    expect(screen.queryByText(/空出来的部分是类型未知/)).toBeNull();
  });

  it("有未知敞口时写出覆盖率、未知名单与那句说明", () => {
    renderCard(
      { "110022": 0.5, "003095": 0.5 },
      [fund({ equity_exposure: 0.8 }), fund({ fund_code: "003095", equity_exposure: null })],
      profile("R4"),
    );

    const note = screen.getByTestId("style-equity-coverage");
    expect(note).toHaveTextContent("权益合计基于 50.00% 的权重估算");
    expect(note).toHaveTextContent(/敞口未知、未计入合计的基金：003095（50\.00%）/);
    expect(note).toHaveTextContent("空出来的部分是类型未知，不是「没有权益」");
  });

  // #53 独有：档案超过 12 个月仍按已答档案照常展示结果，不退回引导卡；
  // 同时按 #52 的 profileAgeNotice 给出「可以重测」提示，但不阻塞本页分析。
  it("档案超过 12 个月时照常显示结果并提示可重测", () => {
    renderCard(
      { "110022": 1 },
      [fund()],
      profile("R2", { answeredAt: "2024-01-15T00:00:00.000Z" }),
    );

    expect(screen.getByTestId("style-match-count")).toBeVisible();
    expect(screen.queryByRole("link", { name: "开始风格问卷" })).toBeNull();
    expect(screen.getByText(/问卷是 2024-01 做的，情况有变化可以重测/)).toBeVisible();
  });

  it("显眼位置并列展示「你的风格」与「持仓风格」，并给出档位关系", () => {
    // 档案 R2（大象）× 全仓 110022（狼）→ 持仓高出 2 档
    renderCard({ "110022": 1 }, [fund()], profile("R2"));

    expect(screen.getByText("你的风格")).toBeVisible();
    expect(screen.getByText("持仓风格")).toBeVisible();
    expect(screen.getByTestId("style-mine")).toHaveTextContent("大象");
    expect(screen.getByTestId("style-holding")).toHaveTextContent("狼");
    expect(screen.getByTestId("style-verdict")).toHaveTextContent("偏高");
    expect(screen.getByText("比你的风格高 2 档")).toBeVisible();
    // 同一把尺子：两行光谱各自标出「你的风格」与「持仓风格」
    const spectrum = screen.getByTestId("style-spectrum");
    expect(spectrum).toHaveTextContent("企鹅");
    expect(spectrum).toHaveTextContent("狮子");
    expect(spectrum).toHaveTextContent("▲ 你的风格");
    expect(spectrum).toHaveTextContent("▲ 持仓风格");
  });

  it("持仓由多档基金组成时写出构成，并给出同档结论", () => {
    // 0.6×狮子(5) + 0.4×企鹅(1) = 3.4 → 加权 3（猫），与档案 R3 同档
    renderCard(
      { "110022": 0.6, "003095": 0.4 },
      [
        fund({ fund_code: "110022", risk_level: 5, equity_exposure: 0.8 }),
        fund({ fund_code: "003095", risk_level: 1, equity_exposure: 0.05 }),
      ],
      profile("R3"),
    );

    expect(screen.getByTestId("style-holding")).toHaveTextContent("猫");
    expect(screen.getByTestId("style-verdict")).toHaveTextContent("相符");
    expect(screen.getByText("与你的风格同档")).toBeVisible();
    expect(screen.getByText("持仓构成：狮子 60% · 企鹅 40%")).toBeVisible();
  });

  it("画像缺失时持仓风格与结论都显示「无法判断」，不编一个档位", () => {
    renderCard({ "110022": 1 }, [], profile("R2"));

    expect(screen.getByTestId("style-holding")).toHaveTextContent("无法判断");
    expect(screen.getByTestId("style-verdict")).toHaveTextContent("无法判断");
    expect(screen.queryByText("▲ 持仓风格")).toBeNull();
  });

  it("有详细数据时渲染逐只基金解读：偏离展开、相符折叠，顶部给主要来源", async () => {
    renderCard(
      { A: 0.25, B: 0.25 },
      [
        fund({
          fund_code: "A",
          risk_level: 5,
          risk_basis: { vol: 0.3574, max_drawdown: -0.2255, days: 242 },
          equity_exposure: 0.75,
        }),
        fund({
          fund_code: "B",
          risk_level: 2,
          risk_basis: { vol: 0.06, max_drawdown: -0.08, days: 242 },
          equity_exposure: 0.3,
        }),
      ],
      profile("R2"),
      {
        meta: { A: { name: "样本权益基金" }, B: { name: "样本债基" } },
        fundDetails: [
          detail("A"),
          detail("B", [{ industry: "银行", weight: 0.2 }]),
        ],
        industryContext: context([{ industry: "医药生物", volatility: 0.3 }]),
      },
    );

    const section = screen.getByTestId("style-fund-section");
    expect(section).toBeVisible();
    expect(screen.getByTestId("style-top-driver")).toHaveTextContent(
      /主要偏离来源：.*样本权益基金（占 25\.00%，风险偏高）/,
    );

    // 偏离基金 A 默认展开，相符基金 B 默认折叠
    expect(screen.getByTestId("style-fund-panel-A")).toBeVisible();
    expect(screen.getByTestId("style-fund-panel-A")).toHaveTextContent("重仓在哪里");
    expect(screen.getByTestId("style-fund-panel-A")).toHaveTextContent("医药生物");
    expect(screen.getByTestId("style-fund-panel-A")).toHaveTextContent(
      "行业指数近一年波动与这只基金接近",
    );
    expect(screen.queryByTestId("style-fund-panel-B")).toBeNull();
    // 详情区在偏离清单之后
    const deviationHeading = screen.getByRole("heading", { name: "偏离清单" });
    const sectionHeading = screen.getByRole("heading", { name: "逐只基金解读" });
    expect(
      (deviationHeading.compareDocumentPosition(sectionHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
    ).toBe(true);

    // 手动展开相符基金：显示中性正面 summary，不显示行业对照
    fireEvent.click(screen.getByTestId("style-fund-toggle-B"));
    const panelB = screen.getByTestId("style-fund-panel-B");
    expect(panelB).toHaveTextContent("风险档与你的风格一致（大象）");
    expect(panelB).toHaveTextContent("行业行情对照只对偏离基金展开");
    expect(panelB).not.toHaveTextContent("行业本身在波动吗");

    // 收起 A 后，从偏离清单里的基金按钮可以重新展开并定位
    fireEvent.click(screen.getByTestId("style-fund-toggle-A"));
    expect(screen.queryByTestId("style-fund-panel-A")).toBeNull();
    fireEvent.click(screen.getAllByTestId("style-deviation-fund-A")[0]);
    expect(await screen.findByTestId("style-fund-panel-A")).toBeVisible();
  });

  it("没有 fund_details（旧后端）时不渲染详细解读区和顶部来源", () => {
    renderCard(
      { A: 0.25 },
      [fund({ fund_code: "A", risk_level: 5, equity_exposure: 0.75 })],
      profile("R2"),
      { meta: { A: { name: "样本权益基金" } } },
    );

    expect(screen.queryByTestId("style-fund-section")).toBeNull();
    expect(screen.queryByTestId("style-top-driver")).toBeNull();
  });

  it("偏离基金超过 3 只时先展开前 3 只，支持全部展开与全部收起", () => {
    const codes = ["A", "B", "C", "D"];
    renderCard(
      Object.fromEntries(codes.map((code) => [code, 0.2])),
      codes.map((code) =>
        fund({
          fund_code: code,
          risk_level: 5,
          risk_basis: { vol: 0.3574, max_drawdown: -0.2255, days: 242 },
          equity_exposure: 0.8,
        }),
      ),
      profile("R2"),
      {
        fundDetails: codes.map((code) => detail(code)),
        industryContext: context([{ industry: "医药生物", volatility: 0.3 }]),
      },
    );

    for (const code of ["A", "B", "C"]) {
      expect(screen.getByTestId(`style-fund-panel-${code}`)).toBeVisible();
    }
    expect(screen.queryByTestId("style-fund-panel-D")).toBeNull();

    fireEvent.click(screen.getByTestId("style-fund-toggle-all"));
    expect(screen.getByTestId("style-fund-panel-D")).toBeVisible();
    expect(screen.getByTestId("style-fund-toggle-all")).toHaveTextContent("全部收起");

    fireEvent.click(screen.getByTestId("style-fund-toggle-all"));
    expect(screen.queryByTestId("style-fund-panel-A")).toBeNull();
    expect(screen.getByTestId("style-fund-toggle-all")).toHaveTextContent("全部展开");
  });
});
