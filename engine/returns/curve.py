"""组合复权曲线与区间最大回撤（契约 4.9）。

和 ``compute_portfolio_return`` 分开的原因：收益只看首末两点，曲线要按日对齐，
涉及交易日并集、缺日填充与停牌降级，是另一套逻辑。但两者的「可用基金」和
「共同首末交易日」必须同源，所以可用性判断统一复用 ``core._common_bounds``，
否则 ``I_last − 1`` 与 ``total_return`` 对不上。

只用 ``total_return_index``（分红再投资复权指数），不使用单位净值：
分红月单位净值会因除息下跌，用它会画出一条不存在的跌幅。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from engine.returns.core import _common_bounds
from engine.returns.types import CurvePoint, PortfolioCurve

# 曲线与收益的一致性容差（契约 4.9）。对不上就是算法错，不许放过。
IDENTITY_TOLERANCE = 1e-8


def compute_portfolio_curve(
    weights: Mapping[str, float],
    index_map: Mapping[str, Sequence[Mapping[str, Any]]],
    month: str,
    total_return: float | None = None,
) -> PortfolioCurve:
    """按日合成组合复权指数。

    I_t = Σ_available w_i × (I_i,t / I_i,start) + Σ_unavailable w_i × 1

    - 日期取可用基金交易日的并集；某基金缺日沿用前一有效值，记入 ``filled_days``。
    - 前值填充只用于时间轴对齐，不改变任何单只基金的区间收益。
    - 不可用基金按水平线参与，权重记入 ``unavailable_weight``，报告里要标注。
    - 传入 ``total_return`` 时校验 ``|I_last − 1 − total_return| ≤ 1e-8``。
    """
    if not weights:
        return PortfolioCurve(month=month, notes=("组合为空，不绘制曲线",))

    total_weight = sum(weights.values())
    if total_weight > 1 + 1e-6:
        raise ValueError(f"组合权重和 {total_weight:.4f} 超过 1")
    if any(weight < 0 for weight in weights.values()):
        raise ValueError("权重不能为负")

    start, end, available = _common_bounds(index_map)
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
    points: list[CurvePoint] = []
    raw_last = 1.0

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
        raw_last = day_total + sum(weights[code] for code in unavailable)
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
    if unavailable:
        notes.append("以下基金不可用，曲线中该部分按不变处理：" + "、".join(unavailable))

    if total_return is not None:
        gap = abs((raw_last - 1.0) - total_return)
        if gap > IDENTITY_TOLERANCE:
            raise ValueError(
                "组合曲线末值与组合收益不一致："
                f"曲线 {raw_last - 1.0:.10f}，收益 {total_return:.10f}，差 {gap:.2e}"
            )

    return PortfolioCurve(
        month=month,
        points=tuple(points),
        max_drawdown=round(max_drawdown, 8),
        filled_days=tuple(filled_days),
        start=start,
        end=end,
        unavailable_weight=unavailable_weight,
        notes=tuple(notes),
    )
