import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { PortfolioFormState } from "./PortfolioInputForm";
import {
  clearPortfolioDraft,
  loadPortfolioDraft,
  savePortfolioDraft,
} from "./storage";

const KEY = "fund-review:portfolio-draft";

const state = (overrides: Partial<PortfolioFormState> = {}): PortfolioFormState => ({
  mode: "weights",
  month: "2026-11",
  cash: "",
  rows: [{ id: 7, code: "110022", values: { weights: "60", amounts: "" } }],
  ...overrides,
});

describe("持仓持久化", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());

  it("保存后能读回全部字段", () => {
    savePortfolioDraft(
      state({
        mode: "amounts",
        month: "2026-09",
        cash: "1000",
        rows: [{ id: 7, code: "110022", values: { weights: "", amounts: "4000" } }],
      }),
    );
    const loaded = loadPortfolioDraft()!;
    expect(loaded.mode).toBe("amounts");
    expect(loaded.month).toBe("2026-09");
    expect(loaded.cash).toBe("1000");
    expect(loaded.rows).toHaveLength(1);
    expect(loaded.rows[0].code).toBe("110022");
    expect(loaded.rows[0].values).toEqual({ weights: "", amounts: "4000" });
  });

  it("读回时重新分配 id，避免与新行冲突", () => {
    savePortfolioDraft(
      state({
        rows: [
          { id: 99, code: "110022", values: { weights: "60", amounts: "" } },
          { id: 99, code: "003095", values: { weights: "40", amounts: "" } },
        ],
      }),
    );
    const loaded = loadPortfolioDraft()!;
    expect(loaded.rows.map((row) => row.id)).toEqual([0, 1]);
  });

  it("没存过时返回 null", () => {
    expect(loadPortfolioDraft()).toBeNull();
  });

  it("没有有效基金代码时不写入，避免空态覆盖上次填好的", () => {
    savePortfolioDraft(state({ rows: [{ id: 0, code: "", values: { weights: "", amounts: "" } }] }));
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("JSON 损坏时返回 null 而不是抛错", () => {
    window.localStorage.setItem(KEY, "{不是合法 JSON");
    expect(loadPortfolioDraft()).toBeNull();
  });

  it("版本不符时丢弃旧数据", () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ version: 0, state: state() }),
    );
    expect(loadPortfolioDraft()).toBeNull();
  });

  it("结构不符时返回 null", () => {
    const bad = [
      { version: 1, state: { ...state(), mode: "unknown" } },
      { version: 1, state: { ...state(), month: "2026-13" } },
      { version: 1, state: { ...state(), rows: "not-an-array" } },
      { version: 1, state: { ...state(), rows: [{ code: 110022, values: {} }] } },
      { version: 1, state: null },
      { version: 1 },
      "字符串",
    ];
    for (const payload of bad) {
      window.localStorage.setItem(KEY, JSON.stringify(payload));
      expect(loadPortfolioDraft()).toBeNull();
    }
  });

  it("超过基金上限的数据不恢复", () => {
    const rows = Array.from({ length: 21 }, (_, index) => ({
      id: index,
      code: String(110000 + index),
      values: { weights: "1", amounts: "" },
    }));
    savePortfolioDraft(state({ rows }));
    expect(loadPortfolioDraft()).toBeNull();
  });

  it("clear 之后读不到", () => {
    savePortfolioDraft(state());
    clearPortfolioDraft();
    expect(loadPortfolioDraft()).toBeNull();
  });

  it("存储被禁用时不抛错", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("QuotaExceeded");
    };
    expect(() => savePortfolioDraft(state())).not.toThrow();
    Storage.prototype.setItem = original;
  });

  it("读取时存储抛错也返回 null", () => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error("SecurityError");
    };
    expect(loadPortfolioDraft()).toBeNull();
    Storage.prototype.getItem = original;
  });
});
