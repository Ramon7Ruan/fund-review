"""权益敞口映射表的测试（v0.9 M3，issue #50）。

重点不是「表里的值对不对」——那些值来自 PRD 的类型口径，
而是**未知类型必须给 `None` 而不是 0**：按 0 处理等于把「不知道」当成「没有权益」，
会让用户误以为自己的组合很保守。
"""

from __future__ import annotations

import pytest

from engine.portfolio.equity_exposure_map import (
    EQUITY_EXPOSURE,
    UNKNOWN_TYPES,
    covered_types,
    equity_exposure_of,
)

# 名录全部 34 种类型（2026-12 实测约 3 万只基金的类型分布，含空类型）。
# 这份清单是快照：名录新增类型时，这里要跟着加，否则新类型会静默变成 None。
CATALOG_TYPES = {
    "指数型-股票",
    "混合型-偏股",
    "债券型-长债",
    "混合型-灵活",
    "债券型-混合二级",
    "债券型-中短债",
    "混合型-偏债",
    "股票型",
    "债券型-混合一级",
    "货币型-普通货币",
    "FOF-稳健型",
    "指数型-固收",
    "指数型-海外股票",
    "FOF-均衡型",
    "债券型-利率债",
    "FOF-进取型",
    "债券型-信用债",
    "QDII-混合偏股",
    "QDII-普通股票",
    "Reits",
    "指数型-其他",
    "混合型-平衡",
    "QDII-纯债",
    "混合型-绝对收益",
    "",
    "QDII-混合灵活",
    "QDII-混合债",
    "QDII-商品",
    "QDII-FOF",
    "QDII-混合平衡",
    "货币型-浮动净值",
    "QDII-REITs",
    "其他",
    "商品",
}


@pytest.mark.parametrize(
    ("fund_type", "expected"),
    [
        ("股票型", 0.90),
        ("指数型-股票", 0.95),
        ("混合型-偏股", 0.80),
        ("混合型-灵活", 0.65),
        ("混合型-偏债", 0.20),
        ("债券型-长债", 0.05),
        ("货币型-普通货币", 0.0),
        ("Reits", 0.0),
    ],
)
def test_known_types_return_expected_exposure(fund_type, expected) -> None:
    assert equity_exposure_of(fund_type) == pytest.approx(expected)


@pytest.mark.parametrize("fund_type", ["", "   ", None, "其他", "指数型-其他", "没见过的类型"])
def test_unknown_types_return_none_not_zero(fund_type) -> None:
    """未知类型给 None，不能给 0——0 是「没有权益」，None 是「不知道」。"""
    assert equity_exposure_of(fund_type) is None


def test_every_catalog_type_is_covered() -> None:
    """表必须覆盖名录全部类型，否则新类型会静默落到 None 而没人发现。"""
    missing = CATALOG_TYPES - covered_types() - {""}
    assert not missing, f"名录类型未覆盖：{sorted(missing)}"


def test_unknown_types_are_declared_explicitly() -> None:
    """未知类型要显式列出来，而不是靠「表里查不到」隐式兜底。"""
    assert "其他" in UNKNOWN_TYPES
    assert "指数型-其他" in UNKNOWN_TYPES


def test_values_are_within_unit_interval() -> None:
    for fund_type, value in EQUITY_EXPOSURE.items():
        assert 0.0 <= value <= 1.0, f"{fund_type} 的敞口越界：{value}"


def test_equity_heavy_types_exceed_bond_types() -> None:
    """单调性抽查：权益型的敞口必须高于债券型，否则口径写反了。"""
    assert equity_exposure_of("股票型") > equity_exposure_of("债券型-长债")
    assert equity_exposure_of("混合型-偏股") > equity_exposure_of("混合型-偏债")
