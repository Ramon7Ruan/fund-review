/**
 * 问卷 → 三维得分 → 合成档 → 约束。全是纯函数，不碰 localStorage、不碰 React。
 *
 * 依据 PRD v0.9 §4.2 / §3.1.3。三条口径在这里定死：
 *
 *   1. 归一化按「该维度实际作答过的题数和」算，所以第 9 题选「没经历过」
 *      或整组行为题跳过时，分母自动缩小，不会把缺失当成 0 分。
 *   2. 档位用半开区间 [0,20) [20,40) [40,60) [60,80) [80,100]，边界不重叠。
 *   3. 合成档 = min(能力档, 偏好档)。取 min 不取平均：平均会把「想赚快钱但亏不起」
 *      拉到中间，正好抹掉最该被说出来的那句话。
 *
 * 关于粒度：4 题 × 0–3 只有 13 个可能值（三选题半档展开，见 questions.ts），
 * 一题之差可能跨档（7/12 → 58.3 → R3；8/12 → 66.7 → R4）。这是量表长度的固有限制，
 * 不是 bug——也正是不显示分数的另一个理由：写成 58 分和 67 分，用户会纠结那一题。
 */

import {
  BEHAVIOR_QUESTIONS,
  CAPACITY_QUESTIONS,
  CONCENTRATION_QUESTION,
  WILLINGNESS_QUESTIONS,
  type Dimension,
  type ScoredOption,
  type ScoredQuestion,
} from "./questions";

export const TIERS = ["R1", "R2", "R3", "R4", "R5"] as const;
export type Tier = (typeof TIERS)[number];

export type Tension = "want-above" | "body-above";

/** 题号 → 选中的选项下标；null 表示未作答或选了「无法回答」的选项 */
export type AnswerMap = Record<number, number | null>;

export interface Constraints {
  /** 适合的权益比例（百分数区间），由合成档推导 */
  equityRange: [number, number];
  /** 可接受的最大回撤（百分数），等于该档基金的历史回撤上限 */
  maxDrawdown: number;
  /** 单只基金占比上限（百分数）；null 表示用户在问卷里选了「不设上限」 */
  singleFundCap: number | null;
}

export interface StyleResult {
  capacity: number;
  willingness: number;
  behavior: number | null;
  capacityTier: Tier;
  willingnessTier: Tier;
  tier: Tier;
  tension: Tension | null;
  constraints: Constraints;
  behaviorLabel: string | null;
  attribution: string;
}

/** 由等级推导的两项约束（PRD §3.1.3 表）；单只基金上限不在这里，来自第 12 题 */
export const TIER_CONSTRAINTS: Record<Tier, Omit<Constraints, "singleFundCap">> = {
  R1: { equityRange: [0, 20], maxDrawdown: 3 },
  R2: { equityRange: [20, 40], maxDrawdown: 10 },
  R3: { equityRange: [40, 60], maxDrawdown: 20 },
  R4: { equityRange: [60, 80], maxDrawdown: 30 },
  R5: { equityRange: [80, 100], maxDrawdown: 40 },
};

/** 五级定性词。界面只说这个，不出现数字（PRD §4.3）。 */
export const QUALITATIVE = ["很低", "较低", "中等", "较高", "很高"] as const;
export type Qualitative = (typeof QUALITATIVE)[number];

/** 行为题里第 9 题各选项对应的展示标签；「没经历过」不给标签 */
const DOWNTURN_LABELS = [
  "下跌时倾向离场",
  "下跌时倾向减仓",
  "下跌时倾向观望",
  "下跌时倾向加仓",
];

export function tierIndex(tier: Tier): number {
  return TIERS.indexOf(tier);
}

/** 半开区间：[0,20) R1 … [80,100] R5 */
export function scoreToTier(score: number): Tier {
  const clamped = Math.min(100, Math.max(0, score));
  if (clamped >= 80) return "R5";
  if (clamped >= 60) return "R4";
  if (clamped >= 40) return "R3";
  if (clamped >= 20) return "R2";
  return "R1";
}

/** 档位与定性词共用同一套边界，所以定性词直接由档位下标取 */
export function qualitative(score: number): Qualitative {
  return QUALITATIVE[tierIndex(scoreToTier(score))];
}

function optionAt(question: ScoredQuestion, answers: AnswerMap): ScoredOption | null {
  const index = answers[question.id];
  if (index === null || index === undefined) return null;
  const option = question.options[index];
  if (!option || option.missing) return null;
  return option;
}

/**
 * 单维度得分（0–100）。分母是该维度实际作答过的题的上限之和，
 * 所以跳过一题不会把这一维压低；整维未作答返回 null，不返回 0——
 * 0 分是一个结论，null 是「没有数据」，两者不能混。
 */
const BY_DIMENSION: Record<Dimension, ScoredQuestion[]> = {
  capacity: CAPACITY_QUESTIONS,
  willingness: WILLINGNESS_QUESTIONS,
  behavior: BEHAVIOR_QUESTIONS,
};

export function dimensionScore(answers: AnswerMap, dimension: Dimension): number | null {
  let got = 0;
  let max = 0;
  for (const question of BY_DIMENSION[dimension]) {
    const option = optionAt(question, answers);
    if (!option) continue;
    got += option.score;
    // 每题上限固定 3（三选题按 0/1.5/3 展开，见 questions.ts），不用遍历选项取 max
    max += 3;
  }
  if (max === 0) return null;
  return (got / max) * 100;
}

/** 第 9 题的实际动作 → 一句标签；未作答或「没经历过」返回 null */
export function behaviorLabel(answers: AnswerMap): string | null {
  const index = answers[9];
  if (index === null || index === undefined) return null;
  return DOWNTURN_LABELS[index] ?? null;
}

/** 第 12 题的占比上限；未作答时返回 undefined，以便和「不设上限」的 null 区分 */
function singleFundCap(answers: AnswerMap): number | null | undefined {
  const index = answers[CONCENTRATION_QUESTION.id];
  if (index === null || index === undefined) return undefined;
  return CONCENTRATION_QUESTION.options[index]?.cap;
}

const pick = (question: ScoredQuestion, answers: AnswerMap) => ({
  question,
  option: optionAt(question, answers),
});

function attributionText(
  answers: AnswerMap,
  capacity: number,
  willingness: number,
): string {
  const capacityPicks = CAPACITY_QUESTIONS.map((q) => pick(q, answers))
    .filter((x): x is { question: ScoredQuestion; option: ScoredOption } => x.option !== null)
    // 越靠前的选项分越低，先拿分最低的两道，那是把承受能力压下去的原因
    .sort((a, b) => a.option.score - b.option.score)
    .slice(0, 2)
    .map((x) => x.option.short);

  const willingnessPick = WILLINGNESS_QUESTIONS.map((q) => pick(q, answers))
    .filter((x): x is { question: ScoredQuestion; option: ScoredOption } => x.option !== null)
    .sort((a, b) => b.option.score - a.option.score)[0]?.option.short;

  const capacityClause = capacityPicks.join("、");
  const wantClause = willingnessPick ?? "";
  const capacityWord = qualitative(capacity);
  const wantWord = qualitative(willingness);

  if (!capacityClause || !wantClause) return "";

  if (capacity < willingness) {
    // 能力低于偏好时，"压"字才成立：这正是取 min 想说的那句话
    return `你说${capacityClause}，把承受能力压在了${capacityWord}；而${wantClause}，风险偏好落到了${wantWord}。`;
  }
  if (capacity > willingness) {
    return `${wantClause}，把风险偏好压在了${wantWord}；但你说${capacityClause}，承受能力有${capacityWord}。`;
  }
  return `你说${capacityClause}，承受能力落在${capacityWord}；${wantClause}，风险偏好也落在${wantWord}。`;
}

/**
 * 单独暴露归因句：档案里只存答案与得分，这句话在渲染时现算。
 * 这样改文案不会让旧档案留着一句已经不用的话。
 */
export function attributionFor(answers: AnswerMap): string {
  const capacity = dimensionScore(answers, "capacity");
  const willingness = dimensionScore(answers, "willingness");
  if (capacity === null || willingness === null) return "";
  return attributionText(answers, capacity, willingness);
}

/**
 * 主入口：答案 → 完整结果。
 *
 * 能力、偏好、集中度必须答完才调用（页面负责拦住未答完的提交）。
 * 行为 3 题可整体跳过，跳过时 behavior 与 behaviorLabel 都是 null——
 * 没有数据就不编，也不生成「行为 × 风险」的偏离。
 */
export function computeStyle(answers: AnswerMap): StyleResult {
  const capacity = dimensionScore(answers, "capacity");
  const willingness = dimensionScore(answers, "willingness");
  const behavior = dimensionScore(answers, "behavior");
  const cap = singleFundCap(answers);

  if (capacity === null || willingness === null) {
    throw new Error("能力与偏好两组题必须答完才能生成结果");
  }
  if (cap === undefined) {
    throw new Error("第 12 题（单只基金上限）必须先作答");
  }

  const capacityTier = scoreToTier(capacity);
  const willingnessTier = scoreToTier(willingness);
  const tier = TIERS[Math.min(tierIndex(capacityTier), tierIndex(willingnessTier))];
  const gap = tierIndex(willingnessTier) - tierIndex(capacityTier);
  const tension: Tension | null = gap >= 2 ? "want-above" : gap <= -2 ? "body-above" : null;

  return {
    capacity,
    willingness,
    behavior,
    capacityTier,
    willingnessTier,
    tier,
    tension,
    constraints: { ...TIER_CONSTRAINTS[tier], singleFundCap: cap },
    behaviorLabel: behaviorLabel(answers),
    attribution: attributionText(answers, capacity, willingness),
  };
}
