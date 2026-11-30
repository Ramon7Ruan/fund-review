/**
 * 组合分析的展示用格式化。
 *
 * 后端只给小数（契约 2.1），百分比、正负号与配色都在前端做；
 * 配色沿用 A 股习惯：涨红跌绿，与月度回顾卡一致。
 */

export function pct(value: unknown, digits = 2, signed = false): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const text = `${(value * 100).toFixed(digits)}%`;
  return signed && value > 0 ? `+${text}` : text;
}

export function num(value: unknown, digits = 4): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return value.toFixed(digits);
}

export type Tone = "up" | "down" | "base";

export function toneOf(value: number | null | undefined): Tone {
  if (typeof value !== "number" || !Number.isFinite(value) || value === 0) return "base";
  return value > 0 ? "up" : "down";
}

export const TONE_CLASS: Record<Tone, string> = {
  up: "text-red-600",
  down: "text-emerald-600",
  base: "text-ink-900",
};
