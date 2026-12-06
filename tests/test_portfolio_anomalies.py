"""组合异动聚合的测试（v0.7 P1）。

组合与单基金共用 `detect_anomalies`，差别在喂给它的范围：
多只基金的持仓个股要去重，公告只取当月且不含基金自身公告。

用 `AnomalyService` 而不是真实抓数——真实抓数每个用例要几十秒，
10 个用例跑 5 分钟，CI 会超时。真实数据的端到端验证在开发时手动做过。
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from api import deps
from api.app import app
from tests.fakes import FakeService


class AnomalyService(FakeService):
    """在共享替身上补一条能被关键词保留的公告，并让涨幅超过阈值。"""

    def get_quotes(self, codes, month: str):  # type: ignore[override]
        rows, meta = super().get_quotes(codes, month)
        for code in rows:
            rows[code] = [
                {"date": f"{month}-01", "close": 10.0},
                {"date": f"{month}-28", "close": 10.8},
            ]
        return rows, meta

    def get_events(  # type: ignore[override]
        self,
        fund_code,
        holding_codes,
        month: str,
        *,
        window: str = "1m",
        include_fund_notices: bool = True,
    ):
        date = f"{month}-28"
        rows = [
            {
                "code": "600519",
                "title": "贵州茅台:关于回购公司股份的公告",
                "date": date,
                "url": "https://data.eastmoney.com/notices/detail/600519/x.html",
                "event_type": "stock_notice",
            },
            {
                "code": "600519",
                "title": "贵州茅台:2026年第三季度报告",
                "date": date,
                "url": "https://data.eastmoney.com/notices/detail/600519/q3.html",
                "event_type": "stock_notice",
            },
            {
                "code": "000001",
                "title": "与持仓无关的回购公告",
                "date": date,
                "url": "https://data.eastmoney.com/notices/detail/000001/y.html",
                "event_type": "stock_notice",
            },
            {
                "code": "600519",
                "title": "缺少原文链接的回购公告",
                "date": date,
                "url": "",
                "event_type": "stock_notice",
            },
        ]
        if include_fund_notices:
            rows.append(
                {
                    "code": str(fund_code).zfill(6),
                    "title": "关于变更基金经理的公告",
                    "date": date,
                    "url": "https://fund.eastmoney.com/notice/z.html",
                    "event_type": "fund_notice",
                }
            )
        return rows, {
            "source": "fake",
            "cached": False,
            "count": len(rows),
            "missing": [],
            "window": window,
            "include_fund_notices": include_fund_notices,
        }


@pytest.fixture()
def client() -> TestClient:
    deps.set_service(AnomalyService())
    return TestClient(app)


BODY = {"month": "2026-11", "weights": {"110022": 0.6, "003095": 0.4}}


def test_anomalies_only_when_requested(client: TestClient) -> None:
    """没在 include 里要 anomalies 时不计算，字段保持 null。"""
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["returns"]}).json()
    assert payload["anomalies"] is None


def test_anomalies_structure(client: TestClient) -> None:
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["anomalies"]}).json()
    anomalies = payload["anomalies"]
    assert set(anomalies) == {"items", "count", "notes"}
    assert anomalies["count"] == len(anomalies["items"])
    assert isinstance(anomalies["notes"], list)


def test_anomalies_notices_stay_in_month(client: TestClient) -> None:
    """首页要的是「一个月内的公告」：公告类必须全落在回顾月份内。"""
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["anomalies"]}).json()
    notices = [item for item in payload["anomalies"]["items"] if item["kind"] == "notice"]
    assert notices, "应当有可保留的公告"
    assert all(item["date"].startswith("2026-11") for item in notices)


def test_anomalies_notices_are_traceable(client: TestClient) -> None:
    """可溯源是硬要求：每条公告都要有 http(s) 链接与来源名。"""
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["anomalies"]}).json()
    notices = [item for item in payload["anomalies"]["items"] if item["kind"] == "notice"]
    assert all(item["url"].startswith("http") for item in notices)
    assert all(item["source"] for item in notices)


def test_anomalies_drops_untraceable_notice(client: TestClient) -> None:
    """没有原文链接的公告不能进清单，且丢弃条数要写进说明。"""
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["anomalies"]}).json()
    notes = payload["anomalies"]["notes"]
    assert any("来源不可核验" in note for note in notes)


def test_anomalies_excludes_fund_notices(client: TestClient) -> None:
    """组合有多只基金，不该混入某一只的基金自身公告。"""
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["anomalies"]}).json()
    codes = {item["code"] for item in payload["anomalies"]["items"] if item["kind"] == "notice"}
    assert "110022" not in codes
    assert "003095" not in codes


def test_anomalies_excludes_unrelated_notice(client: TestClient) -> None:
    """与持仓无关的公告不展示，且丢弃条数要写进说明。"""
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["anomalies"]}).json()
    codes = {item["code"] for item in payload["anomalies"]["items"] if item["kind"] == "notice"}
    assert "000001" not in codes
    assert any("与持仓无关" in note for note in payload["anomalies"]["notes"])


def test_anomalies_dedupes_shared_holding(client: TestClient) -> None:
    """两只基金都持有 600519 时，该股票只检测一次，不因重复持仓出现两条。"""
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["anomalies"]}).json()
    prices = [item for item in payload["anomalies"]["items"] if item["kind"] == "price"]
    codes = [item["code"] for item in prices]
    assert codes.count("600519") == 1


def test_anomalies_notes_state_window(client: TestClient) -> None:
    """说明文案要反映实际抓取窗口，不能写死「近 1 年」。"""
    payload = client.post("/api/portfolio/review", json={**BODY, "include": ["anomalies"]}).json()
    notes = payload["anomalies"]["notes"]
    assert any("近 1 月" in note for note in notes)
    assert not any("近 1 年" in note for note in notes)


def test_anomalies_do_not_affect_return(client: TestClient) -> None:
    """异动不参与收益计算：加不加 anomalies，total_return 必须一致。"""
    without = client.post("/api/portfolio/review", json={**BODY, "include": ["returns"]}).json()
    with_anomalies = client.post(
        "/api/portfolio/review", json={**BODY, "include": ["returns", "anomalies"]}
    ).json()
    assert without["total_return"] == with_anomalies["total_return"]
    assert without["contributions"] == with_anomalies["contributions"]


def test_anomalies_with_exposure_share_holdings(client: TestClient) -> None:
    """暴露与异动共用持仓：两者一起要时，暴露结果不能变。"""
    only_exposure = client.post(
        "/api/portfolio/review", json={**BODY, "include": ["exposure"]}
    ).json()
    both = client.post(
        "/api/portfolio/review", json={**BODY, "include": ["exposure", "anomalies"]}
    ).json()
    assert only_exposure["exposure"] == both["exposure"]


def test_unknown_include_still_rejected(client: TestClient) -> None:
    response = client.post("/api/portfolio/review", json={**BODY, "include": ["nope"]})
    assert response.status_code == 400
