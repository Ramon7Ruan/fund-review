"""组合曲线 / 行业暴露 / 组合报告的接口测试（#35–#37 验收）。

假服务不访问网络：净值固定 1.0 → 1.1（每只基金 10%），持仓固定一只食品饮料。
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from api.app import create_app
from api.deps import get_service
from tests.fakes import FailingService, FakeService


@pytest.fixture
def client() -> Iterator[TestClient]:
    app = create_app()
    app.dependency_overrides[get_service] = lambda: FakeService()
    with TestClient(app) as test_client:
        yield test_client
        app.dependency_overrides.clear()


def make_client(service) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_service] = lambda: service
    return TestClient(app)


def review(client: TestClient, include: list[str] | None = None, **extra: Any) -> dict[str, Any]:
    payload = {"month": "2026-10", "weights": {"110022": 0.5, "003095": 0.5}, **extra}
    if include is not None:
        payload["include"] = include
    response = client.post("/api/portfolio/review", json=payload)
    assert response.status_code == 200, response.text
    return response.json()


# ---------- #35 组合曲线 ----------


def test_curve_only_returned_when_requested(client: TestClient) -> None:
    """include 默认只算收益，曲线不返回——最小加载优先，别让用户白等。"""
    assert review(client)["curve"] is None
    assert review(client)["exposure"] is None


def test_curve_matches_total_return(client: TestClient) -> None:
    """验收：组合区间收益与 /api/portfolio/review 的 total_return 一致。"""
    body = review(client, ["returns", "curve"])
    curve = body["curve"]

    assert curve is not None
    assert curve["start"] == "2026-10-01"
    assert curve["end"] == "2026-10-28"
    assert len(curve["points"]) == 2
    assert curve["points"][0]["index"] == pytest.approx(1.0)
    assert curve["points"][-1]["index"] - 1 == pytest.approx(body["total_return"], abs=1e-8)
    # 曲线自己算出来的末值也一并返回，页面不必再从 points[-1] 反推
    assert curve["total_return"] == pytest.approx(body["total_return"], abs=1e-9)
    assert curve["max_drawdown"] == pytest.approx(0.0)
    assert curve["filled_days"] == []


def test_curve_degrades_one_fund_without_500() -> None:
    """验收：单只基金不可用时曲线照出，权重写明按不变处理，不返回 500。"""
    with make_client(FailingService({"003095"})) as client:
        body = review(client, ["returns", "curve"])

    curve = body["curve"]
    assert curve is not None
    assert curve["unavailable_weight"] == pytest.approx(0.5)
    assert curve["points"][-1]["index"] - 1 == pytest.approx(body["total_return"], abs=1e-8)
    assert any("按不变处理" in note for note in curve["notes"])


# ---------- #36 行业暴露 ----------


def test_exposure_aggregates_disclosure_weights(client: TestClient) -> None:
    body = review(client, ["returns", "exposure"])
    exposure = body["exposure"]

    assert exposure is not None
    industries = {item["industry"]: item["weight"] for item in exposure["industries"]}
    # 假服务每只基金披露一只股票 10%，组合权重各 50%
    assert industries == pytest.approx({"食品饮料": 0.1})
    assert exposure["coverage"] == pytest.approx(0.1)
    assert exposure["uncovered"] == pytest.approx(0.9)
    assert exposure["coverage"] + exposure["uncovered"] == pytest.approx(
        1 - exposure["cash_weight"]
    )
    assert {item["quarter"] for item in exposure["funds"]} == {"2026年1季度股票投资明细"}


def test_exposure_marks_unavailable_fund() -> None:
    with make_client(FailingService({"003095"})) as client:
        body = review(client, ["returns", "exposure"])

    exposure = body["exposure"]
    funds = {item["fund_code"]: item for item in exposure["funds"]}
    assert funds["003095"]["available"] is False
    assert funds["003095"]["coverage"] == pytest.approx(0.0)
    # 只有 110022 的 50% × 10% 进覆盖，剩下 95% 是未覆盖
    assert exposure["coverage"] == pytest.approx(0.05)
    assert exposure["uncovered"] == pytest.approx(0.95)


def test_exposure_reports_unmapped_weight(client: TestClient) -> None:
    """验收：行业权重之和不超过组合股票权重，差额可解释。

    接口要给出 unmapped_weight，页面/报告才能把「落到行业上的权重」算出来；
    假服务披露的食品饮料有行业映射，所以未映射为 0。
    """
    exposure = review(client, ["returns", "exposure"])["exposure"]

    assert exposure["unmapped_weight"] == pytest.approx(0.0)
    mapped = exposure["coverage"] - exposure["unmapped_weight"]
    stock_weight = 1 - exposure["cash_weight"]
    assert mapped <= stock_weight + 1e-9
    assert mapped + exposure["unmapped_weight"] + exposure["uncovered"] == pytest.approx(
        stock_weight
    )


def test_unknown_include_is_rejected(client: TestClient) -> None:
    response = client.post(
        "/api/portfolio/review",
        json={"month": "2026-10", "weights": {"110022": 0.5}, "include": ["curve", "risk"]},
    )
    assert response.status_code == 400


# ---------- #37 组合报告 ----------


def test_portfolio_report_contains_required_sections(client: TestClient) -> None:
    snapshot = review(client, ["returns", "curve", "exposure"])
    response = client.post("/api/portfolio/report", json=snapshot)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    body = response.text

    assert body.startswith("<!DOCTYPE html>")
    for section in ("组合概览", "分项贡献", "净值与回撤", "行业暴露", "数据来源与口径"):
        assert section in body


def test_portfolio_report_numbers_match_page(client: TestClient) -> None:
    """验收：报告数字与组合页面一致——两边都来自同一份快照。"""
    snapshot = review(client, ["returns", "curve", "exposure"])
    body = client.post("/api/portfolio/report", json=snapshot).text

    for code in ("110022", "003095"):
        assert code in body
    assert f"{snapshot['total_return'] * 100:.2f}%" in body
    assert f"{snapshot['exposure']['coverage'] * 100:.2f}%" in body


def test_portfolio_report_is_self_contained(client: TestClient) -> None:
    """验收：离线可打开，不引用任何外部资源。"""
    snapshot = review(client, ["returns", "curve", "exposure"])
    body = client.post("/api/portfolio/report", json=snapshot).text

    for token in ('<link rel="stylesheet"', "<script src=", "url(http", "@import"):
        assert token not in body
    assert "<style>" in body
    assert "<svg" in body


def test_portfolio_report_lists_unavailable_fund() -> None:
    """验收：某只基金不可用时在报告中明确列出，不隐藏。"""
    with make_client(FailingService({"003095"})) as client:
        snapshot = review(client, ["returns", "curve", "exposure"])
        body = client.post("/api/portfolio/report", json=snapshot).text

    assert snapshot["status"] == "ready"
    assert "净值不可用，未计入" in body
    assert "不可用基金权重" in body
    assert "003095" in body


def test_portfolio_report_reconciles_exposure_gap(client: TestClient) -> None:
    """报告的行业暴露也要把「≤ 股票权重」这一步写出来，与页面同一句口径。"""
    snapshot = review(client, ["returns", "curve", "exposure"])
    body = client.post("/api/portfolio/report", json=snapshot).text

    assert "落到行业上的权重" in body
    assert "组合股票权重" in body
    assert "= 未映射" in body
    assert "未覆盖" in body


def test_portfolio_report_without_curve_says_so(client: TestClient) -> None:
    snapshot = review(client)
    body = client.post("/api/portfolio/report", json=snapshot).text

    assert "未请求组合曲线" in body
    assert "未请求行业暴露" in body
