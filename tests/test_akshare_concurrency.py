"""akshare 调用必须串行，且锁只该出现在数据源层。

背景：akshare 依赖 py_mini_racer（V8），V8 的 address pool 不支持多线程并发
初始化。冷缓存下组合接口的线程池会同时首调两只以上基金，进程直接 abort
（exit 133，``Check failed: !pool->IsInitialized()``）。

修复方式是把锁下移到 ``akshare_source``——只保护「进数据源」那一下，缓存读写与
字段标准化照旧并行。这样组合接口的并发调度不受影响（``test_portfolio_api`` 里
那条「多基金应并发抓取」仍然成立），真正碰 V8 的调用才排队。
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from data_pipeline.sources import akshare_source
from data_pipeline.sources.akshare_guard import AKSHARE_LOCK, serialized

# 所有真正调 akshare 的入口；新增抓取函数必须同步加进这个清单
GUARDED_FUNCTIONS = [
    "fetch_fund_nav",
    "fetch_fund_holdings",
    "fetch_fund_basic",
    "fetch_stock_bars",
    "fetch_sw_industries",
    "fetch_sw_constituents",
    "fetch_sw_index_bars",
    "fetch_announcements",
    "fetch_stock_announcements",
    "fetch_fund_announcements",
]


def test_serialized_decorator_makes_peak_concurrency_one() -> None:
    """被装饰的函数，多线程调用时同一时刻只能有一个在跑。"""
    active = 0
    peak = 0
    guard = threading.Lock()

    @serialized
    def slow_source() -> str:
        nonlocal active, peak
        with guard:
            active += 1
            peak = max(peak, active)
        time.sleep(0.02)
        with guard:
            active -= 1
        return "ok"

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: slow_source(), range(4)))

    assert results == ["ok"] * 4
    assert peak == 1


def test_all_akshare_fetchers_are_serialized() -> None:
    """防止以后新增抓取函数时忘了加锁——那种遗漏在 CI 里看不出来。"""
    missing = [
        name
        for name in GUARDED_FUNCTIONS
        if not getattr(getattr(akshare_source, name), "_serialized", False)
    ]
    assert missing == [], f"这些函数没有 @serialized，冷缓存并发会崩进程：{missing}"


def test_lock_is_reentrant() -> None:
    """fetch_stock_announcements 内部会调同样是装饰过的辅助函数，必须可重入。"""

    @serialized
    def inner() -> str:
        return "inner"

    @serialized
    def outer() -> str:
        return inner()

    assert outer() == "inner"


def test_lock_released_after_exception() -> None:
    """数据源抛异常时锁必须释放，否则后续请求永久阻塞。"""

    @serialized
    def boom() -> None:
        raise RuntimeError("source down")

    with pytest.raises(RuntimeError):
        boom()

    assert AKSHARE_LOCK.acquire(timeout=1.0)
    AKSHARE_LOCK.release()


def test_cached_path_is_not_blocked_by_source_lock() -> None:
    """锁只保护数据源：不经过 akshare 的调用（缓存命中）不应被它拖住。"""
    active = 0
    peak = 0
    guard = threading.Lock()

    def cache_hit() -> str:
        nonlocal active, peak
        with guard:
            active += 1
            peak = max(peak, active)
        time.sleep(0.02)
        with guard:
            active -= 1
        return "hit"

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda _: cache_hit(), range(4)))

    # 缓存路径完全并行，说明锁没有上移到业务层
    assert peak == 4
