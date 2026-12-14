import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  STORAGE_KEY,
  clearStyleProfile,
  loadStyleProfile,
  normalizeProfile,
  saveStyleProfile,
} from "./profile";
import { computeStyle, type AnswerMap } from "./scoring";

const LOW_ANSWERS: AnswerMap = {
  1: 0,
  2: 0,
  3: 0,
  4: 0,
  5: 0,
  6: 0,
  7: 0,
  8: 0,
  9: 0,
  10: 0,
  11: 0,
  12: 0,
};

const HIGH_ANSWERS: AnswerMap = {
  1: 3,
  2: 2,
  3: 2,
  4: 0,
  5: 3,
  6: 2,
  7: 2,
  8: 2,
  9: 3,
  10: 3,
  11: 3,
  12: 3,
};

function input(answers: AnswerMap = LOW_ANSWERS) {
  const result = computeStyle(answers);
  return {
    answers,
    scores: {
      capacity: result.capacity,
      willingness: result.willingness,
      behavior: result.behavior,
    },
    capacityTier: result.capacityTier,
    willingnessTier: result.willingnessTier,
    tier: result.tier,
    tension: result.tension,
    constraints: result.constraints,
    behaviorLabel: result.behaviorLabel,
    answeredAt: "2026-12-14T08:00:00.000Z",
  };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("档案写入 localStorage", () => {
  it("使用固定键名 fund-review:style-profile:v1，刷新后仍在", () => {
    const saved = saveStyleProfile(input());
    expect(STORAGE_KEY).toBe("fund-review:style-profile:v1");
    expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull();

    // 重新从存储读取，模拟刷新页面后内存对象已丢失
    expect(loadStyleProfile()).toEqual(saved);
  });

  it("重测覆盖旧档，只留一格「上次结果」而不累积时间线", () => {
    saveStyleProfile(input());
    const retest = saveStyleProfile(input(HIGH_ANSWERS));

    expect(retest.previous).toEqual({
      tier: "R1",
      answeredAt: "2026-12-14T08:00:00.000Z",
    });
    expect(retest.tier).toBe("R5");
    expect(loadStyleProfile()).toEqual(retest);

    const third = saveStyleProfile(input());
    expect(third.previous?.tier).toBe("R5");
  });

  it("清除后按无档案处理", () => {
    saveStyleProfile(input());
    clearStyleProfile();
    expect(loadStyleProfile()).toBeNull();
  });
});

describe("档案结构损坏时按无档案处理，不抛错", () => {
  it.each([
    ["非 JSON 文本", "not json"],
    ["JSON 原始值", "null"],
    ["空对象", "{}"],
    ["字段类型错误", JSON.stringify({ ...input(), answers: "bad" })],
    ["档位非法", JSON.stringify({ ...input(), tier: "R9" })],
    ["时间非法", JSON.stringify({ ...input(), answeredAt: "yesterday" })],
  ])("%s → null", (_label, raw) => {
    window.localStorage.setItem(STORAGE_KEY, raw);
    expect(() => loadStyleProfile()).not.toThrow();
    expect(loadStyleProfile()).toBeNull();
  });

  it("版本号不符直接丢弃旧档", () => {
    const stale = { ...input(), version: 99 };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stale));
    expect(normalizeProfile(stale)).toBeNull();
    expect(loadStyleProfile()).toBeNull();
  });

  it("normalizeProfile 拒绝非法约束与 tension，而不是修出一个半合法的档案", () => {
    expect(normalizeProfile({ ...input(), constraints: { equityRange: [0, 20], maxDrawdown: 3, singleFundCap: "30" } })).toBeNull();
    expect(normalizeProfile({ ...input(), tension: "unknown" })).toBeNull();
    expect(normalizeProfile({ ...input(), scores: { capacity: 0, willingness: "high", behavior: null } })).toBeNull();
  });

  it("localStorage 不可用（隐私模式/被禁用）时返回 null，不向上抛异常", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("storage denied");
    });

    expect(() => loadStyleProfile()).not.toThrow();
    expect(loadStyleProfile()).toBeNull();
    expect(() => saveStyleProfile(input())).not.toThrow();
    expect(() => clearStyleProfile()).not.toThrow();
  });
});
