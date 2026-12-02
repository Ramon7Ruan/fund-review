"""akshare 的进程级串行化工具。

为什么要这个：
    akshare 的部分接口经 ``py_mini_racer`` 执行加密 JS，V8 的 address pool 不支持
    多线程并发初始化。两个线程同时首次调用会在 C++ 层直接 abort，进程以 exit 133
    退出（``Check failed: !pool->IsInitialized()``）。冷缓存 + 组合内有两只以上基金
    时，组合接口的线程池必然触发并发首调，整个服务进程随之退出。

怎么用：
    只给 ``akshare_source`` 里真正调 akshare 的函数加 ``@serialized``。缓存、计算、
    字段标准化都不在锁内——锁的粒度就是「进数据源那一下」，不承担业务逻辑的等待。

为什么是 RLock：
    ``fetch_stock_announcements`` 内部会调用同样是装饰过的辅助函数，可重入锁避免
    自锁死。
"""

from __future__ import annotations

import functools
import threading
from collections.abc import Callable
from typing import Any, TypeVar

# 可重入：允许同一线程内嵌套进入（如 fetch_stock_announcements → 辅助函数）
AKSHARE_LOCK = threading.RLock()

F = TypeVar("F", bound=Callable[..., Any])


def serialized(func: F) -> F:
    """让被装饰的 akshare 调用串行执行，并打上 ``_serialized`` 标记供测试自检。"""

    @functools.wraps(func)
    def wrapper(*args: Any, **kwargs: Any) -> Any:
        with AKSHARE_LOCK:
            return func(*args, **kwargs)

    wrapper._serialized = True  # type: ignore[attr-defined]
    return wrapper  # type: ignore[return-value]
