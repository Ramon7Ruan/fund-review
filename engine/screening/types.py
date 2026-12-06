"""异动检测的数据类型。

时限分级按**来源类型**而非语义重要度（v0.6 方案 A）：
公告看 1 年、行业看 1 季度、价格看当月。这样既有分级，又不触碰归因口径
「不排序重要程度、不由模型生成事件」的禁止条款。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

# volume / relative 保留枚举但本轮不实现，见 docs/开发计划_v0.6_异动检测.md §1.2
AnomalyKind = Literal["price", "volume", "relative", "industry", "notice"]

# 检测窗口。起算基准是回顾月份最后一天向前推。
AnomalyWindow = Literal["1m", "1q", "1y"]


@dataclass(frozen=True)
class AnomalyRule:
    """异动阈值。所有阈值集中在配置里，不散落在代码中。"""

    price_move_pct: float = 0.05
    volume_ratio: float = 2.0
    relative_pct: float = 0.04
    #: 行业季度涨跌绝对值阈值。**触发条件只看这个**——持仓涉及的行业通常只有
    #: 4–6 个，在这么少的样本里「排名前/后 3」几乎等于全报，没有筛选意义。
    #: 排名仍会写进 `note` 供用户参考。
    industry_move_pct: float = 0.15
    industry_top_n: int = 3
    #: 每只标的最多保留的公告条数
    notice_max_per_code: int = 3
    #: 公告总量上限。13 只持仓 × 3 条 = 39 条会撑爆卡片，按日期倒序取最近的若干条。
    notice_max_total: int = 12
    #: 每只标的最多保留的价格异动条数。组合有 20+ 只持仓个股，
    #: 不限量时实测会到 75 条——首页是 30 秒速览，撑不住。
    price_max_per_code: int = 2
    #: 价格异动总量上限，按涨跌幅度绝对值降序取。
    price_max_total: int = 12


@dataclass(frozen=True)
class Anomaly:
    """一条异动记录。只描述事实，不解释原因。

    新增字段都带默认值：既有的构造调用（`Anomaly(code=..., kind="price", value=...)`）
    不受影响，`window` 缺省为 `1m`。
    """

    code: str
    name: str
    date: str
    kind: AnomalyKind
    value: float
    note: str = ""
    #: 检测窗口，标明这条异动是看多长区间得出的
    window: AnomalyWindow = "1m"
    #: 来源名。公告类必填（可溯源要求）
    source: str = ""
    #: 原文链接。公告类必填，必须是 http(s)
    url: str = ""
