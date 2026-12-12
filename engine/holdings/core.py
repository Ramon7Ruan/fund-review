"""持仓变动的纯函数实现。

职责边界：
- 只处理已归一化的 L1 数据（dict/list），不抓取、不读数据库。
- 「选哪两期」和「怎么比较」都在这里，接口层只负责取数与组装。
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Any

from engine.codes import normalize_security_code
from engine.holdings.types import ChangeStatus, HoldingChange, HoldingPeriod

TOP_N = 10
WEIGHT_TOLERANCE = 1e-6


def quarter_key(quarter: str) -> tuple[int, int]:
    """从「2026年3季度股票投资明细」提取 (2026, 3)；无法解析返回 (0, 0)。"""
    match = re.search(r"(\d{4})\D*?(\d)\s*季度", quarter)
    if match:
        return int(match.group(1)), int(match.group(2))
    return 0, 0


#: 季度 → 该季最后一个自然月。用来判断「这一期在回顾月之前是否已经结束」。
QUARTER_END_MONTH = {1: 3, 2: 6, 3: 9, 4: 12}


def period_end_month(quarter: str) -> str:
    """披露期的季末月（`YYYY-MM`）；无法解析返回空串。"""
    year, q = quarter_key(quarter)
    if not year or q not in QUARTER_END_MONTH:
        return ""
    return f"{year}-{QUARTER_END_MONTH[q]:02d}"


def select_period_for_month(periods: Sequence[HoldingPeriod], month: str) -> HoldingPeriod | None:
    """取「季末月 ≤ 回顾月」的最新一期；没有则返回 `None`。

    **为什么不直接取第一行/最新一期**：数据源按季度升序返回，
    早先实现取 `rows[0]` 当最新，结果拿到的是当年最旧的一期——
    十一月回顾用的是年初的持仓，分项合计与组合收益完全对不上。

    **为什么要有月份上限**：季报在季末之后才披露。一月回顾时当年的 Q1
    尚未公开（要等四月），若按「本年度最新一期」取，用的是**未来**数据。
    数据源不提供披露日，这里用季末月近似：Q1 结束于 3 月，只有回顾月 ≥ 3 月才可用。

    参数：
        periods: `build_periods` 的输出（已按时间倒序，这里不依赖该顺序）。
        month: 回顾月 `YYYY-MM`。
    """
    limit = str(month)[:7]
    if not limit or len(limit) != 7:
        return None

    usable = [
        period for period in periods if (end := period_end_month(period.quarter)) and end <= limit
    ]
    if not usable:
        return None
    return max(usable, key=lambda period: quarter_key(period.quarter))


def build_periods(rows: Sequence[Mapping[str, Any]]) -> tuple[HoldingPeriod, ...]:
    """把原始持仓行按披露期分组，时间倒序，并按条数标注口径。

    注意：季报「前十大」实际可能返回 11–15 条（含港股、存托凭证），
    所以条数只用于界面说明，不用于决定是否截取——比较时一律取前 TOP_N。
    """
    groups: dict[str, list[dict]] = {}
    for row in rows:
        quarter = str(row.get("quarter") or "").strip()
        if not quarter:
            continue
        groups.setdefault(quarter, []).append(dict(row))

    periods = [
        HoldingPeriod(
            quarter=quarter,
            disclosure_type="full" if len(positions) > 20 else "top10",
            positions=tuple(positions),
        )
        for quarter, positions in groups.items()
    ]
    periods.sort(key=lambda item: quarter_key(item.quarter), reverse=True)
    return tuple(periods)


def top_positions(positions: Sequence[Mapping[str, Any]], top_n: int = TOP_N) -> list[dict]:
    """按权重降序取前 `top_n` 条。

    用途是**统一口径**：季报只披露前十大、中报/年报披露全持仓，
    两者直接比较会得出「新增 40 只」这类假象。取数层与比较层都走这一条，
    保证不同披露期之间可比。
    """
    ordered = sorted(positions, key=lambda row: float(row.get("weight") or 0), reverse=True)
    return [dict(row) for row in ordered[:top_n]]


def select_comparable_periods(
    periods: Sequence[HoldingPeriod], top_n: int = TOP_N
) -> tuple[list[dict], list[dict], str]:
    """选最近两期并统一按前 top_n 截取后比较。

    始终截取是刻意的：季报条数不固定（可能 11–15 条），中报是全持仓；
    只有统一到前十大，才不会把上期非重仓持仓误判为「清仓」。
    返回 (本期, 上期, 口径说明)。
    """
    if len(periods) < 2:
        return [], [], "上一期持仓未披露，无法计算变动"

    current, previous = periods[0], periods[1]
    return (
        top_positions(current.positions, top_n),
        top_positions(previous.positions, top_n),
        f"两期均按前 {top_n} 大截取后比较",
    )


def _normalize_code(value: Any) -> str:
    """代码归一：只有 A 股短码补零，港股 5 位与美股字母原样保留。

    早期无条件 `zfill(6)` 会把 `00700`（腾讯）变成 `000700`，
    两期比较时把港股当成另一只 A 股。
    """
    return normalize_security_code(value)


def compute_holding_changes(
    previous: Sequence[Mapping[str, Any]],
    current: Sequence[Mapping[str, Any]],
    tolerance: float = WEIGHT_TOLERANCE,
) -> tuple[HoldingChange, ...]:
    """比较两期持仓，输出新增/清仓/增持/减持/持平。

    缺上一期时调用方不应调用本函数，避免把全部持仓标为新增。
    """
    prev_map = {_normalize_code(row["code"]): row for row in previous}
    curr_map = {_normalize_code(row["code"]): row for row in current}

    changes: list[HoldingChange] = []
    for code in sorted(set(prev_map) | set(curr_map)):
        prev_row = prev_map.get(code)
        curr_row = curr_map.get(code)
        previous_weight = round(float(prev_row.get("weight") or 0), 8) if prev_row else 0.0
        current_weight = round(float(curr_row.get("weight") or 0), 8) if curr_row else 0.0
        delta = round(current_weight - previous_weight, 8)

        status: ChangeStatus
        if prev_row is None:
            status = "added"
        elif curr_row is None:
            status = "removed"
        elif abs(delta) <= tolerance:
            status = "unchanged"
        elif delta > 0:
            status = "increased"
        else:
            status = "decreased"

        source = curr_row or prev_row or {}
        changes.append(
            HoldingChange(
                code=code,
                name=str(source.get("name") or code),
                industry=str(source.get("industry") or ""),
                current_weight=current_weight,
                previous_weight=previous_weight,
                delta=delta,
                status=status,
            )
        )

    changes.sort(key=lambda item: (-abs(item.delta), item.code))
    return tuple(changes)
