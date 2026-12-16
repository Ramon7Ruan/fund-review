/** 单只基金解读卡渲染测试（v0.10 M4）。 */

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FundDiagnosis } from "./diagnose";
import { FundDiagnosisCard } from "./FundDiagnosisCard";

afterEach(cleanup);

function makeHoldings() {
  return {
    quarter: "2026Q3",
    disclosure_scope: "top10" as const,
    source: "fake",
    as_of: null,
    top_holdings: Array.from({ length: 6 }, (_, index) => ({
      code: `60000${index}`,
      name: `样本股票${index}`,
      industry: index === 5 ? "未映射" : "医药生物",
      weight_in_fund: 0.09 - index * 0.01,
      weight_in_portfolio: 0.05 - index * 0.005,
    })),
    industries: [
      { industry: "医药生物", weight_in_fund: 0.39 },
      { industry: "未映射", weight_in_fund: 0.04 },
    ],
    total_weight: 0.43,
    mapped_weight: 0.39,
    unmapped_weight: 0.04,
  };
}

function makeDiagnosis(overrides: Partial<FundDiagnosis> = {}): FundDiagnosis {
  return {
    fund_code: "002910",
    name: "样本基金",
    weight: 0.55,
    risk_level: 5,
    equity_exposure: 0.75,
    volatility: 0.3574,
    maxDrawdown: -0.2255,
    holdingConcentration: { top10_weight: 0.72, top3_industry_share: 0.55 },
    holdingConcentrationBand: "high",
    deviations: [
      {
        kind: "risk",
        status: "over",
        gap: 3,
        label: "风险偏高",
        text: "它在组合里占 55.00%，风格是狮子，比你（大象）高 3 档。按当前权重折算，它把组合加权风险档抬高约 1.65 档。",
      },
      {
        kind: "single",
        status: "over",
        gap: 25,
        label: "单基超标",
        text: "它占组合 55.00%，超过你设的单基上限 30%，超出 25.00 个百分点。",
      },
    ],
    riskContribution: 1.65,
    equityContributionPts: 19.25,
    singleExcessPts: 25,
    isDeviating: true,
    holdingsStatus: "available",
    holdings: makeHoldings(),
    industryComparisons: [
      {
        industry: "医药生物",
        weightInFund: 0.39,
        status: "similar",
        ratio: 0.9,
        volatility: 0.32,
        maxDrawdown: -0.25,
        return1y: -0.03,
        return3m: 0.02,
        days: 242,
        source: "fake",
        missingReason: null,
        fundVolatility: 0.3574,
        fundMaxDrawdown: -0.2255,
        sentence:
          "行业指数近一年波动与这只基金接近（年化波动 32.00% vs 基金 35.74%，最大回撤 -25.00% vs -22.55%）——它的波动与行业整体行情有重合，但披露数据不能证明因果。",
      },
    ],
    summary: "触发 2 项偏离：风险偏高、单基超标。",
    reasons: [
      "它在组合里占 55.00%，风格是狮子，比你（大象）高 3 档。",
      "它占组合 55.00%，超过你设的单基上限 30%，超出 25.00 个百分点。",
    ],
    staticImpact10Pts: 5.5,
    ...overrides,
  };
}

describe("FundDiagnosisCard", () => {
  it("展开的偏离卡包含原因、指标、重仓、行业对照、权重含义与口径", () => {
    render(
      <FundDiagnosisCard
        diagnosis={makeDiagnosis()}
        expanded
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByText("样本基金（002910）")).toBeVisible();
    expect(screen.getByTestId("fund-tag-002910-risk")).toHaveTextContent("风险偏高");
    expect(screen.getByTestId("fund-tag-002910-single")).toHaveTextContent("单基超标");

    expect(screen.getByText("为什么与你的风格不匹配")).toBeVisible();
    expect(screen.getByText(/风格是狮子，比你（大象）高 3 档/)).toBeVisible();

    expect(screen.getByText("关键指标")).toBeVisible();
    expect(screen.getByText("35.74%")).toBeVisible();
    expect(screen.getByText("-22.55%")).toBeVisible();
    expect(screen.getByText("75.00%（按基金类型估算）")).toBeVisible();
    expect(screen.getByText("高（前十大 72.00%）")).toBeVisible();

    expect(screen.getByText(/2026Q3 · 前十大披露，合计 43\.00%/)).toBeVisible();
    expect(screen.getByText("样本股票0")).toBeVisible();
    expect(screen.queryByText("样本股票5")).toBeNull();
    fireEvent.click(screen.getByTestId("fund-holdings-more-002910"));
    expect(screen.getByText("样本股票5")).toBeVisible();
    expect(screen.getAllByText("未映射").length).toBeGreaterThan(0);
    expect(screen.getByText(/行业分布：医药生物 39\.00%；未映射 4\.00%/)).toBeVisible();

    expect(screen.getByText("行业本身在波动吗（近一年，与风险档同窗口）")).toBeVisible();
    expect(screen.getAllByText("医药生物").length).toBeGreaterThan(0);
    expect(screen.getByText("32.00%")).toBeVisible();
    expect(screen.getByText(/医药生物：行业指数近一年波动与这只基金接近/)).toBeVisible();

    expect(screen.getByText("对组合意味着什么")).toBeVisible();
    expect(screen.getByText(/5\.50 个百分点/)).toBeVisible();
    expect(screen.getByText(/\+1\.65 档/)).toBeVisible();
    expect(screen.getByText(/不构成投资建议/)).toBeVisible();
  });

  it("收起时不渲染面板，按钮 aria-expanded 与回调正确", () => {
    const onToggle = vi.fn();
    render(
      <FundDiagnosisCard diagnosis={makeDiagnosis()} expanded={false} onToggle={onToggle} />,
    );
    const toggle = screen.getByTestId("style-fund-toggle-002910");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("style-fund-panel-002910")).toBeNull();
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "no_disclosure",
      "这只基金没有股票持仓披露（债券 / 货币类常见），不做行业穿透。",
    ],
    [
      "unavailable",
      "这只基金的持仓披露暂不可用，无法展示重仓；其余指标照常。",
    ],
    [
      "not_loaded",
      "持仓明细未加载（旧版响应或未请求详细数据）。",
    ],
  ] as const)("持仓缺失状态 %s 使用独立文案", (status, copy) => {
    render(
      <FundDiagnosisCard
        diagnosis={makeDiagnosis({
          isDeviating: false,
          deviations: [],
          holdingsStatus: status,
          holdings: null,
          summary: "风险档与你的风格一致（大象）。",
          reasons: [],
        })}
        expanded
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByText(copy)).toBeVisible();
    expect(screen.getByText("这只基金与你的风格")).toBeVisible();
    expect(screen.getByText("风险档与你的风格一致（大象）。")).toBeVisible();
    expect(screen.getByTestId("fund-tag-002910")).toHaveTextContent("相符");
    expect(screen.queryByText("对组合意味着什么")).toBeNull();
    expect(screen.getByText("行业行情对照只对偏离基金展开。")).toBeVisible();
  });

  it("所有行业均不可比时表格显示数据不足，文案保留缺失原因", () => {
    render(
      <FundDiagnosisCard
        diagnosis={makeDiagnosis({
          industryComparisons: [
            {
              industry: "医药生物",
              weightInFund: 0.39,
              status: "unavailable",
              ratio: null,
              volatility: null,
              maxDrawdown: null,
              return1y: null,
              return3m: null,
              days: 120,
              source: null,
              missingReason: "交易日不足 200 日（120 日），不计算",
              fundVolatility: 0.3574,
              fundMaxDrawdown: -0.2255,
              sentence: "该行业近一年日线数据不足（120 个交易日），暂不能比较行业行情。",
            },
          ],
        })}
        expanded
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getAllByText("数据不足").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/医药生物：该行业近一年日线数据不足/)).toBeVisible();
  });
});
