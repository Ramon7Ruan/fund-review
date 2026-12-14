/**
 * 组合报告导出组件测试（#37 验收：导出的数字与页面同源）。
 *
 * 断言两件事：点「导出 PDF」把**当前快照原样**交给后端；失败时把原因显示出来，不静默。
 * 打印动作本身（iframe / 浏览器对话框）在 jsdom 里没有意义，打桩掉。
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { downloadHtml, printDocument } from "../../components/ExportReport";
import { api, type PortfolioResponse } from "../../core/api";

vi.mock("../../components/ExportReport", () => ({
  printDocument: vi.fn(),
  downloadHtml: vi.fn(),
}));

const { PortfolioExport } = await import("./PortfolioExport");

const SNAPSHOT: PortfolioResponse = {
  month: "2026-10",
  status: "ready",
  weights: { "110022": 0.5, "003095": 0.5 },
  total_return: 0.1,
  contributions: [
    { fund_code: "110022", weight: 0.5, period_return: 0.1, contribution: 0.05, available: true },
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

describe("组合报告导出", () => {
  afterEach(() => vi.restoreAllMocks());

  it("导出 PDF 时把当前快照原样交给后端", async () => {
    const report = vi.spyOn(api, "portfolioReport").mockResolvedValue("<!DOCTYPE html>");
    render(<PortfolioExport data={SNAPSHOT} />);

    fireEvent.click(screen.getByRole("button", { name: "导出 PDF" }));

    await waitFor(() => expect(report).toHaveBeenCalledWith(SNAPSHOT));
    expect(printDocument).toHaveBeenCalledWith("<!DOCTYPE html>");
  });

  it("下载 HTML 走同一份快照，文件名带月份", async () => {
    vi.spyOn(api, "portfolioReport").mockResolvedValue("<html></html>");
    render(<PortfolioExport data={SNAPSHOT} />);

    fireEvent.click(screen.getByRole("button", { name: "下载 HTML" }));

    await waitFor(() =>
      expect(downloadHtml).toHaveBeenCalledWith("fund-review-portfolio-2026-10.html", "<html></html>"),
    );
  });

  it("后端失败时显示原因，按钮恢复可点", async () => {
    vi.spyOn(api, "portfolioReport").mockRejectedValue(new Error("无法连接后端服务"));
    render(<PortfolioExport data={SNAPSHOT} />);

    fireEvent.click(screen.getByRole("button", { name: "导出 PDF" }));

    expect(await screen.findByText(/无法连接后端服务/)).toBeVisible();
    expect(screen.getByRole("button", { name: "导出 PDF" })).toBeEnabled();
  });
});
