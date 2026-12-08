"""组合持仓穿透的测试（v0.8 P1）。

最重要的一条：`Σ pen_weight` 必须等于 `compute_portfolio_exposure` 的 coverage。
两者是同一套规则在不同粒度上的实现，对不上就是算法错。
"""

from __future__ import annotations

import pytest

from engine.portfolio import compute_portfolio_exposure, penetrate_portfolio


def _holdings(rows: list[tuple[str, str, float, str, str]]) -> list[dict]:
    """(code, name, weight, industry, quarter) → 持仓行。"""
    return [
        {"code": code, "name": name, "weight": weight, "industry": industry, "quarter": quarter}
        for code, name, weight, industry, quarter in rows
    ]


def _quotes(moves: dict[str, float]) -> dict[str, list[dict]]:
    """按涨幅造两根日线。"""
    return {
        code: [
            {"date": "2026-11-03", "close": 100.0},
            {"date": "2026-11-28", "close": 100.0 * (1 + move)},
        ]
        for code, move in moves.items()
    }


Q = "2026年1季度股票投资明细"


def test_coverage_matches_exposure() -> None:
    """穿透权重合计必须等于行业暴露的 coverage。"""
    weights = {"110022": 0.6, "003095": 0.4}
    holdings_map = {
        "110022": _holdings(
            [("600519", "贵州茅台", 0.099, "食品饮料", Q), ("000333", "美的", 0.05, "家用电器", Q)]
        ),
        "003095": _holdings([("600276", "恒瑞医药", 0.12, "医药生物", Q)]),
    }
    exposure = compute_portfolio_exposure(weights, holdings_map)
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    assert penetrated.coverage == pytest.approx(exposure.coverage, abs=1e-8)
    assert penetrated.uncovered == pytest.approx(exposure.uncovered, abs=1e-8)


def test_pen_weight_is_weighted_sum() -> None:
    """pen_weight = 基金组合权重 × 基金内权重。"""
    weights = {"A": 0.6, "B": 0.4}
    holdings_map = {
        "A": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", Q)]),
        "B": _holdings([("600519", "贵州茅台", 0.20, "食品饮料", Q)]),
    }
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    # 0.6×0.10 + 0.4×0.20 = 0.06 + 0.08 = 0.14
    assert penetrated.positions[0].pen_weight == pytest.approx(0.14, abs=1e-8)


def test_shared_stock_is_merged_not_duplicated() -> None:
    """同一只股票被多只基金持有时合并成一行，来源列出两只基金。"""
    weights = {"A": 0.5, "B": 0.5}
    holdings_map = {
        "A": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", Q)]),
        "B": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", Q)]),
    }
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    assert penetrated.stock_count == 1
    assert len(penetrated.positions[0].sources) == 2
    assert {s.fund_code for s in penetrated.positions[0].sources} == {"A", "B"}


def test_contribution_and_excess() -> None:
    weights = {"A": 1.0}
    holdings_map = {"A": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", Q)])}
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes=_quotes({"600519": 0.05}),
        industry_map={"600519": "食品饮料"},
        industry_returns={"食品饮料": 0.02},
        start="2026-11-03",
        end="2026-11-28",
    )
    item = penetrated.positions[0]
    # 收益 5%，穿透权重 0.10 → 贡献 0.005
    assert item.period_return == pytest.approx(0.05, abs=1e-8)
    assert item.contribution == pytest.approx(0.005, abs=1e-8)
    # 行业部分 0.10 × 0.02 = 0.002，超额 = 0.005 − 0.002
    assert item.industry_part == pytest.approx(0.002, abs=1e-8)
    assert item.excess == pytest.approx(0.003, abs=1e-8)


def test_missing_quote_is_kept_but_not_counted() -> None:
    """无行情的个股保留成行（用户要知道自己持有什么），但不进求和。"""
    weights = {"A": 1.0}
    holdings_map = {
        "A": _holdings(
            [
                ("600519", "贵州茅台", 0.10, "食品饮料", Q),
                ("999999", "无行情标的", 0.05, "食品饮料", Q),
            ]
        )
    }
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes=_quotes({"600519": 0.05}),
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    assert penetrated.stock_count == 2
    missing = [item for item in penetrated.positions if not item.available]
    assert len(missing) == 1
    assert missing[0].contribution is None
    assert len(penetrated.usable) == 1
    assert penetrated.total_contribution == pytest.approx(0.005, abs=1e-8)


def test_no_industry_return_means_no_excess() -> None:
    weights = {"A": 1.0}
    holdings_map = {"A": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", Q)])}
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes=_quotes({"600519": 0.05}),
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    item = penetrated.positions[0]
    assert item.contribution is not None
    assert item.industry_part is None
    assert item.excess is None
    assert "超额不可算" in item.note


def test_unavailable_fund_is_skipped() -> None:
    """净值不可用的基金不进穿透——与 exposure 同规则。"""
    weights = {"A": 0.6, "B": 0.4}
    holdings_map = {
        "A": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", Q)]),
        "B": _holdings([("000333", "美的", 0.20, "家用电器", Q)]),
    }
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
        unavailable={"B"},
    )
    assert all(item.code != "000333" for item in penetrated.positions)
    exposure = compute_portfolio_exposure(weights, holdings_map, unavailable={"B"})
    assert penetrated.coverage == pytest.approx(exposure.coverage, abs=1e-8)


def test_scale_when_disclosed_exceeds_one() -> None:
    """披露权重和超过 1 时按比例归一，且穿透结果仍与 exposure 一致。"""
    weights = {"A": 1.0}
    holdings_map = {
        "A": _holdings(
            [
                ("600519", "贵州茅台", 0.70, "食品饮料", Q),
                ("000333", "美的", 0.60, "家用电器", Q),
            ]
        )
    }
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    exposure = compute_portfolio_exposure(weights, holdings_map)
    assert penetrated.coverage == pytest.approx(exposure.coverage, abs=1e-8)
    assert penetrated.coverage <= 1.0
    assert any("按比例归一" in note for note in penetrated.notes)


def test_differing_quarters_are_flagged() -> None:
    weights = {"A": 0.5, "B": 0.5}
    holdings_map = {
        "A": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", "2026年1季度股票投资明细")]),
        "B": _holdings([("000333", "美的", 0.10, "家用电器", "2025年4季度股票投资明细")]),
    }
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    assert set(penetrated.quarter_mix) == {"2026年1季度股票投资明细", "2025年4季度股票投资明细"}
    assert any("披露期不同" in note for note in penetrated.notes)


def test_same_stock_different_quarters_is_mixed() -> None:
    """同一只股票来自不同披露期的基金时，quarter 标「混合」而不是硬取一个。"""
    weights = {"A": 0.5, "B": 0.5}
    holdings_map = {
        "A": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", "2026年1季度股票投资明细")]),
        "B": _holdings([("600519", "贵州茅台", 0.10, "食品饮料", "2025年4季度股票投资明细")]),
    }
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    assert penetrated.positions[0].quarter == "混合"


def test_empty_portfolio() -> None:
    penetrated = penetrate_portfolio({}, {}, {}, {}, {}, start="", end="")
    assert penetrated.positions == ()
    assert penetrated.coverage == 0.0


def test_weight_over_one_raises() -> None:
    with pytest.raises(ValueError):
        penetrate_portfolio({"A": 0.7, "B": 0.6}, {"A": []}, {}, {}, {}, start="", end="")


def test_industry_map_overrides_position_industry() -> None:
    """行业映射优先于持仓行里带的行业，与 exposure 一致。"""
    weights = {"A": 1.0}
    holdings_map = {"A": _holdings([("600519", "贵州茅台", 0.10, "", Q)])}
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={"600519": "食品饮料"},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    assert penetrated.positions[0].industry == "食品饮料"


def test_missing_industry_goes_to_unmapped() -> None:
    weights = {"A": 1.0}
    holdings_map = {"A": _holdings([("600519", "贵州茅台", 0.10, "", Q)])}
    penetrated = penetrate_portfolio(
        weights,
        holdings_map,
        quotes={},
        industry_map={},
        industry_returns={},
        start="2026-11-03",
        end="2026-11-28",
    )
    assert penetrated.positions[0].industry == "未映射"
