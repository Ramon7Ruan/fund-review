/**
 * 匹配纯函数的测试（issue #51 的六条验收标准逐条对应）。
 *
 * 这里只喂纯数据：档案对象手工构造，不经过问卷、不碰 localStorage，
 * 所以用例既是验收，也是这套口径的说明书。
 */

import { describe, expect, it } from "vitest";

import type { FundProfile } from "../../core/api";

import {
  describeFundProfile,
  holdingsFrom,
  matchPortfolio,
  matchPortfolioResponse,
  roundHalfUp,
  type HoldingInput,
} from "./match";
import type { StyleProfile } from "./profile";
import { TIER_CONSTRAINTS, tierIndex, type Tier } from "./scoring";

function makeProfile(tier: Tier, extra: Partial<StyleProfile> = {}): StyleProfile {
  return {
    version: 1,
    answers: {},
    scores: { capacity: 50, willingness: 50, behavior: null },
    capacityTier: tier,
    willingnessTier: tier,
    tier,
    tension: null,
    constraints: { ...TIER_CONSTRAINTS[tier], singleFundCap: 50 },
    behaviorLabel: null,
    answeredAt: "2026-12-01T10:00:00.000Z",
    previous: null,
    ...extra,
  };
}

function holding(
  fund_code: string,
  weight: number,
  risk_level: number | null,
  equity_exposure: number | null,
): HoldingInput {
  return { fund_code, weight, risk_level, equity_exposure };
}

describe("持仓适配匹配", () => {
  it("R4 用户全仓 R1 债券：判「更保守」，不是通过", () => {
    const result = matchPortfolio(makeProfile("R4"), [
      holding("000015", 1, 1, 0.05),
    ]);

    expect(result.risk.status).toBe("under");
    expect(result.risk.portfolioTier).toBe(1);
    expect(result.risk.gap).toBe(-3);
    expect(result.risk.message).toContain("更保守");
    // 偏离清单里必须点名是谁把组合拉偏的
    const risk = result.deviations.find((item) => item.dimension === "risk");
    expect(risk?.drivers[0]).toContain("000015");
    // 权益那项同样是「低于」，不写成一堆「通过」
    expect(result.equity.status).toBe("under");
  });

  it("R2 用户 3×R3 + 1×R1：加权 2.5 → 3，差 1 档在容差内判通过", () => {
    const result = matchPortfolio(makeProfile("R2"), [
      holding("A", 0.25, 3, 0.8),
      holding("B", 0.25, 3, 0.8),
      holding("C", 0.25, 3, 0.8),
      holding("D", 0.25, 1, 0.05),
    ]);

    // (0.25×3×3 + 0.25×1) / 1 = 2.5 → 四舍五入 3
    expect(result.risk.portfolioTier).toBe(3);
    expect(result.risk.gap).toBe(1);
    expect(result.risk.status).toBe("pass");
    expect(result.deviations.some((item) => item.dimension === "risk")).toBe(false);
  });

  it("一只基金敞口为 null 时合计分母缩小，并保留覆盖率与未知名单", () => {
    const holdings = [
      holding("A", 1 / 3, 3, 0.8),
      holding("B", 1 / 3, 3, 0.5),
      holding("C", 1 / 3, 3, null),
    ];
    const result = matchPortfolio(makeProfile("R4"), holdings);

    // (0.8 + 0.5) / 2 = 0.65，而不是 (0.8+0.5+0)/3
    expect(result.equity.equityTotal).toBeCloseTo(0.65, 10);
    expect(result.equity.coverage).toBeCloseTo(2 / 3, 10);
    expect(result.equity.unknownFunds).toEqual([
      { fund_code: "C", weight: expect.closeTo(1 / 3, 10) },
    ]);
    // 已知敞口 65% 落在 R4 的 60%–80% 区间内 → 通过
    expect(result.equity.status).toBe("pass");
  });

  it("行为未作答时不生成行为交叉偏离，作答且组合激进 2 档时才生成", () => {
    const noBehavior = matchPortfolio(makeProfile("R1"), [holding("A", 1, 3, 0.8)]);
    expect(noBehavior.behaviorCross).toBeNull();

    const withBehavior = matchPortfolio(
      makeProfile("R1", { behaviorLabel: "下跌时倾向减仓" }),
      [holding("A", 1, 3, 0.8)],
    );
    expect(withBehavior.risk.status).toBe("over");
    expect(withBehavior.behaviorCross).not.toBeNull();
    expect(withBehavior.behaviorCross?.headline).toContain("下跌时倾向减仓");
    expect(withBehavior.behaviorCross?.dimension).toBe("behavior");
  });

  it("组合加权档恰为 2.5 时四舍五入到 3（不是银行家舍入）", () => {
    const result = matchPortfolio(makeProfile("R3"), [
      holding("A", 0.5, 2, 0.5),
      holding("B", 0.5, 3, 0.5),
    ]);

    expect(roundHalfUp(2.5)).toBe(3);
    expect(result.risk.portfolioTier).toBe(3);
    // 浮点累加也不能把 2.5 舍成 2
    expect(roundHalfUp(0.1 + 0.2 + 2.2)).toBe(3);
  });

  it("单只超标逐只点名，并在通过时给出最高占比", () => {
    const over = matchPortfolio(makeProfile("R4", {
      constraints: { ...TIER_CONSTRAINTS.R4, singleFundCap: 20 },
    }), [holding("A", 0.45, 4, 0.7), holding("B", 0.55, 4, 0.7)]);
    expect(over.single.status).toBe("over");
    // 按权重降序：B 55% 在前
    expect(over.single.breaches.map((item) => item.fund_code)).toEqual(["B", "A"]);
    const single = over.deviations.find((item) => item.dimension === "single");
    expect(single?.drivers).toHaveLength(2);
    expect(single?.drivers[0]).toMatch(/超出上限/);

    const pass = matchPortfolio(makeProfile("R4", {
      constraints: { ...TIER_CONSTRAINTS.R4, singleFundCap: 60 },
    }), [holding("A", 0.45, 4, 0.7), holding("B", 0.55, 4, 0.7)]);
    expect(pass.single.status).toBe("pass");
    expect(pass.single.message).toContain("55.00%");
  });

  it("画像缺失的基金不按 0 档参与加权，整项标「无法判断」", () => {
    const result = matchPortfolio(makeProfile("R3"), [
      holding("A", 0.6, null, null),
      holding("B", 0.4, null, null),
    ]);

    expect(result.risk.status).toBe("unknown");
    expect(result.risk.portfolioTier).toBeNull();
    expect(result.equity.status).toBe("unknown");
    // 无法判断既不算通过也不算失败
    expect(result.passedCount).toBe(result.checks.filter((item) => item.status === "pass").length);
    expect(result.judgedCount).toBe(1);
  });
});

describe("基金画像徽章", () => {
  const profile: FundProfile = {
    fund_code: "110022",
    risk_level: 4,
    risk_basis: { vol: 0.1628, max_drawdown: -0.2731, days: 252 },
    equity_exposure: 0.8,
    equity_source: "type_estimate",
    holding_concentration: { top10_weight: 0.52, top3_industry_share: 0.48 },
    holding_concentration_band: "mid",
  };

  it("徽章写明档位、权益与集中度，并注明权益按类型估算", () => {
    const badge = describeFundProfile(profile);
    expect(badge.text).toBe("狼档 · 权益约 80%（按类型估算） · 持仓集中度中");
    expect(badge.text).toContain("按类型估算");
    expect(badge.title).toContain("年化波动 16.28%");
    expect(badge.title).toContain("按基金类型估算");
  });

  it("三种 null 各说各的：不评级、敞口未知、集中度不可测", () => {
    const badge = describeFundProfile({
      ...profile,
      risk_level: null,
      risk_basis: { vol: null, max_drawdown: null, days: 120 },
      equity_exposure: null,
      holding_concentration: null,
      holding_concentration_band: null,
    });
    expect(badge.tier).toBe("档位待定");
    expect(badge.equity).toBe("权益未知");
    expect(badge.concentration).toBe("持仓集中度不可测");
  });
});

describe("组合响应 → 匹配输入", () => {
  it("权重与画像按代码对齐，缺画像的保留行但字段为 null", () => {
    const holdings = holdingsFrom({ "110022": 0.6, "003095": 0.4 }, [
      {
        fund_code: "110022",
        risk_level: 4,
        risk_basis: { vol: 0.1628, max_drawdown: -0.2731, days: 252 },
        equity_exposure: 0.8,
        equity_source: "type_estimate",
        holding_concentration: null,
        holding_concentration_band: null,
      },
    ]);

    expect(holdings).toHaveLength(2);
    expect(holdings[0]).toMatchObject({ fund_code: "110022", risk_level: 4, equity_exposure: 0.8 });
    expect(holdings[1]).toMatchObject({ fund_code: "003095", risk_level: null, equity_exposure: null });
    expect(tierIndex("R4")).toBe(3);
  });

  it("画像字段整个缺失（旧后端/残缺响应）时不抛错，三项检查全部判「无法判断」", () => {
    // 契约写的是「始终返回」，但真跑起来会缺；这里把 undefined 硬塞进去模拟
    const result = matchPortfolioResponse(makeProfile("R3"), {
      weights: { "110022": 0.4, "003095": 0.4 },
      fund_profiles: undefined as unknown as FundProfile[],
    });

    expect(result.risk.status).toBe("unknown");
    expect(result.equity.status).toBe("unknown");
    // 单基上限不依赖画像，两只都在 50% 以内 → 唯一能判定的一项
    expect(result.single.status).toBe("pass");
    expect(result.passedCount).toBe(1);
    expect(result.judgedCount).toBe(1);
    expect(result.deviations).toHaveLength(0);
  });
});