"""组合曲线与回撤的纯函数测试（#35 验收）。

真实样本来自 tests/fixtures：三只基金 2026-10 的复权指数，与契约 6.3 的样例 A 同源。
分红月用 dividend_case.json（003095 / 2021-08），验收「不出现假跌」。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from engine.returns import compute_portfolio_curve, compute_portfolio_return
from engine.returns.curve import identity_tolerance

FIXTURES = Path(__file__).resolve().parents[2] / "tests" / "fixtures"
FUNDS = json.loads((FIXTURES / "funds.json").read_text(encoding="utf-8"))
DIVIDEND_CASE = json.loads((FIXTURES / "dividend_case.json").read_text(encoding="utf-8"))
WEIGHTS = {"110022": 0.4, "003095": 0.4, "519674": 0.2}


def index_map(funds: dict = FUNDS) -> dict[str, list[dict]]:
    return {code: item["nav_total_return"] for code, item in funds.items()}


def nav_map(funds: dict = FUNDS) -> dict[str, list[dict]]:
    return {
        code: [{"date": p["date"], "total_return_index": p["nav"]} for p in item["nav_series"]]
        for code, item in funds.items()
    }


def test_curve_last_point_matches_portfolio_return() -> None:
    """验收：组合区间收益与 /api/portfolio/review 的 total_return 一致。"""
    result = compute_portfolio_return(WEIGHTS, index_map(), "2026-10")
    curve = compute_portfolio_curve(
        WEIGHTS, index_map(), "2026-10", total_return=result.total_return
    )

    assert curve.start == "2026-10-08"
    assert curve.end == "2026-10-30"
    assert curve.points[0].index == pytest.approx(1.0)
    assert curve.points[-1].index - 1 == pytest.approx(result.total_return, abs=1e-8)
    assert curve.max_drawdown <= 0
    assert curve.filled_days == ()
    assert curve.unavailable_weight == 0


def test_curve_is_weighted_sum_of_adjusted_index() -> None:
    curve = compute_portfolio_curve(WEIGHTS, index_map(), "2026-10")
    day = curve.points[len(curve.points) // 2].date
    expected = 0.0
    for code, weight in WEIGHTS.items():
        by_date = {p["date"]: p["total_return_index"] for p in FUNDS[code]["nav_total_return"]}
        start = FUNDS[code]["nav_total_return"][0]["total_return_index"]
        expected += weight * by_date[day] / start
    assert curve.points[len(curve.points) // 2].index == pytest.approx(expected, abs=1e-8)


def test_dividend_month_uses_adjusted_series() -> None:
    """验收：分红月组合曲线不出现假跌。

    单位净值口径把除息日的 0.12739 元分红当成下跌，复权口径不会。
    单基金 100% 权重下，曲线末值必须落在复权收益上，且回撤明显更浅。
    """
    code = DIVIDEND_CASE["fund_code"]
    weights = {code: 1.0}
    adjusted = {code: DIVIDEND_CASE["nav_total_return"]}

    result = compute_portfolio_return(weights, adjusted, DIVIDEND_CASE["month"])
    curve = compute_portfolio_curve(weights, adjusted, DIVIDEND_CASE["month"], result.total_return)
    unit_only = compute_portfolio_return(
        weights, nav_map({code: DIVIDEND_CASE}), DIVIDEND_CASE["month"]
    )
    unit_curve = compute_portfolio_curve(
        weights, nav_map({code: DIVIDEND_CASE}), DIVIDEND_CASE["month"]
    )

    assert result.total_return == pytest.approx(
        DIVIDEND_CASE["expected"]["period_return_adjusted"], abs=1e-6
    )
    assert unit_only.total_return == pytest.approx(
        DIVIDEND_CASE["expected"]["period_return"], abs=1e-6
    )
    assert curve.points[-1].index - 1 == pytest.approx(result.total_return, abs=1e-8)
    assert curve.max_drawdown > unit_curve.max_drawdown


def test_single_day_gap_is_filled_and_reported() -> None:
    """缺一天按前值填充，日期进 filled_days，曲线仍连续。"""
    a = {
        "2026-10-08": 1.0,
        "2026-10-09": 1.02,
        "2026-10-12": 1.03,
    }
    b = {"2026-10-08": 2.0, "2026-10-12": 2.04}
    rows = {
        "000001": [{"date": d, "total_return_index": v} for d, v in a.items()],
        "000002": [{"date": d, "total_return_index": v} for d, v in b.items()],
    }

    curve = compute_portfolio_curve({"000001": 0.5, "000002": 0.5}, rows, "2026-10")

    assert [point.date for point in curve.points] == ["2026-10-08", "2026-10-09", "2026-10-12"]
    assert curve.filled_days == ("2026-10-09",)
    # 000002 缺 10-09，按 10-08 的 2.0 计算：0.5×1.02 + 0.5×1.0 = 1.01
    assert curve.points[1].index == pytest.approx(1.01)


def test_long_suspension_stays_in_curve_and_is_reported() -> None:
    """连缺 3 个交易日不把基金踢出组合，只在 notes 里点名。

    踢出会与收益侧口径打架：``compute_portfolio_return`` 仍按共同首末给该基金算收益，
    曲线若把它当不可用（按 1 计算），``I_last − 1`` 与 ``total_return`` 立刻对不上。
    因此做法是照常前值对齐（缺数据段画成水平线）+ 明确提示。
    """
    calendar = ["2026-10-08", "2026-10-09", "2026-10-12", "2026-10-13", "2026-10-14"]
    full = [{"date": day, "total_return_index": 1.0 + 0.01 * i} for i, day in enumerate(calendar)]
    suspended = [
        {"date": "2026-10-08", "total_return_index": 1.0},
        {"date": "2026-10-14", "total_return_index": 1.5},
    ]

    rows = {"000001": full, "000002": suspended}
    weights = {"000001": 0.5, "000002": 0.5}
    result = compute_portfolio_return(weights, rows, "2026-10")
    curve = compute_portfolio_curve(weights, rows, "2026-10", total_return=result.total_return)

    # 首末都有，所以两只都可用；收益侧不会因中间停牌打折
    assert result.unavailable_weight == 0
    assert result.total_return == pytest.approx(0.5 * 0.04 + 0.5 * 0.5, abs=1e-9)

    # 曲线同样不把 000002 当不可用
    assert curve.unavailable_weight == 0
    assert curve.filled_days == ("2026-10-09", "2026-10-12", "2026-10-13")
    # 停牌的三个交易日 000002 沿用 1.0：0.5×1.02 + 0.5×1.0
    assert curve.points[2].index == pytest.approx(1.01)
    assert any("000002" in note and "连续缺" in note for note in curve.notes)
    assert curve.points[-1].index - 1 == pytest.approx(result.total_return, abs=1e-8)


def test_all_unavailable_returns_empty_curve() -> None:
    curve = compute_portfolio_curve({"000001": 0.6}, {"000001": []}, "2026-10")
    assert curve.points == ()
    assert curve.unavailable_weight == pytest.approx(0.6)
    assert any("无法绘制" in note for note in curve.notes)


def test_identity_violation_raises() -> None:
    """曲线末值与收益对不上属于算法错误，必须抛出来，不许静默给一条假曲线。"""
    with pytest.raises(ValueError, match="不一致"):
        compute_portfolio_curve(WEIGHTS, index_map(), "2026-10", total_return=0.5)


def test_rejects_bad_weights() -> None:
    with pytest.raises(ValueError):
        compute_portfolio_curve({"110022": 0.7, "003095": 0.5}, index_map(), "2026-10")
    with pytest.raises(ValueError):
        compute_portfolio_curve({"110022": -0.1}, index_map(), "2026-10")


def test_cash_weight_keeps_first_point_at_one_and_identity_holds() -> None:
    """Σw < 1 时剩下的现金必须按水平线参与：否则首日不是 1，末值永远对不上收益。"""
    weights = {"110022": 0.6, "003095": 0.2}  # 余下 20% 现金
    result = compute_portfolio_return(weights, index_map(), "2026-10")
    curve = compute_portfolio_curve(
        weights, index_map(), "2026-10", total_return=result.total_return
    )

    assert result.cash_weight == pytest.approx(0.2)
    assert curve.points[0].index == pytest.approx(1.0)
    # 两个字段各自舍入到 8 位，反推末值时容差放宽到 1e-7
    assert curve.points[-1].index - 1 == pytest.approx(result.total_return, abs=1e-7)
    assert any("现金" in note for note in curve.notes)


def equal_weight_inputs(count: int, each: float = 0.1) -> tuple[dict, dict]:
    """等权组合：每只基金同涨跌。用于构造「分项舍入累积」的边界。"""
    codes = [f"{i:06d}" for i in range(count)]
    base = 1.0 / count
    weights = {code: base for code in codes[:-1]}
    weights[codes[-1]] = 1.0 - base * (count - 1)
    index = {
        code: [
            {"date": "2026-10-08", "total_return_index": 1.0},
            {"date": "2026-10-30", "total_return_index": 1.0 + each},
        ]
        for code in codes
    }
    return weights, index


def test_identity_tolerance_absorbs_per_fund_rounding() -> None:
    """6 只等权时，分项逐项 round(8) 的累积偏差已超过 1e-8，不能被当成算法错误。"""
    weights, index = equal_weight_inputs(6)
    result = compute_portfolio_return(weights, index, "2026-10")
    curve = compute_portfolio_curve(weights, index, "2026-10", total_return=result.total_return)

    gap = abs((curve.points[-1].index - 1) - result.total_return)
    assert gap > 1e-8  # 固定 1e-8 的旧口径会在这里抛 ValueError
    assert gap <= identity_tolerance(len(weights))


def test_identity_still_rejects_real_mismatch() -> None:
    weights, index = equal_weight_inputs(6)
    result = compute_portfolio_return(weights, index, "2026-10")

    with pytest.raises(ValueError, match="组合曲线末值与组合收益不一致"):
        compute_portfolio_curve(weights, index, "2026-10", total_return=result.total_return + 1e-4)


def test_bounds_ignore_funds_outside_weights() -> None:
    """index_map 混入组合外基金时，收益与曲线都以组合内基金求共同首末。"""
    weights = {"110022": 0.6, "003095": 0.4}
    index = dict(index_map())
    index["999999"] = [
        {"date": "2026-10-15", "total_return_index": 1.0},
        {"date": "2026-10-22", "total_return_index": 1.02},
    ]

    result = compute_portfolio_return(weights, index, "2026-10")
    curve = compute_portfolio_curve(weights, index, "2026-10", total_return=result.total_return)

    assert result.status == "ready"
    assert curve.start == "2026-10-08"
    assert curve.end == "2026-10-30"
    gap = abs((curve.points[-1].index - 1) - result.total_return)
    assert gap <= identity_tolerance(len(weights))
