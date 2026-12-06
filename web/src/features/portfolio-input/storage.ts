/**
 * 最近一次持仓的本地持久化。
 *
 * 只存「用户填了什么」，不存分析结果——结果会过期，输入不会。
 * 纯本地 localStorage，不涉及登录与云端。
 *
 * 读取一律宽容：解析失败、结构不符、版本不符都返回 null，
 * 调用方按空态处理。宁可让用户重填一次，也不能因为一条脏数据白屏。
 */

import { FUND_CODE, FUND_LIMIT, type InputMode } from "./model";
import type { PortfolioFormState, Row } from "./PortfolioInputForm";

const KEY = "fund-review:portfolio-draft";
/** 结构变化时递增：旧版本的数据直接丢弃，避免回填出错误含义的字段 */
const VERSION = 1;

type Stored = { version: number; state: PortfolioFormState };

const MODES: InputMode[] = ["weights", "amounts"];
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function isRow(value: unknown): value is Row {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  if (typeof row.code !== "string") return false;
  const values = row.values as Record<string, unknown> | undefined;
  if (typeof values !== "object" || values === null) return false;
  return MODES.every((mode) => typeof values[mode] === "string");
}

/** 校验并规整，失败返回 null。id 重新分配，避免恢复出来的 id 与新行冲突。 */
function normalize(raw: unknown): PortfolioFormState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const candidate = raw as Record<string, unknown>;
  const mode = candidate.mode as InputMode;
  if (!MODES.includes(mode)) return null;
  const month = typeof candidate.month === "string" ? candidate.month : "";
  if (!MONTH.test(month)) return null;
  const cash = typeof candidate.cash === "string" ? candidate.cash : "";
  const rows = candidate.rows;
  if (!Array.isArray(rows) || rows.length > FUND_LIMIT) return null;
  if (!rows.every(isRow)) return null;

  return {
    mode,
    month,
    cash,
    rows: rows.map((row, index) => ({
      id: index,
      code: row.code,
      values: { weights: row.values.weights, amounts: row.values.amounts },
    })),
  };
}

export function loadPortfolioDraft(): PortfolioFormState | null {
  let text: string | null;
  try {
    text = window.localStorage.getItem(KEY);
  } catch {
    // 隐私模式或存储被禁用：当作没有存过
    return null;
  }
  if (!text) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const stored = parsed as Partial<Stored>;
  if (stored.version !== VERSION) return null;
  return normalize(stored.state);
}

export function savePortfolioDraft(state: PortfolioFormState): void {
  // 只存有意义的草稿：没有任何基金行时不写，免得空态覆盖掉上次填好的
  const meaningful = state.rows.some((row) => FUND_CODE.test(row.code.trim()));
  if (!meaningful) return;
  try {
    const payload: Stored = { version: VERSION, state };
    window.localStorage.setItem(KEY, JSON.stringify(payload));
  } catch {
    // 配额满或存储被禁用：存不了就算了，不影响当前会话
  }
}

export function clearPortfolioDraft(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // 同上
  }
}
