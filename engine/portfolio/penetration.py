"""组合持仓穿透（v0.8）。

把多只基金的披露持仓穿透到个股：
    pen_weight_j = Σ_i (w_i × w_{j,i})

`w_i` 是基金在组合中的权重，`w_{j,i}` 是股票 j 在基金 i 内的权重。

**必须与 `compute_portfolio_exposure` 的 coverage 完全一致**——两者的差别只是
聚合粒度（行业 vs 个股），不是口径。所以这里复刻了同一套规则：

1. 跳过净值不可用的基金。
2. 无披露持仓的基金不参与。
3. 披露权重和 > 1 时按比例归一（`scale`）。
4. 披露权重和取 `min(disclosed, 1.0)`。

这四条任一改动都会让 `Σ pen_weight` 与 `exposure.coverage` 对不上。
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from engine.portfolio.types import UNMAPPED_INDUSTRY


@dataclass(frozen=True)
class FundSource:
    """一只股票在某只基金里的来源信息。

    同一只股票被多只基金持有时，会出现多条来源，`pen_weight` 是它们的和。
    """

    fund_code: str
    weight_in_fund: float
    fund_weight: float

    @property
    def contribution_to_pen(self) -> float:
        return round(self.fund_weight * self.weight_in_fund, 8)


@dataclass(frozen=True)
class PenetratedPosition:
    """穿透后的单个个股持仓。"""

    code: str
    name: str
    industry: str
    #: 穿透权重 = Σ(基金组合权重 × 基金内权重)
    pen_weight: float
    sources: tuple[FundSource, ...]
    #: 披露期。来源基金披露期不同时用「混合」，明细见 note
    quarter: str
    #: 区间收益，拿不到行情时为 None
    period_return: float | None = None
    #: 对组合的贡献 = pen_weight × period_return
    contribution: float | None = None
    industry_return: float | None = None
    #: 行业部分 = pen_weight × industry_return
    industry_part: float | None = None
    #: 个股超额 = contribution − industry_part
    excess: float | None = None
    available: bool = True
    note: str = ""

    @property
    def sort_key(self) -> float:
        """按贡献绝对值排序用；无贡献的排最后。"""
        return abs(self.contribution) if self.contribution is not None else -1.0


@dataclass(frozen=True)
class PenetratedPortfolio:
    positions: tuple[PenetratedPosition, ...]
    #: 穿透权重合计，必须与 exposure.coverage 相等
    coverage: float
    #: 未穿透部分 = 组合总权重 − coverage
    uncovered: float
    #: 披露期分布 {披露期: 基金只数}
    quarter_mix: dict[str, int] = field(default_factory=dict)
    stock_count: int = 0
    fund_count: int = 0
    notes: tuple[str, ...] = ()

    @property
    def usable(self) -> tuple[PenetratedPosition, ...]:
        """有行情、有贡献的持仓，用于求和与展示。"""
        return tuple(item for item in self.positions if item.available and item.contribution is not None)

    @property
    def total_contribution(self) -> float:
        return round(sum(item.contribution or 0.0 for item in self.usable), 8)


def _industry_of(position: Mapping[str, Any]) -> str:
    return str(position.get("industry") or "").strip() or UNMAPPED_INDUSTRY


def _period_return(
    bars: Sequence[Mapping[str, Any]], start: str, end: str
) -> float | None:
    """区间收益：区间内首末收盘价。

    与 `returns.interval` 同思路——用区间内的首末，不是个股自己的首末，
    否则不同股票会因为停牌而对应不同的区间，贡献不可比。
    """
    usable = [
        bar
        for bar in bars
        if isinstance(bar.get("date"), str)
        and start <= str(bar["date"]) <= end
        and isinstance(bar.get("close"), (int, float))
        and float(bar["close"]) > 0
    ]
    if len(usable) < 2:
        return None
    usable.sort(key=lambda bar: str(bar["date"]))
    first, last = float(usable[0]["close"]), float(usable[-1]["close"])
    return round(last / first - 1.0, 8)


def penetrate_portfolio(
    weights: Mapping[str, float],
    holdings_map: Mapping[str, Sequence[Mapping[str, Any]]],
    quotes: Mapping[str, Sequence[Mapping[str, Any]]],
    industry_map: Mapping[str, str],
    industry_returns: Mapping[str, float],
    *,
    start: str = "",
    end: str = "",
    quarters: Mapping[str, str] | None = None,
    unavailable: Iterable[str] = (),
) -> PenetratedPortfolio:
    """把多只基金的披露持仓穿透到个股。

    weights / holdings_map / unavailable / quarters 的语义与 `compute_portfolio_exposure`
    完全一致——本函数是同一套规则在个股粒度上的实现。
    """
    if not weights:
        return PenetratedPortfolio(positions=(), coverage=0.0, uncovered=0.0, notes=("组合为空",))

    total_weight = sum(weights.values())
    if total_weight > 1 + 1e-6:
        raise ValueError(f"组合权重和 {total_weight:.4f} 超过 1")
    if any(weight < 0 for weight in weights.values()):
        raise ValueError("权重不能为负")

    skipped = {str(code) for code in unavailable}
    notes: list[str] = []
    quarter_mix: dict[str, int] = {}

    # 先按股票聚合穿透权重与来源
    acc: dict[str, dict[str, Any]] = {}
    for code in sorted(weights):
        fund_weight = weights[code]
        quarter = (quarters or {}).get(code) or ""
        if code in skipped:
            continue
        positions = list(holdings_map.get(code) or [])
        if not positions:
            continue

        quarter = quarter or str(positions[0].get("quarter") or "")
        valid = [
            item
            for item in positions
            if isinstance(item.get("weight"), (int, float)) and float(item["weight"]) > 0
            and item.get("code")
        ]
        if not valid:
            continue

        # 与 exposure 同规则：披露权重和超 1 按比例归一
        disclosed = sum(float(item["weight"]) for item in valid)
        scale = 1.0
        if disclosed > 1.0 + 1e-9:
            scale = 1.0 / disclosed
            notes.append(f"{code} 披露权重和 {disclosed:.4f} 超过 1，已按比例归一")

        if quarter:
            quarter_mix[quarter] = quarter_mix.get(quarter, 0) + 1

        for item in valid:
            stock = str(item["code"])
            held = float(item["weight"]) * scale
            entry = acc.get(stock)
            if entry is None:
                entry = {
                    "name": str(item.get("name") or stock),
                    "industry": _industry_of(item),
                    "pen_weight": 0.0,
                    "sources": [],
                    "quarters": set(),
                }
                acc[stock] = entry
            entry["pen_weight"] += fund_weight * held
            entry["sources"].append(
                FundSource(
                    fund_code=code,
                    weight_in_fund=round(held, 8),
                    fund_weight=round(fund_weight, 8),
                )
            )
            if quarter:
                entry["quarters"].add(quarter)

    positions_out: list[PenetratedPosition] = []
    for stock, entry in acc.items():
        industry = industry_map.get(stock) or entry["industry"] or UNMAPPED_INDUSTRY
        pen_weight = round(entry["pen_weight"], 8)
        quarter_set = sorted(entry["quarters"])
        if len(quarter_set) == 1:
            quarter_label = quarter_set[0]
        elif len(quarter_set) > 1:
            quarter_label = "混合"
        else:
            quarter_label = ""

        bars = quotes.get(stock) or []
        period_return = _period_return(bars, start, end) if start and end else None
        contribution = (
            round(pen_weight * period_return, 8) if period_return is not None else None
        )
        industry_return = industry_returns.get(industry)
        industry_part = (
            round(pen_weight * industry_return, 8)
            if industry_return is not None and period_return is not None
            else None
        )
        excess = (
            round(contribution - industry_part, 8)
            if contribution is not None and industry_part is not None
            else None
        )

        note_parts: list[str] = []
        if period_return is None:
            note_parts.append("无区间行情，未计入贡献")
        if len(quarter_set) > 1:
            note_parts.append(f"来自不同披露期：{'、'.join(quarter_set)}")
        if industry_return is None:
            note_parts.append("无行业指数收益，超额不可算")

        positions_out.append(
            PenetratedPosition(
                code=stock,
                name=str(entry["name"]),
                industry=industry,
                pen_weight=pen_weight,
                sources=tuple(
                    sorted(entry["sources"], key=lambda item: -item.contribution_to_pen)
                ),
                quarter=quarter_label,
                period_return=period_return,
                contribution=contribution,
                industry_return=round(industry_return, 8) if industry_return is not None else None,
                industry_part=industry_part,
                excess=excess,
                available=period_return is not None,
                note="；".join(note_parts),
            )
        )

    positions_out.sort(key=lambda item: (-item.pen_weight, item.code))
    coverage = round(sum(item.pen_weight for item in positions_out), 8)
    uncovered = round(total_weight - coverage, 8)

    if not start or not end:
        notes.append("缺少组合区间，个股收益未计算")
    missing_quote = sum(1 for item in positions_out if not item.available)
    if missing_quote:
        notes.append(f"{missing_quote} 只个股无区间行情，未计入贡献")
    if len(quarter_mix) > 1:
        detail = "、".join(f"{quarter}={count} 只" for quarter, count in sorted(quarter_mix.items()))
        notes.append(f"各基金披露期不同，逐只标注：{detail}")

    return PenetratedPortfolio(
        positions=tuple(positions_out),
        coverage=coverage,
        uncovered=uncovered,
        quarter_mix=quarter_mix,
        stock_count=len(positions_out),
        fund_count=sum(1 for code in weights if code not in skipped and holdings_map.get(code)),
        notes=tuple(notes),
    )
