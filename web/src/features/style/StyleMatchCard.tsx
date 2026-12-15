/**
 * 组合页「风格适配」卡片：三项检查状态 + 偏离清单。
 *
 * 位置按 PRD §7.2：摘要区之后、收益拆解之前——先回答「合不合适」，再看「钱怎么赚的」。
 *
 * 三条界面口径：
 *   1. **不给总分**。只有「3 项中 N 项通过」，没有 72 分这种数字（PRD §11 已定）。
 *   2. **偏离不用红绿**。红涨绿跌是收益的语义，这里用中性的墨色 + 琥珀提示，
 *      避免「偏离」被读成亏损、「通过」被读成上涨。
 *   3. **无法判断不算失败**。画像字段为 null 时该项标「无法判断」，不计入通过/失败
 *      （PRD §6 降级），这样一只净值不足一年的基金不会把整张卡拉成一片红。
 *
 * 没有档案时整张卡降级为引导卡，页面上其他分析照常渲染（PRD §6.3）。
 */

import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import type { FundProfile, PortfolioResponse } from "../../core/api";

import { ANIMALS } from "./animals";
import {
  matchPortfolioResponse,
  type CheckResult,
  type Deviation,
  type StyleMatchResult,
} from "./match";
import { loadStyleProfile, profileAgeNotice, type StyleProfile } from "./profile";

interface StyleMatchCardProps {
  weights: Record<string, number>;
  profiles?: FundProfile[] | null;
  /** 组合响应的元数据提供基金名称，缺少名称时用代码标识。 */
  meta?: PortfolioResponse["meta"];
  /** 测试与复用入口：不传则读本地档案 */
  profile?: StyleProfile | null;
}

const CARD_ID = "portfolio-style-match";

const pct = (ratio: number, digits = 2) => `${(ratio * 100).toFixed(digits)}%`;

const STATUS_LABEL: Record<CheckResult["status"], string> = {
  pass: "通过",
  over: "高于",
  under: "低于",
  unknown: "无法判断",
};

const STATUS_CLASS: Record<CheckResult["status"], string> = {
  // 通过用中性墨色：绿色在这个项目里代表「跌」，不能拿来表示「好」
  pass: "border-ink-200 bg-ink-100 text-ink-700",
  over: "border-amber-200 bg-amber-50 text-amber-800",
  under: "border-amber-200 bg-amber-50 text-amber-800",
  unknown: "border-ink-200 bg-white text-ink-500",
};

const CHECK_TITLE: Record<CheckResult["kind"], string> = {
  risk: "风险档",
  equity: "权益敞口",
  single: "单基上限",
};

function statusLabel(check: CheckResult): string {
  // 单只超标说「超标」比「高于」更贴题
  if (check.kind === "single" && check.status === "over") return "超标";
  return STATUS_LABEL[check.status];
}

function DeviationDetail({ item }: { item: Deviation }) {
  return (
    <>
      <p className="font-medium text-ink-900">{item.headline}</p>
      <p className="mt-1 text-ink-500">{item.why}</p>
      {item.drivers.length > 0 && (
        <ul aria-label="影响这项偏离的基金" className="mt-2 list-disc space-y-1 pl-4 text-ink-700">
          {item.drivers.map((driver) => (
            <li key={driver}>{driver}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function ResultBody({ match, profile }: { match: StyleMatchResult; profile: StyleProfile }) {
  const animal = ANIMALS[profile.tier];
  const unknownCount = 3 - match.judgedCount;
  const hasDeviations = match.deviations.length > 0;
  const ageNotice = profileAgeNotice(profile.answeredAt);

  return (
    <>
      <p className="text-sm leading-relaxed text-ink-700">
        你的档案是 <b className="text-ink-900">{animal.name}</b>
        （{animal.line}），下面是这份组合与它的三项对照。
      </p>
      {ageNotice && <p className="type-caption text-ink-600">{ageNotice}</p>}

      <p
        data-testid="style-match-count"
        className="text-xs tabular-nums text-ink-600"
      >
        {`3 项中 ${match.passedCount} 项通过`}
        {unknownCount > 0 && `，${unknownCount} 项无法判断`}
        {"。"}
      </p>

      <ul className="space-y-2">
        {match.checks.map((check) => (
          <li
            key={check.kind}
            data-testid={`style-check-${check.kind}`}
            className="flex flex-wrap items-baseline gap-x-2 gap-y-1"
          >
            <span className="min-w-[4.5rem] text-xs text-ink-500">{CHECK_TITLE[check.kind]}</span>
            <span
              className={`rounded-full border px-2 py-0.5 type-caption font-medium ${STATUS_CLASS[check.status]}`}
            >
              {statusLabel(check)}
            </span>
            <span className="min-w-0 flex-1 text-xs leading-relaxed text-ink-700">
              {check.message}
            </span>
          </li>
        ))}
      </ul>

      {/* 权益合计的分母口径：必须写出覆盖率，未知敞口的基金单列（PRD §6.1.1） */}
      {match.risk.knownWeight > 0 && match.risk.knownWeight < match.equity.totalWeight - 1e-9 && (
        <p className="text-xs leading-relaxed text-ink-600">
          {`组合加权风险档基于 ${pct(match.risk.knownWeight / match.equity.totalWeight)} 的基金权重估算。`}
        </p>
      )}
      {(match.equity.equityTotal !== null || match.equity.unknownFunds.length > 0) && (
        <p
          data-testid="style-equity-coverage"
          className="rounded-lg bg-ink-100/60 p-3 text-xs leading-relaxed text-ink-600"
        >
          {match.equity.equityTotal === null
            ? "当前持仓暂无可用于合计的权益敞口"
            : `权益合计基于 ${pct(match.equity.coverage)} 的权重估算`}
          {match.equity.unknownFunds.length > 0
            ? `；敞口未知、未计入合计的基金：${match.equity.unknownFunds
                .map((fund) => `${fund.fund_code}（${pct(fund.weight)}）`)
                .join("、")}。`
            : "；全部持仓都有可用的类型映射。"}
          {match.equity.equityTotal !== null && match.equity.unknownFunds.length > 0 &&
            "空出来的部分是类型未知，不是「没有权益」。"}
        </p>
      )}

      <div className="space-y-2">
        <h3 className="type-h3 text-ink-900">偏离清单</h3>
        {hasDeviations ? (
          <ul className="space-y-2">
            {match.deviations.map((item) => (
              <li
                key={item.dimension}
                className="rounded-lg bg-ink-100/50 p-3 text-xs leading-relaxed text-ink-700"
              >
                <DeviationDetail item={item} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs leading-relaxed text-ink-500">
            {unknownCount === 0
              ? "三项检查都在档案范围内。"
              : match.judgedCount > 0
                ? "可判断的项目均在档案范围内。"
                : "当前没有足够的数据列出偏离。"}
          </p>
        )}
      </div>

      {match.behaviorCross && (
        <div
          data-testid="style-behavior-cross"
          className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs leading-relaxed text-ink-700"
        >
          <p className="font-medium text-ink-900">行为与风险档的交叉</p>
          <DeviationDetail item={match.behaviorCross} />
        </div>
      )}

      <ul className="space-y-1 text-xs leading-relaxed text-ink-500">
        <li>
          组合档按各基金档位加权估算，未考虑持仓之间的相关性。
        </li>
        <li>
          权益敞口按基金类型估算，不是实测仓位；单只上限来自你问卷第 12 题的直接选择。
        </li>
        <li>这里只描述差异，不构成投资建议。</li>
      </ul>
    </>
  );
}

export function StyleMatchCard({ weights, profiles, meta, profile }: StyleMatchCardProps) {
  // 档案只在挂载时读一次：组合页一次请求会重渲染多次，不必反复解析 localStorage
  const [stored] = useState<StyleProfile | null>(() => loadStyleProfile());
  const active = profile === undefined ? stored : profile;

  const match = useMemo(
    () =>
      active
        ? matchPortfolioResponse(active, { weights, fund_profiles: profiles, meta })
        : null,
    [active, weights, profiles, meta],
  );

  return (
    <section className="card space-y-3" aria-labelledby={CARD_ID}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={CARD_ID} className="type-h2 text-ink-900">
          风格适配
        </h2>
        {active && (
          <p className="type-caption text-ink-600">
            {/* 只写动物名，不写 R 编号：用户记不住 R4，只记得住「比我高两档的那个」 */}
            档案：{ANIMALS[active.tier].name} ·{" "}
            <Link to="/style" className="underline underline-offset-2 hover:text-ink-900">
              重测
            </Link>
          </p>
        )}
      </div>

      {active && match ? (
        <ResultBody match={match} profile={active} />
      ) : (
        <>
          <p className="text-sm leading-relaxed text-ink-700">
            {"先花 3 分钟做个风格问卷，就能看到这份持仓是否合适——同一组数字，对不同的人结论并不一样。"}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link to="/style" className="btn">
              开始风格问卷
            </Link>
            <span className="type-caption text-ink-500">
              还没有档案时，本页其他分析照常显示，不受影响。
            </span>
          </div>
        </>
      )}
    </section>
  );
}
