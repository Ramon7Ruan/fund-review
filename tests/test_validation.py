"""数据校验层测试。

除了常规边界，最后几项会用 tests/fixtures 的真实样本过一遍校验，
确保"真实数据符合契约"这件事是被持续验证的。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from engine.validation import (
    NAV_ANOMALY_RATIO,
    NAV_DAILY_MOVE,
    ValidationError,
    assert_valid,
    check_nav_plausibility,
    clean_nav_series,
    is_valid_month,
    validate_attribution,
    validate_holdings,
    validate_month,
)

FIXTURES = Path(__file__).parent / "fixtures"


# ---------- 月份 ----------


@pytest.mark.parametrize("month", ["2026-10", "2026-01", "2026-12"])
def test_valid_month(month: str) -> None:
    assert is_valid_month(month)
    assert validate_month(month).ok


@pytest.mark.parametrize("month", ["2026-13", "2026-00", "2026-1", "26-10", "", "2026/10"])
def test_invalid_month(month: str) -> None:
    assert not is_valid_month(month)
    assert not validate_month(month).ok


# ---------- 净值 ----------


def test_clean_nav_sorts_and_keeps_valid_points() -> None:
    raw = [
        {"date": "2026-10-30", "nav": 1.1},
        {"date": "2026-10-08", "nav": 1.0},
    ]
    cleaned, report = clean_nav_series(raw)

    assert [p["date"] for p in cleaned] == ["2026-10-08", "2026-10-30"]
    assert report.ok
    assert report.warnings == ()


def test_clean_nav_drops_bad_points_with_warning() -> None:
    raw = [
        {"date": "2026-10-08", "nav": 1.0},
        {"date": "2026-10-09", "nav": -0.5},
        {"date": "2026-10-10", "nav": "abc"},
        {"date": "2026-10-13", "nav": 0},
        {"date": "2026-10-14", "nav": 1.2},
    ]
    cleaned, report = clean_nav_series(raw)

    assert len(cleaned) == 2
    assert report.ok
    assert len(report.warnings) == 3


def test_clean_nav_deduplicates_dates() -> None:
    raw = [
        {"date": "2026-10-08", "nav": 1.0},
        {"date": "2026-10-08", "nav": 9.9},
        {"date": "2026-10-09", "nav": 1.1},
    ]
    cleaned, report = clean_nav_series(raw)

    assert len(cleaned) == 2
    assert cleaned[0]["nav"] == 1.0, "重复日期应保留首个"
    assert any("重复" in w for w in report.warnings)


def test_clean_nav_filters_by_month() -> None:
    raw = [
        {"date": "2026-09-30", "nav": 1.0},
        {"date": "2026-10-08", "nav": 1.1},
        {"date": "2026-10-09", "nav": 1.2},
    ]
    cleaned, report = clean_nav_series(raw, month="2026-10")

    assert [p["date"] for p in cleaned] == ["2026-10-08", "2026-10-09"]
    assert report.ok


def test_clean_nav_requires_two_points() -> None:
    cleaned, report = clean_nav_series([{"date": "2026-10-08", "nav": 1.0}], month="2026-10")

    assert cleaned == [{"date": "2026-10-08", "nav": 1.0}]
    assert not report.ok
    assert "不足" in report.errors[0]


def test_clean_nav_does_not_mutate_input() -> None:
    raw = [
        {"date": "2026-10-30", "nav": 1.1},
        {"date": "2026-10-08", "nav": 1.0},
    ]
    snapshot = json.dumps(raw, ensure_ascii=False)
    clean_nav_series(raw)
    assert json.dumps(raw, ensure_ascii=False) == snapshot


# ---------- 持仓 ----------


def test_holdings_valid_with_residual() -> None:
    holdings = [
        {"code": "600519", "weight": 0.1},
        {"code": "000858", "weight": 0.09},
    ]
    report = validate_holdings(holdings)

    assert report.ok
    assert report.warnings == ()


def test_holdings_rejects_bad_code() -> None:
    report = validate_holdings([{"code": "60051", "weight": 0.1}])
    assert not report.ok
    assert "6 位数字" in report.errors[0]


def test_holdings_rejects_weight_out_of_range() -> None:
    report = validate_holdings([{"code": "600519", "weight": 1.2}])
    assert not report.ok
    assert "越界" in report.errors[0]


def test_holdings_rejects_weight_sum_over_one() -> None:
    report = validate_holdings(
        [
            {"code": "600519", "weight": 0.6},
            {"code": "000858", "weight": 0.6},
        ]
    )
    assert not report.ok
    assert "超过 1" in report.errors[0]


def test_holdings_warns_when_no_residual() -> None:
    report = validate_holdings([{"code": "600519", "weight": 1.0}])
    assert report.ok
    assert any("残差" in w for w in report.warnings)


def test_holdings_rejects_non_numeric_weight() -> None:
    report = validate_holdings([{"code": "600519", "weight": "abc"}])
    assert not report.ok


# ---------- 对账 ----------


def test_attribution_reconciles() -> None:
    items = [{"code": "A", "contribution": 0.02}, {"code": "B", "contribution": -0.005}]
    report = validate_attribution(items, total_return=0.035, residual_return=0.02)

    assert report.ok


def test_attribution_detects_mismatch() -> None:
    items = [{"code": "A", "contribution": 0.02}]
    report = validate_attribution(items, total_return=0.10, residual_return=0.0)

    assert not report.ok
    assert "对账失败" in report.errors[0]


def test_attribution_tolerance_boundary() -> None:
    items = [{"code": "A", "contribution": 0.02}]
    # 差 0.0009 < 0.001，应通过
    assert validate_attribution(items, total_return=0.0209, residual_return=0.0).ok
    # 差 0.0011 > 0.001，应失败
    assert not validate_attribution(items, total_return=0.0211, residual_return=0.0).ok


def test_assert_valid_raises() -> None:
    with pytest.raises(ValidationError):
        assert_valid(validate_holdings([{"code": "bad", "weight": 0.1}]))


# ---------- 真实样本必须符合契约 ----------


def test_real_fixtures_pass_validation() -> None:
    funds = json.loads((FIXTURES / "funds.json").read_text(encoding="utf-8"))

    for code, payload in funds.items():
        cleaned, report = clean_nav_series(payload["nav_series"], month=payload["month"])
        assert report.ok, f"{code} 净值未通过校验：{report.errors}"
        assert len(cleaned) == len(payload["nav_series"]), f"{code} 有净值点被剔除"

        holdings_report = validate_holdings(payload["holdings"])
        assert holdings_report.ok, f"{code} 持仓未通过校验：{holdings_report.errors}"
        assert holdings_report.warnings == (), f"{code} 持仓不应有 warning"


# ---------- 净值序列合理性（序列级，而非单点）----------


def _series(values: list[float], start_day: int = 1) -> list[dict]:
    return [{"date": f"2026-01-{start_day + i:02d}", "nav": v} for i, v in enumerate(values)]


def test_plausibility_rejects_two_level_flapping() -> None:
    """511990 的真实形状：26.68 → 54.16 → 26.68，每个点都合法，整条不是净值。

    蛋卷对货币基金返回的 `nav` 字段是万份收益，两天一档来回跳。
    """
    values = [26.68, 54.16, 27.34, 54.4, 28.25, 53.39, 26.18, 54.0, 29.87, 53.2]
    report = check_nav_plausibility(_series(values))
    assert not report.ok
    assert "两种量纲" in report.errors[0] or "不可能是净值" in report.errors[0]


def test_plausibility_rejects_absurd_single_day_move() -> None:
    """单日 +1022% 这种数，分红也到不了，直接判不可信。"""
    values = [1.0, 1.01, 1.02, 11.4, 1.03]
    report = check_nav_plausibility(_series(values))
    assert not report.ok
    assert "不可能是净值" in report.errors[0]


def test_plausibility_accepts_normal_fund() -> None:
    """正常基金的日波动在 ±12% 内（四只样本实测上限 11.8%）。"""
    values = [2.90, 2.926, 2.982, 2.952, 3.01, 2.88, 2.95, 3.02]
    report = check_nav_plausibility(_series(values))
    assert report.ok
    assert report.warnings == ()


def test_plausibility_tolerates_single_dividend_drop() -> None:
    """单次分红 −50% 只有一个点，占比远低于阈值，不能误杀。"""
    values = [2.0] * 19 + [1.0] + [1.0] * 10
    report = check_nav_plausibility(_series(values))
    assert report.ok, "分红导致的大幅下跌不应拒绝整条序列"
    assert report.warnings and "除息日" in report.warnings[0]


def test_plausibility_thresholds_are_documented_values() -> None:
    assert NAV_DAILY_MOVE == pytest.approx(0.25)
    assert NAV_ANOMALY_RATIO == pytest.approx(0.05)


def test_plausibility_has_nothing_to_judge_on_single_point() -> None:
    """单点没有相邻变动可判，不越权否决；点数是否够算收益由 clean_nav_series 管。"""
    assert check_nav_plausibility([{"date": "2026-01-01", "nav": 1.0}]).ok
    # 空序列是真的没数据，要报错
    assert not check_nav_plausibility([]).ok
