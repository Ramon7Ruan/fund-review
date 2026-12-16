import { useState } from "react";
import { useLocation } from "react-router-dom";

import { api, type PortfolioResponse } from "../core/api";
import { AnomalyTimeline } from "../features/home/AnomalyTimeline";
import { PortfolioAnalysis } from "../features/portfolio-analysis/PortfolioAnalysis";
import {
  PortfolioInputForm,
  type PortfolioFormState,
  type PortfolioParsed,
} from "../features/portfolio-input/PortfolioInputForm";
import type { PortfolioDraft } from "../features/portfolio-input/model";
import { loadPortfolioDraft } from "../features/portfolio-input/storage";

type AnalysisState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; data: PortfolioResponse }
  | { status: "error"; message: string };
const percent = (ratio: number) => `${(ratio * 100).toFixed(2)}%`;

/** 只取回填需要的字段，其余一律丢弃：router state 可能来自任何地方。 */
function fromRouterState(state: unknown): PortfolioFormState | null {
  if (typeof state !== "object" || state === null) return null;
  const candidate = (state as { portfolio?: unknown }).portfolio;
  if (typeof candidate !== "object" || candidate === null) return null;
  const form = candidate as Partial<PortfolioFormState>;
  if (!Array.isArray(form.rows)) return null;
  return {
    mode: form.mode === "amounts" ? "amounts" : "weights",
    month: typeof form.month === "string" ? form.month : "",
    cash: typeof form.cash === "string" ? form.cash : "",
    rows: form.rows,
  };
}

export function PortfolioPage() {
  const location = useLocation();
  // 首页带过来的持仓优先；否则回落到本地存的上次输入。两者都没有就是空态。
  const [initial] = useState<PortfolioFormState | null>(
    () => fromRouterState(location.state) ?? loadPortfolioDraft(),
  );
  const [confirmed, setConfirmed] = useState<PortfolioDraft>();
  const [confirmedParsed, setConfirmedParsed] = useState<PortfolioParsed>();
  const [analysis, setAnalysis] = useState<AnalysisState>({ status: "idle" });

  /**
   * 一次请求拿齐收益、曲线与行业暴露（契约 6.2 第 3 条：前端不逐只调用 /api/review）。
   * 失败不吞：页面给出原因与重试入口，用户不至于对着一张空卡片猜。
   */
  async function load(draft: PortfolioDraft) {
    setAnalysis({ status: "loading" });
    const include: Array<
      | "returns"
      | "curve"
      | "exposure"
      | "anomalies"
      | "attribution"
      | "holdings_detail"
      | "momentum"
      | "style_detail"
    > = [
      "returns",
      "curve",
      "exposure",
      "anomalies",
      "attribution",
      "holdings_detail",
      "momentum",
      "style_detail",
    ];
    try {
      const data = await api.portfolio(
        "weights" in draft
          ? { month: draft.month, include, weights: draft.weights }
          : { month: draft.month, include, amounts: draft.amounts, cash: draft.cash },
      );
      setAnalysis({ status: "ready", data });
    } catch (error) {
      setAnalysis({
        status: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  function confirm(draft: PortfolioDraft, parsed: PortfolioParsed) {
    setConfirmed(draft);
    setConfirmedParsed(parsed);
    void load(draft);
  }

  return (
    <div className="space-y-4">
      <header>
        <h1 className="type-title text-ink-900">组合分析</h1>
        <p className="mt-1 text-sm text-ink-600">设置回顾月份与期初持仓，核对多只基金在组合中的比重。</p>
      </header>

      {/* 输入区与首页共用同一个组件：校验口径只存在一份 */}
      <PortfolioInputForm
        initial={initial ?? undefined}
        onSubmit={confirm}
        onStateChange={() => {
          // 输入一变就丢掉旧结果：留着上一次的分析结果比空着更容易看错
          setConfirmed(undefined);
          setConfirmedParsed(undefined);
          setAnalysis({ status: "idle" });
        }}
      />

      {confirmed && confirmedParsed && (
        <section className="card" role="status">
          <h2 className="type-h2 text-ink-900">组合配置已确认</h2>
          <p className="my-1 text-sm text-ink-600">{confirmed.month} · 当前页面会话</p>
          <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {Object.entries(confirmedParsed.weights).map(([code, weight]) => (
              <div key={code}>
                <dt className="text-ink-600">{code}</dt>
                <dd className="num">{percent(weight)}</dd>
              </div>
            ))}
            <div>
              <dt className="text-ink-600">现金</dt>
              <dd className="num">{percent(confirmedParsed.cashWeight)}</dd>
            </div>
          </dl>
        </section>
      )}

      {confirmed && analysis.status === "loading" && (
        <p role="status" aria-live="polite" className="card text-sm text-ink-700">
          正在抓取 {Object.keys(confirmedParsed?.weights ?? {}).length} 只基金的净值与披露持仓（并发请求，通常 10–30 秒）。
          首次抓取会慢一些，之后命中缓存。
        </p>
      )}

      {confirmed && analysis.status === "error" && (
        <div role="alert" className="card space-y-2 border-amber-200 text-sm text-amber-900">
          <p>组合分析没有拿到结果：{analysis.message}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn" onClick={() => void load(confirmed)}>
              重试
            </button>
            <span className="type-caption text-ink-600">
              若提示无法连接后端，请确认 make backend 已启动（默认 8000 端口）。
            </span>
          </div>
        </div>
      )}

      {confirmed && analysis.status === "ready" && (
        <>
          <PortfolioAnalysis data={analysis.data} />
          {/* 完整异动清单：首页只给最显著的若干条，这里不截取 */}
          <AnomalyTimeline anomalies={analysis.data.anomalies} />
        </>
      )}
    </div>
  );
}
