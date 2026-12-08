"""Source precedence and adjusted-NAV contract without network access."""

from __future__ import annotations

import pytest

from api.routes.review import review
from api.schemas import ReviewRequest
from data_pipeline.cache.store import MemoryCache
from data_pipeline.fallback import SourceChain
from data_pipeline.fund_store import FundDataStore
from data_pipeline.service import DataService
from data_pipeline.sources import akshare_source, eastmoney_dividends, fund_catalog
from data_pipeline.sources.akshare_source import SourceUnavailable
from tests.fakes import FakeService


def _fail(*args):
    raise SourceUnavailable("offline")


def _degraded(code: str) -> dict[str, object]:
    """雪球拿不到名称时的占位（ETF/LOF 等场内代码的真实返回形状）。"""
    return {"code": code, "name": code, "type": "", "company": "", "degraded": True}


def _service(tmp_path, fetchers):
    return DataService(
        cache=MemoryCache(),
        fund_store=FundDataStore(tmp_path / "fund.db"),
        nav_chain=SourceChain("净值", fetchers),
        holdings_chain=SourceChain("持仓", [("remote", _fail)]),
    )


def test_public_nav_name_and_source_order(tmp_path):
    points = [{"date": "2026-09-30", "nav": 1.0}]
    service = _service(tmp_path, [("akshare.eastmoney", lambda code: points)])
    assert service.get_nav("110022")[1]["source"] == "akshare.eastmoney"
    service.close()
    service = _service(
        tmp_path,
        [("akshare.eastmoney", _fail), ("danjuan", lambda code: points)],
    )
    assert service.get_nav("110022")[1]["source"] == "danjuan"
    service.close()


def test_offline_local_nav_and_holdings(tmp_path):
    service = _service(tmp_path, [("akshare.eastmoney", _fail), ("danjuan", _fail)])
    with pytest.raises(SourceUnavailable):
        service.get_nav("110022")
    service.import_nav_csv(
        "fund_code,date,unit_nav,dividend_per_share\n"
        "110022,2026-09-30,1,0\n110022,2026-10-30,1.1,0\n"
    )
    service.import_holdings_csv(
        "fund_code,as_of,stock_code,stock_name,weight\n110022,2026-10-30,600519,贵州茅台,0.1\n"
    )
    assert service.fund_store.nav_series("110022")[0] == {"date": "2026-09-30", "nav": 1.0}
    assert service.fund_store.nav_points("110022")[0]["dividend_per_share"] == 0.0
    rows, meta = service.get_nav("110022", "2026-10")
    assert rows == [{"date": "2026-10-30", "nav": 1.1}]
    assert meta["source"] == "local_import"
    assert meta["fallback"] is True
    assert meta["as_of"] == "2026-10-30"
    holdings, meta = service.get_holdings("110022", "2026", "2026-10")
    assert holdings[0]["code"] == "600519"
    assert meta["source"] == "local_import"
    assert meta["as_of"] == "2026-10-30"
    assert service.get_holdings("110022", "2026", "2026-11")[0] == []
    service.close()


def test_offline_local_fund_identity(tmp_path, monkeypatch):
    service = _service(tmp_path, [("remote", _fail)])
    service.import_nav_csv("fund_code,date,unit_nav,dividend_per_share\n110022,2026-10-30,1,0\n")
    monkeypatch.setattr(akshare_source, "fetch_fund_basic", _fail)
    fund = service.get_fund("110022")
    assert fund["code"] == "110022"
    assert fund["source"] == "local_import"
    service.close()


@pytest.mark.parametrize("dividend,expected", [(0.2, 1.21), (0.0, 0.99)])
def test_adjusted_nav_dividend_branches(tmp_path, monkeypatch, dividend, expected):
    nav = [
        {"date": "2026-09-30", "nav": 1.0},
        {"date": "2026-10-15", "nav": 0.9},
        {"date": "2026-10-30", "nav": 0.99},
    ]
    service = _service(tmp_path, [("akshare.eastmoney", lambda code: nav)])
    monkeypatch.setattr(
        eastmoney_dividends,
        "fetch_fund_dividends",
        lambda code: [{"date": "2026-10-15", "dividend_per_share": dividend}] if dividend else [],
    )
    rows, meta = service.get_nav_adjusted("110022", "2026-10")
    assert rows[-1]["total_return_index"] == pytest.approx(expected)
    assert meta["dividend_source"] == "eastmoney"
    service.close()


def test_dividend_failure_is_explicit_and_nonblocking(tmp_path, monkeypatch):
    service = _service(
        tmp_path,
        [
            (
                "akshare.eastmoney",
                lambda code: [
                    {"date": "2026-10-01", "nav": 1.0},
                    {"date": "2026-10-30", "nav": 1.1},
                ],
            )
        ],
    )
    monkeypatch.setattr(eastmoney_dividends, "fetch_fund_dividends", _fail)
    rows, meta = service.get_nav_adjusted("110022", "2026-10")
    assert rows[-1]["total_return_index"] == pytest.approx(1.1)
    assert meta["dividend_source"] == "unavailable"
    assert "未做复权" in meta["warnings"][0]
    service.close()


def test_review_exposes_adjusted_source_and_keeps_results():
    response = review(ReviewRequest(fund_code="110022", month="2026-10"), FakeService())
    assert response.results["returns.interval"].status == "ready"
    assert response.meta["nav_total_return"]["dividend_source"] == "fake"


def test_dividends_are_cached_across_calls(tmp_path, monkeypatch):
    """分红记录变动极少，重复请求不应反复访问数据源。"""
    calls: list[str] = []

    def fake_dividends(code):
        calls.append(code)
        return [{"date": "2026-10-15", "dividend_per_share": 0.2}]

    monkeypatch.setattr(eastmoney_dividends, "fetch_fund_dividends", fake_dividends)
    service = _service(
        tmp_path,
        [
            (
                "remote",
                lambda code: [
                    {"date": "2026-10-15", "nav": 0.9},
                    {"date": "2026-10-30", "nav": 0.99},
                ],
            )
        ],
    )
    service.get_nav_adjusted("110022", "2026-10")
    service.get_nav_adjusted("110022", "2026-10")

    assert len(calls) == 1, "第二次请求应命中分红缓存"
    service.close()


def test_fund_basic_never_caches_a_failed_lookup(tmp_path, monkeypatch):
    """抓取失败不得写缓存。

    回归用例：早期实现把 ``name=代码`` 的降级值写进 7 天缓存，
    一次网络抖动就会让该基金永久显示不出名称。
    """
    service = _service(tmp_path, [("remote", _fail)])
    monkeypatch.setattr(akshare_source, "fetch_fund_basic", _fail)

    with pytest.raises(SourceUnavailable):
        service.get_fund("110022")
    assert service.cache.get("fund:basic:110022") is None
    service.close()


def test_fund_basic_degraded_placeholder_is_not_cached(tmp_path, monkeypatch):
    """雪球与名录都拿不到名称时返回 degraded 占位，且不进长缓存。"""
    service = _service(tmp_path, [("remote", _fail)])
    monkeypatch.setattr(akshare_source, "fetch_fund_basic", lambda code: _degraded(code))
    monkeypatch.setattr(service, "_fund_catalog", lambda: {})

    fund = service.get_fund("110022")
    assert fund["degraded"] is True
    assert service.cache.get("fund:basic:110022") is None
    service.close()


def test_fund_basic_falls_back_to_stale_cache(tmp_path, monkeypatch):
    """实时抓取失败但有旧值时返回旧值并标注 stale，而不是让整份回顾 503。"""
    service = _service(tmp_path, [("remote", _fail)])
    real = {
        "code": "110022",
        "name": "易方达消费行业股票",
        "type": "股票型-普通",
        "company": "易方达基金管理有限公司",
        "degraded": False,
    }
    monkeypatch.setattr(akshare_source, "fetch_fund_basic", lambda code: real)
    assert service.get_fund("110022")["name"] == "易方达消费行业股票"

    # 让缓存过期，再把抓取换成失败
    service.cache.set("fund:basic:110022", real, ttl_seconds=-1)
    monkeypatch.setattr(akshare_source, "fetch_fund_basic", _fail)

    fund = service.get_fund("110022")
    assert fund["name"] == "易方达消费行业股票"
    assert fund["stale"] is True
    service.close()


def test_fund_basic_failure_degrades_instead_of_raising(tmp_path, monkeypatch):
    """基本信息抓取失败必须降级，不能抛异常。

    回归用例：雪球接口只认场外基金，ETF/LOF 等场内代码一律 KeyError。
    一旦这里抛 SourceUnavailable，review 端点会整体 503，
    而净值、持仓、归因其实完全可用——基本信息只是可选增强。
    """
    service = _service(tmp_path, [("remote", _fail)])
    monkeypatch.setattr(akshare_source, "fetch_fund_basic", lambda code: _degraded(code))
    monkeypatch.setattr(service, "_fund_catalog", lambda: {})

    fund = service.get_fund("510300")
    assert fund["code"] == "510300"
    assert fund["degraded"] is True
    assert fund["name"] == "510300"
    assert fund["name_source"] == "degraded"
    # 降级值不得进长缓存，否则「查不到名称」会被锁死 7 天
    assert service.cache.get("fund:basic:510300") is None
    service.close()


def test_fund_basic_falls_back_to_catalog(tmp_path, monkeypatch):
    """雪球拿不到名称时回退名录，ETF 因此能显示真名。"""
    service = _service(tmp_path, [("remote", _fail)])
    monkeypatch.setattr(akshare_source, "fetch_fund_basic", lambda code: _degraded(code))
    monkeypatch.setattr(
        service,
        "_fund_catalog",
        lambda: {"510300": {"name": "沪深300ETF华泰柏瑞", "type": "指数型-股票"}},
    )

    fund = service.get_fund("510300")
    assert fund["name"] == "沪深300ETF华泰柏瑞"
    assert fund["type"] == "指数型-股票"
    assert fund["degraded"] is False
    assert fund["name_source"] == "akshare.catalog"
    # 拿到真名才缓存
    assert service.cache.get("fund:basic:510300")["name"] == "沪深300ETF华泰柏瑞"
    service.close()


def test_fund_basic_prefers_xq_and_never_queries_catalog(tmp_path, monkeypatch):
    """雪球命中时不得查名录——场外基金的显示名称口径必须保持不变。"""
    service = _service(tmp_path, [("remote", _fail)])
    monkeypatch.setattr(
        akshare_source,
        "fetch_fund_basic",
        lambda code: {
            "code": code,
            "name": "易方达消费行业股票",
            "type": "股票型-普通",
            "company": "易方达基金管理有限公司",
            "degraded": False,
        },
    )

    def _boom():
        raise AssertionError("雪球命中时不应查询名录")

    monkeypatch.setattr(service, "_fund_catalog", _boom)

    fund = service.get_fund("110022")
    assert fund["name"] == "易方达消费行业股票"
    assert fund["name_source"] == "akshare.xq"
    service.close()


def test_fund_basic_catalog_failure_degrades_quietly(tmp_path, monkeypatch):
    """名录也抓不到时降级占位，不抛异常、不缓存。"""
    service = _service(tmp_path, [("remote", _fail)])
    monkeypatch.setattr(akshare_source, "fetch_fund_basic", lambda code: _degraded(code))
    monkeypatch.setattr(service, "_fund_catalog", lambda: {})

    fund = service.get_fund("999998")
    assert fund["degraded"] is True
    assert fund["name_source"] == "degraded"
    assert service.cache.get("fund:basic:999998") is None
    service.close()


def test_fund_catalog_failure_is_swallowed_and_backed_off(tmp_path, monkeypatch):
    """名录抓取失败时返回空字典并退避，不让名称查询整体报错。"""
    service = _service(tmp_path, [("remote", _fail)])
    calls: list[str] = []

    def _fail_catalog():
        calls.append("fetch")
        raise SourceUnavailable("名录不可用")

    monkeypatch.setattr(fund_catalog, "fetch_fund_catalog", _fail_catalog)

    assert service._fund_catalog() == {}
    assert service._fund_catalog() == {}
    # 退避窗口内不重复拉 3 万条
    assert len(calls) == 1
    service.close()


# ---------- fetch_fund_basic 的失败分类（审查报告 P2-5）----------


def test_fetch_fund_basic_raises_when_interface_is_down(monkeypatch):
    """接口本身不可用时必须抛 SourceUnavailable，让 get_fund 的降级链可达。

    此前这里吞掉所有异常，`get_fund` 的「过期缓存 → 本地导入 → 上层降级」
    整段变成死代码：接口挂了也拿不到上周缓存过的真名，名称直接从真名退化成代码。
    """

    class _Broken:
        def fund_individual_basic_info_xq(self, symbol):  # noqa: ARG002
            raise RuntimeError("网络超时")

    monkeypatch.setattr(akshare_source, "_akshare", lambda: _Broken())

    with pytest.raises(SourceUnavailable):
        akshare_source.fetch_fund_basic("110022")


def test_fetch_fund_basic_degrades_when_code_unknown(monkeypatch):
    """雪球不认的代码（ETF/LOF）返回 degraded 占位，不抛异常。

    KeyError 表示「没有这个代码」，不是「接口坏了」——两者混在一起，
    降级链就没法用。
    """

    class _NoSuchCode:
        def fund_individual_basic_info_xq(self, symbol):  # noqa: ARG002
            raise KeyError("data")

    monkeypatch.setattr(akshare_source, "_akshare", lambda: _NoSuchCode())

    info = akshare_source.fetch_fund_basic("510300")
    assert info["degraded"] is True
    assert info["name"] == "510300"
