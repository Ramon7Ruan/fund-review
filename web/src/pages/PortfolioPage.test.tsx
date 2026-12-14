import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import { api } from "../core/api";
import { PortfolioPage } from "./PortfolioPage";

const input = (name: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const button = (name: RegExp | string) => screen.getByRole("button", { name });
const add = () => fireEvent.click(button("添加基金"));

function row(index: number, code: string, value: string, mode = "期初权重") {
  add();
  input(`基金代码 ${index}`, code);
  input(new RegExp(`^${mode}.* ${index}$`), value);
}

function importCsv(text: string) {
  fireEvent.change(screen.getByLabelText("导入基金 CSV"), {
    target: { files: [new File([text], "portfolio.csv", { type: "text/csv" })] },
  });
}

function renderPortfolio() {
  return render(
    <MemoryRouter>
      <PortfolioPage />
    </MemoryRouter>,
  );
}

describe("组合分析输入", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(api, "fund").mockImplementation(async (code) => ({
      code, name: code === "110022" ? "易方达消费行业" : code, type: "股票型",
    }));
    // 这一组只验输入与校验，分析结果另有测试文件；挂起请求，避免渲染结果区
    vi.spyOn(api, "portfolio").mockImplementation(() => new Promise(() => {}));
  });
  afterEach(() => vi.restoreAllMocks());

  it("从工作台进入组合，并展示空状态", () => {
    render(<MemoryRouter><App /></MemoryRouter>);
    fireEvent.click(screen.getByRole("link", { name: "组合分析" }));
    expect(screen.getByRole("heading", { name: "组合分析" })).toBeVisible();
    expect(screen.getByText(/还没有基金/)).toBeVisible();
    expect(button("确认组合配置")).toBeDisabled();
  });

  it("即时拦截超额、负数与非六位代码", () => {
    renderPortfolio();
    row(1, "110022", "60");
    row(2, "003095", "45");
    expect(screen.getByText("权重合计不能超过 100%")).toBeVisible();
    expect(button("确认组合配置")).toBeDisabled();
    input(/^期初权重.* 2$/, "-1");
    expect(screen.getByText("权重不能为负数")).toBeVisible();
    expect(button("确认组合配置")).toBeDisabled();
    input(/^期初权重.* 2/, "40");
    input("基金代码 2", "3095");
    expect(screen.getByText("基金代码应为 6 位数字")).toBeVisible();
    expect(button("确认组合配置")).toBeDisabled();
  });

  it("检测重复代码并仅按明确操作保留第一条", () => {
    renderPortfolio();
    row(1, "110022", "60");
    row(2, "110022", "10");
    expect(screen.getByText(/基金代码重复/)).toBeVisible();
    expect(button("确认组合配置")).toBeDisabled();
    fireEvent.click(button(/去重/));
    expect(screen.queryByLabelText("基金代码 2")).not.toBeInTheDocument();
    fireEvent.click(button("确认组合配置"));
    expect(screen.getByText("组合配置已确认")).toBeVisible();
    expect(screen.getByText("现金权重 40.00%")).toBeVisible();
    fireEvent.click(button("移除基金 1"));
    expect(screen.queryByText("组合配置已确认")).not.toBeInTheDocument();
  });

  it("导入错误报告所有物理行号，且保留当前表单", async () => {
    renderPortfolio();
    row(1, "110022", "30");
    importCsv("基金代码,权重(%)\n003095,50\n\nabc,40\n003095,-10\n123456,1,2");
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/第 4 行：基金代码应为 6 位数字/)).toBeVisible();
    expect(within(alert).getByText(/第 5 行：基金代码重复.*权重不能为负数/)).toBeVisible();
    expect(within(alert).getByText(/第 6 行：请填写两列/)).toBeVisible();
    expect(screen.getByLabelText("基金代码 1")).toHaveValue("110022");
    expect(screen.queryByRole("button", { name: "应用 CSV" })).not.toBeInTheDocument();
  });

  it("金额导入保留前导零，按投入和现金换算并排除零金额", async () => {
    renderPortfolio();
    importCsv('\uFEFF基金代码,投入金额（元）\r\n"003095",300\r\n110022,100\r\n519674,0');
    fireEvent.click(await screen.findByRole("button", { name: "应用 CSV" }));
    expect(screen.getByLabelText("基金代码 1")).toHaveValue("003095");
    expect(screen.getByLabelText("输入方式")).toHaveValue("amounts");
    input(/期初现金/, "-100");
    expect(screen.getByText("现金金额不能为负数")).toBeVisible();
    expect(button("确认组合配置")).toBeDisabled();
    input(/期初现金/, "100");
    expect(screen.getByText("换算权重 60.00%")).toBeVisible();
    expect(screen.getByText("现金权重 20.00%")).toBeVisible();
    fireEvent.click(button("确认组合配置"));
    const summary = screen.getByText("组合配置已确认").closest("section")!;
    expect(within(summary).getByText("003095")).toBeVisible();
    expect(within(summary).queryByText("519674")).not.toBeInTheDocument();
  });

  it("未知代码或单只基金查询失败不阻塞其他行", async () => {
    vi.mocked(api.fund).mockRejectedValueOnce(new Error("服务不可用"));
    renderPortfolio();
    row(1, "999998", "30");
    row(2, "999999", "20");
    row(3, "110022", "50");
    expect(screen.getAllByText("正在查询基金信息…")).toHaveLength(3);
    expect(await screen.findByText("易方达消费行业")).toBeVisible();
    expect(screen.getAllByText(/基金信息不可用/)).toHaveLength(2);
    expect(screen.getByText(/股票型/)).toBeVisible();
    expect(button("确认组合配置")).toBeEnabled();
  });
});

describe("组合分析页接收首页带过来的持仓", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(api, "fund").mockImplementation(async (code) => ({
      code, name: code === "110022" ? "易方达消费行业" : code, type: "股票型",
    }));
    vi.spyOn(api, "portfolio").mockImplementation(() => new Promise(() => {}));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("router state 里有持仓时回填输入区", () => {
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/portfolio",
            state: {
              portfolio: {
                mode: "weights",
                month: "2026-09",
                cash: "",
                rows: [
                  { id: 0, code: "110022", values: { weights: "60", amounts: "" } },
                  { id: 1, code: "003095", values: { weights: "40", amounts: "" } },
                ],
              },
            },
          },
        ]}
      >
        <PortfolioPage />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("基金代码 1")).toHaveValue("110022");
    expect(screen.getByLabelText("基金代码 2")).toHaveValue("003095");
    expect(screen.getByLabelText("回顾月份")).toHaveValue("2026-09");
  });

  it("没有 router state 时回落到本地存的上次输入", () => {
    window.localStorage.setItem(
      "fund-review:portfolio-draft",
      JSON.stringify({
        version: 1,
        state: {
          mode: "weights",
          month: "2026-10",
          cash: "",
          rows: [{ id: 0, code: "110022", values: { weights: "60", amounts: "" } }],
        },
      }),
    );
    renderPortfolio();
    expect(screen.getByLabelText("基金代码 1")).toHaveValue("110022");
  });

  it("router state 结构不对时不回填，也不报错", () => {
    render(
      <MemoryRouter initialEntries={[{ pathname: "/portfolio", state: { portfolio: { rows: "坏" } } }]}>
        <PortfolioPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/还没有基金/)).toBeVisible();
  });

  it("回填后仍可正常提交", async () => {
    const spy = vi.spyOn(api, "portfolio").mockResolvedValue({
      month: "2026-09",
      status: "ready",
      weights: { "110022": 0.6, "003095": 0.4 },
      total_return: 0.01,
      contributions: [],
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
    });
    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/portfolio",
            state: {
              portfolio: {
                mode: "weights",
                month: "2026-09",
                cash: "",
                rows: [{ id: 0, code: "110022", values: { weights: "60", amounts: "" } }],
              },
            },
          },
        ]}
      >
        <PortfolioPage />
      </MemoryRouter>,
    );
    fireEvent.click(button("确认组合配置"));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][0]).toMatchObject({
      month: "2026-09",
      weights: { "110022": 0.6 },
    });
  });
});
