import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { PortfolioAnomaly, PortfolioAnomalies } from "../../core/api";
import { AnomalyTimeline } from "./AnomalyTimeline";

const anomaly = (overrides: Partial<PortfolioAnomaly> = {}): PortfolioAnomaly => ({
  code: "600519",
  name: "贵州茅台",
  date: "2026-11-28",
  kind: "notice",
  value: 0,
  note: "关于回购公司股份的公告",
  window: "1m",
  source: "东方财富",
  url: "https://data.eastmoney.com/a.html",
  ...overrides,
});

const data = (overrides: Partial<PortfolioAnomalies> = {}): PortfolioAnomalies => ({
  items: [],
  count: 0,
  notes: [],
  ...overrides,
});

describe("首页异动时间轴", () => {
  it("anomalies 为 null 时不渲染（没要 ≠ 算不出来）", () => {
    const { container } = render(<AnomalyTimeline anomalies={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("没有异动时显示固定文案", () => {
    render(<AnomalyTimeline anomalies={data()} />);
    expect(screen.getByText("本期未检出异动。")).toBeVisible();
  });

  it("按日期倒序分组", () => {
    render(
      <AnomalyTimeline
        anomalies={data({
          items: [
            anomaly({ date: "2026-11-05", note: "较早的公告" }),
            anomaly({ date: "2026-11-28", note: "较晚的公告" }),
          ],
          count: 2,
        })}
      />,
    );
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["2026-11-28", "2026-11-05"]);
  });

  it("行业异动没有日期，单独归组", () => {
    render(
      <AnomalyTimeline
        anomalies={data({
          items: [
            anomaly({ kind: "industry", date: "", name: "食品饮料", value: 0.18, note: "季度涨跌 +18.00%" }),
          ],
          count: 1,
        })}
      />,
    );
    expect(screen.getByRole("heading", { level: 3, name: "行业季度" })).toBeVisible();
  });

  it("公告标题渲染为可点开的原文链接", () => {
    render(<AnomalyTimeline anomalies={data({ items: [anomaly()], count: 1 })} />);
    const link = screen.getByRole("link", { name: "关于回购公司股份的公告" });
    expect(link).toHaveAttribute("href", "https://data.eastmoney.com/a.html");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("非 http 链接不渲染成 href", () => {
    render(
      <AnomalyTimeline
        anomalies={data({ items: [anomaly({ url: "javascript:alert(1)" })], count: 1 })}
      />,
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("关于回购公司股份的公告")).toBeVisible();
  });

  it("公告显示类型标签、标的与来源", () => {
    render(<AnomalyTimeline anomalies={data({ items: [anomaly()], count: 1 })} />);
    expect(screen.getByText("回购")).toBeVisible();
    expect(screen.getByText("贵州茅台")).toBeVisible();
    expect(screen.getByText("· 东方财富")).toBeVisible();
  });

  it("涨跌数字红涨绿跌", () => {
    render(
      <AnomalyTimeline
        anomalies={data({
          items: [
            anomaly({ kind: "price", date: "2026-11-13", name: "涨", value: 0.0586, note: "单日 +5.86%" }),
            anomaly({ kind: "price", date: "2026-11-13", name: "跌", value: -0.0612, note: "单日 -6.12%" }),
          ],
          count: 2,
        })}
      />,
    );
    expect(screen.getByText("5.86%")).toHaveClass("text-red-600");
    expect(screen.getByText("-6.12%")).toHaveClass("text-emerald-600");
  });

  it("筛选芯片按类型过滤", () => {
    render(
      <AnomalyTimeline
        anomalies={data({
          items: [
            anomaly({ note: "一条公告" }),
            anomaly({ kind: "price", date: "2026-11-13", name: "价格标的", value: 0.0586, note: "单日 +5.86%" }),
          ],
          count: 2,
        })}
      />,
    );
    expect(screen.getByText("一条公告")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "价格" }));
    expect(screen.queryByText("一条公告")).not.toBeInTheDocument();
    expect(screen.getByText("价格标的")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "全部" }));
    expect(screen.getByText("一条公告")).toBeVisible();
  });

  it("筛选后无结果时给出说明", () => {
    render(<AnomalyTimeline anomalies={data({ items: [anomaly()], count: 1 })} />);
    fireEvent.click(screen.getByRole("button", { name: "行业" }));
    expect(screen.getByText("该类型下没有异动。")).toBeVisible();
  });

  it("选中的筛选芯片带 aria-pressed", () => {
    render(<AnomalyTimeline anomalies={data({ items: [anomaly()], count: 1 })} />);
    expect(screen.getByRole("button", { name: "全部" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "公告" })).toHaveAttribute("aria-pressed", "false");
  });

  it("展示后端给的筛选说明与免责声明", () => {
    render(
      <AnomalyTimeline
        anomalies={data({
          items: [anomaly()],
          count: 1,
          notes: [
            "公告异动：近 1 月按标题关键词筛选，共 1 条",
            "193 条例行公告未展示",
            "事件与涨跌同时出现只代表时间上的相关性，不构成投资建议。",
          ],
        })}
      />,
    );
    expect(screen.getByText("193 条例行公告未展示")).toBeVisible();
    expect(screen.getByText(/不构成投资建议/)).toBeVisible();
  });
});

describe("首页截取（limit）", () => {
  const many = (kind: "notice" | "price", n: number) =>
    Array.from({ length: n }, (_, i) =>
      kind === "notice"
        ? anomaly({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, note: `公告 ${i + 1}` })
        : anomaly({
            kind: "price",
            date: `2026-11-${String(i + 1).padStart(2, "0")}`,
            name: `标的 ${i + 1}`,
            value: (i + 1) / 100,
            note: `单日 +${i + 1}%`,
          }),
    );

  it("公告按日期倒序保留最近的", () => {
    const items = many("notice", 10);
    render(
      <AnomalyTimeline
        anomalies={data({ items, count: items.length })}
        limit={{ notice: 3, price: 6, industry: 99 }}
      />,
    );
    expect(screen.getByText("公告 10")).toBeVisible();
    expect(screen.getByText("公告 9")).toBeVisible();
    expect(screen.getByText("公告 8")).toBeVisible();
    expect(screen.queryByText("公告 1")).not.toBeInTheDocument();
  });

  it("价格按幅度绝对值降序保留最大的", () => {
    const items = many("price", 10);
    render(
      <AnomalyTimeline
        anomalies={data({ items, count: items.length })}
        limit={{ notice: 6, price: 2, industry: 99 }}
      />,
    );
    // value 从 0.01 递增到 0.10，幅度最大的两条是 0.10 与 0.09
    expect(screen.getByText("标的 10")).toBeVisible();
    expect(screen.getByText("标的 9")).toBeVisible();
    expect(screen.queryByText("标的 1")).not.toBeInTheDocument();
  });

  it("截取后提示未展示条数", () => {
    const items = many("notice", 10);
    render(
      <AnomalyTimeline
        anomalies={data({ items, count: items.length })}
        limit={{ notice: 3, price: 6, industry: 99 }}
      />,
    );
    expect(screen.getByText(/另有/)).toBeVisible();
    expect(screen.getByText("7")).toBeVisible();
    expect(screen.getByText(/完整清单见组合分析页/)).toBeVisible();
  });

  it("不传 limit 时是完整清单，不显示截取提示", () => {
    const items = many("notice", 10);
    render(<AnomalyTimeline anomalies={data({ items, count: items.length })} />);
    expect(screen.getByText("公告 1")).toBeVisible();
    expect(screen.queryByText(/另有/)).not.toBeInTheDocument();
  });

  it("截取在筛选之前：全部与单类型看到同一批", () => {
    const items = [...many("notice", 10), ...many("price", 10)];
    render(
      <AnomalyTimeline
        anomalies={data({ items, count: items.length })}
        limit={{ notice: 2, price: 2, industry: 99 }}
      />,
    );
    const before = screen.getAllByRole("listitem").length;
    fireEvent.click(screen.getByRole("button", { name: "公告" }));
    const noticeOnly = screen.getAllByRole("listitem").length;
    expect(noticeOnly).toBe(2);
    expect(before).toBe(4);
  });
});
