"""净值质量闸门的接线测试（v0.9.3）。

`check_nav_plausibility` 是纯函数（见 test_validation.py）。本文件测它**接在哪、
接得对不对**：

1. 源包装器：坏序列要判该源失败，由 SourceChain 换下一个源；
2. 缓存放行：缓存里躺着上一版的坏序列时，要物理丢弃并重取；
3. 全源都坏：必须抛 SourceUnavailable，让上层降级成「基金不可用」，
   而不是拿一条不可能的数继续算收益。

背景：511990（货币 ETF）从蛋卷拿回的 `nav` 其实是万份收益，
序列在 26.68 与 54.16 之间来回跳，最大单日 +1022%。
每个点都合规，整条却不是净值，把组合收益算成了 −2.09%。
"""

from __future__ import annotations

import pytest

from data_pipeline.cache.store import MemoryCache
from data_pipeline.fallback import SourceChain
from data_pipeline.fund_store import FundDataStore
from data_pipeline.service import DataService, _validated_nav_fetch
from data_pipeline.sources.akshare_source import SourceUnavailable

# 511990 的真实形状：两天一档来回跳
FLAPPING = [
    {"date": "2026-11-02", "nav": 28.27},
    {"date": "2026-11-03", "nav": 27.54},
    {"date": "2026-11-06", "nav": 54.16},
    {"date": "2026-11-09", "nav": 27.34},
    {"date": "2026-11-14", "nav": 54.40},
    {"date": "2026-11-16", "nav": 28.25},
]

# 正常场外基金：日波动在 ±3% 内
HEALTHY = [
    {"date": "2026-11-02", "nav": 2.926},
    {"date": "2026-11-03", "nav": 2.982},
    {"date": "2026-11-04", "nav": 2.952},
    {"date": "2026-11-05", "nav": 3.010},
]


def _service(tmp_path, nav_chain):
    return DataService(
        cache=MemoryCache(),
        fund_store=FundDataStore(tmp_path / "fund.db"),
        nav_chain=nav_chain,
    )


def test_chain_skips_source_with_implausible_series(tmp_path) -> None:
    """第一源返回坏序列 → 判失败 → 自动换到第二源。"""
    service = _service(
        tmp_path,
        SourceChain(
            "净值",
            [
                ("bad", _validated_nav_fetch(lambda code: FLAPPING)),
                ("good", _validated_nav_fetch(lambda code: HEALTHY)),
            ],
        ),
    )

    rows, meta = service.get_nav("511990")

    assert meta["source"] == "good"
    assert [p["nav"] for p in rows] == [p["nav"] for p in HEALTHY]
    service.close()


def test_all_sources_implausible_raises(tmp_path) -> None:
    """两个源都坏时必须抛错，让上层降级，而不是拿脏数据算收益。"""
    service = _service(
        tmp_path,
        SourceChain(
            "净值",
            [
                ("bad1", _validated_nav_fetch(lambda code: FLAPPING)),
                ("bad2", _validated_nav_fetch(lambda code: FLAPPING)),
            ],
        ),
    )

    with pytest.raises(SourceUnavailable):
        service.get_nav("511990")
    service.close()


def test_dirty_cached_series_is_dropped_and_refetched(tmp_path) -> None:
    """缓存里躺着坏序列（TTL 内不会自然过期）时必须丢弃重取。"""
    cache = MemoryCache()
    cache.set("nav:all:511990", FLAPPING, ttl_seconds=3600)
    service = DataService(
        cache=cache,
        fund_store=FundDataStore(tmp_path / "fund.db"),
        nav_chain=SourceChain("净值", [("good", _validated_nav_fetch(lambda code: HEALTHY))]),
    )

    rows, meta = service.get_nav("511990")

    assert meta["source"] == "good", "不应继续使用缓存里的坏序列"
    assert meta["cached"] is False
    assert [p["nav"] for p in rows] == [p["nav"] for p in HEALTHY]
    # 重取后缓存里也应是好数据
    assert cache.get("nav:all:511990") == HEALTHY
    service.close()


def test_healthy_cached_series_is_used(tmp_path) -> None:
    """好数据仍然命中缓存，闸门不会把正常路径也堵死。"""
    cache = MemoryCache()
    cache.set("nav:all:110022", HEALTHY, ttl_seconds=3600)
    service = DataService(
        cache=cache,
        fund_store=FundDataStore(tmp_path / "fund.db"),
        nav_chain=SourceChain("净值", [("good", _validated_nav_fetch(lambda code: HEALTHY))]),
    )

    rows, meta = service.get_nav("110022")

    assert meta["cached"] is True
    assert len(rows) == len(HEALTHY)
    service.close()


def test_incorrect_local_import_is_refused(tmp_path) -> None:
    """本地导入的 CSV 写错列同样要拦：它也会污染收益。"""
    service = _service(
        tmp_path,
        SourceChain(
            "净值",
            [
                (
                    "down",
                    _validated_nav_fetch(
                        lambda code: (_ for _ in ()).throw(SourceUnavailable("源不可用"))
                    ),
                )
            ],
        ),
    )
    service.import_nav_csv(
        "fund_code,date,unit_nav,dividend_per_share\n"
        "511990,2026-11-02,28.27,0\n"
        "511990,2026-11-03,27.54,0\n"
        "511990,2026-11-06,54.16,0\n"
        "511990,2026-11-09,27.34,0\n"
    )

    with pytest.raises(SourceUnavailable) as excinfo:
        service.get_nav("511990")
    assert "本地导入" in str(excinfo.value)
    service.close()
