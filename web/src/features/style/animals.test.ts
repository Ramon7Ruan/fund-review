import { describe, expect, it } from "vitest";

import {
  ANIMALS,
  SPECTRUM,
  SPECTRUM_LEFT,
  SPECTRUM_RIGHT,
  TENSION_NOTES,
  tensionSentence,
} from "./animals";
import type { Tier } from "./scoring";

describe("档位 → 动物", () => {
  it("五档与动物一一对应，文案按 PRD §3.1.1 定稿", () => {
    const expected: Array<[Tier, string, string]> = [
      ["R1", "企鹅", "站得稳，比走得快重要"],
      ["R2", "大象", "走得慢，但很难被推倒"],
      ["R3", "猫", "灵活，能上树也能落地"],
      ["R4", "狼", "主动出击，也接受被咬"],
      ["R5", "狮子", "要么大胜，要么大伤"],
    ];
    for (const [tier, name, line] of expected) {
      expect(ANIMALS[tier].tier).toBe(tier);
      expect(ANIMALS[tier].name).toBe(name);
      expect(ANIMALS[tier].line).toBe(line);
    }
    expect(new Set(Object.values(ANIMALS).map((a) => a.name)).size).toBe(5);
  });

  it("光谱按企鹅 → 狮子排列，方向标签只标两端", () => {
    expect(SPECTRUM.map((a) => a.name)).toEqual(["企鹅", "大象", "猫", "狼", "狮子"]);
    expect(SPECTRUM_LEFT).toBe("更少吃波动");
    expect(SPECTRUM_RIGHT).toBe("更吃波动");
  });

  it("所有对外文案无优劣暗示、无买卖建议", () => {
    const copy = [
      ...Object.values(ANIMALS).flatMap((a) => [a.name, a.line, a.typical]),
      ...Object.values(TENSION_NOTES),
    ].join(" ");
    for (const banned of ["更成熟", "更专业", "更好", "建议买入", "建议卖出", "推荐"]) {
      expect(copy).not.toContain(banned);
    }
  });
});

describe("体格与心气的落差文案", () => {
  it("心气高于体格两档：大象的体格，狮子的心", () => {
    expect(tensionSentence("R2", "R5", "want-above")).toBe("大象的体格，狮子的心");
    expect(TENSION_NOTES["want-above"]).toContain("底盘不支持");
  });

  it("体格高于心气两档：狮子的体格，大象的行事", () => {
    expect(tensionSentence("R5", "R2", "body-above")).toBe("狮子的体格，大象的行事");
    expect(TENSION_NOTES["body-above"]).not.toContain("可惜");
  });

  it("差不足两档时不出落差文案", () => {
    expect(tensionSentence("R2", "R3", null)).toBeNull();
    expect(tensionSentence("R4", "R4", null)).toBeNull();
  });
});
