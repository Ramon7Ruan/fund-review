"""组合收益拆解与动量摘要的测试（v0.8 P2/P3）。

残差是「组合收益 − 分项合计」差出来的，所以 `分项 + 残差 == 组合收益` 恒成立，
不能当正确性证明。真正决定 `reconciled` 的是覆盖率闸门（v0.8.1 修正 P1-1）。
"""

from __future__ import annotations

import pytest

from engine.portfolio import (
    build_attribution,
    build_holdings_detail,
    penetrate_portfolio,
)
from engine.portfolio.momentum import compute_momentum

Q = "2026年1季度股票投资明细"


def _portfolio(weights, holdings_map, moves, industry_returns=None, industry_map=None):
    quotes = {
        code: [
            {"date": "2026-11-03", "close": 100.0},
            {"date": "2026-11-28", "close": 100.0 * (1 + move)},
        ]
        for code, move in moves.items()
    }
    return penetrate_portfolio(
        weights,
        holdings_map,
        quotes,
        industry_map or {},
        industry_returns or {},
        start="2026-11-03",
        end="2026-11-28",
    )


def _holdings(rows):
    return [
        {"code": code, "name": name, "weight": weight, "industry": industry, "quarter": Q}
        for code, name, weight, industry in rows
    ]


# ---------- 收益拆解 ----------


def test_residual_absorbs_whatever_is_unexplained() -> None:
    """残差 = 组合收益 − 分项合计；覆盖率达标时标记为可解释。"""
    portfolio = _portfolio(
        {"A": 1.0},
        {"A": _holdings([("600519", "贵州茅台", 0.80, "食品饮料")])},
        {"600519": 0.05},
    )
    # 贡献 0.80 × 0.05 = 0.04，组合收益设 0.05 → 残差 0.01
    payload, errors = build_attribution(portfolio, total_return=0.05)
    assert errors == []
    assert payload is not None
    assert payload["total_contribution"] == pytest.approx(0.04, abs=1e-8)
    assert payload["residual_return"] == pytest.approx(0.01, abs=1e-8)
    assert payload["coverage_ok"] is True
    assert payload["reconciled"] is True
    assert payload["reconcile_gap"] == pytest.approx(0.0, abs=1e-12)


def test_low_coverage_is_not_marked_reconciled() -> None:
    """覆盖率一成就给绿勾是假的：这个等式恒成立，不能证明拆解对。

    审查报告 P1-1 的回归用例：覆盖率 10%、分项只解释 1% 时，
    `reconciled` 必须是 False，且 notes 里点明未穿透比例。
    """
    portfolio = _portfolio(
        {"A": 1.0},
        {"A": _holdings([("600519", "茅台", 0.10, "食品饮料")])},
        {"600519": 0.10},
    )
    payload, errors = build_attribution(portfolio, total_return=1.0)
    assert errors == []  # 不是错误路径，是可解释性问题
    assert payload is not None
    assert payload["coverage"] == pytest.approx(0.10, abs=1e-8)
    assert payload["coverage_ok"] is False
    assert payload["reconciled"] is False
    assert any("覆盖率" in note and "不构成完整归因" in note for note in payload["notes"])


def test_coverage_floor_exposed_in_payload() -> None:
    """闸门阈值要随结果一起返回，前端才能解释为什么标了「覆盖不足」。"""
    portfolio = _portfolio(
        {"A": 1.0},
        {"A": _holdings([("600519", "茅台", 0.10, "食品饮料")])},
        {"600519": 0.05},
    )
    payload, _ = build_attribution(portfolio, total_return=0.005)
    assert payload["coverage_floor"] == pytest.approx(0.6)


def test_sorted_by_abs_contribution() -> None:
    """按贡献绝对值降序：大涨和大跌都排前面。"""
    portfolio = _portfolio(
        {"A": 1.0},
        {
            "A": _holdings(
                [
                    ("600519", "小涨", 0.05, "食品饮料"),
                    ("000333", "大跌", 0.10, "家用电器"),
                    ("600276", "大涨", 0.10, "医药生物"),
                ]
            )
        },
        {"600519": 0.01, "000333": -0.10, "600276": 0.10},
    )
    payload, _ = build_attribution(portfolio, total_return=0.0)
    names = [item["name"] for item in payload["items"]]
    # 大跌 -0.010 与大涨 +0.010 并列在前，小涨在后
    assert names[-1] == "小涨"


def test_show_limit_and_hidden_count() -> None:
    rows = [(f"60000{i}", f"标的{i}", 0.02, "食品饮料") for i in range(1, 6)]
    portfolio = _portfolio(
        {"A": 1.0},
        {"A": _holdings(rows)},
        {f"60000{i}": 0.01 * i for i in range(1, 6)},
    )
    payload, _ = build_attribution(portfolio, total_return=0.0, show=3)
    assert payload["shown_count"] == 3
    assert payload["hidden_count"] == 2
    # items 返回全部：截断会让瀑布图的「其他」漏掉贡献，图就凑不出组合收益
    assert len(payload["items"]) == 5


def test_unavailable_items_listed_separately() -> None:
    """无行情个股单列，不进 items 也不进求和。"""
    portfolio = _portfolio(
        {"A": 1.0},
        {
            "A": _holdings(
                [
                    ("600519", "茅台", 0.10, "食品饮料"),
                    ("999999", "无行情", 0.05, "食品饮料"),
                ]
            )
        },
        {"600519": 0.05},
    )
    payload, _ = build_attribution(portfolio, total_return=0.005)
    assert len(payload["items"]) == 1
    assert len(payload["unavailable_items"]) == 1
    assert payload["unavailable_items"][0]["name"] == "无行情"


def test_industries_aggregated() -> None:
    portfolio = _portfolio(
        {"A": 1.0},
        {
            "A": _holdings(
                [
                    ("600519", "茅台", 0.10, "食品饮料"),
                    ("000858", "五粮液", 0.05, "食品饮料"),
                    ("000333", "美的", 0.08, "家用电器"),
                ]
            )
        },
        {"600519": 0.05, "000858": 0.05, "000333": 0.05},
    )
    payload, _ = build_attribution(portfolio, total_return=0.0115)
    industries = {item["industry"]: item["weight"] for item in payload["industries"]}
    assert industries["食品饮料"] == pytest.approx(0.15, abs=1e-8)
    assert industries["家用电器"] == pytest.approx(0.08, abs=1e-8)


def test_quarter_mix_carried_through() -> None:
    portfolio = _portfolio(
        {"A": 1.0},
        {"A": _holdings([("600519", "茅台", 0.10, "食品饮料")])},
        {"600519": 0.05},
    )
    payload, _ = build_attribution(portfolio, total_return=0.005)
    assert payload["quarter_mix"] == {Q: 1}


def test_attribution_returns_none_on_reconcile_failure() -> None:
    """对账不通过时不给结果——宁可报错，不给一个对不上的数。"""
    portfolio = _portfolio(
        {"A": 1.0},
        {"A": _holdings([("600519", "茅台", 0.10, "食品饮料")])},
        {"600519": 0.05},
    )
    # NaN 是最容易漏过对账的情形：`abs(nan) > x` 恒为 False
    payload, errors = build_attribution(portfolio, total_return=float("nan"))
    assert payload is None
    assert errors
    assert "不是有限数" in errors[0]


def test_attribution_rejects_infinite_return() -> None:
    portfolio = _portfolio(
        {"A": 1.0},
        {"A": _holdings([("600519", "茅台", 0.10, "食品饮料")])},
        {"600519": 0.05},
    )
    payload, errors = build_attribution(portfolio, total_return=float("inf"))
    assert payload is None
    assert errors


# ---------- 持仓明细 ----------


def test_holdings_detail_sorted_by_weight() -> None:
    """持仓明细按权重排，与拆解按贡献排不同——同一份数据两个视图。"""
    portfolio = _portfolio(
        {"A": 1.0},
        {
            "A": _holdings(
                [
                    ("600519", "小权重大涨", 0.02, "食品饮料"),
                    ("000333", "大权重小涨", 0.20, "家用电器"),
                ]
            )
        },
        {"600519": 0.20, "000333": 0.01},
    )
    detail = build_holdings_detail(portfolio)
    assert detail["items"][0]["name"] == "大权重小涨"
    # 拆解里则是大涨在前
    attr, _ = build_attribution(portfolio, total_return=0.006)
    assert attr["items"][0]["name"] == "小权重大涨"


def test_holdings_detail_matches_attribution_coverage() -> None:
    portfolio = _portfolio(
        {"A": 1.0},
        {"A": _holdings([("600519", "茅台", 0.10, "食品饮料")])},
        {"600519": 0.05},
    )
    detail = build_holdings_detail(portfolio)
    attr, _ = build_attribution(portfolio, total_return=0.005)
    assert detail["coverage"] == attr["coverage"]
    assert detail["stock_count"] == attr["stock_count"]


# ---------- 动量摘要 ----------


def _points(moves):
    index = 1.0
    rows = [{"date": "2026-11-03", "index": index}]
    for offset, move in enumerate(moves, start=1):
        index *= 1 + move
        rows.append({"date": f"2026-11-{offset + 3:02d}", "index": round(index, 8)})
    return rows


def test_momentum_counts_add_up() -> None:
    moment = compute_momentum(_points([0.01, -0.02, 0.0, 0.03, -0.01]))
    assert moment["trading_days"] == 5
    assert moment["up_days"] + moment["down_days"] + moment["flat_days"] == 5
    assert moment["up_days"] == 2
    assert moment["down_days"] == 2
    assert moment["flat_days"] == 1


def test_momentum_best_and_worst() -> None:
    moment = compute_momentum(_points([0.01, -0.02, 0.03]))
    assert moment["best_day"]["return"] == pytest.approx(0.03, abs=1e-8)
    assert moment["worst_day"]["return"] == pytest.approx(-0.02, abs=1e-8)


def test_momentum_up_ratio() -> None:
    moment = compute_momentum(_points([0.01, 0.01, -0.01, 0.01]))
    assert moment["up_ratio"] == pytest.approx(0.75, abs=1e-8)


def test_momentum_all_up() -> None:
    moment = compute_momentum(_points([0.01, 0.01, 0.01]))
    assert moment["up_days"] == 3
    assert moment["down_days"] == 0
    assert moment["up_ratio"] == pytest.approx(1.0)


def test_momentum_single_point_returns_none() -> None:
    """一个点算不出日收益，返回 None 而不是给假数据。"""
    assert compute_momentum([{"date": "2026-11-03", "index": 1.0}]) is None


def test_momentum_empty_returns_none() -> None:
    assert compute_momentum([]) is None


def test_momentum_ignores_malformed() -> None:
    rows = [
        {"date": "2026-11-03", "index": 1.0},
        {"date": "2026-11-04", "index": "坏值"},
        {"date": "2026-11-05", "index": 0.0},
        {"date": "2026-11-06", "index": 1.01},
    ]
    moment = compute_momentum(rows)
    assert moment["trading_days"] == 1
