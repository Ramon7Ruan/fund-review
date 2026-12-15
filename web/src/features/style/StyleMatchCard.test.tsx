/**
 * 风格适配卡（v0.9 M4）的渲染测试。
 *
 * 覆盖：
 *   1. 无档案 → 引导卡，不出结果（PRD §6.3：不白屏、不影响本页其他分析）
 *   2. 有档案 → 「3 项中 N 项通过」+ 三项状态 + 偏离条目
 *   3. 画像缺失（旧后端 / 未请求）时能判定的项照常判定，其余「无法判断」
 *   4. 敞口未知时的覆盖率文案：全知时不能出现「空出来的部分是类型未知」
 */

import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";

import type { FundProfile } from "../../core/api";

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

function renderCard(
  weights: Record<string, number>,
  profiles: FundProfile[],
  style: StyleProfile | null,
) {
  return render(
    <MemoryRouter>
      <StyleMatchCard weights={weights} profiles={profiles} profile={style} />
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
    // R2（权益 20–40%、单基上限 30%）× 全仓 110022（狼档、权益 90%）→ 三项都偏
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
});
