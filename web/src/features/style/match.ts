/**
 * 持仓适配分析：档案 × 基金画像 × 组合权重 → 三项检查 + 偏离清单。
 *
 * 依据 PRD v0.9 §6.1 / §6.2、开发计划 §7.1。纯函数，不碰 localStorage、不碰 React，
 * 所以「同一组持仓 + 同一份档案」在任何页面、任何时间算出来的结论都一样。
 *
 * 四条口径在这里定死（改之前先看 PRD 为什么这么定）：
 *
 *   1. **风险用加权档，不取最大档**。取最大两头出错：R4 用户全仓 R1 会被判通过（其实过于保守），
 *      R2 用户持 3 只 R3 + 1 只 R1 会被判超出（加权后正好合适）。
 *   2. **四舍五入必须显式**。加权档是小数，落到整档要 floor(x + 0.5)：
 *      JS 的 Math.round 对正数也是进位，但这套算法以后可能被搬到 Python 端，
 *      而 Python 的 round(2.5) 是银行家舍入得 2——同一组持仓会在两侧落进不同档。
 *   3. **未知不按 0 算**。档位 / 敞口缺失的基金不参与加权，分母同步缩小，
 *      界面必须写出「基于 X% 的权重估算」。把未知当零会系统性低估权益敞口。
 *   4. **双向**。高于与低于都是偏离；「过于保守」的文案同样中性，那是选择不是失误。
 *
 * 没有档案时不要调用本模块：调用方先判空，界面走引导卡（PRD §6.3）。
 */

import type { FundProfile, PortfolioResponse } from "../../core/api";

import { ANIMALS } from "./animals";
import type { StyleProfile } from "./profile";
import { TIERS, tierIndex } from "./scoring";

export type CheckStatus = "pass" | "over" | "under" | "unknown";

/** 参与匹配的最小持仓结构。由 `holdingsFrom` 从组合响应里拼出来。 */
export interface HoldingInput {
  fund_code: string;
  name?: string;
  /** 组合内占比，0–1（不含现金） */
  weight: number;
  risk_level: number | null;
  /** 按基金类型估算的权益敞口，0–1；null = 类型未知 */
  equity_exposure: number | null;
  /** 只用于偏离清单里引用计算依据，可为空 */
  basis?: { vol: number | null; max_drawdown: number | null; days?: number } | null;
}

/** 持仓档位构成：每个档位占「已知档位基金权重」的比例。 */
export interface TierShare {
  tier: number;
  weight: number;
}

/**
 * 持仓的档位构成（按档位降序）。
 *
 * 分母是「已知档位基金的权重」，与加权档同口径——缺档位的基金不按 0 算，
 * 否则会把构成拉偏。只用于展示「持仓里各档各占多少」，不参与检查。
 */
export function holdingTierShares(holdings: HoldingInput[]): TierShare[] {
  const known = holdings.filter((item) => item.risk_level !== null);
  const total = known.reduce((sum, item) => sum + item.weight, 0);
  if (total <= 0) return [];
  const byTier = new Map<number, number>();
  for (const item of known) {
    const tier = item.risk_level as number;
    byTier.set(tier, (byTier.get(tier) ?? 0) + item.weight);
  }
  return [...byTier.entries()]
    .map(([tier, weight]) => ({ tier, weight: weight / total }))
    .sort((a, b) => b.tier - a.tier);
}

export interface RiskCheck {
  kind: "risk";
  status: CheckStatus;
  /** 已知档位部分的加权档，四舍五入后的整数 1–5；一只都算不出时为 null */
  portfolioTier: number | null;
  profileTier: number;
  /** 组合档 − 档案档；负数表示组合更保守 */
  gap: number | null;
  /** 已知档位的权重合计（0–1） */
  knownWeight: number;
  message: string;
}

export interface EquityCheck {
  kind: "equity";
  status: CheckStatus;
  /** 已知敞口部分的加权权益占比（0–1）；一只都算不出时为 null */
  equityTotal: number | null;
  /** 适合区间，百分数（如 [40, 60]） */
  range: [number, number];
  /** 已知敞口权重 ÷ 全部基金权重；界面写「基于 X% 的权重估算」 */
  coverage: number;
  knownWeight: number;
  totalWeight: number;
  /** 敞口未知、被排除在合计之外的基金，必须单列 */
  unknownFunds: { fund_code: string; weight: number }[];
  message: string;
}

export interface SingleCheck {
  kind: "single";
  status: CheckStatus;
  /** 第 12 题的上限（百分数）；null = 用户选了「不设上限」 */
  cap: number | null;
  /** 超过上限的基金（按权重降序） */
  breaches: { fund_code: string; weight: number }[];
  /** 组合里单只占比最高的一只，用于「没超标」时也给一个数字 */
  largest: { fund_code: string; weight: number } | null;
  message: string;
}

export type CheckResult = RiskCheck | EquityCheck | SingleCheck;

/**
 * 一条偏离。四要素分开存而不是拼成一句话：
 * 组合层给结论（哪个维度、差多少），单只基金层给原因（是谁拉偏的），
 * 拆开才能在界面上分层展示，也才能拿来写测试。
 */
export interface Deviation {
  dimension: "risk" | "equity" | "single" | "behavior";
  direction: "over" | "under";
  /** 组合层：哪个维度、差多少 */
  headline: string;
  /** 单只基金层：是谁把组合拉偏的 */
  drivers: string[];
  /** 为什么重要 */
  why: string;
}

export interface StyleMatchResult {
  risk: RiskCheck;
  equity: EquityCheck;
  single: SingleCheck;
  /** 按展示顺序排好的三项 */
  checks: CheckResult[];
  /** 3 项中通过几项；「无法判断」不计入通过也不计入失败（PRD §六 降级） */
  passedCount: number;
  /** 可判定的项数（3 减去无法判断的项） */
  judgedCount: number;
  deviations: Deviation[];
  /** 行为 × 风险交叉，最多一条；未作答或未触发时为 null */
  behaviorCross: Deviation | null;
  /** 持仓档位构成（按档位降序），用于头部「持仓风格」展示 */
  holdingTierShares: TierShare[];
}

/** 显式四舍五入：2.5 → 3。加 1e-9 抵消浮点误差（如 0.1×3 类的累加）。 */
export function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5 + 1e-9);
}

const pctText = (ratio: number, digits = 0): string => `${(ratio * 100).toFixed(digits)}%`;
const pointsText = (gap: number): string =>
  gap < 0.01 ? "不足 0.01 个百分点" : `${gap.toFixed(2)} 个百分点`;

/**
 * 档位 1–5 → 「狼」。
 * 界面只说动物名，不在后面加「档」；「档」只作为差值量词（如「高 2 档」）。
 * 不说「这只基金是狼的性格」（PRD §3.1.1），那只描述人。
 */
export function tierAlias(level: number | null): string {
  if (level === null || level < 1 || level > 5) return "档位待定";
  return ANIMALS[TIERS[level - 1]].name;
}

/**
 * 组合响应 → 匹配输入。画像缺失的基金保留行，但两个指标都是 null（未知，不是 0）。
 *
 * `profiles` 在契约里是「始终返回」，但真跑起来会遇到三种空值：后端旧版本没这个字段、
 * 代理返回残缺 JSON、本地桩数据漏写。风险档和权益敞口按已有画像比对，
 * 单只基金占比仍可使用组合权重。
 */
export function holdingsFrom(
  weights: Record<string, number>,
  profiles?: FundProfile[] | null,
  meta?: PortfolioResponse["meta"],
): HoldingInput[] {
  const list = Array.isArray(profiles) ? profiles : [];
  const byCode = new Map(
    list
      .filter((profile) => typeof profile?.fund_code === "string")
      .map((profile) => [profile.fund_code, profile]),
  );
  return Object.entries(weights).map(([fund_code, weight]) => {
    const profile = byCode.get(fund_code);
    const info = meta?.[fund_code];
    const name =
      info && typeof info === "object" && "name" in info && typeof info.name === "string"
        ? info.name.trim()
        : undefined;
    const basis = profile?.risk_basis;
    return {
      fund_code,
      name,
      weight,
      risk_level: profile?.risk_level ?? null,
      equity_exposure: profile?.equity_exposure ?? null,
      basis: basis ?? null,
    };
  });
}

function riskCheck(holdings: HoldingInput[], profile: StyleProfile): RiskCheck {
  const profileTier = tierIndex(profile.tier) + 1;
  const known = holdings.filter((item) => item.risk_level !== null);
  const knownWeight = known.reduce((sum, item) => sum + item.weight, 0);

  if (knownWeight <= 0) {
    return {
      kind: "risk",
      status: "unknown",
      portfolioTier: null,
      profileTier,
      gap: null,
      knownWeight: 0,
      message:
        holdings.length === 0
          ? "没有持仓：组合里还没有基金，暂不评级。"
          : "没有可用的基金风险档，暂无法比对。",
    };
  }

  const weighted = known.reduce((sum, item) => sum + item.weight * (item.risk_level as number), 0);
  const portfolioTier = roundHalfUp(weighted / knownWeight);
  const gap = portfolioTier - profileTier;
  const distance = Math.abs(gap);

  if (distance <= 1) {
    return {
      kind: "risk",
      status: "pass",
      portfolioTier,
      profileTier,
      gap,
      knownWeight,
      message:
        distance === 0
          ? `组合风格与你的相同（${tierAlias(portfolioTier)}）。`
          : `组合风格比你的${gap > 0 ? "高" : "低"} ${distance} 档，在 1 档容差内。`,
    };
  }

  return {
    kind: "risk",
    status: gap > 0 ? "over" : "under",
    portfolioTier,
    profileTier,
    gap,
    knownWeight,
    message:
      gap > 0
        ? `组合比你敢扛 ${distance} 档：组合风格是${tierAlias(portfolioTier)}，你的风格是${tierAlias(profileTier)}。`
        : `组合比你更保守 ${distance} 档：组合风格是${tierAlias(portfolioTier)}，你的风格是${tierAlias(profileTier)}。`,
  };
}

function equityCheck(holdings: HoldingInput[], profile: StyleProfile): EquityCheck {
  const range = profile.constraints.equityRange;
  const totalWeight = holdings.reduce((sum, item) => sum + item.weight, 0);
  const known = holdings.filter((item) => item.equity_exposure !== null);
  const knownWeight = known.reduce((sum, item) => sum + item.weight, 0);
  const unknownFunds = holdings
    .filter((item) => item.equity_exposure === null)
    .sort((a, b) => b.weight - a.weight)
    .map(({ fund_code, weight }) => ({ fund_code, weight }));
  const coverage = totalWeight > 0 ? knownWeight / totalWeight : 0;

  if (knownWeight <= 0) {
    return {
      kind: "equity",
      status: "unknown",
      equityTotal: null,
      range,
      coverage,
      knownWeight: 0,
      totalWeight,
      unknownFunds,
      message: "没有可用的基金权益敞口，暂无法比对。",
    };
  }

  const equityTotal =
    known.reduce((sum, item) => sum + item.weight * (item.equity_exposure as number), 0) /
    knownWeight;
  const equityPct = equityTotal * 100;

  if (equityPct > range[1] + 1e-9) {
    return {
      kind: "equity",
      status: "over",
      equityTotal,
      range,
      coverage,
      knownWeight,
      totalWeight,
      unknownFunds,
      message: `组合权益约 ${pctText(equityTotal, 2)}，比档案区间 ${range[0]}%–${range[1]}% 的上限高 ${pointsText(equityPct - range[1])}。`,
    };
  }
  if (equityPct < range[0] - 1e-9) {
    return {
      kind: "equity",
      status: "under",
      equityTotal,
      range,
      coverage,
      knownWeight,
      totalWeight,
      unknownFunds,
      message: `组合权益约 ${pctText(equityTotal, 2)}，比档案区间 ${range[0]}%–${range[1]}% 的下限低 ${pointsText(range[0] - equityPct)}。`,
    };
  }
  return {
    kind: "equity",
    status: "pass",
    equityTotal,
    range,
    coverage,
    knownWeight,
    totalWeight,
    unknownFunds,
    message: `组合权益约 ${pctText(equityTotal)}，落在适合区间 ${range[0]}%–${range[1]}%。`,
  };
}

function singleCheck(holdings: HoldingInput[], profile: StyleProfile): SingleCheck {
  const cap = profile.constraints.singleFundCap;
  const sorted = [...holdings].sort((a, b) => b.weight - a.weight);
  const largest = sorted[0] ? { fund_code: sorted[0].fund_code, weight: sorted[0].weight } : null;

  if (cap === null) {
    return {
      kind: "single",
      status: "pass",
      cap: null,
      breaches: [],
      largest,
      message: "你在问卷里选了「不设上限」，这一项不做限制。",
    };
  }

  const breaches = sorted
    .filter((item) => item.weight * 100 > cap + 1e-9)
    .map(({ fund_code, weight }) => ({ fund_code, weight }));

  if (breaches.length === 0) {
    return {
      kind: "single",
      status: "pass",
      cap,
      breaches,
      largest,
      message: largest
        ? `单只最高 ${largest.fund_code} 占 ${pctText(largest.weight, 2)}，未超过你的上限 ${cap}%。`
        : `没有持仓，未超过你的上限 ${cap}%。`,
    };
  }

  return {
    kind: "single",
    status: "over",
    cap,
    breaches,
    largest,
    message: `${breaches.length} 只基金单只占比超过你的上限 ${cap}%，最大超出 ${pointsText(breaches[0].weight * 100 - cap)}。`,
  };
}

/** 偏离清单里的单只基金描述：代码 + 权重 + 该维度的依据 */
function holdingLabel(item: Pick<HoldingInput, "fund_code" | "name">): string {
  return item.name ? `${item.name}（${item.fund_code}）` : item.fund_code;
}

function riskDeviation(check: RiskCheck, holdings: HoldingInput[]): Deviation | null {
  if (check.status !== "over" && check.status !== "under") return null;
  const over = check.status === "over";
  const profileTier = check.profileTier;

  // 档差乘以权重，表示每只基金对加权档偏离的影响。
  const drivers = holdings
    .flatMap((item) => {
      if (item.risk_level === null || item.weight <= 0) return [];
      const gap = item.risk_level - profileTier;
      return (over ? gap > 0 : gap < 0) ? [{ item, gap }] : [];
    })
    .sort((a, b) => b.item.weight * Math.abs(b.gap) - a.item.weight * Math.abs(a.gap))
    .slice(0, 2)
    .map(({ item, gap }) => {
      const parts = [
        `${holdingLabel(item)} 占 ${pctText(item.weight, 2)}，风格是${tierAlias(item.risk_level)}，风险比你的风格（${tierAlias(profileTier)}）${over ? "高" : "低"} ${Math.abs(gap)} 档`,
      ];
      const vol = item.basis?.vol;
      const drawdown = item.basis?.max_drawdown;
      if (typeof vol === "number") parts.push(`年化波动 ${pctText(vol, 2)}`);
      if (typeof drawdown === "number") parts.push(`最大回撤 ${pctText(drawdown, 2)}`);
      return `${parts.join("，")}。这部分权重会${over ? "拉高" : "拉低"}组合加权风险档。`;
    });

  return {
    dimension: "risk",
    direction: over ? "over" : "under",
    headline: check.message,
    drivers,
    why: over
      ? "组合里较高风险档的基金占有一定权重，净值波动会传导到组合。加权档仅反映各基金的档位和权重。"
      : "档位来自基金的历史波动和回撤。较低档位的持仓让组合对高波动基金的暴露较少。",
  };
}

function equityDeviation(check: EquityCheck, holdings: HoldingInput[]): Deviation | null {
  if (check.status !== "over" && check.status !== "under") return null;
  const over = check.status === "over";

  const boundary = check.range[over ? 1 : 0];
  const drivers = holdings
    .flatMap((item) => {
      const exposure = item.equity_exposure;
      if (exposure === null || item.weight <= 0) return [];
      const gap = exposure * 100 - boundary;
      return (over ? gap > 0 : gap < 0) ? [{ item, exposure, gap }] : [];
    })
    .sort((a, b) => b.item.weight * Math.abs(b.gap) - a.item.weight * Math.abs(a.gap))
    .slice(0, 2)
    .map(({ item, exposure, gap }) =>
      `${holdingLabel(item)} 占 ${pctText(item.weight, 2)}，权益约 ${pctText(exposure, 2)}（按类型估算），比组合权益区间${over ? "上限高" : "下限低"} ${pointsText(Math.abs(gap))}。这部分权重会${over ? "抬高" : "压低"}组合的权益敞口估算。`,
    );

  return {
    dimension: "equity",
    direction: over ? "over" : "under",
    headline: check.message,
    drivers,
    why: over
      ? "在已知敞口的持仓里，组合对权益市场涨跌的暴露高于档案区间上限。"
      : "在已知敞口的持仓里，组合对权益市场涨跌的暴露低于档案区间下限。",
  };
}

function singleDeviation(check: SingleCheck, holdings: HoldingInput[]): Deviation | null {
  if (check.status !== "over" || check.cap === null) return null;
  const cap = check.cap;
  return {
    dimension: "single",
    direction: "over",
    headline: check.message,
    drivers: check.breaches.map((breach) => {
      const item = holdings.find((holding) => holding.fund_code === breach.fund_code);
      const excess = breach.weight * 100 - cap;
      return `${holdingLabel(item ?? breach)} 占 ${pctText(breach.weight, 2)}，超出上限 ${pointsText(excess)}。它的净值变动会按这部分权重计入组合收益。`;
    }),
    why: "单只基金占比越大，同样幅度的净值变动对组合收益的影响越大。",
  };
}

/**
 * 行为 × 风险交叉（PRD §6.1.2）：只描述、不建议。
 * 触发条件必须同时成立——行为是「下跌倾向清仓/减仓」且组合比档案激进 ≥2 档；
 * 行为未作答（null）时不生成，也不拿「你未作答」当一条偏离（那是噪音）。
 */
function behaviorDeviation(
  profile: StyleProfile,
  check: RiskCheck,
  riskItems: Deviation | null,
): Deviation | null {
  const label = profile.behaviorLabel;
  if (!label) return null;
  const sellsOnDownturn = label.includes("离场") || label.includes("清仓") || label.includes("减仓");
  if (!sellsOnDownturn) return null;
  if (!riskItems || check.portfolioTier === null || check.gap === null || check.gap < 2) return null;

  return {
    dimension: "behavior",
    direction: "over",
    headline: `你在问卷中选择了「${label}」。组合风格是${tierAlias(check.portfolioTier)}，比你的风格（${tierAlias(check.profileTier)}）高 ${check.gap} 档。`,
    drivers: riskItems.drivers,
    why: "出现较大波动时，这类持仓的净值变化可能更容易触发你在问卷中提到的减仓或离场倾向。",
  };
}

/** 主入口。档案与持仓都齐了才调用；没有档案请直接走引导卡。 */
export function matchPortfolio(
  profile: StyleProfile,
  holdings: HoldingInput[],
): StyleMatchResult {
  const risk = riskCheck(holdings, profile);
  const equity = equityCheck(holdings, profile);
  const single = singleCheck(holdings, profile);
  const checks: CheckResult[] = [risk, equity, single];

  const riskSummary = riskDeviation(risk, holdings);
  const deviations = [
    riskSummary,
    equityDeviation(equity, holdings),
    singleDeviation(single, holdings),
  ].filter((item): item is Deviation => item !== null);

  return {
    risk,
    equity,
    single,
    checks,
    passedCount: checks.filter((check) => check.status === "pass").length,
    judgedCount: checks.filter((check) => check.status !== "unknown").length,
    deviations,
    behaviorCross: behaviorDeviation(profile, risk, riskSummary),
    holdingTierShares: holdingTierShares(holdings),
  };
}

/** 便捷入口：直接从组合响应拼输入，省得调用方各写一份映射。 */
export function matchPortfolioResponse(
  profile: StyleProfile,
  data: {
    weights: Record<string, number>;
    fund_profiles?: FundProfile[] | null;
    meta?: PortfolioResponse["meta"];
  },
): StyleMatchResult {
  return matchPortfolio(profile, holdingsFrom(data.weights, data.fund_profiles, data.meta));
}

export interface FundBadgeText {
  tier: string;
  /** 完整写法：权益约 90%（按类型估算）。null 时为「权益未知」 */
  equity: string;
  /** 短写法：权益约 90%，给窄格子的第一行用 */
  equityShort: string;
  /** 「按类型估算」或 null（权益未知时没有可估算的数） */
  equityNote: string | null;
  concentration: string;
  /** 一行版本：狼 · 权益约 80%（按类型估算） · 持仓集中度中 */
  text: string;
  /** 悬停展开的计算依据 */
  title: string;
}

const CONCENTRATION_WORDS: Record<"low" | "mid" | "high", string> = {
  low: "低",
  mid: "中",
  high: "高",
};

/**
 * 徽章文案（PRD §5.3）：`狼 · 权益约 80% · 持仓集中度中`。
 * 权益数字必须点明「按类型估算」——它不是实测仓位，只有前十大披露。
 * 三种 null 各说各的，不能都写成 0 或「低」。
 */
export function describeFundProfile(profile: FundProfile): FundBadgeText {
  const tier = tierAlias(profile.risk_level);
  const equityShort =
    profile.equity_exposure === null ? "权益未知" : `权益约 ${pctText(profile.equity_exposure)}`;
  const equityNote = profile.equity_exposure === null ? null : "按类型估算";
  const equity = equityNote ? `${equityShort}（${equityNote}）` : equityShort;
  const concentration =
    profile.holding_concentration_band === null
      ? "持仓集中度不可测"
      : `持仓集中度${CONCENTRATION_WORDS[profile.holding_concentration_band]}`;

  const basis = profile.risk_basis;
  const basisParts = [
    `风险档：${tier}`,
    typeof basis.vol === "number" ? `年化波动 ${pctText(basis.vol, 2)}` : "年化波动不可用",
    typeof basis.max_drawdown === "number"
      ? `最大回撤 ${pctText(basis.max_drawdown, 2)}`
      : "最大回撤不可用",
    `${basis.days} 个交易日`,
  ];
  const holding = profile.holding_concentration;
  const holdingParts = holding
    ? [
        `前十大合计 ${pctText(holding.top10_weight)}`,
        holding.top3_industry_share === null
          ? "前三行业占比不可用"
          : `前三行业占已映射 ${pctText(holding.top3_industry_share)}`,
      ]
    : ["没有股票持仓披露，集中度不可测"];

  return {
    tier,
    equity,
    equityShort,
    equityNote,
    concentration,
    text: `${tier} · ${equity} · ${concentration}`,
    title: [
      basisParts.join("；"),
      "权益敞口按基金类型估算，不是实测仓位",
      holdingParts.join("；"),
    ].join("\n"),
  };
}
