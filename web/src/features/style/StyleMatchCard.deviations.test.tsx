import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import type { FundProfile } from "../../core/api";
import { STORAGE_KEY, profileAgeNotice, type StyleProfile } from "./profile";
import { TIER_CONSTRAINTS } from "./scoring";
import { StyleMatchCard } from "./StyleMatchCard";

function makeProfile(tier: StyleProfile["tier"] = "R2"): StyleProfile {
  return {
    version: 1,
    answers: {},
    scores: { capacity: 40, willingness: 40, behavior: null },
    capacityTier: tier,
    willingnessTier: tier,
    tier,
    tension: null,
    constraints: { ...TIER_CONSTRAINTS[tier], singleFundCap: 40 },
    behaviorLabel: null,
    answeredAt: new Date().toISOString(),
    previous: null,
  };
}

function fund(
  fund_code: string,
  risk_level: number | null,
  equity_exposure: number | null,
): FundProfile {
  return {
    fund_code,
    risk_level,
    risk_basis: {
      vol: risk_level === null ? null : 0.3574,
      max_drawdown: risk_level === null ? null : -0.2255,
      days: risk_level === null ? 100 : 242,
    },
    equity_source: "type_estimate",
    equity_exposure,
    holding_concentration: null,
    holding_concentration_band: null,
  };
}

function renderCard(props: ComponentProps<typeof StyleMatchCard>) {
  return render(
    <MemoryRouter>
      <StyleMatchCard {...props} />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  localStorage.removeItem(STORAGE_KEY);
});

describe("风格适配卡的偏离清单", () => {
  it("组合层说明差值，基金层逐只说明差异及影响，行为提示也点名基金", () => {
    renderCard({
      profile: { ...makeProfile(), behaviorLabel: "下跌时倾向减仓" },
      weights: { "002910": 0.55, "000015": 0.45 },
      profiles: [fund("002910", 5, 0.75), fund("000015", null, null)],
      meta: { "002910": { name: "样本权益基金" } },
    });

    const [risk, equity, concentration, behavior] = screen.getAllByRole("list", {
      name: "影响这项偏离的基金",
    }).map((list) => within(list).getAllByRole("listitem").map((item) => item.textContent));
    expect(risk[0]).toMatch(/样本权益基金（002910）.*风格是狮子.*你的风格（大象）高 3 档.*年化波动 35.74%.*最大回撤 -22.55%.*拉高/);
    expect(equity[0]).toMatch(/样本权益基金（002910）.*按类型估算.*高 35.00 个百分点.*抬高/);
    expect(concentration[0]).toMatch(/样本权益基金（002910）.*超出上限 15.00 个百分点.*组合收益/);
    expect(concentration[1]).toMatch(/000015.*超出上限 5.00 个百分点/);
    expect(behavior).toEqual(risk);
    expect(screen.getByTestId("style-equity-coverage")).toHaveTextContent(/基于 55.00%.*000015/);
    expect(screen.getByTestId("style-behavior-cross")).toHaveTextContent("下跌时倾向减仓");
    expect(screen.getByRole("region", { name: "风格适配" })).not.toHaveTextContent(
      /\bR[1-5]\b|建议买入|卖出|推荐|收益会跑输|应该增加权益/,
    );
  });

  it("保守偏离按权重和距下限的差值找出主要来源", () => {
    renderCard({
      profile: makeProfile("R4"),
      weights: { A: 0.01, B: 0.89, C: 0.1 },
      profiles: [fund("A", 1, 0), fund("B", 1, 0.1), fund("C", 4, 0.8)],
    });

    const [risk, equity] = screen.getAllByRole("list", { name: "影响这项偏离的基金" });
    expect(within(risk).getAllByRole("listitem")[0]).toHaveTextContent("B 占 89.00%");
    expect(within(equity).getAllByRole("listitem")[0]).toHaveTextContent(
      /B 占 89.00%.*下限低 50.00 个百分点/,
    );
    expect(equity).not.toHaveTextContent("C 占");
    expect(screen.getByTestId("style-check-risk")).toHaveTextContent("更保守 3 档");
    expect(screen.queryByTestId("style-behavior-cross")).not.toBeInTheDocument();
  });
});

describe("风格适配卡的降级路径", () => {
  it.each([
    ["无档案", null],
    ["损坏的 JSON", "{"],
    ["档案结构缺失", '{"version":1}'],
    ["档案版本不符", '{"version":2}'],
  ])("%s 都能开始问卷", (_label, storage) => {
    if (storage !== null) localStorage.setItem(STORAGE_KEY, storage);
    renderCard({ weights: { "002910": 1 } });

    expect(screen.getByRole("link", { name: "开始风格问卷" })).toHaveAttribute("href", "/style");
    expect(screen.queryByTestId("style-match-count")).not.toBeInTheDocument();
  });

  it("超过 12 个月的档案显示作答月份，继续使用该档案作匹配", () => {
    const year = new Date().getFullYear() - 2;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...makeProfile(),
      answeredAt: new Date(year, 11, 15).toISOString(),
    }));
    renderCard({ weights: { "002910": 1 }, profiles: [fund("002910", 5, 0.75)] });

    expect(screen.getByText(`问卷是 ${year}-12 做的，情况有变化可以重测。`)).toBeInTheDocument();
    expect(screen.getByTestId("style-check-risk")).toHaveTextContent("敢扛 3 档");
    expect(screen.queryByRole("link", { name: "开始风格问卷" })).not.toBeInTheDocument();
  });

  it("刚满 12 个月时尚未过期，闰日周年落在次年 2 月最后一天", () => {
    const answered = new Date(2024, 1, 29, 12).toISOString();
    expect(profileAgeNotice(answered, new Date(2025, 1, 28, 12))).toBeNull();
    expect(profileAgeNotice(answered, new Date(2025, 1, 28, 12, 0, 1))).toContain("2024-02");
  });

  it("画像全为空时只判断单基上限并明确列出未知敞口", () => {
    renderCard({
      profile: {
        ...makeProfile(),
        constraints: { ...TIER_CONSTRAINTS.R2, singleFundCap: 60 },
      },
      weights: { "002910": 0.5, "000015": 0.5 },
      profiles: [fund("002910", null, null), fund("000015", null, null)],
    });

    expect(screen.getByTestId("style-check-risk")).toHaveTextContent("无法判断");
    expect(screen.getByTestId("style-check-equity")).toHaveTextContent("无法判断");
    expect(screen.getByTestId("style-check-single")).toHaveTextContent("通过");
    expect(screen.getByTestId("style-match-count")).toHaveTextContent(
      "3 项中 1 项通过，2 项无法判断",
    );
    expect(screen.getByTestId("style-equity-coverage")).toHaveTextContent(/暂无可用于合计.*000015/);
    expect(screen.getByText("可判断的项目均在档案范围内。")).toBeInTheDocument();
  });
});
