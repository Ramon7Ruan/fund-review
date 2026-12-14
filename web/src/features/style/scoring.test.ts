import { describe, expect, it } from "vitest";

import {
  CAPACITY_QUESTIONS,
  CONCENTRATION_QUESTION,
  QUESTIONS,
  WILLINGNESS_QUESTIONS,
  type ScoredQuestion,
} from "./questions";
import {
  computeStyle,
  behaviorLabel,
  dimensionScore,
  qualitative,
  scoreToTier,
  type AnswerMap,
} from "./scoring";

/** 取该题分值最低/最高的选项下标。第 9 题的「没经历过」永远不是答案，单独处理。 */
function lowest(question: ScoredQuestion): number {
  return question.options.reduce(
    (best, option, index) => (option.score < question.options[best].score ? index : best),
    0,
  );
}
function highest(question: ScoredQuestion): number {
  let bestIndex = 0;
  let bestScore = -Infinity;
  question.options.forEach((option, index) => {
    if (option.missing) return;
    if (option.score > bestScore) {
      bestScore = option.score;
      bestIndex = index;
    }
  });
  return bestIndex;
}

/** 先铺一份"全部取最低/最高"的底稿，再按需覆盖某一题 */
function answersWith(spec: AnswerMap = {}, fill: "low" | "high" = "low"): AnswerMap {
  const base: AnswerMap = {};
  for (const question of CAPACITY_QUESTIONS) {
    base[question.id] = fill === "low" ? lowest(question) : highest(question);
  }
  for (const question of WILLINGNESS_QUESTIONS) {
    base[question.id] = fill === "low" ? lowest(question) : highest(question);
  }
  for (const id of [9, 10, 11]) base[id] = fill === "low" ? 0 : 3;
  base[CONCENTRATION_QUESTION.id] = fill === "low" ? 0 : 3;
  return { ...base, ...spec };
}

describe("档位映射：半开区间，边界不重叠", () => {
  it.each([
    [0, "R1"],
    [19.9, "R1"],
    [20, "R2"],
    [39.9, "R2"],
    [40, "R3"],
    [59.9, "R3"],
    [60, "R4"],
    [79.9, "R4"],
    [80, "R5"],
    [100, "R5"],
  ])("%s → %s", (score, tier) => {
    expect(scoreToTier(score)).toBe(tier);
  });

  it("越界值被夹住，不会落到 R0 或 R6", () => {
    expect(scoreToTier(-5)).toBe("R1");
    expect(scoreToTier(120)).toBe("R5");
  });
});

describe("三维计分", () => {
  it("全取最低分 → 能力与偏好都到 R1，合成 R1", () => {
    const result = computeStyle(answersWith({}, "low"));
    expect(result.capacity).toBe(0);
    expect(result.willingness).toBe(0);
    expect(result.tier).toBe("R1");
    expect(result.tension).toBeNull();
  });

  it("全取最高分 → 到 R5", () => {
    const result = computeStyle(answersWith({}, "high"));
    expect(result.capacity).toBe(100);
    expect(result.willingness).toBe(100);
    expect(result.tier).toBe("R5");
  });

  it("第 9 题选「没经历过」该题不计分，行为维度按剩余两题归一化", () => {
    // 第 9 题缺失 + 第 10、11 题都取最高分 → 应当 100，而不是被当成 2/3
    const result = computeStyle(answersWith({ 9: 4, 10: 3, 11: 3 }));
    expect(result.behavior).toBe(100);
    expect(result.behaviorLabel).toBeNull();
  });

  it("行为三题全跳过 → behavior 与标签都为 null，档位仍算得出", () => {
    const result = computeStyle(answersWith({ 9: null, 10: null, 11: null }, "high"));
    expect(result.behavior).toBeNull();
    expect(result.behaviorLabel).toBeNull();
    expect(result.tier).toBe("R5");
  });

  it("耐受力越低的行为标签照第 9 题给出", () => {
    expect(behaviorLabel({ 9: 2 })).toBe("下跌时倾向观望");
    expect(behaviorLabel({ 9: 4 })).toBeNull();
    expect(behaviorLabel({})).toBeNull();
  });

  it("定性词与档位共用同一套边界", () => {
    expect(qualitative(0)).toBe("很低");
    expect(qualitative(45)).toBe("中等");
    expect(qualitative(80)).toBe("很高");
  });
});

describe("合成规则：取 min，不取平均", () => {
  it("能力 R2 + 偏好 R4 → 合成 R2，并标出心气高于体格", () => {
    const result = computeStyle(
      answersWith({ 1: 0, 2: 1, 3: 1, 4: 2, 5: 3, 6: 2, 7: 1, 8: 1 }),
    );
    expect(result.capacityTier).toBe("R2");
    expect(result.willingnessTier).toBe("R4");
    expect(result.tier).toBe("R2");
    expect(result.tension).toBe("want-above");
  });

  it("能力 R4 + 偏好 R2 → 合成 R2，并标出体格高于心气", () => {
    const result = computeStyle(
      answersWith({ 1: 2, 2: 2, 3: 2, 4: 2, 5: 1, 6: 0, 7: 1, 8: 0 }),
    );
    expect(result.capacityTier).toBe("R4");
    expect(result.willingnessTier).toBe("R2");
    expect(result.tier).toBe("R2");
    expect(result.tension).toBe("body-above");
  });

  it("两维同档 → 合成同档，且不出落差提示", () => {
    const result = computeStyle(
      answersWith({ 1: 2, 2: 2, 3: 2, 4: 2, 5: 3, 6: 2, 7: 1, 8: 1 }),
    );
    expect(result.capacityTier).toBe("R4");
    expect(result.willingnessTier).toBe("R4");
    expect(result.tier).toBe("R4");
    expect(result.tension).toBeNull();
  });

  it("差 1 档不算落差", () => {
    // 能力 R3（50）+ 偏好 R4（75）→ 只有一档差，不该出「狼的体格」
    const result = computeStyle(
      answersWith({ 1: 1, 2: 1, 3: 1, 4: 2, 5: 3, 6: 2, 7: 1, 8: 1 }),
    );
    expect(result.capacityTier).toBe("R3");
    expect(result.willingnessTier).toBe("R4");
    expect(result.tension).toBeNull();
  });

  it("同一组答案多次计算完全一致", () => {
    const answers = answersWith({ 1: 1, 5: 3, 9: 2 });
    expect(computeStyle(answers)).toEqual(computeStyle(answers));
  });
});

describe("约束推导", () => {
  it("两项由等级推导，单只基金上限直接取第 12 题", () => {
    const result = computeStyle(answersWith({ 12: 1 }));
    expect(result.tier).toBe("R1");
    expect(result.constraints.equityRange).toEqual([0, 20]);
    expect(result.constraints.maxDrawdown).toBe(3);
    expect(result.constraints.singleFundCap).toBe(30);
  });

  it("第 12 题选「不设上限」时上限为 null，不是 0", () => {
    const result = computeStyle(answersWith({ 12: 3 }));
    expect(result.constraints.singleFundCap).toBeNull();
  });

  it("R5 的可接受回撤取 40%，不设「无上限」", () => {
    const result = computeStyle(answersWith({}, "high"));
    expect(result.tier).toBe("R5");
    expect(result.constraints.equityRange).toEqual([80, 100]);
    expect(result.constraints.maxDrawdown).toBe(40);
  });
});

describe("可解释性", () => {
  it("归因句回引具体作答，而不是复述结论", () => {
    const result = computeStyle(answersWith({ 1: 0, 2: 1, 3: 1, 4: 2, 5: 3, 6: 2, 7: 1, 8: 1 }));
    expect(result.attribution).toContain("这笔钱一年内要用");
    expect(result.attribution).toContain("30% 以上的年度亏损");
    expect(result.attribution).toContain("承受能力");
  });
});

describe("未答完时的防线", () => {
  it("能力组缺题直接抛错，不静默给一个假档位", () => {
    expect(() => computeStyle({ 5: 1, 6: 1, 7: 1, 8: 1, 12: 0 })).toThrow();
  });

  it("第 12 题没答时抛错——不能用 null 冒充「不设上限」", () => {
    const answers = answersWith();
    // 用 Reflect 删键：Record 的键在类型上是必填的，delete 会被 strict 拦下
    Reflect.deleteProperty(answers, 12);
    expect(() => computeStyle(answers)).toThrow();
  });
});

describe("题库自身的一致性", () => {
  it("共 12 题，题号连续且唯一", () => {
    expect(QUESTIONS.map((q) => q.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("每个计分维度的题数上限都是 12（四题 × 3）", () => {
    const maxOf = (list: ScoredQuestion[]) =>
      list.reduce((sum, q) => sum + Math.max(...q.options.map((o) => o.score)), 0);
    expect(maxOf(CAPACITY_QUESTIONS)).toBe(12);
    expect(maxOf(WILLINGNESS_QUESTIONS)).toBe(12);
  });

  it("第 9 题保留「没经历过」，且标记为缺失", () => {
    const ninth = QUESTIONS.find((q) => q.id === 9);
    const missing = ninth?.options.filter((o) => "missing" in o) ?? [];
    expect(missing).toHaveLength(1);
  });

  it("行为题的缺失选项不影响行为维度计分分母", () => {
    expect(dimensionScore({ 9: 4 }, "behavior")).toBeNull();
  });
});
