"""行业行情对照契约测试（v0.10 M2）。

覆盖：
- 窗口对齐基金风险档窗口，绝不使用回顾月末之后的数据；
- 年化波动 / 回撤与 fund_profile 同源；不足 200 日不硬算；
- 行业选择按组合权重 × 基金内行业权重排序、去重、上限 12；
- 路由只在 style_detail 请求时抓取行业日线，单行业失败逐项降级。
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest

from data_pipeline.sources.akshare_source import SourceUnavailable
from engine.portfolio.fund_profile import (
    annualized_volatility,
    max_drawdown,
)
from engine.portfolio.fund_profile import (
    window_bounds as risk_window_bounds,
)
from engine.portfolio.industry_context import (
    build_industry_context,
    rank_industries,
    select_industries,
)
from tests.conftest import make_client, review
from tests.test_portfolio_fund_details import DetailService


def _business_days(start: str, end: str) -> list[str]:
    current = date.fromisoformat(start)
    last = date.fromisoformat(end)
    days: list[str] = []
    while current <= last:
        if current.weekday() < 5:
            days.append(current.isoformat())
        current += timedelta(days=1)
    return days


def _bars(start: str, end: str, *, slope: float = 0.05) -> list[dict[str, Any]]:
    days = _business_days(start, end)
    return [
        {"date": day, "close": round(100.0 + index * slope, 4)} for index, day in enumerate(days)
    ]


def _details() -> list[dict[str, Any]]:
    return [
        {
            "fund_code": "A",
            "holdings_status": "available",
            "holdings": {
                "industries": [
                    {"industry": "电子", "weight_in_fund": 0.2},
                    {"industry": "医药生物", "weight_in_fund": 0.1},
                    {"industry": "食品饮料", "weight_in_fund": 0.05},
                    {"industry": "银行", "weight_in_fund": 0.04},
                    {"industry": "未映射", "weight_in_fund": 0.2},
                ]
            },
        },
        {
            "fund_code": "B",
            "holdings_status": "available",
            "holdings": {
                "industries": [
                    {"industry": "医药生物", "weight_in_fund": 0.3},
                    {"industry": "电子", "weight_in_fund": 0.1},
                    {"industry": "煤炭", "weight_in_fund": 0.1},
                ]
            },
        },
        {
            "fund_code": "C",
            "holdings_status": "unavailable",
            "holdings": None,
        },
    ]


def test_rank_industries_weights_by_portfolio_weight_and_skips_unmapped() -> None:
    ranked = rank_industries(_details(), {"A": 0.6, "B": 0.4, "C": 0.2})

    # 电子 0.6*0.2 + 0.4*0.1 = 0.16；医药 0.6*0.1 + 0.4*0.3 = 0.18 → 医药在前
    # 每只基金只取前 3 个已映射行业：A 的 银行（第 4）不进榜
    assert ranked[:2] == ["医药生物", "电子"]
    assert "银行" not in ranked
    assert "未映射" not in ranked
    assert set(ranked) == {"医药生物", "电子", "食品饮料", "煤炭"}


def test_select_industries_reports_omitted_over_limit() -> None:
    selected, omitted = select_industries(_details(), {"A": 0.6, "B": 0.4}, limit=2)
    assert selected == ["医药生物", "电子"]
    assert set(omitted) == {"食品饮料", "煤炭"}


def test_build_context_uses_risk_window_and_matches_fund_profile_formulas() -> None:
    start, end = risk_window_bounds("2026-10")
    bars = _bars(start, end)
    # 窗口之外（尤其是回顾月末之后）的极端值不得影响结果
    bars_after = [*bars, {"date": "2026-11-02", "close": 99999.0}]
    bars_after.insert(0, {"date": "2025-10-30", "close": 0.01})

    context = build_industry_context(
        {"医药生物": bars_after}, ["医药生物"], start, end, sources={"医药生物": "fake"}
    )
    item = context["industries"][0]
    points = [
        {"date": bar["date"], "total_return_index": bar["close"]}
        for bar in bars
        if start <= bar["date"] <= end
    ]

    assert context["window"] == {"start": start, "end": end}
    assert context["min_days"] == 200
    assert item["industry"] == "医药生物"
    assert item["days"] == len(points)
    assert item["volatility"] == pytest.approx(annualized_volatility(points))
    assert item["max_drawdown"] == pytest.approx(max_drawdown(points))
    assert item["return_1y"] == pytest.approx(
        points[-1]["total_return_index"] / points[0]["total_return_index"] - 1
    )
    assert item["source"] == "fake"
    assert context["missing"] == []
    assert any("不含分红" in note for note in context["notes"])


def test_build_context_short_history_sets_all_metrics_null_and_reports_missing() -> None:
    start, end = risk_window_bounds("2026-10")
    bars = _bars(start, end)[:100]
    context = build_industry_context({"医药生物": bars}, ["医药生物"], start, end)

    item = context["industries"][0]
    assert item["days"] < 200
    assert item["volatility"] is None
    assert item["max_drawdown"] is None
    assert item["return_1y"] is None
    assert item["return_3m"] is None
    assert any(
        entry["industry"] == "医药生物" and "不足 200" in entry["reason"]
        for entry in context["missing"]
    )


def test_build_context_missing_and_omitted_industries_do_not_block_others() -> None:
    start, end = risk_window_bounds("2026-10")
    bars = _bars(start, end)
    context = build_industry_context(
        {"医药生物": bars},
        ["医药生物", "电子", "未映射"],
        start,
        end,
        missing_reasons={"电子": "接口限流"},
        omitted=["煤炭"],
    )

    assert [item["industry"] for item in context["industries"]] == ["医药生物"]
    missing = {entry["industry"]: entry["reason"] for entry in context["missing"]}
    assert missing["电子"] == "接口限流"
    assert "未映射" in missing
    assert "超出单次抓取上限" in missing["煤炭"]


def test_no_industries_returns_empty_context_with_note() -> None:
    start, end = risk_window_bounds("2026-10")
    context = build_industry_context({}, [], start, end)
    assert context["industries"] == []
    assert context["missing"] == []
    assert any("没有可对照" in note for note in context["notes"])


class IndustryService(DetailService):
    """在 DetailService（有持仓）基础上返回可控的行业日线。"""

    def __init__(self) -> None:
        super().__init__()
        self.industry_calls: list[tuple[list[str], str, str]] = []

    def get_industry_bars(self, industries, start: str, end: str):
        names = list(industries)
        self.industry_calls.append((names, start, end))
        bars = {name: _bars(start, end) for name in names}
        return bars, {
            "source": "fake",
            "sources": {name: "fake" for name in names},
            "count": len(bars),
            "missing": [],
            "start": start,
            "end": end,
            "adjust": "none",
        }


class CountingIndustryService(DetailService):
    def __init__(self) -> None:
        super().__init__()
        self.industry_calls = 0

    def get_industry_bars(self, industries, start: str, end: str):
        self.industry_calls += 1
        return {}, {"source": "unavailable", "sources": {}, "count": 0, "missing": []}


class FailingIndustryService(DetailService):
    def get_industry_bars(self, industries, start: str, end: str):
        raise SourceUnavailable("行业指数接口不可用")


def test_route_returns_industry_context_with_risk_window_for_style_detail() -> None:
    service = IndustryService()
    with make_client(service) as client:
        body = review(client, ["returns", "style_detail"])

    assert body["industry_context"] is not None
    start, end = risk_window_bounds("2026-10")
    assert body["industry_context"]["window"] == {"start": start, "end": end}
    assert service.industry_calls and service.industry_calls[0][0] == ["食品饮料"]
    assert service.industry_calls[0][1:] == (start, end)
    item = body["industry_context"]["industries"][0]
    assert item["industry"] == "食品饮料"
    assert item["volatility"] is not None
    assert item["max_drawdown"] is not None
    assert item["days"] >= 200


def test_route_does_not_fetch_industry_bars_without_style_detail() -> None:
    service = CountingIndustryService()
    with make_client(service) as client:
        body = review(client, ["returns", "exposure"])

    assert body["industry_context"] is None
    assert service.industry_calls == 0


def test_route_degrades_per_industry_when_industry_source_down() -> None:
    with make_client(FailingIndustryService()) as client:
        body = review(client, ["returns", "style_detail"])

    context = body["industry_context"]
    assert context is not None
    assert context["industries"] == []
    assert context["missing"][0]["industry"] == "食品饮料"
    assert "行业日线不可用" in context["missing"][0]["reason"]
    assert any("行业日线不可用" in item for item in body["errors"])
    # 其余数据仍然可用
    assert body["fund_details"] is not None


def test_route_marks_short_industry_history_as_null_not_zero() -> None:
    """FakeService 默认行业日线只有首末两天：应标不足 200 日而非 0。"""
    with make_client(DetailService()) as client:
        body = review(client, ["returns", "style_detail"])

    context = body["industry_context"]
    item = context["industries"][0]
    assert item["days"] < 200
    assert item["volatility"] is None
    assert item["max_drawdown"] is None
