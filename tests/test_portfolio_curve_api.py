"""组合曲线接口测试（#35 验收）。

假服务不访问网络：净值固定 1.0 → 1.1（每只基金 10%）。
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.conftest import make_client, review
from tests.fakes import FailingService


def test_curve_only_returned_when_requested(client: TestClient) -> None:
    """include 默认只算收益，曲线不返回——最小加载优先，别让用户白等。"""
    assert review(client)["curve"] is None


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


def test_unknown_include_is_rejected(client: TestClient) -> None:
    response = client.post(
        "/api/portfolio/review",
        json={"month": "2026-10", "weights": {"110022": 0.5}, "include": ["curve", "risk"]},
    )
    assert response.status_code == 400
