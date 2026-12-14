import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, type PortfolioResponse } from "../core/api";
import { HomePage } from "./HomePage";

const input = (name: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const button = (name: RegExp | string) => screen.getByRole("button", { name });
const add = () => fireEvent.click(button("添加基金"));

function row(index: number, code: string, value: string, mode = "期初权重") {
  add();
  input(`基金代码 ${index}`, code);
  input(new RegExp(`^${mode}.* ${index}$`), value);
}

function renderHome() {
  return render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );
}

const SNAPSHOT: PortfolioResponse = {
  month: "2026-10",
  status: "ready",
  weights: { "110022": 0.6, "003095": 0.4 },
  total_return: -0.0127,
  contributions: [
    { fund_code: "110022", weight: 0.6, period_return: 0.0398, contribution: 0.0239, available: true },
    { fund_code: "003095", weight: 0.4, period_return: -0.0716, contribution: -0.0286, available: true },
  ],
  cash_weight: 0,
  unavailable_weight: 0,
  residual_return: 0,
  notes: [],
  errors: [],
  meta: {},
  curve: null,
  exposure: null,
  anomalies: null,
  attribution: null,
  holdings_detail: null,
  momentum: null,
  fund_profiles: [],
};

describe("首页", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(api, "fund").mockImplementation(async (code) => ({
      code,
      name: code === "110022" ? "易方达消费行业" : code,
      type: "股票型",
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("默认落在首页，并说明要填什么", () => {
    renderHome();
    expect(screen.getByRole("heading", { name: "我的组合" })).toBeVisible();
    expect(screen.getByText(/还没有基金/)).toBeVisible();
    expect(screen.getByText(/填好上面的持仓/)).toBeVisible();
  });

  it("默认回顾月份是上一个自然月", () => {
    renderHome();
    const now = new Date();
    const prior = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const expected = `${prior.getFullYear()}-${String(prior.getMonth() + 1).padStart(2, "0")}`;
    expect(screen.getByLabelText("回顾月份")).toHaveValue(expected);
  });

  it("未填完时不能提交", () => {
    renderHome();
    add();
    input("基金代码 1", "110022");
    expect(button("生成回顾")).toBeDisabled();
  });

  it("代码非法时给出原因且不提交", () => {
    renderHome();
    row(1, "12345", "60");
    expect(screen.getByText("基金代码应为 6 位数字")).toBeVisible();
    expect(button("生成回顾")).toBeDisabled();
  });

  it("权重合计超过 100% 时拒绝提交", () => {
    renderHome();
    row(1, "110022", "60");
    row(2, "003095", "50");
    expect(screen.getByText("权重合计不能超过 100%")).toBeVisible();
    expect(button("生成回顾")).toBeDisabled();
  });

  it("输入代码后即时显示基金名称", async () => {
    renderHome();
    row(1, "110022", "60");
    expect(await screen.findByText("易方达消费行业")).toBeVisible();
  });

  it("提交后进入加载态并说明在抓什么", async () => {
    vi.spyOn(api, "portfolio").mockImplementation(() => new Promise(() => {}));
    renderHome();
    row(1, "110022", "60");
    fireEvent.click(button("生成回顾"));
    expect(await screen.findByText(/正在抓取 1 只基金/)).toBeVisible();
  });

  it("提交时按契约一次请求取齐四部分", async () => {
    const spy = vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderHome();
    row(1, "110022", "60");
    row(2, "003095", "40");
    fireEvent.click(button("生成回顾"));
    await screen.findByRole("heading", { name: /2026-10 组合回顾/ });
    expect(spy).toHaveBeenCalledWith({
      month: expect.any(String),
      include: ["returns", "curve", "exposure", "anomalies"],
      weights: { "110022": 0.6, "003095": 0.4 },
    });
  });

  it("请求失败时给出原因与重试入口，不留空白卡片", async () => {
    vi.spyOn(api, "portfolio").mockRejectedValueOnce(new Error("无法连接后端服务"));
    renderHome();
    row(1, "110022", "60");
    fireEvent.click(button("生成回顾"));
    expect(await screen.findByText(/没有拿到回顾结果：无法连接后端服务/)).toBeVisible();
    expect(button("重试")).toBeEnabled();
  });

  it("重试会重新发起请求", async () => {
    const spy = vi
      .spyOn(api, "portfolio")
      .mockRejectedValueOnce(new Error("超时"))
      .mockResolvedValueOnce(SNAPSHOT);
    renderHome();
    row(1, "110022", "60");
    fireEvent.click(button("生成回顾"));
    await screen.findByRole("button", { name: "重试" });
    fireEvent.click(button("重试"));
    await screen.findByRole("heading", { name: /2026-10 组合回顾/ });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("输入变化后旧结果被清掉，避免看着过期数字", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderHome();
    row(1, "110022", "60");
    fireEvent.click(button("生成回顾"));
    await screen.findByRole("heading", { name: /2026-10 组合回顾/ });
    input("基金代码 1", "003095");
    expect(screen.queryByRole("heading", { name: /2026-10 组合回顾/ })).not.toBeInTheDocument();
  });
});

describe("首页持仓持久化", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(api, "fund").mockImplementation(async (code) => ({
      code,
      name: code === "110022" ? "易方达消费行业" : code,
      type: "股票型",
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("输入后刷新仍能恢复持仓", async () => {
    const { unmount } = renderHome();
    row(1, "110022", "60");
    row(2, "003095", "40");
    await screen.findByText("易方达消费行业");
    unmount();

    // 模拟刷新：重新挂载首页
    renderHome();
    expect(screen.getByLabelText("基金代码 1")).toHaveValue("110022");
    expect(screen.getByLabelText("基金代码 2")).toHaveValue("003095");
    expect(screen.getByLabelText(/^期初权重.* 1$/)).toHaveValue("60");
  });

  it("恢复的月份与输入方式也一并带出", async () => {
    const { unmount } = renderHome();
    input("输入方式", "amounts");
    row(1, "110022", "4000", "投入金额");
    input("回顾月份", "2026-09");
    await screen.findByText("易方达消费行业");
    unmount();

    renderHome();
    expect(screen.getByLabelText("输入方式")).toHaveValue("amounts");
    expect(screen.getByLabelText("回顾月份")).toHaveValue("2026-09");
    expect(screen.getByLabelText(/^投入金额.* 1$/)).toHaveValue("4000");
  });

  it("存储里是脏数据时回退空态，不白屏", () => {
    window.localStorage.setItem("fund-review:portfolio-draft", "{坏 JSON");
    renderHome();
    expect(screen.getByRole("heading", { name: "我的组合" })).toBeVisible();
    expect(screen.getByText(/还没有基金/)).toBeVisible();
  });

  it("结果态提供查看完整分析的入口", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderHome();
    row(1, "110022", "60");
    fireEvent.click(button("生成回顾"));
    expect(await screen.findByRole("link", { name: "查看完整分析" })).toHaveAttribute(
      "href",
      "/portfolio",
    );
  });
});

describe("首页出结果后收起输入区", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(api, "fund").mockImplementation(async (code) => ({
      code,
      name: code === "110022" ? "易方达消费行业" : code,
      type: "股票型",
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("出结果后输入区收起，只留一行持仓摘要", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderHome();
    row(1, "110022", "60");
    fireEvent.click(button("生成回顾"));
    await screen.findByRole("heading", { name: /2026-10 组合回顾/ });

    expect(screen.getByTestId("portfolio-form")).not.toBeVisible();
    expect(screen.getByText(/1 只基金 · \d{4}-\d{2} · 按比重/)).toBeVisible();
    expect(button("修改持仓")).toBeVisible();
  });

  it("点「修改持仓」后输入区回到展开态，已填内容不丢", async () => {
    vi.spyOn(api, "portfolio").mockResolvedValue(SNAPSHOT);
    renderHome();
    row(1, "110022", "60");
    fireEvent.click(button("生成回顾"));
    await screen.findByRole("heading", { name: /2026-10 组合回顾/ });

    fireEvent.click(button("修改持仓"));

    expect(screen.getByTestId("portfolio-form")).toBeVisible();
    expect(screen.getByLabelText("基金代码 1")).toHaveValue("110022");
    // 结果不因为展开而消失——改持仓是准备下一次提交，不是撤销上一次
    expect(screen.getByRole("heading", { name: /2026-10 组合回顾/ })).toBeVisible();
  });

  it("请求失败时不收起输入区，用户能立刻改", async () => {
    vi.spyOn(api, "portfolio").mockRejectedValue(new Error("后端未启动"));
    renderHome();
    row(1, "110022", "60");
    fireEvent.click(button("生成回顾"));
    await screen.findByRole("alert");

    expect(screen.getByTestId("portfolio-form")).toBeVisible();
  });
});
