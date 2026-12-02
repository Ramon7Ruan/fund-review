"""组合月报导出测试（#37 验收）。

报告渲染是纯函数：请求体就是 /api/portfolio/review 的快照，后端不取数不重算。
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import make_client, review
from tests.fakes import FailingService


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


def test_report_filename_carries_month_and_codes(client: TestClient) -> None:
    """验收：文件名带月份与基金代码，多次导出不会互相覆盖。"""
    snapshot = review(client, ["returns", "curve", "exposure"])
    response = client.post("/api/portfolio/report", json=snapshot)

    disposition = response.headers["content-disposition"]
    assert "inline" in disposition
    assert snapshot["month"] in disposition
    for code in snapshot["weights"]:
        assert code in disposition
    assert disposition.endswith('.html"')


def test_report_filename_compacts_long_portfolios(client: TestClient) -> None:
    """代码超过 3 只时折成 etcN，避免文件名无限变长。"""
    snapshot = review(client, ["returns"])
    snapshot["weights"] = {"110022": 0.25, "003095": 0.25, "519674": 0.25, "000001": 0.25}
    disposition = client.post("/api/portfolio/report", json=snapshot).headers["content-disposition"]

    assert "etc4" in disposition
    # 升序取前 3 只（000001 / 003095 / 110022），第 4 只折进 etc4
    assert "519674" not in disposition
