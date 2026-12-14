"""基金画像三项指标的测试（v0.9 M3，issue #50）。

这里全部用构造数据，不联网。四只基准基金的真实档位在
``tests/test_fund_profile_benchmark.py``（用夹具）。
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from engine.portfolio.fund_profile import (
    MIN_TRADING_DAYS,
    annualized_volatility,
    apply_drawdown_correction,
    band_of,
    build_fund_profile,
    holding_concentration,
    max_drawdown,
    risk_level,
    window_bounds,
)


def _series(values: list[float], start: str = "2026-01-01") -> list[dict]:
    """按**真实日期递增**的复权指数序列。"""
    base = date.fromisoformat(start)
    return [
        {"date": (base + timedelta(days=i)).isoformat(), "total_return_index": value}
        for i, value in enumerate(values)
    ]


def _window_series(count: int, start: str = "2025-12-01") -> list[dict]:
    """落在 2026-11 回顾窗口内的序列，带一点波动以便算出非零波动率。"""
    return _series([1.0 + (i % 7) * 0.002 + i * 0.0005 for i in range(count)], start=start)


# ---------- 窗口 ----------


def test_window_is_anchored_to_review_month_end() -> None:
    assert window_bounds("2026-11") == ("2025-11-30", "2026-11-30")


def test_future_points_are_excluded_from_the_window() -> None:
    """回顾 2026-11 时，12 月的数据不能算进波动率——那是未来数据。"""
    inside = [{"date": "2026-11-30", "total_return_index": 1.0}]
    future = [{"date": "2026-12-05", "total_return_index": 9.0}]
    level, basis = risk_level(inside + future, month="2026-11")
    assert basis["days"] == 1, "未来点必须被过滤掉"
    assert level is None


def test_points_before_window_are_excluded() -> None:
    old = [{"date": "2020-01-01", "total_return_index": 1.0}]
    _, basis = risk_level(old, month="2026-11")
    assert basis["days"] == 0


# ---------- 波动与回撤 ----------


def test_volatility_of_flat_series_is_zero() -> None:
    assert annualized_volatility(_series([1.0] * 30)) == pytest.approx(0.0)


def test_volatility_needs_two_returns() -> None:
    assert annualized_volatility(_series([1.0])) is None
    assert annualized_volatility(_series([1.0, 1.1])) is None  # 只有 1 个收益，样本标准差无定义


def test_max_drawdown_is_negative_fraction() -> None:
    points = _series([1.0, 1.2, 0.9, 1.05])
    assert max_drawdown(points) == pytest.approx(0.9 / 1.2 - 1.0)


def test_max_drawdown_of_rising_series_is_zero() -> None:
    assert max_drawdown(_series([1.0, 1.1, 1.2])) == pytest.approx(0.0)


# ---------- 档位与校正 ----------


@pytest.mark.parametrize(
    ("volatility", "expected"),
    [
        (0.005, 1),
        (0.0299, 1),
        (0.03, 2),
        (0.0999, 2),
        (0.10, 3),
        (0.1999, 3),
        (0.20, 4),
        (0.2999, 4),
        (0.30, 5),
        (0.60, 5),
    ],
)
def test_band_boundaries_are_half_open(volatility, expected) -> None:
    """边界值归上一档：0.03 是 R2 不是 R1，避免两档重叠。"""
    assert band_of(volatility) == expected


@pytest.mark.parametrize(
    ("level", "drawdown", "expected"),
    [
        (3, -0.27, 4),  # 超 R3 的 20% 上限 → 升档
        (3, -0.19, 3),  # 未超 → 不动
        (1, -0.05, 2),  # 超 R1 的 3% 上限
        (5, -0.60, 5),  # R5 无上限，不再升
        (4, -0.35, 5),  # 超 R4 的 30% 上限 → 升到 5
    ],
)
def test_drawdown_correction(level, drawdown, expected) -> None:
    assert apply_drawdown_correction(level, drawdown) == expected


def test_insufficient_history_gives_null_level() -> None:
    """窗口内差一天不够也不评级：数据不足就是不足，不按现有天数折算。"""
    points = _window_series(MIN_TRADING_DAYS - 1)
    level, basis = risk_level(points, month="2026-11")
    assert basis["days"] == MIN_TRADING_DAYS - 1
    assert level is None
    assert basis["vol"] is None, "数据不足时不要给一个不可靠的波动率"
    assert basis["max_drawdown"] is None


def test_sufficient_history_gives_level() -> None:
    points = _window_series(MIN_TRADING_DAYS + 20)
    level, basis = risk_level(points, month="2026-11")
    assert basis["days"] == MIN_TRADING_DAYS + 20
    assert basis["vol"] is not None
    assert basis["max_drawdown"] is not None
    assert 1 <= level <= 5


# ---------- 持仓集中度 ----------


def test_no_holdings_gives_null_not_low() -> None:
    """债券/货币没有股票持仓披露：不是「低集中度」，是没有可测对象。"""
    assert holding_concentration([]) == (None, None)
    assert holding_concentration(None or []) == (None, None)


@pytest.mark.parametrize(
    ("weights", "expected"),
    [
        ([0.0399] * 10, "low"),
        ([0.04] * 10, "mid"),
        ([0.06] * 10, "high"),
        ([0.0601] * 10, "high"),
    ],
)
def test_concentration_boundaries(weights, expected) -> None:
    rows = [
        {"code": f"{600000 + i}", "weight": w, "industry": f"行业{i}"}
        for i, w in enumerate(weights)
    ]
    concentration, band = holding_concentration(rows)
    assert band == expected
    assert concentration["top10_weight"] == pytest.approx(sum(weights))


def test_unmapped_industries_give_null_top3() -> None:
    rows = [{"code": "600000", "weight": 0.5, "industry": ""} for _ in range(2)]
    concentration, band = holding_concentration(rows)
    assert concentration["top3_industry_share"] is None
    assert band is not None, "只有 top10 可用时仍要给出分档"


def test_two_bands_take_the_higher() -> None:
    """前十大只占 30%（低）但全压一个行业（高）→ 判高：任一维度集中就是集中。"""
    rows = [{"code": f"{600000 + i}", "weight": 0.03, "industry": "白酒"} for i in range(10)]
    concentration, band = holding_concentration(rows)
    assert concentration["top10_weight"] == pytest.approx(0.30)
    assert concentration["top3_industry_share"] == pytest.approx(1.0)
    assert band == "high"


def test_top3_share_excludes_unmapped_from_denominator() -> None:
    """分母是「已映射权重」，不是全部权重——否则未映射会把集中度算低。"""
    rows = [
        {"code": "600000", "weight": 0.30, "industry": "白酒"},
        {"code": "600001", "weight": 0.20, "industry": "白酒"},
        {"code": "600002", "weight": 0.10, "industry": ""},
    ]
    concentration, _ = holding_concentration(rows)
    assert concentration["top3_industry_share"] == pytest.approx(1.0)


# ---------- 组装 ----------


def test_build_profile_shape() -> None:
    profile = build_fund_profile(
        "110022",
        index_points=[],
        holdings_rows=[{"code": "600519", "weight": 0.08, "industry": "食品饮料"}],
        fund_type="股票型",
        month="2026-11",
    )
    assert set(profile) == {
        "fund_code",
        "risk_level",
        "risk_basis",
        "equity_exposure",
        "equity_source",
        "holding_concentration",
        "holding_concentration_band",
    }
    assert profile["fund_code"] == "110022"
    assert profile["equity_exposure"] == pytest.approx(0.90)
    assert profile["equity_source"] == "type_estimate"


def test_build_profile_with_unknown_type_and_no_holdings() -> None:
    profile = build_fund_profile("000000", [], None, "其他", month="2026-11")
    assert profile["equity_exposure"] is None
    assert profile["holding_concentration"] is None
    assert profile["holding_concentration_band"] is None
    assert profile["risk_level"] is None


def test_band_is_not_flipped_by_float_accumulation_noise() -> None:
    """回归：判档前必须 round，否则同一份数据在不同 Python 版本下结论不同。

    CI 用 Python 3.11，`sum()` 对 float 是朴素累加，十份 0.04 得 0.39999999999999997；
    本地 3.13 用补偿求和得 0.4。前者判 low、后者判 mid——PR #55 的后端 CI 就是挂在这条上。
    """
    rows = [{"code": f"{600000 + i}", "weight": 0.04, "industry": f"行业{i}"} for i in range(10)]
    _, band = holding_concentration(rows)
    assert band == "mid"

    # 直接喂一个带噪声的值，确认判档前已归一（不带行业，避免 top3 干扰）
    noisy = [{"code": "600000", "weight": 0.39999999999999997, "industry": ""}]
    concentration, noisy_band = holding_concentration(noisy)
    assert concentration["top10_weight"] == pytest.approx(0.4)
    assert noisy_band == "mid"
