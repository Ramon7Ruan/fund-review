"""逐只基金披露持仓摘要契约测试（v0.10 M1）。

纯函数口径在 ``engine/portfolio/fund_detail.py``；这里同时测纯函数与路由接线：
- 只有 include 含 style_detail 时才返回 fund_details，旧调用方不受影响；
- style_detail 复用同一次持仓抓取，不多抓；
- 三种 holdings_status 互不混淆（available / no_disclosure / unavailable）；
- 未映射行业不丢弃，权重换算与合计保持可核对。
"""

from __future__ import annotations

from typing import Any

from data_pipeline.sources.akshare_source import SourceUnavailable
from engine.portfolio.fund_detail import build_fund_details
from tests.conftest import make_client, review
from tests.fakes import FakeService

QUARTER = "2026年3季度股票投资明细"


class DetailService(FakeService):
    """110022 有完整持仓，003095 无股票持仓披露。"""

    def __init__(self) -> None:
        self.holdings_calls: list[str] = []

    def get_holdings(
        self, code: str, year: str, month: str | None = None
    ) -> tuple[list[dict], dict]:
        self.holdings_calls.append(code)
        if code == "003095":
            return [], {
                "source": "fake",
                "cached": False,
                "quarter": QUARTER,
                "count": 0,
                "attempts": [],
            }
        rows = [
            {
                "code": "600519",
                "name": "贵州茅台",
                "weight": 0.08,
                "industry": "",
                "quarter": QUARTER,
            },
            {
                "code": "000858",
                "name": "五粮液",
                "weight": 0.06,
                "industry": "",
                "quarter": QUARTER,
            },
            {
                "code": "300750",
                "name": "宁德时代",
                "weight": 0.04,
                "industry": "",
                "quarter": QUARTER,
            },
        ]
        return rows, {
            "source": "fake",
            "cached": False,
            "quarter": QUARTER,
            "count": len(rows),
            "attempts": [],
        }

    def get_industry_map(self, codes) -> tuple[dict[str, str], dict]:
        mapping = {"600519": "食品饮料", "000858": "食品饮料"}
        return mapping, {
            "source": "fake",
            "requested": len(codes),
            "mapped": len(mapping),
            "unmapped": [],
            "attempts": [],
        }


class HoldingsUnavailableService(FakeService):
    """003095 的持仓抓取失败，其余基金正常。"""

    def get_holdings(
        self, code: str, year: str, month: str | None = None
    ) -> tuple[list[dict], dict]:
        if code == "003095":
            raise SourceUnavailable("持仓接口不可用")
        return super().get_holdings(code, year, month)


class CountingService(FakeService):
    def __init__(self) -> None:
        self.holdings_calls = 0

    def get_holdings(
        self, code: str, year: str, month: str | None = None
    ) -> tuple[list[dict], dict]:
        self.holdings_calls += 1
        return super().get_holdings(code, year, month)


def _rows(count: int = 12) -> list[dict[str, Any]]:
    return [
        {
            "code": f"{600000 + index}",
            "name": f"股票{index}",
            "weight": round(0.1 - index * 0.005, 4),
            "industry": "食品饮料" if index % 2 == 0 else "",
        }
        for index in range(count)
    ]


def test_pure_function_sorts_aggregates_and_caps_top10() -> None:
    rows = _rows(12)
    meta = {"110022": {"quarter": QUARTER, "source": "fake", "as_of": None}}

    details = build_fund_details(["110022"], {"110022": 0.4}, {"110022": rows}, meta)
    detail = details[0]

    assert detail["holdings_status"] == "available"
    holdings = detail["holdings"]
    assert holdings["disclosure_scope"] == "top10"
    assert holdings["quarter"] == QUARTER
    assert len(holdings["top_holdings"]) == 10

    weights = [item["weight_in_fund"] for item in holdings["top_holdings"]]
    assert weights == sorted(weights, reverse=True)
    for item in holdings["top_holdings"]:
        expected = round(0.4 * item["weight_in_fund"], 6)
        assert item["weight_in_portfolio"] == expected

    assert holdings["total_weight"] == round(sum(weights), 6)
    assert holdings["mapped_weight"] + holdings["unmapped_weight"] == holdings["total_weight"]
    industries = {item["industry"]: item["weight_in_fund"] for item in holdings["industries"]}
    assert set(industries) == {"食品饮料", "未映射"}
    assert holdings["mapped_weight"] == round(industries["食品饮料"], 6)


def test_pure_function_keeps_unmapped_and_handles_empty_rows() -> None:
    rows = [{"code": "600519", "name": "贵州茅台", "weight": 0.1, "industry": ""}]
    meta = {"110022": {"quarter": QUARTER, "source": "fake"}}

    available = build_fund_details(["110022"], {"110022": 1.0}, {"110022": rows}, meta)[0]
    holdings = available["holdings"]
    assert holdings["top_holdings"][0]["industry"] == "未映射"
    assert holdings["industries"] == [{"industry": "未映射", "weight_in_fund": 0.1}]
    assert holdings["mapped_weight"] == 0.0
    assert holdings["unmapped_weight"] == 0.1

    no_disclosure_meta = {"003095": {"quarter": QUARTER, "source": "fake"}}
    no_disclosure = build_fund_details(
        ["003095"], {"003095": 0.5}, {"003095": []}, no_disclosure_meta
    )[0]
    assert no_disclosure["holdings_status"] == "no_disclosure"
    assert no_disclosure["holdings"] is None
    assert no_disclosure["holdings_note"] is None

    unavailable = build_fund_details(["003095"], {"003095": 0.5}, {}, {})[0]
    assert unavailable["holdings_status"] == "unavailable"
    assert unavailable["holdings"] is None
    assert unavailable["holdings_note"]


def test_style_detail_absent_keeps_old_response_and_no_extra_holdings_fetch() -> None:
    service = CountingService()
    with make_client(service) as client:
        body = review(client, ["returns"])

    assert body["fund_details"] is None
    assert body["industry_context"] is None
    assert service.holdings_calls == 0


def test_style_detail_returns_details_and_reuses_single_holdings_fetch() -> None:
    service = DetailService()
    with make_client(service) as client:
        body = review(client, ["returns", "style_detail"])

    details = {item["fund_code"]: item for item in body["fund_details"]}
    assert set(details) == {"110022", "003095"}
    assert details["110022"]["holdings_status"] == "available"
    assert details["003095"]["holdings_status"] == "no_disclosure"
    assert sorted(service.holdings_calls) == ["003095", "110022"]

    holdings = details["110022"]["holdings"]
    industries = {item["industry"]: item["weight_in_fund"] for item in holdings["industries"]}
    assert industries == {"食品饮料": 0.14, "未映射": 0.04}
    assert holdings["total_weight"] == 0.18
    assert holdings["top_holdings"][0]["weight_in_portfolio"] == 0.04


def test_style_detail_surfaces_unavailable_holding_without_breaking_response() -> None:
    with make_client(HoldingsUnavailableService()) as client:
        body = review(client, ["returns", "style_detail"])

    details = {item["fund_code"]: item for item in body["fund_details"]}
    assert details["003095"]["holdings_status"] == "unavailable"
    assert details["003095"]["holdings"] is None
    assert details["003095"]["holdings_note"]
    assert details["110022"]["holdings_status"] == "available"
    assert any("003095" in item and "持仓不可用" in item for item in body["errors"])


def test_style_detail_without_exposure_still_fetches_holdings() -> None:
    with make_client(DetailService()) as client:
        body = review(client, ["returns", "style_detail"])

    assert body["exposure"] is None
    details = {item["fund_code"]: item for item in body["fund_details"]}
    assert details["110022"]["holdings"] is not None
