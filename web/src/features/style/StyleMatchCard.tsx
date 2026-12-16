/**
 * 组合页「风格适配」卡片：你的风格 × 持仓风格 + 三项检查 + 偏离清单。
 *
 * 位置：组合页标题之下、分析网格之前（用户要求放到显眼位置；原 PRD §7.2 的
 * 「摘要区之后、收益拆解之前」被此举覆盖，逻辑与口径不变）。
 *
 * 第一屏要一眼回答两件事：**持仓的基金风格是什么、你自己的风格是什么、两者是否相符**——
 * 左边「你的风格（动物）」、右边「持仓风格（档位别名 + 构成）」、中间是档位关系结论；
 * 下方两行光谱把两者落在同一把尺子上（两行各自标点，同档时也不重叠）。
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

import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import type {
  FundDetail,
  FundProfile,
  IndustryContext,
  PortfolioResponse,
} from "../../core/api";

import { ANIMALS, SPECTRUM, SPECTRUM_LEFT, SPECTRUM_RIGHT } from "./animals";
import { diagnosePortfolio, type FundDiagnosis } from "./diagnose";
import { FundDiagnosisSection } from "./FundDiagnosisSection";
import {
  matchPortfolioResponse,
  tierAlias,
  type CheckResult,
  type Deviation,
  type RiskCheck,
  type StyleMatchResult,
} from "./match";
import { loadStyleProfile, profileAgeNotice, type StyleProfile } from "./profile";
import { tierIndex } from "./scoring";

interface StyleMatchCardProps {
  weights: Record<string, number>;
  profiles?: FundProfile[] | null;
  /** 组合响应的元数据提供基金名称，缺少名称时用代码标识。 */
  meta?: PortfolioResponse["meta"];
  /** 逐只持仓摘要；只有请求 style_detail 时才有值，否则 null/undefined。 */
  fundDetails?: FundDetail[] | null;
  /** 行业指数行情对照事实；只有请求 style_detail 时才有值。 */
  industryContext?: IndustryContext | null;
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

const VERDICT_LABEL: Record<CheckResult["status"], string> = {
  pass: "相符",
  over: "偏高",
  under: "偏低",
  unknown: "无法判断",
};

const VERDICT_CLASS: Record<CheckResult["status"], string> = {
  pass: "border-ink-200 bg-white text-ink-900",
  over: "border-amber-200 bg-amber-50 text-amber-800",
  under: "border-amber-200 bg-amber-50 text-amber-800",
  unknown: "border-ink-200 bg-white text-ink-500",
};

/** 头部一句话：持仓加权档相对你的档案怎么走。只说档位差，不写评价。 */
function verdictNote(risk: RiskCheck): string {
  const gap = risk.gap;
  if (gap === null) return "持仓净值不足一年等，暂不能评级";
  if (gap === 0) return "与你的风格同档";
  const steps = Math.abs(gap);
  const dir = gap > 0 ? "高" : "低";
  return steps <= 1 ? `比你的风格${dir} ${steps} 档 · 在容差内` : `比你的风格${dir} ${steps} 档`;
}

/** 第一屏：你的风格｜档位关系｜持仓风格。并排放在同一行（窄屏纵排）。 */
function StyleHeadline({ match, profile }: { match: StyleMatchResult; profile: StyleProfile }) {
  const mine = ANIMALS[profile.tier];
  const holdingTier = match.risk.portfolioTier;
  const mix = match.holdingTierShares;

  return (
    <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-stretch">
      <div className="rounded-lg bg-ink-100/60 p-4">
        <p className="label">你的风格</p>
        <p data-testid="style-mine" className="mt-1 type-h1 text-ink-900">
          {mine.name}
        </p>
        <p className="mt-1 type-caption leading-relaxed text-ink-600">{mine.line}</p>
      </div>

      <div className="flex flex-row items-center justify-center gap-2 text-center md:flex-col md:px-2">
        <span
          data-testid="style-verdict"
          className={`rounded-full border px-3 py-1 type-h3 ${VERDICT_CLASS[match.risk.status]}`}
        >
          {VERDICT_LABEL[match.risk.status]}
        </span>
        <p className="type-caption text-ink-600">{verdictNote(match.risk)}</p>
      </div>

      <div className="rounded-lg bg-ink-100/60 p-4">
        <p className="label">持仓风格</p>
        <p data-testid="style-holding" className="mt-1 type-h1 text-ink-900">
          {holdingTier === null ? "无法判断" : tierAlias(holdingTier)}
        </p>
        <p className="mt-1 type-caption leading-relaxed text-ink-600">
          {holdingTier === null ? "暂时算不出加权档" : "按各基金风险档 × 权重加权估算"}
        </p>
        {mix.length > 1 && (
          <p className="mt-1 type-caption text-ink-600">
            持仓构成：{mix.map((item) => `${tierAlias(item.tier)} ${pct(item.weight, 0)}`).join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}

/** 两行光谱：你的风格与持仓风格各占一行，同一把尺子对照（同档也不会叠字）。 */
function SpectrumCompare({
  profileTier,
  holdingTier,
}: {
  profileTier: StyleProfile["tier"];
  holdingTier: number | null;
}) {
  const mineIndex = tierIndex(profileTier);
  const holdingIndex = holdingTier === null ? null : holdingTier - 1;

  return (
    <div data-testid="style-spectrum" className="rounded-lg bg-ink-100/40 p-4">
      <div className="grid grid-cols-5 text-center type-caption">
        {SPECTRUM.map((animal, index) => (
          <span
            key={animal.tier}
            className={
              index === mineIndex || index === holdingIndex
                ? "font-medium text-ink-900"
                : "text-ink-600"
            }
          >
            {animal.name}
          </span>
        ))}
      </div>
      <div className="relative mt-1 h-6">
        <div className="absolute inset-x-0 top-2 h-px bg-ink-300" />
        <span
          className="absolute top-3 -translate-x-1/2 whitespace-nowrap type-caption text-ink-700"
          style={{ left: `${(mineIndex + 0.5) * 20}%` }}
        >
          ▲ 你的风格
        </span>
      </div>
      {holdingIndex !== null && (
        <div className="relative mt-1 h-6">
          <div className="absolute inset-x-0 top-2 h-px bg-ink-300" />
          <span
            className="absolute top-3 -translate-x-1/2 whitespace-nowrap type-caption text-ink-700"
            style={{ left: `${(holdingIndex + 0.5) * 20}%` }}
          >
            ▲ 持仓风格
          </span>
        </div>
      )}
      <div className="mt-1 flex justify-between type-caption text-ink-600">
        <span>{SPECTRUM_LEFT}</span>
        <span>{SPECTRUM_RIGHT}</span>
      </div>
    </div>
  );
}

function DeviationDetail({
  item,
  funds,
  onSelectFund,
}: {
  item: Deviation;
  funds?: FundDiagnosis[];
  onSelectFund?: (code: string) => void;
}) {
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
      {onSelectFund && funds && funds.length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-500">
          <span>查看基金解读：</span>
          {funds.map((fund) => (
            <button
              key={fund.fund_code}
              type="button"
              data-testid={`style-deviation-fund-${fund.fund_code}`}
              onClick={() => onSelectFund(fund.fund_code)}
              className="underline underline-offset-2 hover:text-ink-900"
            >
              {fund.name ?? fund.fund_code}
            </button>
          ))}
        </p>
      )}
    </>
  );
}

function ResultBody({
  match,
  profile,
  diagnoses,
  hasDetails,
  focusFund,
  onSelectFund,
  onFocusConsumed,
}: {
  match: StyleMatchResult;
  profile: StyleProfile;
  diagnoses: FundDiagnosis[];
  hasDetails: boolean;
  focusFund: string | null;
  onSelectFund: (code: string) => void;
  onFocusConsumed: () => void;
}) {
  const unknownCount = 3 - match.judgedCount;
  const hasDeviations = match.deviations.length > 0;
  const ageNotice = profileAgeNotice(profile.answeredAt);
  const deviating = diagnoses.filter((item) => item.isDeviating);
  const topDrivers = deviating.slice(0, 2);

  function relatedFunds(dimension: Deviation["dimension"]): FundDiagnosis[] {
    const kind = dimension === "behavior" ? "risk" : dimension;
    return diagnoses.filter((item) => item.deviations.some((dev) => dev.kind === kind));
  }

  return (
    <>
      <StyleHeadline match={match} profile={profile} />
      <SpectrumCompare profileTier={profile.tier} holdingTier={match.risk.portfolioTier} />
      {ageNotice && <p className="type-caption text-ink-600">{ageNotice}</p>}

      <p
        data-testid="style-match-count"
        className="text-xs tabular-nums text-ink-600"
      >
        {`3 项中 ${match.passedCount} 项通过`}
        {unknownCount > 0 && `，${unknownCount} 项无法判断`}
        {"。"}
      </p>

      {hasDetails && topDrivers.length > 0 && (
        <p
          data-testid="style-top-driver"
          className="flex flex-wrap items-baseline gap-x-1 type-caption leading-relaxed text-ink-700"
        >
          <span className="text-ink-500">主要偏离来源：</span>
          {topDrivers.map((fund, index) => (
            <span key={fund.fund_code}>
              {index > 0 && "、"}
              <button
                type="button"
                onClick={() => onSelectFund(fund.fund_code)}
                className="underline underline-offset-2 hover:text-ink-900"
              >
                {fund.name?.trim() || fund.fund_code}（占 {pct(fund.weight)}，
                {fund.deviations[0]?.label ?? "偏离"}）
              </button>
            </span>
          ))}
          {deviating.length > topDrivers.length && ` 等 ${deviating.length} 只`}
        </p>
      )}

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
                <DeviationDetail
                  item={item}
                  funds={hasDetails ? relatedFunds(item.dimension) : undefined}
                  onSelectFund={hasDetails ? onSelectFund : undefined}
                />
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

      {hasDetails && (
        <FundDiagnosisSection
          diagnoses={diagnoses}
          focusFund={focusFund}
          onFocusConsumed={onFocusConsumed}
        />
      )}

      {match.behaviorCross && (
        <div
          data-testid="style-behavior-cross"
          className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs leading-relaxed text-ink-700"
        >
          <p className="font-medium text-ink-900">行为与风险档的交叉</p>
          <DeviationDetail
            item={match.behaviorCross}
            funds={hasDetails ? relatedFunds("behavior") : undefined}
            onSelectFund={hasDetails ? onSelectFund : undefined}
          />
        </div>
      )}

      <ul className="space-y-1 text-xs leading-relaxed text-ink-500">
        <li>
          组合档按各基金档位加权估算，未考虑持仓之间的相关性。
        </li>
        <li>
          权益敞口按基金类型估算，不是实测仓位；单只上限来自你问卷第 12 题的直接选择。
        </li>
        {hasDetails && (
          <li>
            逐只基金解读中的持仓为最近一期披露的前十大；行业指数不是基金业绩基准，仅用于波动对照。
          </li>
        )}
        <li>这里只描述差异，不构成投资建议。</li>
      </ul>
    </>
  );
}

export function StyleMatchCard({
  weights,
  profiles,
  meta,
  fundDetails,
  industryContext,
  profile,
}: StyleMatchCardProps) {
  // 档案只在挂载时读一次：组合页一次请求会重渲染多次，不必反复解析 localStorage
  const [stored] = useState<StyleProfile | null>(() => loadStyleProfile());
  const [focusFund, setFocusFund] = useState<string | null>(null);
  const active = profile === undefined ? stored : profile;

  const match = useMemo(
    () =>
      active
        ? matchPortfolioResponse(active, { weights, fund_profiles: profiles, meta })
        : null,
    [active, weights, profiles, meta],
  );

  const diagnoses = useMemo(
    () =>
      active
        ? diagnosePortfolio(active, {
            weights,
            fund_profiles: profiles,
            meta,
            fund_details: fundDetails,
            industry_context: industryContext,
          })
        : [],
    [active, weights, profiles, meta, fundDetails, industryContext],
  );

  const hasDetails = Boolean(
    active && match && Array.isArray(fundDetails) && fundDetails.length > 0,
  );
  const handleSelectFund = useCallback((code: string) => setFocusFund(code), []);
  const handleFocusConsumed = useCallback(() => setFocusFund(null), []);

  return (
    <section className="card space-y-3" aria-labelledby={CARD_ID}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={CARD_ID} className="type-h2 text-ink-900">
          风格适配
        </h2>
        {active && (
          <p className="type-caption text-ink-600">
            <Link to="/style" className="underline underline-offset-2 hover:text-ink-900">
              重测风格问卷
            </Link>
          </p>
        )}
      </div>

      {active && match ? (
        <ResultBody
          match={match}
          profile={active}
          diagnoses={diagnoses}
          hasDetails={hasDetails}
          focusFund={focusFund}
          onSelectFund={handleSelectFund}
          onFocusConsumed={handleFocusConsumed}
        />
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
