"""组合行业暴露汇总（契约 4.8）。

exposure_i = Σ_j w_j × industry_weight_j,i

三条口径必须守住：
1. 只用最近一期披露持仓，前十大之和 < 1 是正常的，差额进 ``uncovered``。
2. 行业映射缺失的持仓归到「未映射」组，不猜行业；它同样计入 coverage。
3. 各基金披露期可能不同，逐只标注 quarter，不合并成「同期」。
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from engine.portfolio.types import (
    UNMAPPED_INDUSTRY,
    FundExposure,
    IndustryWeight,
    PortfolioExposure,
)


def _industry_of(position: Mapping[str, Any]) -> str:
    return str(position.get("industry") or "").strip() or UNMAPPED_INDUSTRY


def compute_portfolio_exposure(
    weights: Mapping[str, float],
    holdings_map: Mapping[str, Sequence[Mapping[str, Any]]],
    *,
    quarters: Mapping[str, str] | None = None,
    unavailable: Iterable[str] = (),
    cash_weight: float | None = None,
) -> PortfolioExposure:
    """把多只基金的披露持仓按组合权重汇总成行业暴露。

    weights: {基金代码: 期初权重}，和 ≤ 1，差额为现金。
    holdings_map: {基金代码: [{code, name, weight, industry, quarter}]}。
    quarters: {基金代码: 披露期}，缺省时取该基金第一条持仓的 quarter。
    unavailable: 已判定不可用的基金，其权重只计入 uncovered，不参与行业汇总。
    """
    if not weights:
        return PortfolioExposure(notes=("组合为空，无行业暴露",))

    total_weight = sum(weights.values())
    if total_weight > 1 + 1e-6:
        raise ValueError(f"组合权重和 {total_weight:.4f} 超过 1")
    if any(weight < 0 for weight in weights.values()):
        raise ValueError("权重不能为负")

    cash = round(1.0 - total_weight, 8) if cash_weight is None else cash_weight
    skipped = {str(code) for code in unavailable}
    industries: dict[str, float] = {}
    funds: list[FundExposure] = []
    notes: list[str] = ["行业暴露为最近一期披露持仓口径，不等于实时持仓"]

    for code in sorted(weights):
        weight = weights[code]
        quarter = (quarters or {}).get(code) or ""
        if code in skipped:
            funds.append(
                FundExposure(
                    fund_code=code,
                    weight=round(weight, 8),
                    quarter=quarter,
                    coverage=0.0,
                    available=False,
                    note="净值不可用，权重计入未覆盖部分",
                )
            )
            continue

        positions = list(holdings_map.get(code) or [])
        if not positions:
            funds.append(
                FundExposure(
                    fund_code=code,
                    weight=round(weight, 8),
                    quarter=quarter,
                    coverage=0.0,
                    available=False,
                    note="无披露持仓，权重计入未覆盖部分",
                )
            )
            continue

        quarter = quarter or str(positions[0].get("quarter") or "")
        per_industry: dict[str, float] = {}
        disclosed = 0.0
        for position in positions:
            held = position.get("weight")
            if not isinstance(held, (int, float)) or held <= 0:
                continue
            disclosed += float(held)
            industry = _industry_of(position)
            per_industry[industry] = per_industry.get(industry, 0.0) + float(held)

        # 权重和 > 1 说明数据本身有问题，按比例压回 1，并在 notes 里说清楚
        scale = 1.0
        if disclosed > 1.0 + 1e-9:
            scale = 1.0 / disclosed
            notes.append(f"{code} 披露权重和 {disclosed:.4f} 超过 1，已按比例归一")
        else:
            disclosed = min(disclosed, 1.0)

        for industry, industry_weight in per_industry.items():
            industries[industry] = industries.get(industry, 0.0) + weight * industry_weight * scale

        funds.append(
            FundExposure(
                fund_code=code,
                weight=round(weight, 8),
                quarter=quarter,
                coverage=round(disclosed * scale, 8),
                available=True,
            )
        )

    coverage = round(sum(industries.values()), 8)
    uncovered = round(total_weight - coverage, 8)
    # 「未映射」已含在 coverage 里；单列出来，页面才能把
    # 「落到行业上的权重 ≤ 组合股票权重」这一步对账讲清楚
    unmapped_weight = round(industries.get(UNMAPPED_INDUSTRY, 0.0), 8)

    if UNMAPPED_INDUSTRY in industries:
        notes.append(f"「{UNMAPPED_INDUSTRY}」组为行业映射缺失的持仓，单列不猜行业")
    if any(not item.available for item in funds):
        notes.append("部分基金无可用披露持仓，其权重计入未覆盖部分")
    differing = {item.fund_code: item.quarter for item in funds if item.quarter}
    if len(set(differing.values())) > 1:
        detail = "、".join(f"{code}={quarter}" for code, quarter in sorted(differing.items()))
        notes.append(f"各基金披露期不同，逐只标注：{detail}")

    ordered = tuple(
        IndustryWeight(industry=industry, weight=round(weight, 8))
        for industry, weight in sorted(industries.items(), key=lambda item: (-item[1], item[0]))
    )

    return PortfolioExposure(
        industries=ordered,
        coverage=coverage,
        uncovered=uncovered,
        unmapped_weight=unmapped_weight,
        funds=tuple(funds),
        cash_weight=round(cash, 8),
        notes=tuple(notes),
    )
