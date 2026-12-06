import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { PanelProps } from "../../core/features";
import Panel from "./Panel";

type Result = NonNullable<PanelProps["result"]>;

const anomaly = (overrides: Partial<Record<string, unknown>> = {}) => ({
  code: "600519",
  name: "贵州茅台",
  date: "2026-11-28",
  kind: "notice",
  value: 0,
  note: "关于回购公司股份的公告",
  window: "1y",
  source: "东方财富",
  url: "https://data.eastmoney.com/a.html",
  ...overrides,
});

const result = (overrides: Partial<Result> = {}): Result =>
  ({
    status: "ready",
    data: { anomalies: [], count: 0 },
    notes: [],
    ...overrides,
  }) as Result;

function renderPanel(res: Result | undefined) {
  return render(<Panel result={res} fund={{ code: "110022", name: "x" }} month="2026-11" navSeries={[]} holdings={[]} meta={{}} />);
}

describe("异动清单", () => {
  it("stub 状态保留占位文案", () => {
    renderPanel(result({ status: "stub", notes: ["异动检测尚未接入"] }));
    expect(screen.getByText("异动检测尚未接入")).toBeVisible();
  });

  it("error 状态显示失败原因", () => {
    renderPanel(result({ status: "error", error: "行业日线不可用" }));
    expect(screen.getByText("行业日线不可用")).toBeVisible();
  });

  it("没有异动时显示固定文案", () => {
    renderPanel(result());
    expect(screen.getByText("本期未检出异动。")).toBeVisible();
  });

  it("按窗口分三组展示", () => {
    renderPanel(
      result({
        data: {
          anomalies: [
            anomaly(),
            anomaly({ kind: "industry", window: "1q", name: "食品饮料", note: "季度涨跌 +18.00%", value: 0.18, date: "", url: "", source: "" }),
            anomaly({ kind: "price", window: "1m", name: "古井贡酒", note: "单日涨跌 +5.86%", value: 0.0586, date: "2026-11-13" }),
          ],
          count: 3,
        },
      }),
    );
    expect(screen.getByText("近一年公告")).toBeVisible();
    expect(screen.getByText("近一季行业")).toBeVisible();
    expect(screen.getByText("当月价格")).toBeVisible();
  });

  it("公告标题渲染为可点开的原文链接", () => {
    renderPanel(result({ data: { anomalies: [anomaly()], count: 1 } }));
    const link = screen.getByRole("link", { name: "关于回购公司股份的公告" });
    expect(link).toHaveAttribute("href", "https://data.eastmoney.com/a.html");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("非 http 链接不渲染成 href", () => {
    renderPanel(
      result({
        data: { anomalies: [anomaly({ url: "javascript:alert(1)" })], count: 1 },
      }),
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("关于回购公司股份的公告")).toBeVisible();
  });

  it("上涨用红色、下跌用绿色", () => {
    renderPanel(
      result({
        data: {
          anomalies: [
            anomaly({ kind: "price", window: "1m", note: "涨", value: 0.0586, url: "" }),
            anomaly({ kind: "price", window: "1m", name: "另一只", note: "跌", value: -0.0612, url: "" }),
          ],
          count: 2,
        },
      }),
    );
    expect(screen.getByText("5.86%")).toHaveClass("text-red-600");
    expect(screen.getByText("-6.12%")).toHaveClass("text-emerald-600");
  });

  it("展示来源与免责声明", () => {
    renderPanel(
      result({
        data: { anomalies: [anomaly()], count: 1 },
        notes: [
          "公告异动：共 1 条",
          "1566 条例行公告未展示",
          "事件与涨跌同时出现只代表时间上的相关性，不代表因果关系，不构成投资建议。",
        ],
      }),
    );
    expect(screen.getByText("来源：东方财富")).toBeVisible();
    expect(screen.getByText("1566 条例行公告未展示")).toBeVisible();
    expect(screen.getByText(/不构成投资建议/)).toBeVisible();
  });

  it("条数与实际条数一致", () => {
    renderPanel(
      result({
        data: {
          anomalies: [anomaly(), anomaly({ code: "000858", name: "五粮液" })],
          count: 2,
        },
      }),
    );
    expect(screen.getByText("2 条")).toBeVisible();
  });

  it("空窗口的分组不渲染标题", () => {
    renderPanel(result({ data: { anomalies: [anomaly()], count: 1 } }));
    expect(screen.getByText("近一年公告")).toBeVisible();
    expect(screen.queryByText("近一季行业")).not.toBeInTheDocument();
    expect(screen.queryByText("当月价格")).not.toBeInTheDocument();
  });
});
