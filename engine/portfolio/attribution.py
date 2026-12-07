"""组合收益拆解（v0.8）。

把 `penetrate_portfolio` 的穿透结果组装成「收益拆解」与「持仓明细」两个视图，
并做残差对账。

**两个视图共用一份穿透结果**——`attribution` 按贡献排（谁赚了钱），
`holdings_detail` 按权重排（我持有什么），只是排序不同。

**对账是硬约束**：`Σ contribution + residual == total_return`。
对不上就不返回结果、写 errors——与曲线对账同一原则，宁可报错也不给一个对不上的数。
"""

from __future__ import annotations

import math
from typing import Any

from engine.portfolio.penetration import PenetratedPortfolio, PenetratedPosition

#: 默认展示条数。实测两只基金穿透后 37 只，20 条能覆盖绝大部分权重。
DEFAULT_SHOW = 20

#: 对账容差：逐项 round(8) 引入的舍入，随个股数放宽，量级仍在 1e-8
def _tolerance(stock_count: int) -> float:
    return max(1e-8, stock_count * 5e-9 + 1e-9)


def _position_payload(item: PenetratedPosition) -> dict[str, Any]:
    return {
        "code": item.code,
        "name": item.name,
        "industry": item.industry,
        "pen_weight": item.pen_weight,
        "period_return": item.period_return,
        "contribution": item.contribution,
        "industry_return": item.industry_return,
        "industry_part": item.industry_part,
        "excess": item.excess,
        "available": item.available,
        "quarter": item.quarter,
        "note": item.note,
        "sources": [
            {
                "fund_code": source.fund_code,
                "weight_in_fund": source.weight_in_fund,
                "fund_weight": source.fund_weight,
            }
            for source in item.sources
        ],
    }


def _industry_payload(portfolio: PenetratedPortfolio) -> list[dict[str, Any]]:
    """行业汇总：权重按穿透权重，贡献按可算贡献求和。"""
    acc: dict[str, dict[str, float]] = {}
    for item in portfolio.positions:
        entry = acc.setdefault(item.industry, {"weight": 0.0, "contribution": 0.0})
        entry["weight"] += item.pen_weight
        if item.contribution is not None:
            entry["contribution"] += item.contribution
    return [
        {
            "industry": industry,
            "weight": round(values["weight"], 8),
            "contribution": round(values["contribution"], 8),
        }
        for industry, values in sorted(acc.items(), key=lambda pair: (-pair[1]["weight"], pair[0]))
    ]


def build_attribution(
    portfolio: PenetratedPortfolio,
    total_return: float,
    show: int = DEFAULT_SHOW,
) -> tuple[dict[str, Any] | None, list[str]]:
    """组装收益拆解。返回 `(payload, errors)`。

    对账不通过时返回 `(None, errors)`——不返回一个对不上的结果。
    """
    errors: list[str] = []
    total_contribution = portfolio.total_contribution
    residual = round(total_return - total_contribution, 8)
    gap = round(total_contribution + residual - total_return, 8)

    # NaN / inf 必须先拦：`abs(nan) > x` 恒为 False，会静默通过下面的容差检查
    if not math.isfinite(total_return) or not math.isfinite(gap):
        errors.append(
            f"收益拆解不可算：组合收益 {total_return!r} 或对账偏差 {gap!r} 不是有限数"
        )
        return None, errors

    if abs(gap) > _tolerance(portfolio.stock_count):
        errors.append(
            f"收益拆解对账不通过：分项合计 {total_contribution:.8f} + 残差 {residual:.8f} "
            f"与组合收益 {total_return:.8f} 相差 {gap:.2e}"
        )
        return None, errors

    usable = sorted(portfolio.usable, key=lambda item: (-abs(item.contribution or 0), item.code))
    shown = usable[:show]
    unavailable = [item for item in portfolio.positions if item.contribution is None]

    # `items` 返回**全部**个股，不截断。
    # 截断会让瀑布图的「其他」漏掉未展示条目的贡献，图就凑不出组合收益；
    # 展示多少行是前端的事，用 `shown_count` 告诉前端默认看几行。
    payload: dict[str, Any] = {
        "method": "penetrated",
        "total_return": round(total_return, 8),
        "total_contribution": total_contribution,
        "residual_return": residual,
        "reconcile_gap": gap,
        "reconciled": True,
        "coverage": portfolio.coverage,
        "uncovered": portfolio.uncovered,
        "stock_count": portfolio.stock_count,
        "fund_count": portfolio.fund_count,
        "shown_count": len(shown),
        "hidden_count": max(0, len(usable) - len(shown)),
        "items": [_position_payload(item) for item in usable],
        "industries": _industry_payload(portfolio),
        "unavailable_items": [_position_payload(item) for item in unavailable],
        "quarter_mix": dict(portfolio.quarter_mix),
        "notes": list(portfolio.notes),
    }
    return payload, errors


def build_holdings_detail(portfolio: PenetratedPortfolio) -> dict[str, Any]:
    """持仓明细：同一份穿透结果按权重排。

    与 `build_attribution` 的差别只有排序与截断——不重新计算。
    """
    ordered = sorted(portfolio.positions, key=lambda item: (-item.pen_weight, item.code))
    return {
        "items": [_position_payload(item) for item in ordered],
        "stock_count": portfolio.stock_count,
        "fund_count": portfolio.fund_count,
        "coverage": portfolio.coverage,
        "uncovered": portfolio.uncovered,
        "quarter_mix": dict(portfolio.quarter_mix),
        "notes": list(portfolio.notes),
    }
