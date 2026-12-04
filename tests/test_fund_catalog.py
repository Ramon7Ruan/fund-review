"""基金名录回退源的解析与降级行为，不访问网络。"""

from __future__ import annotations

import pandas as pd
import pytest

from data_pipeline.sources import fund_catalog
from data_pipeline.sources.akshare_source import SourceUnavailable


def _frame(rows: list[tuple[str, str, str]]) -> pd.DataFrame:
    return pd.DataFrame(rows, columns=["基金代码", "基金简称", "基金类型"])


def test_catalog_parses_and_normalises_codes(monkeypatch):
    monkeypatch.setattr(
        fund_catalog,
        "_fetch_catalog_frame",
        lambda: _frame(
            [
                ("510300", "沪深300ETF华泰柏瑞", "指数型-股票"),
                ("159915", "创业板ETF易方达", "指数型-股票"),
                ("110022", "易方达消费行业股票A", "股票型"),
            ]
        ),
    )

    catalog = fund_catalog.fetch_fund_catalog()
    assert catalog["510300"] == {"name": "沪深300ETF华泰柏瑞", "type": "指数型-股票"}
    assert catalog["159915"]["name"] == "创业板ETF易方达"
    assert catalog["110022"]["type"] == "股票型"


def test_catalog_pads_short_codes(monkeypatch):
    """东财部分代码不带前导零，必须补成 6 位，否则查不到。"""
    monkeypatch.setattr(
        fund_catalog,
        "_fetch_catalog_frame",
        lambda: _frame([("3095", "中欧医疗健康混合A", "混合型-偏股")]),
    )
    assert "003095" in fund_catalog.fetch_fund_catalog()


def test_catalog_drops_entries_without_a_usable_name(monkeypatch):
    """名称缺失或就等于代码的条目没有信息量，不能进索引。"""
    monkeypatch.setattr(
        fund_catalog,
        "_fetch_catalog_frame",
        lambda: _frame(
            [
                ("510300", "沪深300ETF", "指数型-股票"),
                ("159915", "", "指数型-股票"),
                ("512880", "512880", "指数型-股票"),
                ("110022", "nan", "股票型"),
                ("000001", "华夏成长混合", "混合型-偏股"),
            ]
        ),
    )

    catalog = fund_catalog.fetch_fund_catalog()
    assert set(catalog) == {"510300", "000001"}


def test_catalog_raises_when_frame_is_empty(monkeypatch):
    monkeypatch.setattr(fund_catalog, "_fetch_catalog_frame", lambda: _frame([]))
    with pytest.raises(SourceUnavailable):
        fund_catalog.fetch_fund_catalog()


def test_catalog_raises_when_nothing_survives_parsing(monkeypatch):
    """全部条目都不可用时必须报错，不能返回空索引假装成功。"""
    monkeypatch.setattr(
        fund_catalog,
        "_fetch_catalog_frame",
        lambda: _frame([("159915", "", "指数型-股票"), ("512880", "512880", "指数型-股票")]),
    )
    with pytest.raises(SourceUnavailable):
        fund_catalog.fetch_fund_catalog()


def test_catalog_fetch_is_serialized():
    """名录抓取必须走 akshare 串行锁，否则冷缓存并发会崩进程。"""
    assert getattr(fund_catalog._fetch_catalog_frame, "_serialized", False) is True
