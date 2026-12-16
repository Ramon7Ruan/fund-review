/**
 * 后端接口封装。
 * 所有错误统一从 {"error": {"code", "message"}} 取 message，前端只处理一种错误形状。
 */

export type PluginStatus = "ready" | "stub" | "unavailable";
export type ResultStatus = "ready" | "stub" | "error";

export interface PluginMeta {
  id: string;
  title: string;
  version: string;
  status: PluginStatus;
  description: string;
  inputs: string;
  outputs: string;
  owner: string;
  tags: string[];
  error?: string | null;
  load_ms?: number;
}

export interface PluginResult {
  status: ResultStatus;
  title: string;
  data: Record<string, unknown>;
  notes: string[];
  error?: string | null;
}

export interface NavPoint {
  date: string;
  nav: number;
}

export interface Holding {
  code: string;
  name: string;
  weight: number;
  quarter: string;
  industry?: string;
}

export type HoldingChangeStatus = "added" | "removed" | "increased" | "decreased" | "unchanged";

export interface HoldingChange {
  code: string;
  name: string;
  industry: string;
  current_weight: number;
  previous_weight: number;
  delta: number;
  status: HoldingChangeStatus;
}

export interface HoldingCompare {
  current_quarter?: string;
  previous_quarter?: string;
  current_count?: number;
  previous_count?: number;
  note?: string;
}

export interface FundInfo {
  code: string;
  name: string;
  type?: string;
  company?: string;
  cached?: boolean;
  /** 后端明确标注「接口正常但没有名称」或「已降级到本地导入」，前端不再靠字符串比较去猜。 */
  degraded?: boolean;
  /** 实时抓取失败、返回的是过期缓存。 */
  stale?: boolean;
}

export interface ReviewResponse {
  fund: FundInfo;
  month: string;
  nav_series: NavPoint[];
  holdings: Holding[];
  holdings_previous?: Holding[];
  holdings_changes?: HoldingChange[];
  holdings_compare?: HoldingCompare;
  results: Record<string, PluginResult>;
  plugins: PluginMeta[];
  errors: string[];
  meta: Record<string, Record<string, unknown>>;
}

export interface HealthResponse {
  status: string;
  version: string;
  plugins: { total: number; ready: number; stub: number; unavailable: number };
}

/** 组合分析的请求体：weights / amounts 二选一（契约 4.7）。 */
export interface PortfolioRequest {
  month: string;
  weights?: Record<string, number>;
  amounts?: Record<string, number>;
  cash?: number;
  include?: Array<
    | "returns"
    | "curve"
    | "exposure"
    | "anomalies"
    | "attribution"
    | "holdings_detail"
    | "momentum"
    | "style_detail"
  >;
}

export interface PortfolioContribution {
  fund_code: string;
  weight: number;
  period_return: number | null;
  contribution: number | null;
  available: boolean;
}

export interface PortfolioCurvePoint {
  date: string;
  index: number;
}

/** 组合复权曲线（契约 4.9）：末值 − 1 必须等于 total_return。 */
export interface PortfolioCurve {
  points: PortfolioCurvePoint[];
  /** 曲线末值减一，由后端按同一口径算出，前端不再从 points[-1] 反推。 */
  total_return: number;
  max_drawdown: number;
  filled_days: string[];
  start: string;
  end: string;
  unavailable_weight: number;
  notes: string[];
}

export interface IndustryWeight {
  industry: string;
  weight: number;
}

export interface ExposureFund {
  fund_code: string;
  weight: number;
  quarter: string;
  coverage: number;
  available: boolean;
  note?: string;
}

/**
 * 后端在「穿透到了、但没落到申万分类上」时使用的占位行业名
 * （对应 `engine/portfolio/exposure.py` 的 `UNMAPPED_INDUSTRY`）。
 *
 * 它是一条真实的权重，但**不是一个行业**：统计行业个数、算「前 N 个行业合计」
 * 时都必须排除它，否则会把 2% 的映射缺口说成一个行业。
 */
export const UNMAPPED_INDUSTRY = "未映射";

/** 组合行业暴露（契约 4.8）：coverage + uncovered = 1 − cash_weight。 */
export interface PortfolioExposure {
  industries: IndustryWeight[];
  coverage: number;
  uncovered: number;
  /** 「未映射」组权重，已含在 coverage 内；coverage − unmapped_weight 才是落到行业上的权重。 */
  unmapped_weight: number;
  cash_weight: number;
  funds: ExposureFund[];
  notes: string[];
}

export interface PortfolioAnomaly {
  code: string;
  name: string;
  date: string;
  /** 后端实际只产出这三类；volume / relative 是契约里预留、本轮未实现 */
  kind: "price" | "industry" | "notice";
  value: number;
  note: string;
  window: "1m" | "1q" | "1y";
  source: string;
  url: string;
}

export interface PortfolioAnomalies {
  items: PortfolioAnomaly[];
  count: number;
  notes: string[];
}

/** 穿透后的个股持仓（v0.8）。同一只股票被多只基金持有时合并成一条，sources 列出各来源。 */
export interface PenetratedPosition {
  code: string;
  name: string;
  industry: string;
  /** 穿透权重 = Σ(基金组合权重 × 基金内权重) */
  pen_weight: number;
  period_return: number | null;
  /** 对组合的贡献 = pen_weight × period_return */
  contribution: number | null;
  industry_return: number | null;
  industry_part: number | null;
  /** 个股超额 = contribution − industry_part */
  excess: number | null;
  available: boolean;
  quarter: string;
  note: string;
  sources: { fund_code: string; weight_in_fund: number; fund_weight: number }[];
}

export interface PortfolioAttribution {
  method: string;
  total_return: number;
  total_contribution: number;
  residual_return: number;
  reconcile_gap: number;
  /** 覆盖率达标才算「可解释」。残差是差出来的，等式恒成立，不能当正确性证明 */
  reconciled: boolean;
  coverage_ok: boolean;
  coverage_floor: number;
  coverage: number;
  uncovered: number;
  stock_count: number;
  fund_count: number;
  shown_count: number;
  hidden_count: number;
  items: PenetratedPosition[];
  industries: { industry: string; weight: number; contribution: number }[];
  unavailable_items: PenetratedPosition[];
  quarter_mix: Record<string, number>;
  notes: string[];
}

export interface PortfolioHoldingsDetail {
  items: PenetratedPosition[];
  stock_count: number;
  fund_count: number;
  coverage: number;
  uncovered: number;
  quarter_mix: Record<string, number>;
  notes: string[];
}

export interface PortfolioMomentum {
  trading_days: number;
  up_days: number;
  down_days: number;
  flat_days: number;
  up_ratio: number;
  best_day: { date: string; return: number };
  worst_day: { date: string; return: number };
}

/**
 * 单只基金的风格画像（v0.9 M3）。
 *
 * 三项指标都可能是 null，含义各不相同，不要混为一谈：
 * - `risk_level: null` —— 净值不足 200 个交易日，历史太短不评级
 * - `equity_exposure: null` —— 名录类型未知，不是「没有权益」
 * - `holding_concentration: null` —— 没有股票持仓披露（债券/货币），不是「低集中度」
 */
export interface FundProfile {
  fund_code: string;
  risk_level: number | null;
  risk_basis: { vol: number | null; max_drawdown: number | null; days: number };
  /** 按基金类型估算，不是实测仓位 */
  equity_exposure: number | null;
  equity_source: string;
  holding_concentration: { top10_weight: number; top3_industry_share: number | null } | null;
  holding_concentration_band: "low" | "mid" | "high" | null;
}

export interface HoldingConcentration {
  top10_weight: number;
  top3_industry_share: number | null;
}

/** 单只基金前十大披露中的一只个股（v0.10）。weight_in_portfolio 是静态折算。 */
export interface FundHolding {
  code: string;
  name: string;
  industry: string;
  weight_in_fund: number;
  weight_in_portfolio: number;
}

export interface FundHoldingIndustry {
  industry: string;
  weight_in_fund: number;
}

export interface FundHoldingDetail {
  quarter: string | null;
  disclosure_scope: "top10";
  source: string | null;
  as_of: string | null;
  top_holdings: FundHolding[];
  industries: FundHoldingIndustry[];
  total_weight: number;
  mapped_weight: number;
  unmapped_weight: number;
}

/** 逐只基金披露持仓摘要（v0.10，include 含 style_detail 时返回）。 */
export interface FundDetail {
  fund_code: string;
  holdings_status: "available" | "no_disclosure" | "unavailable";
  holdings_note: string | null;
  holdings: FundHoldingDetail | null;
}

export interface IndustryContextItem {
  industry: string;
  volatility: number | null;
  max_drawdown: number | null;
  return_1y: number | null;
  return_3m: number | null;
  days: number;
  source: string | null;
  as_of: string | null;
}

export interface IndustryContextMissing {
  industry: string;
  reason: string;
}

/** 行业指数行情对照事实（v0.10）。 */
export interface IndustryContext {
  window: { start: string; end: string };
  min_days: number;
  industries: IndustryContextItem[];
  missing: IndustryContextMissing[];
  notes: string[];
}

export interface PortfolioResponse {
  month: string;
  status: string;
  weights: Record<string, number>;
  total_return: number;
  contributions: PortfolioContribution[];
  cash_weight: number;
  unavailable_weight: number;
  residual_return: number;
  notes: string[];
  errors: string[];
  meta: Record<string, unknown>;
  curve: PortfolioCurve | null;
  exposure: PortfolioExposure | null;
  /** 只有 include 里要了 anomalies 才返回；null 表示「没要」而非「算不出来」 */
  anomalies: PortfolioAnomalies | null;
  attribution: PortfolioAttribution | null;
  holdings_detail: PortfolioHoldingsDetail | null;
  momentum: PortfolioMomentum | null;
  /** 每只基金一份风格画像。**始终返回**，不受 include 影响。 */
  fund_profiles: FundProfile[];
  /** 逐只持仓摘要；只有 include 含 style_detail 时返回，否则 null。 */
  fund_details?: FundDetail[] | null;
  /** 行业行情对照；只有 include 含 style_detail 时返回，否则 null。 */
  industry_context?: IndustryContext | null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Error("无法连接后端服务，请确认 make backend 已启动");
  }

  if (!response.ok) {
    let message = `请求失败（${response.status}）`;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // 响应不是 JSON 时保留默认文案
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

/**
 * 请求返回纯文本（报告导出用，后端回的是 HTML 而不是 JSON）。
 */
async function requestText(path: string, init?: RequestInit): Promise<string> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Error("无法连接后端服务，请确认 make backend 已启动");
  }

  if (!response.ok) {
    let message = `报告生成失败（${response.status}）`;
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // 响应不是 JSON 时保留默认文案
    }
    throw new Error(message);
  }

  return await response.text();
}

export const api = {
  health: () => request<HealthResponse>("/api/health"),
  plugins: () => request<{ items: PluginMeta[] }>("/api/plugins"),
  fund: (code: string, signal?: AbortSignal) =>
    request<FundInfo>(`/api/funds/${encodeURIComponent(code)}`, { signal }),
  review: (payload: { fund_code: string; month: string }) =>
    request<ReviewResponse>("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  /**
   * 把已经渲染过的回顾快照原样交给后端生成报告。
   * 不重新取数，因此报告里的数字与页面必然一致。
   */
  report: (snapshot: ReviewResponse) =>
    requestText("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    }),
  /** 组合分析：一次请求拿齐收益、曲线与行业暴露，不逐只打单基金接口。 */
  portfolio: (payload: PortfolioRequest, signal?: AbortSignal) =>
    request<PortfolioResponse>("/api/portfolio/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    }),
  /** 组合报告与单基金报告同思路：快照原样回传，后端不重新取数。 */
  portfolioReport: (snapshot: PortfolioResponse) =>
    requestText("/api/portfolio/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    }),
};
