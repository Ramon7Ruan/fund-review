"""组合动量摘要（v0.8）。

从组合曲线的 `index` 序列算日收益，统计涨跌天数与极值。

与单基金 `example.momentum_summary` 同口径——那边用 `nav_series`，这边用曲线的
复权指数，两者都是复权序列，可比。

**不做的事**：不判断趋势、不给择时结论，只数天数。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any


def compute_momentum(
    points: Sequence[Mapping[str, Any]],
) -> dict[str, Any] | None:
    """返回动量摘要；曲线不足 2 个点时返回 None（算不出日收益，不给假数据）。"""
    rows = [
        point
        for point in points
        if isinstance(point.get("date"), str)
        and isinstance(point.get("index"), (int, float))
        and float(point["index"]) > 0
    ]
    if len(rows) < 2:
        return None

    rows.sort(key=lambda point: str(point["date"]))
    daily: list[tuple[str, float]] = []
    for previous, current in zip(rows, rows[1:], strict=False):
        base = float(previous["index"])
        if base <= 0:
            continue
        daily.append((str(current["date"]), round(float(current["index"]) / base - 1.0, 8)))

    if not daily:
        return None

    up = sum(1 for _, value in daily if value > 0)
    down = sum(1 for _, value in daily if value < 0)
    flat = len(daily) - up - down
    best = max(daily, key=lambda pair: pair[1])
    worst = min(daily, key=lambda pair: pair[1])

    return {
        "trading_days": len(daily),
        "up_days": up,
        "down_days": down,
        "flat_days": flat,
        "up_ratio": round(up / len(daily), 8),
        "best_day": {"date": best[0], "return": best[1]},
        "worst_day": {"date": worst[0], "return": worst[1]},
    }
