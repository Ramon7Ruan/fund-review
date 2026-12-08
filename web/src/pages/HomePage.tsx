/**
 * 首页：打开应用看到的第一屏。
 *
 * 定位是「30 秒速览」——回答三个问题：这个月赚还是亏、亏在哪、押注在哪些行业。
 * 深度分析、口径说明与降级排查留在 /portfolio，首页不承担这些。
 *
 * 输入区与 /portfolio 共用 PortfolioInputForm，校验口径只有一份。
 *
 * v0.9 交互调整：出结果后把输入区收起，只留一条摘要。
 * 理由：月度回顾是反复看同一批持仓的月度变化，输入是低频动作。
 * 原先每次进来都先面对一屏表哥，而「回顾」被推到两屏之外——
 * 现在首屏直接是结论，要改持仓再点「修改」。
 * 收起用的是 `hidden` 而不是卸载：输入内容留在 DOM 里，
 * 展开时不必从草稿重建成两行空表。
 */

import { useState } from "react";
import { Link } from "react-router-dom";

import { PeonyMark } from "../components/PeonyMark";
import { api, type PortfolioResponse } from "../core/api";
import { AnomalyTimeline, HOME_LIMIT } from "../features/home/AnomalyTimeline";
import { ContributionHighlights } from "../features/home/ContributionHighlights";
import { HeadlineMetrics } from "../features/home/HeadlineMetrics";
import { MiniCurve } from "../features/home/MiniCurve";
import { TopIndustries } from "../features/home/TopIndustries";
import {
  PortfolioInputForm,
  type PortfolioFormState,
  type PortfolioParsed,
} from "../features/portfolio-input/PortfolioInputForm";
import type { PortfolioDraft } from "../features/portfolio-input/model";
import { loadPortfolioDraft, savePortfolioDraft } from "../features/portfolio-input/storage";

type State =
  | { status: "idle" }
  | { status: "loading"; count: number }
  | { status: "ready"; data: PortfolioResponse }
  | { status: "error"; message: string; draft: PortfolioDraft };

/** 从 meta 里取 `{代码: 名称}`；meta 是宽松字典，取不到就返回空对象。 */
function fundNames(data: PortfolioResponse): Record<string, string> {
  const names: Record<string, string> = {};
  for (const [code, info] of Object.entries(data.meta ?? {})) {
    if (info && typeof info === "object" && "name" in info) {
      const name = (info as { name?: unknown }).name;
      if (typeof name === "string" && name) names[code] = name;
    }
  }
  return names;
}

/** 收起态的一行摘要。只描述「填了什么」，不重复结论。 */
function draftSummary(state: PortfolioFormState | null): string {
  if (!state) return "还没有填持仓";
  const filled = state.rows.filter((row) => row.code.trim()).length;
  const mode = state.mode === "weights" ? "按比重" : "按金额";
  return `${filled} 只基金 · ${state.month} · ${mode}`;
}

export function HomePage() {
  // 只在首帧读一次：之后输入区自己管状态，这里不需要跟着重算
  const [initial] = useState<PortfolioFormState | null>(() => loadPortfolioDraft());
  const [formState, setFormState] = useState<PortfolioFormState | null>(initial);
  const [state, setState] = useState<State>({ status: "idle" });
  // 输入区是否展开。出结果后自动收起，点「修改」再展开。
  const [editing, setEditing] = useState(true);

  async function load(draft: PortfolioDraft, count: number) {
    setState({ status: "loading", count });
    const include: Array<"returns" | "curve" | "exposure" | "anomalies"> = [
      "returns",
      "curve",
      "exposure",
      "anomalies",
    ];
    try {
      const data = await api.portfolio(
        "weights" in draft
          ? { month: draft.month, include, weights: draft.weights }
          : { month: draft.month, include, amounts: draft.amounts, cash: draft.cash },
      );
      setState({ status: "ready", data });
      setEditing(false);
    } catch (error) {
      setState({
        status: "error",
        message: error instanceof Error ? error.message : String(error),
        draft,
      });
      // 失败时把输入区留在展开状态，用户要能立刻改
      setEditing(true);
    }
  }

  function submit(draft: PortfolioDraft, parsed: PortfolioParsed) {
    void load(draft, Object.keys(parsed.weights).length);
  }

  const showForm = editing || state.status === "loading";

  return (
    <div className="space-y-5">
      <header>
        <h1 className="type-title text-ink-900">我的组合</h1>
        <p className="mt-1.5 type-body text-ink-600">
          填入持仓与比重，直接看这个月的涨跌、贡献与行业分布。
        </p>
      </header>

      {/* 收起用 hidden 属性而不是卸载：输入内容留在 DOM 里，展开时不必重建。
          hidden 同时把整块移出可访问性树，读屏不会念一张看不见的表。 */}
      <div hidden={!showForm} data-testid="portfolio-form">
        <PortfolioInputForm
          initial={initial ?? undefined}
          submitLabel="生成回顾"
          submitting={state.status === "loading"}
          onSubmit={submit}
          onStateChange={(next) => {
            setFormState(next);
            savePortfolioDraft(next);
            setState({ status: "idle" });
            setEditing(true);
          }}
        />
      </div>

      {/* 收起态：一行摘要 + 修改入口。比留一张空表干净，也比纯隐藏可发现。 */}
      {!showForm && (
        <div className="card flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <p className="label">当前持仓</p>
            <p className="type-body mt-0.5 text-ink-900">{draftSummary(formState)}</p>
          </div>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="rounded-lg border border-ink-200 px-3 py-1.5 type-body text-ink-700 transition-colors hover:border-ink-300 hover:bg-ink-100"
          >
            修改持仓
          </button>
        </div>
      )}

      {state.status === "idle" && (
        <section className="card py-10 text-center">
          <PeonyMark />
          <p className="mt-2 type-body text-ink-700">填好上面的持仓，点「生成回顾」</p>
          <p className="mt-1 type-caption text-ink-600">
            至少需要一只基金与它的比重；未分配的比重会记为现金。
          </p>
        </section>
      )}

      {state.status === "loading" && (
        <p role="status" aria-live="polite" className="card type-body text-ink-700">
          正在抓取 {state.count} 只基金的净值与披露持仓，通常 10–30 秒。
          首次抓取会慢一些，之后命中缓存。
        </p>
      )}

      {state.status === "error" && (
        <div role="alert" className="card space-y-2 border-amber-200 type-body text-amber-900">
          <p>没有拿到回顾结果：{state.message}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn" onClick={() => void load(state.draft, 0)}>
              重试
            </button>
            <span className="type-caption text-ink-600">
              若提示无法连接后端，请确认 make backend 已启动（默认 8000 端口）。
            </span>
          </div>
        </div>
      )}

      {/* 六项指标：涨跌 / 回撤 / 现金、贡献与拖累、净值走势、行业前五 */}
      {state.status === "ready" && (
        <div className="space-y-5">
          <HeadlineMetrics data={state.data} />
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <ContributionHighlights
              contributions={state.data.contributions}
              names={fundNames(state.data)}
            />
            <MiniCurve curve={state.data.curve} />
          </div>
          <TopIndustries exposure={state.data.exposure} />
          <AnomalyTimeline anomalies={state.data.anomalies} limit={HOME_LIMIT} />

          <div className="flex flex-wrap items-center gap-3">
            <Link to="/portfolio" state={{ portfolio: formState }} className="btn">
              查看完整分析
            </Link>
            <span className="type-caption text-ink-600">
              带同一份持仓进入组合分析页，可看完整贡献表、全部行业、口径说明与报告导出。
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
