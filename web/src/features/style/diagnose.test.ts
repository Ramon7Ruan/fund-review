/**
 * 逐只基金解读纯函数测试（v0.10 M3）。
 *
 * 重点验证 PRD §5 的数值口径与文案边界：贡献可核对、排序规则透明、
 * 行业对照阈值精确、缺失不按 0、文案不越界。
 */

import { describe, expect, it } from "vitest";

import type {
  FundDetail,
  FundProfile,
  IndustryContext,
  IndustryContextItem,
} from "../../core/api";

import { diagnosePortfolio, type FundDiagnosis } from "./diagnose";
import type { StyleProfile } from "./profile";
import { TIER_CONSTRAINTS, tierIndex, type Tier } from "./scoring";

function makeProfile(tier: Tier = "R2", cap = 30): StyleProfile {
  return {
    version: 1,
    answers: {},
    scores: { capacity: 50, willingness: 50, behavior: null },
    capacityTier: tier,
    willingnessTier: tier,
    tier,
    tension: null,
    constraints: { ...TIER_CONSTRAINTS[tier], singleFundCap: cap },
    behaviorLabel: null,
    answeredAt: "2026-12-01T10:00:00.000Z",
    previous: null,
  };
}

function fund(
  fund_code: string,
  risk_level: number | null,
  equity_exposure: number | null,
  vol: number | null = 0.3574,
  max_drawdown: number | null = -0.2255,
): FundProfile {
  return {
    fund_code,
    risk_level,
    risk_basis: { vol, max_drawdown, days: 242 },
    equity_exposure,
    equity_source: "type_estimate",
    holding_concentration: null,
    holding_concentration_band: null,
  };
}

function detail(
  fund_code: string,
  industries: { industry: string; weight: number }[],
  status: FundDetail["holdings_status"] = "available",
): FundDetail {
  if (status !== "available") {
    return {
      fund_code,
      holdings_status: status,
      holdings_note: status === "unavailable" ? "抓取失败" : null,
      holdings: null,
    };
  }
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
        name: `股票${index}`,
        industry: item.industry,
        weight_in_fund: item.weight,
        weight_in_portfolio: item.weight * 0.5,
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

function context(
  items: Partial<IndustryContextItem>[],
  missing: { industry: string; reason: string }[] = [],
): IndustryContext {
  return {
    window: { start: "2025-10-31", end: "2026-10-31" },
    min_days: 200,
    industries: items.map((item) => ({
      industry: item.industry ?? "医药生物",
      volatility: item.volatility ?? null,
      max_drawdown: item.max_drawdown ?? null,
      return_1y: item.return_1y ?? null,
      return_3m: item.return_3m ?? null,
      days: item.days ?? 242,
      source: "fake",
      as_of: null,
    })),
    missing,
    notes: [],
  };
}

function byCode(items: FundDiagnosis[]): Record<string, FundDiagnosis> {
  return Object.fromEntries(items.map((item) => [item.fund_code, item]));
}

describe("偏离贡献与排序", () => {
  it("风险贡献之和等于未舍入的加权档差", () => {
    const result = diagnosePortfolio(makeProfile("R2", 100), {
      weights: { A: 0.55, B: 0.45 },
      fund_profiles: [fund("A", 5, 0.75), fund("B", 2, 0.3)],
    });
    const map = byCode(result);

    // 加权档 = 0.55×5 + 0.45×2 = 3.65 → 相对档案 2 的未舍入差 = 1.65
    expect(map.A.riskContribution).toBeCloseTo(0.55 * (5 - 2), 10);
    expect(map.B.riskContribution).toBeNull();
    const total = result.reduce((sum, item) => sum + (item.riskContribution ?? 0), 0);
    expect(total).toBeCloseTo(1.65, 10);
  });

  it("权益贡献之和等于加权权益与边界的差值（偏高与偏低两个方向）", () => {
    const over = diagnosePortfolio(makeProfile("R2", 100), {
      weights: { A: 0.55, B: 0.45 },
      fund_profiles: [fund("A", 4, 0.75), fund("B", 4, 0.7)],
    });
    const overContrib = over.reduce((sum, item) => sum + (item.equityContributionPts ?? 0), 0);
    // 加权权益 = 72.75，区间上限 40 → 差 32.75 个百分点
    expect(overContrib).toBeCloseTo(72.75 - 40, 8);
    expect(byCode(over).A.equityContributionPts).toBeCloseTo(0.55 * 35, 8);

    const under = diagnosePortfolio(makeProfile("R4", 100), {
      weights: { A: 0.6, B: 0.4 },
      fund_profiles: [fund("A", 3, 0.1), fund("B", 3, 0.2)],
    });
    const underContrib = under.reduce(
      (sum, item) => sum + (item.equityContributionPts ?? 0),
      0,
    );
    // 加权权益 = 14，区间下限 60 → 差 −46 个百分点
    expect(underContrib).toBeCloseTo(14 - 60, 8);
    expect(byCode(under).A.equityContributionPts).toBeCloseTo(0.6 * (10 - 60), 8);
  });

  it("单基超出仅对超限基金有值，不设上限时全部为 null", () => {
    const withCap = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 0.55, B: 0.45 },
      fund_profiles: [fund("A", 4, 0.4), fund("B", 4, 0.4)],
    });
    const map = byCode(withCap);
    expect(map.A.singleExcessPts).toBeCloseTo(25, 8);
    expect(map.B.singleExcessPts).toBeCloseTo(15, 8);

    const noCap = diagnosePortfolio(makeProfile("R2", 100), {
      weights: { A: 0.55, B: 0.45 },
      fund_profiles: [fund("A", 4, 0.4), fund("B", 4, 0.4)],
    });
    expect(noCap.every((item) => item.singleExcessPts === null)).toBe(true);
  });

  it("偏离基金在前：按触发项数量降序，再按权重降序，最后按代码升序", () => {
    const result = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { C: 0.25, A: 0.4, B: 0.35 },
      fund_profiles: [
        fund("A", 5, 0.8), // 风险 + 权益 + 单基 = 3 项
        fund("B", 5, 0.3), // 风险 + 单基 = 2 项
        fund("C", 2, 0.2), // 相符
      ],
    });

    expect(result.map((item) => item.fund_code)).toEqual(["A", "B", "C"]);
    expect(result.map((item) => item.deviations.length)).toEqual([3, 2, 0]);

    // 权重相同的偏离基金按代码升序
    const tie = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { Z: 0.5, A: 0.5 },
      fund_profiles: [fund("Z", 5, 0.3), fund("A", 5, 0.3)],
    });
    expect(tie.map((item) => item.fund_code)).toEqual(["A", "Z"]);
  });

  it("画像与敞口为 null 时不参与贡献、不按 0 算，也不冒充偏离", () => {
    const result = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 0.25, B: 0.25 },
      fund_profiles: [fund("A", null, null, null, null), fund("B", null, null, null, null)],
    });

    for (const item of result) {
      expect(item.riskContribution).toBeNull();
      expect(item.equityContributionPts).toBeNull();
      expect(item.singleExcessPts).toBeNull();
      expect(item.isDeviating).toBe(false);
      expect(item.summary).toContain("风险档暂不能评级");
      expect(item.summary).toContain("权益敞口未知");
    }
  });
});

describe("原因文案", () => {
  it("风险偏高/偏低、权益偏高/偏低、单基超标与多偏离都给出预期句式", () => {
    const result = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 0.55, B: 0.45 },
      fund_profiles: [fund("A", 5, 0.75), fund("B", 2, 0.3)],
    });
    const map = byCode(result);
    const a = map.A;

    expect(a.isDeviating).toBe(true);
    expect(a.deviations.map((item) => item.label)).toEqual(["风险偏高", "权益偏高", "单基超标"]);
    expect(a.reasons[0]).toMatch(/占 55\.00%.*风格是狮子，比你（大象）高 3 档.*抬高约 1\.65 档/);
    expect(a.reasons[1]).toMatch(/权益敞口约 75\.00%（按基金类型估算）.*上限高 35\.00 个百分点.*抬高约 19\.25 个百分点/);
    expect(a.reasons[2]).toMatch(/占组合 55\.00%.*单基上限 30%.*超出 25\.00 个百分点/);
    expect(a.summary).toBe("触发 3 项偏离：风险偏高、权益偏高、单基超标。");

    // 偏低方向
    const under = diagnosePortfolio(makeProfile("R4", 30), {
      weights: { A: 1 },
      fund_profiles: [fund("A", 2, 0.1)],
    });
    const underItem = byCode(under).A;
    expect(underItem.reasons.join(" ")).toMatch(/风格是大象，比你（狼）低 2 档.*拉低约/);
    expect(underItem.reasons.join(" ")).toMatch(/下限低.*个百分点.*压低约/);

    // 无偏离：中性正面事实，不夸奖
    const match = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 0.25, B: 0.25 },
      fund_profiles: [fund("A", 2, 0.3), fund("B", 2, 0.3)],
    });
    const matching = byCode(match).A;
    expect(matching.isDeviating).toBe(false);
    expect(matching.summary).toBe(
      "风险档与你的风格一致（大象）；权益约 30.00%，在你的区间 20%–40% 内；占组合 25.00%，未超过单基上限 30%。",
    );
    expect(matching.reasons).toEqual([]);
  });

  it("风格名后不带「档」后缀，差值仍以「档」为量词", () => {
    const result = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 0.55, B: 0.45 },
      fund_profiles: [fund("A", 5, 0.75), fund("B", 2, 0.3)],
    });
    const text = result.map((item) => `${item.summary} ${item.reasons.join(" ")}`).join(" ");
    expect(text).not.toMatch(/[企鹅大象猫狼狮子]档/);
    expect(text).toContain("高 3 档");
  });
});

describe("行业对照", () => {
  function industryResult(ratio: number, extra: Partial<IndustryContextItem> = {}) {
    const fundVol = 0.4;
    const industries = [{ industry: "医药生物", weight: 0.8 }];
    const ctx = context(
      [
        {
          industry: "医药生物",
          volatility: fundVol * ratio,
          max_drawdown: -0.25,
          return_1y: 0.05,
          return_3m: 0.01,
          ...extra,
        },
      ],
      [],
    );
    return diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 1 },
      fund_profiles: [fund("A", 5, 0.8, fundVol, -0.3)],
      fund_details: [detail("A", industries)],
      industry_context: ctx,
    })[0];
  }

  it("阈值 0.8 / 0.5 的边界分类精确", () => {
    expect(industryResult(1.0).industryComparisons[0].status).toBe("similar");
    expect(industryResult(0.8).industryComparisons[0].status).toBe("similar");
    expect(industryResult(0.799).industryComparisons[0].status).toBe("lower");
    expect(industryResult(0.5).industryComparisons[0].status).toBe("lower");
    expect(industryResult(0.499).industryComparisons[0].status).toBe("much_lower");
    expect(industryResult(0).industryComparisons[0].status).toBe("much_lower");
  });

  it("行业对照只取前三个已映射行业，未映射不参与", () => {
    const result = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 1 },
      fund_profiles: [fund("A", 5, 0.8, 0.4, -0.3)],
      fund_details: [
        detail("A", [
          { industry: "医药生物", weight: 0.3 },
          { industry: "电子", weight: 0.2 },
          { industry: "电力设备", weight: 0.1 },
          { industry: "银行", weight: 0.08 },
          { industry: "未映射", weight: 0.05 },
        ]),
      ],
      industry_context: context([
        { industry: "医药生物", volatility: 0.3, max_drawdown: -0.2 },
        { industry: "电子", volatility: 0.3, max_drawdown: -0.2 },
        { industry: "电力设备", volatility: 0.3, max_drawdown: -0.2 },
      ]),
    });
    const comparisons = result[0].industryComparisons;
    expect(comparisons.map((item) => item.industry)).toEqual(["医药生物", "电子", "电力设备"]);
  });

  it("行业缺失、交易日不足、基金波动缺失分别给出不可比说明", () => {
    // 行业条目缺失，但 missing 有原因
    const missing = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 1 },
      fund_profiles: [fund("A", 5, 0.8, 0.4, -0.3)],
      fund_details: [detail("A", [{ industry: "医药生物", weight: 0.8 }])],
      industry_context: context([], [{ industry: "医药生物", reason: "接口限流" }]),
    })[0];
    expect(missing.industryComparisons[0].status).toBe("unavailable");
    expect(missing.industryComparisons[0].sentence).toContain("接口限流");

    // 交易日不足 200
    const short = industryResult(0.8, { days: 120 });
    expect(short.industryComparisons[0].status).toBe("unavailable");
    expect(short.industryComparisons[0].sentence).toContain("不足（120 个交易日）");

    // 基金波动缺失：用单基偏离构造 isDeviating
    const noVol = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 1 },
      fund_profiles: [fund("A", null, 0.8, null, null)],
      fund_details: [detail("A", [{ industry: "医药生物", weight: 0.8 }])],
      industry_context: context([
        { industry: "医药生物", volatility: 0.3, max_drawdown: -0.2, days: 242 },
      ]),
    })[0];
    expect(noVol.industryComparisons[0].status).toBe("unavailable");
    expect(noVol.industryComparisons[0].sentence).toContain("缺少可比较的波动数据");

    // 上层 context 未加载
    const notLoaded = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 1 },
      fund_profiles: [fund("A", 5, 0.8, 0.4, -0.3)],
      fund_details: [detail("A", [{ industry: "医药生物", weight: 0.8 }])],
      industry_context: null,
    })[0];
    expect(notLoaded.industryComparisons[0].status).toBe("unavailable");
    expect(notLoaded.industryComparisons[0].sentence).toContain("未加载");
  });

  it("匹配基金不生成行业对照，也不使用未加载的持仓", () => {
    const result = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 0.25, B: 0.25 },
      fund_profiles: [fund("A", 2, 0.3), fund("B", 2, 0.3)],
    });
    expect(result.every((item) => item.industryComparisons.length === 0)).toBe(true);
    expect(result.every((item) => item.holdingsStatus === "not_loaded")).toBe(true);
  });
});

describe("缺失状态与静态折算", () => {
  it("not_loaded / no_disclosure / unavailable / available 分开映射", () => {
    const base = {
      weights: { A: 0.25, B: 0.25, C: 0.25, D: 0.25 },
      fund_profiles: [
        fund("A", 2, 0.3),
        fund("B", 2, 0.3),
        fund("C", 2, 0.3),
        fund("D", 2, 0.3),
      ],
      fund_details: [
        detail("B", [], "no_disclosure"),
        detail("C", [], "unavailable"),
        detail("D", [{ industry: "未映射", weight: 0.2 }]),
      ],
    };
    const map = byCode(diagnosePortfolio(makeProfile("R2", 30), base));
    expect(map.A.holdingsStatus).toBe("not_loaded");
    expect(map.B.holdingsStatus).toBe("no_disclosure");
    expect(map.B.holdings).toBeNull();
    expect(map.C.holdingsStatus).toBe("unavailable");
    expect(map.D.holdingsStatus).toBe("available");
    expect(map.D.holdings?.top_holdings[0].industry).toBe("未映射");
  });

  it("静态权重折算等于权重 × 10 个百分点", () => {
    const result = diagnosePortfolio(makeProfile("R2", 100), {
      weights: { A: 0.55, B: 0.45 },
      fund_profiles: [fund("A", 4, 0.4), fund("B", 4, 0.4)],
    });
    const map = byCode(result);
    expect(map.A.staticImpact10Pts).toBeCloseTo(5.5, 10);
    expect(map.B.staticImpact10Pts).toBeCloseTo(4.5, 10);
  });

  it("全部输出不包含 PRD §5.7 禁用词与因果断言", () => {
    const result = diagnosePortfolio(makeProfile("R2", 30), {
      weights: { A: 0.55, B: 0.45 },
      fund_profiles: [fund("A", 5, 0.75), fund("B", 2, 0.3)],
      fund_details: [
        detail("A", [
          { industry: "医药生物", weight: 0.3 },
          { industry: "电子", weight: 0.2 },
          { industry: "电力设备", weight: 0.1 },
          { industry: "未映射", weight: 0.05 },
        ]),
      ],
      industry_context: context([
        { industry: "医药生物", volatility: 0.3, max_drawdown: -0.2 },
        { industry: "电子", volatility: 0.3, max_drawdown: -0.2 },
        { industry: "电力设备", volatility: 0.3, max_drawdown: -0.2 },
      ]),
    });
    const text = result
      .flatMap((item) => [
        item.summary,
        ...item.reasons,
        ...item.industryComparisons.map((comparison) => comparison.sentence),
      ])
      .join(" ");
    expect(text).not.toMatch(
      /建议|应该|买入|卖出|加仓|减仓|换掉|跑赢|跑输|抄底|避雷|导致|因为/,
    );
    expect(text).not.toContain("R1");
    expect(text).not.toContain("R5");
    expect(tierIndex("R2")).toBe(1);
  });
});
