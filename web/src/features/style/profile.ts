/**
 * 风格档案的本地持久化。惯例照 `features/portfolio-input/storage.ts`，键名与版本号按 PRD §8.2。
 *
 * 存「用户答了什么 + 由它推出的结论」，不存历史时间线——PRD §4.4 明确不存，
 * 避免这个页面变成行为监控。只保留「上一次结果」档位与时间，用来让用户看到自己的变化。
 *
 * 读取一律宽容：解析失败、结构不符、版本不符都返回 null，调用方按"还没有档案"处理。
 * 宁可让用户重答一次，也不能因为一条脏数据白屏。
 */

import type { AnswerMap, Constraints, Tension, Tier } from "./scoring";
import { TIERS } from "./scoring";

export const STORAGE_KEY = "fund-review:style-profile:v1";
/** 结构或计分口径变化时递增：旧档直接丢弃，避免用旧结论做出新的判断 */
const VERSION = 1;

export interface PreviousResult {
  tier: Tier;
  answeredAt: string;
}

export interface StyleProfile {
  version: number;
  answers: AnswerMap;
  scores: { capacity: number; willingness: number; behavior: number | null };
  capacityTier: Tier;
  willingnessTier: Tier;
  tier: Tier;
  tension: Tension | null;
  constraints: Constraints;
  behaviorLabel: string | null;
  /** ISO 时间串 */
  answeredAt: string;
  previous: PreviousResult | null;
}

const isTier = (value: unknown): value is Tier =>
  typeof value === "string" && (TIERS as readonly string[]).includes(value);

function isConstraint(value: unknown): value is Constraints {
  if (typeof value !== "object" || value === null) return false;
  const c = value as Record<string, unknown>;
  const range = c.equityRange;
  return (
    Array.isArray(range) &&
    range.length === 2 &&
    range.every((n) => typeof n === "number") &&
    typeof c.maxDrawdown === "number" &&
    (c.singleFundCap === null || typeof c.singleFundCap === "number")
  );
}

function isAnswerMap(value: unknown): value is AnswerMap {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value as Record<string, unknown>).every(
    ([key, v]) => /^\d+$/.test(key) && (v === null || typeof v === "number"),
  );
}

/** 校验并还原，失败返回 null。字段少一个就整份作废，不做字段级修补。 */
export function normalizeProfile(raw: unknown): StyleProfile | null {
  if (typeof raw !== "object" || raw === null) return null;
  const c = raw as Record<string, unknown>;
  if (c.version !== VERSION) return null;
  if (!isAnswerMap(c.answers)) return null;
  if (!isTier(c.tier) || !isTier(c.capacityTier) || !isTier(c.willingnessTier)) return null;
  if (!isConstraint(c.constraints)) return null;
  if (typeof c.answeredAt !== "string" || Number.isNaN(Date.parse(c.answeredAt))) return null;

  const scores = c.scores as Record<string, unknown> | undefined;
  if (typeof scores !== "object" || scores === null) return null;
  if (typeof scores.capacity !== "number" || typeof scores.willingness !== "number") return null;
  if (scores.behavior !== null && typeof scores.behavior !== "number") return null;

  const tension = c.tension;
  if (tension !== null && tension !== "want-above" && tension !== "body-above") return null;

  const previousRaw = c.previous as Record<string, unknown> | null | undefined;
  let previous: PreviousResult | null = null;
  if (previousRaw && typeof previousRaw === "object") {
    if (isTier(previousRaw.tier) && typeof previousRaw.answeredAt === "string") {
      previous = { tier: previousRaw.tier, answeredAt: previousRaw.answeredAt };
    }
  }

  return {
    version: VERSION,
    answers: c.answers,
    scores: {
      capacity: scores.capacity,
      willingness: scores.willingness,
      behavior: (scores.behavior as number | null) ?? null,
    },
    capacityTier: c.capacityTier,
    willingnessTier: c.willingnessTier,
    tier: c.tier,
    tension,
    constraints: c.constraints,
    behaviorLabel: typeof c.behaviorLabel === "string" ? c.behaviorLabel : null,
    answeredAt: c.answeredAt,
    previous,
  };
}

export function loadStyleProfile(): StyleProfile | null {
  let text: string | null;
  try {
    text = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // 隐私模式下 localStorage 会直接抛异常，按"没有档案"处理
    return null;
  }
  if (!text) return null;
  try {
    return normalizeProfile(JSON.parse(text));
  } catch {
    return null;
  }
}

/** 以作答日为起点满 12 个自然月，闰日落到次年 2 月的最后一天。 */
export function profileAgeNotice(answeredAt: string, now = new Date()): string | null {
  const answered = new Date(answeredAt);
  const anniversary = new Date(answered);
  const year = answered.getFullYear() + 1;
  const month = answered.getMonth();
  const lastDay = new Date(year, month + 1, 0).getDate();
  anniversary.setFullYear(year, month, Math.min(answered.getDate(), lastDay));
  if (!(now > anniversary)) return null;

  const label = `${answered.getFullYear()}-${String(month + 1).padStart(2, "0")}`;
  return `问卷是 ${label} 做的，情况有变化可以重测。`;
}

/**
 * 保存新档。旧档的档位与时间降级为 `previous`——这是「记录上次结果」，
 * 不是历史时间线：只留一格，再测一次就覆盖。
 */
export function saveStyleProfile(profile: Omit<StyleProfile, "version" | "previous">): StyleProfile {
  const existing = loadStyleProfile();
  const next: StyleProfile = {
    ...profile,
    version: VERSION,
    previous: existing ? { tier: existing.tier, answeredAt: existing.answeredAt } : null,
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 写不进去（配额满/隐私模式）也不影响本次查看，下次进来重答即可
  }
  return next;
}

export function clearStyleProfile(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 同上：清不掉也不阻塞，视图会回退到空态
  }
}
