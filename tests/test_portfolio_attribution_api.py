"""组合接口三个新出口的路由级测试（v0.8.1）。

审查报告 P2-1：`attribution` / `holdings_detail` / `momentum` 只在引擎层被单测，
`/api/portfolio/review` 上一条用例都没有——而 P1-1（对账恒真）与
P1-2（区间分叉）恰好都长在这段没被测到的接线代码里。

本文件覆盖：单独请求、与 curve 同请求、区间一致性、覆盖率闸门、曲线不足时的降级。
全部走 `FakeService`，不碰网络。
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from api import deps
from api.app import app
from tests.fakes import FakeService

BODY = {"month": "2026-11", "weights": {"110022": 1.0}}


class NarrowNavService(FakeService):
    """净值只到月中，行情却到月末。

    这正是 P1-2 的场景：净值延迟的基金（QDII/FOF）会让
    「组合收益区间」与「自然月首末」不相等。穿透必须跟组合收益同区间，
    否则个股多算的那几天行情会被当成残差吞掉。
    """

    def get_nav_adjusted(self, code: str, month: str | None = None):  # type: ignore[override]
        return (
            [
                {"date": f"{month}-01", "total_return_index": 1.0},
                {"date": f"{month}-20", "total_return_index": 1.05},
            ],
            {"source": "fake", "dividend_source": "fake", "warnings": []},
        )

    def get_quotes(self, codes, month: str):  # type: ignore[override]
        rows = {
            str(code): [
                {"date": f"{month}-01", "close": 10.0},
                {"date": f"{month}-20", "close": 10.4},  # 组合区间内的末日
                {"date": f"{month}-28", "close": 10.5},  # 组合区间之外
            ]
            for code in codes
        }
        return rows, {
            "source": "fake",
            "adjust": "none",
            "requested": len(rows),
            "count": len(rows),
            "cached": False,
            "missing": [],
        }


class OnePointService(FakeService):
    """净值只有一天：算不出日收益，动量摘要应当给 null 而不是假数据。"""

    def get_nav_adjusted(self, code: str, month: str | None = None):  # type: ignore[override]
        return (
            [{"date": f"{month}-01", "total_return_index": 1.0}],
            {"source": "fake", "dividend_source": "fake", "warnings": []},
        )


def _client(service: FakeService | None = None) -> TestClient:
    deps.set_service(service or FakeService())
    return TestClient(app)


def _post(client: TestClient, include: list[str]) -> dict:
    return client.post("/api/portfolio/review", json={**BODY, "include": include}).json()


# ---------- 出口是按需返回的 ----------


def test_new_outputs_are_null_when_not_requested() -> None:
    body = _post(_client(), ["returns"])
    assert body["attribution"] is None
    assert body["holdings_detail"] is None
    assert body["momentum"] is None


def test_attribution_can_be_requested_alone() -> None:
    """只要 attribution 也能拿到——不依赖调用方同时请求 curve。"""
    body = _post(_client(), ["attribution"])
    assert body["attribution"] is not None
    assert body["curve"] is None
    assert body["holdings_detail"] is None


def test_holdings_detail_can_be_requested_alone() -> None:
    body = _post(_client(), ["holdings_detail"])
    detail = body["holdings_detail"]
    assert detail is not None
    assert detail["items"], "应当有穿透后的持仓"
    assert {"items", "stock_count", "coverage", "uncovered"} <= set(detail)


# ---------- 区间一致性（P1-2 回归）----------


def test_stock_interval_matches_portfolio_return_interval() -> None:
    """个股收益必须用组合收益的区间，不能用自然月首末。

    净值只到 11-20，行情到 11-28。若回退自然月首末，个股收益会变成 5%
    （含 11-28 那根），而组合收益只有 4%——多出来的 1 个百分点会被当成残差。
    """
    body = _post(_client(NarrowNavService()), ["attribution"])
    attr = body["attribution"]

    assert attr is not None
    assert attr["total_return"] == pytest.approx(0.05, abs=1e-8)  # 净值 1.0 → 1.05
    item = attr["items"][0]
    # 10.0 → 10.4 是组合区间内的首末；算到 10.5 就是区间错配
    assert item["period_return"] == pytest.approx(0.04, abs=1e-8)


def test_attribution_is_identical_with_and_without_curve() -> None:
    """带不带 curve 必须是同一份结果——区间来源本来就不该依赖 curve。"""
    service = NarrowNavService()
    without = _post(_client(service), ["attribution"])
    with_curve = _post(_client(NarrowNavService()), ["curve", "attribution"])

    assert without["curve"] is None
    assert with_curve["curve"] is not None
    assert without["attribution"] == with_curve["attribution"]


# ---------- 覆盖率闸门（P1-1 回归）----------


def test_low_coverage_is_not_claimed_as_reconciled() -> None:
    """替身的前十大只占 10% 权重：不能给「已对账」的绿勾。"""
    attr = _post(_client(), ["attribution"])["attribution"]
    assert attr["coverage"] == pytest.approx(0.10, abs=1e-8)
    assert attr["coverage_ok"] is False
    assert attr["reconciled"] is False
    assert any("覆盖率" in note for note in attr["notes"])


def test_coverage_fields_are_exposed() -> None:
    attr = _post(_client(), ["attribution"])["attribution"]
    assert attr["coverage_floor"] == pytest.approx(0.6)
    assert attr["uncovered"] == pytest.approx(0.90, abs=1e-8)


# ---------- 动量摘要 ----------


def test_momentum_can_be_requested_alone() -> None:
    """momentum 依赖曲线，但调用方不必自己请求 curve。"""
    body = _post(_client(), ["momentum"])
    assert body["curve"] is None
    assert body["momentum"] is not None
    assert body["momentum"]["trading_days"] >= 1


def test_momentum_is_null_when_curve_has_too_few_points() -> None:
    """曲线不足两点算不出日收益，返回 null 而不是给假数据。"""
    body = _post(_client(OnePointService()), ["momentum"])
    assert body["momentum"] is None
