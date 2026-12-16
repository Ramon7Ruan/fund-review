/**
 * 逐只基金解读的纯函数（v0.10 M3）。
 *
 * 输入：用户档案 + 组合权重 + 画像 + 逐只持仓摘要 + 行业行情事实。
 * 输出：按 PRD §5.2 排序的逐只诊断，包括偏离贡献、原因文案、重仓摘要与行业对照。
 *
 * 三条边界：
 *   1. 不改匹配判定——偏差状态直接读 `matchPortfolio` 的结果，本模块只做解释；
 *   2. 未知不按 0 算——画像 / 敞口 / 持仓 / 行业缺失各有独立状态；
 *   3. 不写因果——行业指数与基金净值只做波动水平对照，用「接近 / 可能 / 不足以判断」。
 */

import {
  UNMAPPED_INDUSTRY,
  type FundDetail,
  type FundHoldingDetail,
  type FundProfile,
  type IndustryContext,
  type IndustryContextItem,
  type PortfolioResponse,
} from "../../core/api";

import { ANIMALS } from "./animals";
import {
  holdingsFrom,
  matchPortfolio,
  tierAlias,
  type EquityCheck,
  type RiskCheck,
  type SingleCheck,
} from "./match";
import type { StyleProfile } from "./profile";
import { tierIndex } from "./scoring";

export type FundDeviationKind = "risk" | "equity" | "single";
export type FundHoldingsStatus =
  | "available"
  | "no_disclosure"
  | "unavailable"
  | "not_loaded";
export type IndustryComparisonStatus =
  | "similar"
  | "lower"
  | "much_lower"
  | "unavailable";

export interface FundDeviation {
  kind: FundDeviationKind;
  status: "over" | "under";
  /** 风险：基金档 − 档案档（有符号）；权益：百分点 − 越过的边界（有符号）；单基：超出百分点（正） */
  gap: number;
  /** 卡片标签，如「风险偏高」「权益偏低」「单基超标」 */
  label: string;
  /** 逐项解释，按 PRD §5.3 模板生成 */
  text: string;
}

export interface IndustryComparison {
  industry: string;
  /** 该行业占基金前十大已披露权重的比例（小数） */
  weightInFund: number;
  status: IndustryComparisonStatus;
  /** 行业年化波动 / 基金年化波动；不可比较时为 null */
  ratio: number | null;
  volatility: number | null;
  maxDrawdown: number | null;
  return1y: number | null;
  return3m: number | null;
  days: number | null;
  source: string | null;
  missingReason: string | null;
  fundVolatility: number | null;
  fundMaxDrawdown: number | null;
  sentence: string;
}

export interface FundDiagnosis {
  fund_code: string;
  name?: string;
  /** 组合内占比（0–1） */
  weight: number;
  risk_level: number | null;
  equity_exposure: number | null;
  volatility: number | null;
  maxDrawdown: number | null;
  holdingConcentration: FundProfile["holding_concentration"];
  holdingConcentrationBand: FundProfile["holding_concentration_band"];
  deviations: FundDeviation[];
  /** 风险项贡献（档）；未知或不在偏离方向时为 null */
  riskContribution: number | null;
  /** 权益项贡献（百分点）；未知或不在偏离方向时为 null */
  equityContributionPts: number | null;
  /** 单基超出（百分点）；未超或 cap=null 时 null */
  singleExcessPts: number | null;
  isDeviating: boolean;
  holdingsStatus: FundHoldingsStatus;
  holdings: FundHoldingDetail | null;
  /** 仅偏离基金生成行业对照（PRD §5.5.2）；匹配基金为 [] */
  industryComparisons: IndustryComparison[];
  /** 匹配基金：一句中性事实；偏离基金：触发项摘要 */
  summary: string;
  /** 逐项解释（偏离基金）；匹配基金为空数组，看 summary */
  reasons: string[];
  /** 静态权重折算：占组合 weight，净值变动 10% 对组合的近似百分点 */
  staticImpact10Pts: number;
}

export interface DiagnoseInput {
  weights: Record<string, number>;
  fund_profiles?: PortfolioResponse["fund_profiles"] | null;
  meta?: PortfolioResponse["meta"];
  fund_details?: FundDetail[] | null;
  industry_context?: IndustryContext | null;
}

const pct = (ratio: number): string => `${(ratio * 100).toFixed(2)}%`;
const points = (value: number): string => (value < 0.01 ? "不足 0.01" : value.toFixed(2));
const drawdownText = (value: number | null): string =>
  typeof value === "number" ? pct(value) : "不可用";

function sameDirection(value: number | null, expected: number | null): value is number {
  if (value === null || expected === null || value === 0) return false;
  return Math.sign(value) === Math.sign(expected);
}

function riskContributionOf(
  weight: number,
  riskLevel: number | null,
  profileTier: number,
  check: RiskCheck,
): number | null {
  if (riskLevel === null || check.knownWeight <= 0) return null;
  const raw = (weight / check.knownWeight) * (riskLevel - profileTier);
  if (check.status !== "over" && check.status !== "under") return null;
  return sameDirection(raw, check.gap) ? raw : null;
}

function equityContributionOf(
  weight: number,
  exposure: number | null,
  check: EquityCheck,
): number | null {
  if (exposure === null || check.knownWeight <= 0) return null;
  if (check.status !== "over" && check.status !== "under") return null;
  const boundary = check.range[check.status === "over" ? 1 : 0];
  const raw = (weight / check.knownWeight) * (exposure * 100 - boundary);
  return sameDirection(raw, check.status === "over" ? 1 : -1) ? raw : null;
}

function singleExcessOf(weight: number, check: SingleCheck): number | null {
  if (check.cap === null) return null;
  const excess = weight * 100 - check.cap;
  return excess > 1e-9 ? excess : null;
}

function riskGap(level: number | null, profileTier: number): number | null {
  return level === null ? null : level - profileTier;
}

function deviationOfRisk(
  holdingWeight: number,
  riskLevel: number | null,
  profileTier: number,
  profileAnimal: string,
  check: RiskCheck,
  contribution: number | null,
): FundDeviation | null {
  if (contribution === null || riskLevel === null || check.gap === null) return null;
  const gap = riskLevel - profileTier;
  const over = check.status === "over";
  const steps = Math.abs(gap);
  const how =
    gap > 0
      ? `比你（${profileAnimal}）高 ${steps} 档`
      : `比你（${profileAnimal}）低 ${steps} 档`;
  const effect = over
    ? `按当前权重折算，它把组合加权风险档抬高约 ${Math.abs(contribution).toFixed(2)} 档。`
    : `按当前权重折算，它把组合加权风险档拉低约 ${Math.abs(contribution).toFixed(2)} 档。`;
  return {
    kind: "risk",
    status: over ? "over" : "under",
    gap,
    label: over ? "风险偏高" : "风险偏低",
    text: `它在组合里占 ${pct(holdingWeight)}，风格是${tierAlias(riskLevel)}，${how}。${effect}`,
  };
}

function deviationOfEquity(
  exposure: number | null,
  check: EquityCheck,
  contribution: number | null,
): FundDeviation | null {
  if (contribution === null || exposure === null) return null;
  const over = check.status === "over";
  const boundary = check.range[over ? 1 : 0];
  const gap = exposure * 100 - boundary;
  const range = `${check.range[0]}%–${check.range[1]}%`;
  const effect = over
    ? `按当前权重折算，它把组合权益估算抬高约 ${Math.abs(contribution).toFixed(2)} 个百分点。`
    : `按当前权重折算，它把组合权益估算压低约 ${Math.abs(contribution).toFixed(2)} 个百分点。`;
  return {
    kind: "equity",
    status: over ? "over" : "under",
    gap,
    label: over ? "权益偏高" : "权益偏低",
    text: over
      ? `权益敞口约 ${pct(exposure)}（按基金类型估算），比你的适合区间 ${range} 的上限高 ${points(Math.abs(gap))} 个百分点；${effect}`
      : `权益敞口约 ${pct(exposure)}（按基金类型估算），比你的适合区间 ${range} 的下限低 ${points(Math.abs(gap))} 个百分点；${effect}`,
  };
}

function deviationOfSingle(
  holdingWeight: number,
  check: SingleCheck,
  excess: number | null,
): FundDeviation | null {
  if (excess === null || check.cap === null) return null;
  return {
    kind: "single",
    status: "over",
    gap: excess,
    label: "单基超标",
    text: `它占组合 ${pct(holdingWeight)}，超过你设的单基上限 ${check.cap}%，超出 ${points(excess)} 个百分点。`,
  };
}

function matchingSummary(
  riskLevel: number | null,
  exposure: number | null,
  weight: number,
  profileTier: number,
  profileAnimal: string,
  risk: RiskCheck,
  equity: EquityCheck,
  single: SingleCheck,
): string {
  const parts: string[] = [];

  if (riskLevel === null) {
    parts.push("风险档暂不能评级");
  } else {
    const gap = riskLevel - profileTier;
    if (gap === 0) {
      parts.push(`风险档与你的风格一致（${tierAlias(riskLevel)}）`);
    } else if (Math.abs(gap) === 1) {
      parts.push(
        `风格是${tierAlias(riskLevel)}，与你的${profileAnimal}相差 1 档，仍在容差内`,
      );
    } else if (risk.status === "pass") {
      // 单只档差 ≥2 但权重小，组合加权仍通过：如实说明，不评价
      parts.push(
        `风格是${tierAlias(riskLevel)}，比你的${profileAnimal}${gap > 0 ? "高" : "低"} ${Math.abs(gap)} 档，但按当前权重组合加权仍在容差内`,
      );
    } else {
      parts.push(`风格是${tierAlias(riskLevel)}，与你的${profileAnimal}相差 ${Math.abs(gap)} 档`);
    }
  }

  if (exposure === null) {
    parts.push("权益敞口未知");
  } else {
    const equityPct = exposure * 100;
    const range = `${equity.range[0]}%–${equity.range[1]}%`;
    if (equityPct > equity.range[1] + 1e-9) {
      parts.push(
        `权益约 ${pct(exposure)}，高于你的区间上限 ${equity.range[1]}%，但按当前权重组合权益合计仍在区间内`,
      );
    } else if (equityPct < equity.range[0] - 1e-9) {
      parts.push(
        `权益约 ${pct(exposure)}，低于你的区间下限 ${equity.range[0]}%，但按当前权重组合权益合计仍在区间内`,
      );
    } else {
      parts.push(`权益约 ${pct(exposure)}，在你的区间 ${range} 内`);
    }
  }

  if (single.cap === null) {
    parts.push("你未设单基上限");
  } else if (weight * 100 > single.cap + 1e-9) {
    parts.push(`占组合 ${pct(weight)}，超过你的单基上限 ${single.cap}%`);
  } else {
    parts.push(`占组合 ${pct(weight)}，未超过单基上限 ${single.cap}%`);
  }

  return `${parts.join("；")}。`;
}

function missingReasonFor(
  context: IndustryContext | null,
  industry: string,
): string | null {
  if (!context) return "行业行情数据未加载";
  const entry = context.missing.find((item) => item.industry === industry);
  return entry?.reason ?? null;
}

function industryContextItem(
  context: IndustryContext | null,
  industry: string,
): IndustryContextItem | null {
  if (!context) return null;
  return context.industries.find((item) => item.industry === industry) ?? null;
}

function compareIndustry(
  industry: string,
  weightInFund: number,
  fundVol: number | null,
  fundDrawdown: number | null,
  context: IndustryContext | null,
): IndustryComparison {
  const item = industryContextItem(context, industry);
  const base: IndustryComparison = {
    industry,
    weightInFund,
    status: "unavailable",
    ratio: null,
    volatility: item?.volatility ?? null,
    maxDrawdown: item?.max_drawdown ?? null,
    return1y: item?.return_1y ?? null,
    return3m: item?.return_3m ?? null,
    days: item?.days ?? null,
    source: item?.source ?? null,
    missingReason: missingReasonFor(context, industry),
    fundVolatility: fundVol,
    fundMaxDrawdown: fundDrawdown,
    sentence: "行业行情数据不足，暂不能比较行业行情。",
  };

  if (!item) {
    const reason = base.missingReason;
    return {
      ...base,
      sentence: reason
        ? `暂不能比较行业行情：${reason}。`
        : "暂不能比较行业行情：该行业暂无行情数据。",
    };
  }

  if (
    item.volatility === null ||
    item.max_drawdown === null ||
    item.days < (context?.min_days ?? 200)
  ) {
    return {
      ...base,
      sentence: `该行业近一年日线数据不足（${item.days} 个交易日），暂不能比较行业行情。`,
    };
  }

  if (fundVol === null || fundVol <= 0) {
    return {
      ...base,
      sentence: "这只基金缺少可比较的波动数据，暂不能比较行业行情。",
    };
  }

  const ratio = item.volatility / fundVol;
  const volText = pct(item.volatility);
  const fundVolText = pct(fundVol);
  const ddText = pct(item.max_drawdown);
  const fundDdText = drawdownText(fundDrawdown);

  if (ratio >= 0.8) {
    return {
      ...base,
      status: "similar",
      ratio,
      sentence: `行业指数近一年波动与这只基金接近（年化波动 ${volText} vs 基金 ${fundVolText}，最大回撤 ${ddText} vs ${fundDdText}）——它的波动与行业整体行情有重合，但披露数据不能证明因果。`,
    };
  }
  if (ratio >= 0.5) {
    return {
      ...base,
      status: "lower",
      ratio,
      sentence: `行业指数波动小于这只基金（${volText} vs ${fundVolText}），但仍有一定幅度；可能是行业行情与基金自身持仓共同作用，单凭前十大披露无法进一步拆分。`,
    };
  }
  return {
    ...base,
    status: "much_lower",
    ratio,
    sentence: `行业指数波动明显小于这只基金（${volText} vs ${fundVolText}）；高波动更可能来自个股选择、权益仓位或未披露持仓，仅凭前十大披露不足以判断。`,
  };
}

function industryComparisonsFor(
  holdings: FundHoldingDetail | null,
  fundVol: number | null,
  fundDrawdown: number | null,
  context: IndustryContext | null,
): IndustryComparison[] {
  if (!holdings) return [];
  const mapped = holdings.industries.filter((item) => item.industry !== UNMAPPED_INDUSTRY);
  return mapped
    .slice(0, 3)
    .map((item) => compareIndustry(item.industry, item.weight_in_fund, fundVol, fundDrawdown, context));
}

function sortDiagnoses(items: FundDiagnosis[]): FundDiagnosis[] {
  return [...items].sort((a, b) => {
    if (a.isDeviating !== b.isDeviating) return a.isDeviating ? -1 : 1;
    if (a.isDeviating && b.isDeviating && a.deviations.length !== b.deviations.length) {
      return b.deviations.length - a.deviations.length;
    }
    if (a.weight !== b.weight) return b.weight - a.weight;
    return a.fund_code.localeCompare(b.fund_code);
  });
}

/** 主入口。返回按 PRD §5.2 排好序的逐只基金诊断。 */
export function diagnosePortfolio(
  profile: StyleProfile,
  data: DiagnoseInput,
): FundDiagnosis[] {
  const holdings = holdingsFrom(data.weights, data.fund_profiles, data.meta);
  const match = matchPortfolio(profile, holdings);
  const profileTier = tierIndex(profile.tier) + 1;
  const profileAnimal = ANIMALS[profile.tier].name;
  const details = new Map((data.fund_details ?? []).map((item) => [item.fund_code, item]));
  const profiles = new Map(
    (data.fund_profiles ?? [])
      .filter((item) => typeof item?.fund_code === "string")
      .map((item) => [item.fund_code, item]),
  );

  const diagnostics = holdings.map((holding): FundDiagnosis => {
    const {
      fund_code,
      name,
      weight,
      risk_level,
      equity_exposure,
      basis,
    } = holding;
    const detail = details.get(fund_code);
    const profile = profiles.get(fund_code);
    const holdingsStatus: FundHoldingsStatus = detail
      ? detail.holdings_status === "available" && !detail.holdings
        ? "unavailable"
        : detail.holdings_status
      : "not_loaded";
    const holdingsPayload = holdingsStatus === "available" ? detail?.holdings ?? null : null;
    const fundVol = typeof basis?.vol === "number" ? basis.vol : null;
    const fundDrawdown = typeof basis?.max_drawdown === "number" ? basis.max_drawdown : null;

    const riskContribution = riskContributionOf(weight, risk_level, profileTier, match.risk);
    const equityContribution = equityContributionOf(weight, equity_exposure, match.equity);
    const singleExcess = singleExcessOf(weight, match.single);

    const deviations = [
      deviationOfRisk(
        weight,
        risk_level,
        profileTier,
        profileAnimal,
        match.risk,
        riskContribution,
      ),
      deviationOfEquity(equity_exposure, match.equity, equityContribution),
      deviationOfSingle(weight, match.single, singleExcess),
    ].filter((item): item is FundDeviation => item !== null);

    const isDeviating = deviations.length > 0;
    const summary = isDeviating
      ? `触发 ${deviations.length} 项偏离：${deviations.map((item) => item.label).join("、")}。`
      : matchingSummary(
          risk_level,
          equity_exposure,
          weight,
          profileTier,
          profileAnimal,
          match.risk,
          match.equity,
          match.single,
        );

    return {
      fund_code,
      name,
      weight,
      risk_level,
      equity_exposure,
      volatility: fundVol,
      maxDrawdown: fundDrawdown,
      holdingConcentration: profile?.holding_concentration ?? null,
      holdingConcentrationBand: profile?.holding_concentration_band ?? null,
      deviations,
      riskContribution,
      equityContributionPts: equityContribution,
      singleExcessPts: singleExcess,
      isDeviating,
      holdingsStatus,
      holdings: holdingsPayload,
      industryComparisons: isDeviating
        ? industryComparisonsFor(holdingsPayload, fundVol, fundDrawdown, data.industry_context ?? null)
        : [],
      summary,
      reasons: deviations.map((item) => item.text),
      staticImpact10Pts: weight * 10,
    };
  });

  return sortDiagnoses(diagnostics);
}

/** 给测试与调用方：取出某只基金的风险档差（不改判定，仅复用）。 */
export function riskGapOf(diagnosis: FundDiagnosis, profileTier: number): number | null {
  return riskGap(diagnosis.risk_level, profileTier);
}
