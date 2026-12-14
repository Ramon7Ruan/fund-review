/**
 * 风格问卷的 12 道题：只放数据，不放逻辑。
 *
 * 依据 PRD v0.9 §4.1。计分全部在 scoring.ts，这里改题干或选项不需要动算法。
 *
 * 分值的两条约定（PRD §4.2 只写了「每题 0–3」，三选题会差一截，这里定死）：
 *   1. 四选题按 0 / 1 / 2 / 3 等距展开。
 *   2. 三选题按 0 / 1.5 / 3 等距展开——不是 0 / 1 / 2。只有这样每题上限都是 3，
 *      四个能力题的上限才正好是 PRD 写的 12，÷12×100 之后 R5 才到得了。
 *   3. 内部允许半档存在，界面上一律不显示（见 scoring.ts 的 qualitative）。
 *
 * 第 12 题（集中度）不参与任何维度打分，选项值是「单只基金占比上限」本身，
 * 所以它的选项结构与其余题不同，用可辨识联合区分。
 */

export type CapacityId = 1 | 2 | 3 | 4;
export type WillingnessId = 5 | 6 | 7 | 8;
export type BehaviorId = 9 | 10 | 11;
export type ConcentrationId = 12;

export type ScoredId = CapacityId | WillingnessId | BehaviorId;
export type Dimension = "capacity" | "willingness" | "behavior";

export interface ScoredOption {
  label: string;
  /** 0–3。越高表示该维度越强（能力越大 / 越愿意承担 / 行为越稳） */
  score: number;
  /** 归因句里回引作答时的短句，必须能独立成句 */
  short: string;
  /** 该选项等于「无法回答」，计分与标签都按缺失处理 */
  missing?: true;
}

export interface ScoredQuestion {
  id: ScoredId;
  dimension: Dimension;
  prompt: string;
  /** 题干下方的一句提示，用来压掉诱导性作答 */
  hint?: string;
  options: ScoredOption[];
}

export interface CapOption {
  label: string;
  /** 单只基金占比上限（百分数）；null 表示用户选择「不设上限」 */
  cap: number | null;
  short: string;
}

export interface ConcentrationQuestion {
  id: ConcentrationId;
  dimension: "concentration";
  prompt: string;
  hint?: string;
  options: CapOption[];
}

export type AnyQuestion = ScoredQuestion | ConcentrationQuestion;

export const CAPACITY_QUESTIONS: ScoredQuestion[] = [
  {
    id: 1,
    dimension: "capacity",
    prompt: "这笔钱大概多久会用到",
    options: [
      { label: "1 年内", score: 0, short: "这笔钱一年内要用" },
      { label: "1–3 年", score: 1, short: "这笔钱一到三年内要用" },
      { label: "3–5 年", score: 2, short: "这笔钱三到五年内要用" },
      { label: "5 年以上", score: 3, short: "这笔钱五年以上才用" },
    ],
  },
  {
    id: 2,
    dimension: "capacity",
    prompt: "你的收入稳定性",
    options: [
      { label: "波动大", score: 0, short: "收入波动大" },
      { label: "一般", score: 1.5, short: "收入大体一般" },
      { label: "稳定", score: 3, short: "收入稳定" },
    ],
  },
  {
    id: 3,
    dimension: "capacity",
    prompt: "若一年亏 20%，是否影响生活安排",
    options: [
      { label: "影响很大", score: 0, short: "亏损两成会影响生活安排" },
      { label: "有些影响", score: 1.5, short: "亏损两成对生活有些影响" },
      { label: "基本无影响", score: 3, short: "亏损两成基本不影响生活" },
    ],
  },
  {
    id: 4,
    dimension: "capacity",
    // 年龄敏感，所以只问区间、不问具体数字（PRD §4.1 注）。分值方向：越年轻可投期限越长。
    prompt: "你的年龄阶段",
    options: [
      { label: "30 岁以下", score: 3, short: "你还在 30 岁以下" },
      { label: "30–45 岁", score: 2, short: "你在 30 到 45 岁之间" },
      { label: "45–60 岁", score: 1, short: "你在 45 到 60 岁之间" },
      { label: "60 岁以上", score: 0, short: "你已过 60 岁" },
    ],
  },
];

export const WILLINGNESS_QUESTIONS: ScoredQuestion[] = [
  {
    id: 5,
    dimension: "willingness",
    prompt: "能接受的最大年度亏损",
    // PRD §4.1 注：选项天然递增，容易诱导往上选，必须加这句。
    hint: "按你真实能接受的程度选，不要按理想状态",
    options: [
      { label: "5%", score: 0, short: "你只能接受 5% 以内的年度亏损" },
      { label: "10%", score: 1, short: "你能接受 10% 的年度亏损" },
      { label: "20%", score: 2, short: "你能接受 20% 的年度亏损" },
      { label: "30% 以上", score: 3, short: "你愿意接受 30% 以上的年度亏损" },
    ],
  },
  {
    id: 6,
    dimension: "willingness",
    // 三个选项必须落在同一维度（风险换收益），不能混进收益预期（PRD §4.1 注）。
    prompt: "你更认同哪种说法",
    options: [
      { label: "我更在意不亏钱，收益低一点没关系", score: 0, short: "你更在意不亏钱" },
      {
        label: "我愿意承担一定波动换取中等收益",
        score: 1.5,
        short: "你愿意用一定波动换中等收益",
      },
      {
        label: "我愿意承担较大波动换取较高收益",
        score: 3,
        short: "你愿意用较大波动换较高收益",
      },
    ],
  },
  {
    id: 7,
    dimension: "willingness",
    prompt: "同样的收益，你愿意承受多大波动",
    options: [
      { label: "越小越好", score: 0, short: "你希望波动越小越好" },
      { label: "可以接受中等", score: 1.5, short: "你可以接受中等波动" },
      { label: "不在乎波动", score: 3, short: "你不在乎波动" },
    ],
  },
  {
    id: 8,
    dimension: "willingness",
    prompt: "亏损时你更容易",
    options: [
      { label: "睡不着", score: 0, short: "亏损时你会睡不着" },
      { label: "有点难受但能接受", score: 1.5, short: "亏损时你有点难受但能接受" },
      { label: "基本不影响心情", score: 3, short: "亏损基本不影响你的心情" },
    ],
  },
];

export const BEHAVIOR_QUESTIONS: ScoredQuestion[] = [
  {
    id: 9,
    dimension: "behavior",
    prompt: "上次市场大跌时你的实际动作",
    // 不设假设题（PRD §4.1 注）：「没经历过」必须留着，逼用户编一个比承认没经历更糟。
    options: [
      { label: "清仓", score: 0, short: "上次大跌你清仓了" },
      { label: "减仓", score: 1, short: "上次大跌你减了仓" },
      { label: "不动", score: 2, short: "上次大跌你没动" },
      { label: "加仓", score: 3, short: "上次大跌你加了仓" },
      { label: "没经历过", score: 0, short: "你还没经历过大跌", missing: true },
    ],
  },
  {
    id: 10,
    dimension: "behavior",
    prompt: "你多久看一次账户",
    options: [
      { label: "每天多次", score: 0, short: "你每天多次看账户" },
      { label: "每天", score: 1, short: "你每天看一次账户" },
      { label: "每周", score: 2, short: "你每周看一次账户" },
      { label: "很少", score: 3, short: "你很少看账户" },
    ],
  },
  {
    id: 11,
    dimension: "behavior",
    prompt: "有没有过「跌了就想卖、涨了就想追」",
    options: [
      { label: "经常", score: 0, short: "你经常跌了想卖、涨了想追" },
      { label: "有时", score: 1, short: "你有时跌了想卖、涨了想追" },
      { label: "很少", score: 2, short: "你很少跌了想卖、涨了想追" },
      { label: "没有", score: 3, short: "你没有跌了想卖、涨了想追过" },
    ],
  },
];

export const CONCENTRATION_QUESTION: ConcentrationQuestion = {
  id: 12,
  dimension: "concentration",
  prompt: "单只基金最多占你组合多少",
  // 集中度是风控参数，与风险偏好不是一回事，所以直问、不推导（PRD §3.1.3）。
  options: [
    { label: "20% 以内", cap: 20, short: "你能接受单只基金占两成以内" },
    { label: "30%", cap: 30, short: "你能接受单只基金占三成" },
    { label: "50%", cap: 50, short: "你能接受单只基金占一半" },
    { label: "不设上限", cap: null, short: "你对单只基金不设上限" },
  ],
};

/** 界面按这个顺序出题：能力 → 偏好 → 行为 → 集中度 */
export const QUESTIONS: AnyQuestion[] = [
  ...CAPACITY_QUESTIONS,
  ...WILLINGNESS_QUESTIONS,
  ...BEHAVIOR_QUESTIONS,
  CONCENTRATION_QUESTION,
];

export const TOTAL_QUESTIONS = QUESTIONS.length;

export function isScoredQuestion(question: AnyQuestion): question is ScoredQuestion {
  return question.dimension !== "concentration";
}

/** 行为题组可整体跳过，第 9 题选中「没经历过」也按缺失算 */
export const BEHAVIOR_IDS: BehaviorId[] = [9, 10, 11];
