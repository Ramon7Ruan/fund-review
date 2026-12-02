"""组合复权曲线与区间最大回撤（契约 4.9）。

和 ``compute_portfolio_return`` 分开的原因：收益只看首末两点，曲线要按日对齐，
涉及交易日并集、缺日填充与停牌提示，是另一套逻辑。

「哪些基金可用」「共同首末交易日是哪两天」直接复用 ``core._common_bounds``（只读调用，
不改它的实现）——两边一旦各判一次，``I_last − 1`` 与 ``total_return`` 就会对不上。

只用 ``total_return_index``（分红再投资复权指数），不用单位净值：
分红月单位净值会因除息下跌，用它会画出一条不存在的跌幅。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from engine.returns.core import _common_bounds
from engine.returns.types import CurvePoint, PortfolioCurve

# 曲线与收益的一致性容差（契约 4.9）。对不上就是算法错，不许放过。
IDENTITY_TOLERANCE = 1e-8
# 组合收益按「分项各自 round(8) 后求和」，每只基金最多引入 5e-9 的偏差；
# 基金越多，末值与 total_return 的差越大。容差按数量放宽，但量级仍在 1e-8，
# 远小于任何真实的算法错误。
ROUNDING_SLACK_PER_FUND = 5e-9


def identity_tolerance(fund_count: int) -> float:
    """恒等校验容差：吸收分项舍入，随组合基金数放宽。"""
    return max(IDENTITY_TOLERANCE, fund_count * ROUNDING_SLACK_PER_FUND + 1e-9)


# 连续缺日达到该天数时在 notes 里点名，避免「悄悄把一条直线当净值」
LONG_GAP_TRADING_DAYS = 3


def _longest_run(missing: set[str], calendar: Sequence[str]) -> int:
    longest = run = 0
    for day in calendar:
        if day in missing:
            run += 1
            longest = max(longest, run)
        else:
            run = 0
    return longest


def compute_portfolio_curve(
    weights: Mapping[str, float],
    index_map: Mapping[str, Sequence[Mapping[str, Any]]],
    month: str,
    total_return: float | None = None,
) -> PortfolioCurve:
    """按日合成组合复权指数。

    I_t = Σ_available w_i × (I_i,t / I_i,start) + Σ_unavailable w_i × 1 + w_cash × 1

    - 日期取可用基金交易日的并集；某基金缺日沿用前一有效值，记入 ``filled_days``。
    - 现金仓位（1 − Σw）按水平线参与，与 ``compute_portfolio_return`` 同口径记 0 收益。
    - 前值填充只用于时间轴对齐，不改变任何单只基金的区间收益，也不改变首末两点。
    - 不可用基金按水平线参与，权重记入 ``unavailable_weight``，页面与报告要标注。
    - 传入 ``total_return`` 时校验 ``|I_last − 1 − total_return|`` 是否落在
      ``identity_tolerance(基金数)`` 内，用于吸收组合收益的逐项舍入。

    连续缺 3 个交易日以上不做「踢出组合」处理：那会与收益侧口径冲突
    （收益仍按共同首末算），恒等校验立刻失败。当前做法是照常对齐并在 ``notes`` 里点名。
    """
    if not weights:
        return PortfolioCurve(month=month, notes=("组合为空，不绘制曲线",))

    total_weight = sum(weights.values())
    if total_weight > 1 + 1e-6:
        raise ValueError(f"组合权重和 {total_weight:.4f} 超过 1")
    if any(weight < 0 for weight in weights.values()):
        raise ValueError("权重不能为负")

    # 现金仓位与 compute_portfolio_return 同口径：1 − Σw，收益记 0，曲线上是一条水平线。
    # 不把它算进来，含现金的组合首日就不是 1，末值也永远对不上 total_return。
    cash_weight = max(0.0, 1.0 - total_weight)

    # 首末交易日只在组合自己的基金里求，index_map 里若有组合外的基金不能把区间拖窄。
    # 这也保证 available ⊆ weights——两边各判一次就会画出一条含幽灵基金的曲线。
    scoped = {code: index_map[code] for code in weights if code in index_map}
    start, end, available = _common_bounds(scoped)
    unavailable = sorted(code for code in weights if code not in available)
    unavailable_weight = round(sum(weights[code] for code in unavailable), 8)
    notes: list[str] = ["组合曲线为标准复权指数加权，首日归一为 1，与组合收益同口径"]

    if start is None or end is None or not available:
        return PortfolioCurve(
            month=month,
            start=start or "",
            end=end or "",
            unavailable_weight=unavailable_weight,
            notes=tuple([*notes, "全部基金缺少共同首末交易日，无法绘制组合曲线"]),
        )

    series = {
        code: {str(point["date"]): float(point["total_return_index"]) for point in index_map[code]}
        for code in available
    }
    bases = {code: series[code][start] for code in available}
    calendar = sorted({day for code in available for day in series[code] if start <= day <= end})

    carried = dict(bases)
    filled_days: list[str] = []
    long_gaps: list[str] = []
    points: list[CurvePoint] = []
    raw_last = 1.0

    for code in available:
        missing = {day for day in calendar if day not in series[code]}
        if _longest_run(missing, calendar) >= LONG_GAP_TRADING_DAYS:
            long_gaps.append(code)

    for day in calendar:
        day_total = 0.0
        filled_today = False
        for code in available:
            value = series[code].get(day)
            if value is None:
                value = carried[code]
                filled_today = True
            carried[code] = value
            day_total += weights[code] * (value / bases[code])
        # 不可用基金按不变处理：指数恒为 1，收益记 0
        raw_last = day_total + sum(weights[code] for code in unavailable) + cash_weight
        points.append(CurvePoint(date=day, index=round(raw_last, 8)))
        if filled_today:
            filled_days.append(day)

    peak = points[0].index
    max_drawdown = 0.0
    for point in points:
        peak = max(peak, point.index)
        max_drawdown = min(max_drawdown, point.index / peak - 1.0)

    if filled_days:
        notes.append(f"{len(filled_days)} 个交易日存在个别基金缺数据，按前一有效值对齐")
    if long_gaps:
        notes.append(
            "以下基金在区间内连续缺 3 个交易日以上，缺数据段在曲线上为水平线，"
            "其区间收益仍按共同首末计算：" + "、".join(long_gaps)
        )
    if unavailable:
        notes.append("以下基金不可用，曲线中该部分按不变处理：" + "、".join(unavailable))
    if cash_weight > 0:
        notes.append(f"未投入基金的 {cash_weight:.2%} 为现金，曲线中按不变处理")

    if total_return is not None:
        gap = abs((raw_last - 1.0) - total_return)
        tolerance = identity_tolerance(len(weights))
        if gap > tolerance:
            raise ValueError(
                "组合曲线末值与组合收益不一致："
                f"曲线 {raw_last - 1.0:.10f}，收益 {total_return:.10f}，"
                f"差 {gap:.2e}，容差 {tolerance:.1e}"
            )

    return PortfolioCurve(
        month=month,
        points=tuple(points),
        total_return=round(raw_last - 1.0, 8),
        max_drawdown=round(max_drawdown, 8),
        filled_days=tuple(filled_days),
        start=start,
        end=end,
        unavailable_weight=unavailable_weight,
        notes=tuple(notes),
    )
