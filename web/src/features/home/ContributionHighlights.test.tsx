import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { PortfolioContribution } from "../../core/api";
import { ContributionHighlights } from "./ContributionHighlights";

const item = (
  fund_code: string,
  contribution: number | null,
  available = true,
  period_return: number | null = contribution,
): PortfolioContribution => ({
  fund_code,
  weight: 0.3,
  period_return,
  contribution,
  available,
});

describe("首页贡献与拖累", () => {
  it("挑出贡献最大与拖累最大的基金", () => {
    render(
      <ContributionHighlights
        contributions={[
          item("110022", 0.0239),
          item("003095", -0.0286),
          item("519674", 0.0051),
        ]}
      />,
    );
    expect(screen.getByTestId("home-best-contribution")).toHaveTextContent("+2.39%");
    expect(screen.getByTestId("home-worst-contribution")).toHaveTextContent("-2.86%");
    expect(screen.getByText("110022")).toBeVisible();
    expect(screen.getByText("003095")).toBeVisible();
  });

  it("全部为正时仍给出两个极值", () => {
    render(
      <ContributionHighlights
        contributions={[item("110022", 0.0239), item("003095", 0.0051)]}
      />,
    );
    expect(screen.getByTestId("home-best-contribution")).toHaveTextContent("+2.39%");
    expect(screen.getByTestId("home-worst-contribution")).toHaveTextContent("+0.51%");
  });

  it("只有一只基金时不重复展示同一只", () => {
    render(<ContributionHighlights contributions={[item("110022", 0.0239)]} />);
    expect(screen.getByTestId("home-best-contribution")).toBeVisible();
    expect(screen.queryByTestId("home-worst-contribution")).not.toBeInTheDocument();
  });

  it("不可用基金不参与排序", () => {
    render(
      <ContributionHighlights
        contributions={[
          item("110022", 0.0239),
          item("003095", -0.0286),
          item("519674", null, false, null),
        ]}
      />,
    );
    expect(screen.queryByText("519674")).not.toBeInTheDocument();
    expect(screen.getByTestId("home-worst-contribution")).toHaveTextContent("-2.86%");
  });

  it("全部不可用时说明原因而不是显示 0", () => {
    render(
      <ContributionHighlights
        contributions={[item("110022", null, false, null), item("003095", null, false, null)]}
      />,
    );
    expect(screen.getByText(/没有可用的基金收益/)).toBeVisible();
    expect(screen.queryByTestId("home-best-contribution")).not.toBeInTheDocument();
  });

  it("空组合不炸", () => {
    render(<ContributionHighlights contributions={[]} />);
    expect(screen.getByText(/没有可用的基金收益/)).toBeVisible();
  });
});

describe("标签跟随数值符号", () => {
  it("全为正时第二名标「贡献最小」而不是「拖累最大」", () => {
    render(
      <ContributionHighlights
        contributions={[item("110022", 0.0162), item("003095", 0.0086)]}
      />,
    );
    expect(screen.getByText("贡献最大")).toBeVisible();
    expect(screen.getByText("贡献最小")).toBeVisible();
    expect(screen.queryByText("拖累最大")).not.toBeInTheDocument();
  });

  it("全为负时第一名标「跌幅最小」而不是「贡献最大」", () => {
    render(
      <ContributionHighlights
        contributions={[item("110022", -0.0086), item("003095", -0.0162)]}
      />,
    );
    expect(screen.getByText("跌幅最小")).toBeVisible();
    expect(screen.getByText("拖累最大")).toBeVisible();
    expect(screen.queryByText("贡献最大")).not.toBeInTheDocument();
  });

  it("一正一负时用常规标签", () => {
    render(
      <ContributionHighlights
        contributions={[item("110022", 0.0162), item("003095", -0.0086)]}
      />,
    );
    expect(screen.getByText("贡献最大")).toBeVisible();
    expect(screen.getByText("拖累最大")).toBeVisible();
  });
});
