/**
 * 档位 → 动物名 / 一句话 / 典型持有。
 *
 * 依据 PRD v0.9 §3.1.1。这张表是整个功能对外的唯一"脸"：
 * 界面上所有关于档位的表述都从这里取，不允许在页面里另写一套。
 *
 * 命名原则（PRD 列为"必须守住，否则这个设计会反噬"）：
 *   1. 无优劣。文案里不出现「更成熟」「更专业」「更好」，狮子不比企鹅好，只是更吃波动。
 *   2. 动物只描述人，不描述基金。基金侧只说动物名（"狮子"），不加「档」后缀，也不写"这只基金是狮子性格"。
 *   3. 不用带贬义的动物（狐狸、蛇、鼠、羊）——那会让用户觉得在被评价。
 *   4. 不配插画。项目视觉是纸白 + 宋体 + 国画牡丹，动物插画会破坏气质。
 */

import type { Tension, Tier } from "./scoring";
import { TIERS } from "./scoring";

export interface Animal {
  tier: Tier;
  name: string;
  /** 一句话：说的是"怎么持有"，不是"你有多行" */
  line: string;
  /** 典型持有品类，只用于说明这档在买什么，不作为推荐语 */
  typical: string;
}

export const ANIMALS: Record<Tier, Animal> = {
  R1: { tier: "R1", name: "企鹅", line: "站得稳，比走得快重要", typical: "货币、短债" },
  R2: { tier: "R2", name: "大象", line: "走得慢，但很难被推倒", typical: "长债、偏债、FOF 稳健" },
  R3: { tier: "R3", name: "猫", line: "灵活，能上树也能落地", typical: "平衡混合、低波指数" },
  R4: { tier: "R4", name: "狼", line: "主动出击，也接受被咬", typical: "股票型、宽基、行业 ETF" },
  R5: { tier: "R5", name: "狮子", line: "要么大胜，要么大伤", typical: "高波主题、科创" },
};

/** 光谱从左到右：企鹅 → 狮子。方向标签只标两端，不标序号、不标优劣。 */
export const SPECTRUM = TIERS.map((tier) => ANIMALS[tier]);

export const SPECTRUM_LEFT = "更少吃波动";
export const SPECTRUM_RIGHT = "更吃波动";

export type { Tension };

/**
 * 体格与心气的落差文案（PRD §3.1.2）。
 * 差 ≤1 档不出这句话：认知基本一致，再多说一句就是评判。
 */
export function tensionSentence(
  bodyTier: Tier,
  heartTier: Tier,
  tension: Tension | null,
): string | null {
  const body = ANIMALS[bodyTier];
  const heart = ANIMALS[heartTier];
  if (tension === "want-above") return `${body.name}的体格，${heart.name}的心`;
  if (tension === "body-above") return `${body.name}的体格，${heart.name}的行事`;
  return null;
}

/** 落差提示下方的一句解释：只描述，不给建议 */
export const TENSION_NOTES: Record<Tension, string> = {
  "want-above": "想冲，但底盘不支持；波动剧烈时容易做出事后后悔的决定。",
  "body-above": "有能力承担，但主动选了安稳。这是选择，不是缺陷。",
};
