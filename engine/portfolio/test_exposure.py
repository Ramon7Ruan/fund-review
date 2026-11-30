"""组合行业暴露的聚合测试（#36 验收）。

口径来自契约 4.8：exposure_i = Σ_j w_j × industry_weight_j,i，
coverage + uncovered = 1 − cash_weight，未映射行业单列。
"""

from __future__ import annotations

import pytest

from engine.portfolio import compute_portfolio_exposure


def holding(code: str, weight: float, industry: str, quarter: str = "2026年3季度股票投资明细"):
    return {"code": code, "name": code, "weight": weight, "industry": industry, "quarter": quarter}


HOLDINGS = {
    "110022": [
        holding("600519", 0.10, "食品饮料"),
        holding("000333", 0.05, "家用电器"),
    ],
    "003095": [
        holding("300760", 0.20, "医药生物"),
        holding("688981", 0.03, ""),
    ],
}


def weights_of(exposure) -> dict[str, float]:
    return {item.industry: item.weight for item in exposure.industries}


def test_aggregates_by_fund_weight() -> None:
    exposure = compute_portfolio_exposure({"110022": 0.5, "003095": 0.5}, HOLDINGS)

    assert weights_of(exposure) == pytest.approx(
        {"食品饮料": 0.05, "家用电器": 0.025, "医药生物": 0.1, "未映射": 0.015}
    )
    assert exposure.coverage == pytest.approx(0.19)
    assert exposure.uncovered == pytest.approx(0.81)
    assert exposure.cash_weight == pytest.approx(0.0)


def test_coverage_plus_uncovered_equals_invested_weight() -> None:
    exposure = compute_portfolio_exposure({"110022": 0.4, "003095": 0.3}, HOLDINGS, cash_weight=0.3)
    assert exposure.coverage + exposure.uncovered == pytest.approx(1 - exposure.cash_weight)
    assert exposure.coverage + exposure.uncovered == pytest.approx(0.7)


def test_industry_sum_equals_coverage_and_stays_below_equity_weight() -> None:
    exposure = compute_portfolio_exposure({"110022": 0.6, "003095": 0.4}, HOLDINGS)
    total = sum(item.weight for item in exposure.industries)

    assert total == pytest.approx(exposure.coverage, abs=1e-9)
    # 行业权重之和不可能超过基金权重（前十大只是披露持仓的一部分）
    assert total < 0.6 + 0.4
    assert exposure.uncovered > 0


def test_reconciles_industry_sum_against_equity_weight() -> None:
    """验收：行业权重之和不超过组合股票权重，差额可解释。

    差额 = 未映射 + 未覆盖，两项都能在输出里查到，不是一句「差 30%」了事。
    """
    exposure = compute_portfolio_exposure({"110022": 0.6, "003095": 0.4}, HOLDINGS, cash_weight=0.0)
    equity_weight = 1.0 - exposure.cash_weight
    mapped = exposure.coverage - exposure.unmapped_weight

    assert exposure.unmapped_weight == pytest.approx(weights_of(exposure)["未映射"])
    assert mapped <= equity_weight + 1e-9
    assert mapped + exposure.unmapped_weight + exposure.uncovered == pytest.approx(equity_weight)
    # 落到行业上的权重必须是正数，否则「未映射 + 未覆盖」就把股票仓位全解释掉了
    assert mapped > 0


def test_unmapped_industry_is_listed_separately() -> None:
    exposure = compute_portfolio_exposure({"110022": 0.5, "003095": 0.5}, HOLDINGS)

    assert "未映射" in weights_of(exposure)
    assert any("未映射" in note for note in exposure.notes)


def test_disclosure_quarters_are_kept_per_fund() -> None:
    holdings = {
        "110022": [holding("600519", 0.10, "食品饮料", "2026年3季度股票投资明细")],
        "003095": [holding("300760", 0.20, "医药生物", "2026年1季度股票投资明细")],
    }
    exposure = compute_portfolio_exposure({"110022": 0.5, "003095": 0.5}, holdings)
    quarters = {item.fund_code: item.quarter for item in exposure.funds}

    assert quarters == {
        "110022": "2026年3季度股票投资明细",
        "003095": "2026年1季度股票投资明细",
    }
    assert any("披露期不同" in note for note in exposure.notes)


def test_unavailable_fund_goes_to_uncovered() -> None:
    exposure = compute_portfolio_exposure(
        {"110022": 0.5, "003095": 0.5}, HOLDINGS, unavailable={"003095"}
    )

    assert "医药生物" not in weights_of(exposure)
    assert "未映射" not in weights_of(exposure)
    assert exposure.coverage == pytest.approx(0.075)
    marked = {item.fund_code: item for item in exposure.funds}
    assert marked["003095"].available is False
    assert marked["003095"].coverage == 0.0


def test_fund_without_disclosure_is_not_silently_dropped() -> None:
    exposure = compute_portfolio_exposure({"110022": 0.5, "519674": 0.5}, HOLDINGS)
    marked = {item.fund_code: item for item in exposure.funds}

    assert marked["519674"].available is False
    assert "无披露持仓" in marked["519674"].note
    assert any("计入未覆盖" in note for note in exposure.notes)
    assert exposure.uncovered == pytest.approx(1 - 0.075)


def test_over_disclosed_weights_are_normalised() -> None:
    broken = {"110022": [holding("600519", 0.8, "食品饮料"), holding("000333", 0.6, "家用电器")]}
    exposure = compute_portfolio_exposure({"110022": 1.0}, broken)

    assert exposure.coverage == pytest.approx(1.0)
    assert any("归一" in note for note in exposure.notes)


def test_empty_portfolio_and_bad_weights() -> None:
    assert compute_portfolio_exposure({}, {}).industries == ()
    with pytest.raises(ValueError):
        compute_portfolio_exposure({"110022": 0.8, "003095": 0.5}, HOLDINGS)
    with pytest.raises(ValueError):
        compute_portfolio_exposure({"110022": -0.2}, HOLDINGS)
