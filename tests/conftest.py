"""组合接口测试的公共夹具。

组合的三个功能（曲线 / 行业暴露 / 报告）分成三份测试文件，但都要一套「假服务 + 客户端」，
放这里免得各写一遍。
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from api.app import create_app
from api.deps import get_service
from tests.fakes import FakeService


@pytest.fixture
def client() -> Iterator[TestClient]:
    """默认假服务：两只基金、净值 1.0 → 1.1、持仓一只食品饮料。"""
    app = create_app()
    app.dependency_overrides[get_service] = lambda: FakeService()
    with TestClient(app) as test_client:
        yield test_client
        app.dependency_overrides.clear()


def make_client(service: Any) -> TestClient:
    """用指定服务（如 FailingService）建一个客户端。"""
    app = create_app()
    app.dependency_overrides[get_service] = lambda: service
    return TestClient(app)


def review(client: TestClient, include: list[str] | None = None, **extra: Any) -> dict[str, Any]:
    """打一次 /api/portfolio/review，断言 200 并返回 JSON。"""
    payload: dict[str, Any] = {
        "month": "2026-10",
        "weights": {"110022": 0.5, "003095": 0.5},
        **extra,
    }
    if include is not None:
        payload["include"] = include
    response = client.post("/api/portfolio/review", json=payload)
    assert response.status_code == 200, response.text
    return response.json()
