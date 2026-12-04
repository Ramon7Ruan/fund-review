"""东财全市场基金名录：雪球基本信息接口不认场内代码时的名称回退源。

为什么需要：
    ``akshare_source.fetch_fund_basic`` 用的雪球接口 ``fund_individual_basic_info_xq``
    只认场外基金。ETF / LOF 等场内代码一律 ``KeyError: 'data'``，
    导致这类基金拿不到名称。本模块用东财 ``fund_name_em`` 全市场名录补上这一段。

为什么**不**存本地快照：
    行业映射要循环 31 个行业逐个请求，失败成本是几十秒，所以值得存快照。
    名录是**单次请求**（实测约 0.5 秒、3 万条），失败成本极低；
    存快照要往版本库里塞约 2.5 MB，反而不划算。失败时按 ``degraded`` 降级即可，
    与引入本模块之前的行为完全一致，不引入新的失败模式。

口径提醒：
    名录的「基金简称」与雪球的「基金名称」存在差异
    （如 ``易方达消费行业股票A`` vs ``易方达消费行业股票``）。
    因此本模块**只作为回退源**，雪球命中时不得用它覆盖——见
    ``DataService.get_fund`` 与《数据口径与契约》4.1。
"""

from __future__ import annotations

from typing import Any

from data_pipeline.sources.akshare_guard import serialized
from data_pipeline.sources.akshare_source import SourceUnavailable, _akshare

# 东财把空值写成这些字面量，统一当成缺失
_MISSING = {"", "nan", "None", "<NA>", "null"}


def _clean(value: Any) -> str:
    text = str(value).strip()
    return "" if text in _MISSING else text


@serialized
def _fetch_catalog_frame() -> Any:
    """只把「进数据源这一下」放进串行锁，字段解析留在锁外。

    与 ``akshare_guard`` 的约定一致：锁不承担业务逻辑的等待。
    """
    ak = _akshare()
    try:
        return ak.fund_name_em()
    except Exception as exc:  # noqa: BLE001 - 第三方异常类型不稳定
        raise SourceUnavailable(f"基金名录抓取失败：{type(exc).__name__}: {exc}") from exc


def fetch_fund_catalog() -> dict[str, dict[str, str]]:
    """拉取全市场基金名录，返回 ``{6 位代码: {"name": 简称, "type": 类型}}``。

    这是**全量**接口（约 3 万条），绝不能按需逐只调用——调用方必须整份缓存。
    拿不到任何有效条目时抛 ``SourceUnavailable``，由上层降级。
    """
    frame = _fetch_catalog_frame()
    if frame is None or getattr(frame, "empty", True):
        raise SourceUnavailable("基金名录为空")

    catalog: dict[str, dict[str, str]] = {}
    for raw_code, raw_name, raw_type in zip(
        frame["基金代码"], frame["基金简称"], frame["基金类型"], strict=False
    ):
        code = _clean(raw_code).zfill(6)
        name = _clean(raw_name)
        # 代码必须是 6 位数字，名称缺失或就等于代码的条目没有信息量
        if len(code) != 6 or not code.isdigit() or not name or name == code:
            continue
        catalog[code] = {"name": name, "type": _clean(raw_type)}

    if not catalog:
        raise SourceUnavailable("基金名录解析后为空")
    return catalog
