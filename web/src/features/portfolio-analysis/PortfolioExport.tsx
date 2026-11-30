/**
 * 组合报告导出。
 *
 * 与单基金导出同一套机制：后端只吐自包含 HTML，PDF 交给浏览器打印引擎，
 * 报告数字取自页面同一份快照，不重新取数。打印/下载的通用动作从
 * components/ExportReport 复用，不在这里再抄一份 iframe 逻辑。
 */

import { useState } from "react";

import { downloadHtml, printDocument } from "../../components/ExportReport";
import { api, type PortfolioResponse } from "../../core/api";

type Mode = "pdf" | "html";

const GHOST_BUTTON =
  "rounded-lg border border-ink-300 px-4 py-2 text-sm font-medium text-ink-700 transition " +
  "hover:border-ink-700 disabled:cursor-not-allowed disabled:text-ink-300";

export function PortfolioExport({ data }: { data: PortfolioResponse }) {
  const [busy, setBusy] = useState<Mode | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleExport(mode: Mode) {
    if (busy) return;
    setBusy(mode);
    setError(null);
    try {
      const documentHtml = await api.portfolioReport(data);
      if (mode === "pdf") {
        printDocument(documentHtml);
      } else {
        downloadHtml(`fund-review-portfolio-${data.month}.html`, documentHtml);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" disabled={busy !== null} onClick={() => handleExport("pdf")}>
          {busy === "pdf" ? "生成中…" : "导出 PDF"}
        </button>
        <button
          type="button"
          className={GHOST_BUTTON}
          disabled={busy !== null}
          onClick={() => handleExport("html")}
        >
          {busy === "html" ? "生成中…" : "下载 HTML"}
        </button>
      </div>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
