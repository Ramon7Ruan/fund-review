"""组合层聚合的数据类型（行业暴露等）。

与 engine/returns 并列：returns 算收益，portfolio 把多只基金的持仓聚合成组合视图。
两者都只做算术，抓数与缓存留在 data_pipeline。
"""

from __future__ import annotations

from dataclasses import dataclass, field

# 没有行业映射的持仓归到这一组，不猜行业（契约 4.8）
UNMAPPED_INDUSTRY = "未映射"


@dataclass(frozen=True)
class IndustryWeight:
    """组合在某行业上的合计权重，小数。"""

    industry: str
    weight: float


@dataclass(frozen=True)
class FundExposure:
    """单只基金在组合暴露里的贡献与披露信息。

    quarter 是该基金实际使用的披露期，逐只标注，不合并成「同期」。
    coverage 是该基金已披露持仓的权重和，差额是债券、现金与未披露部分。
    """

    fund_code: str
    weight: float
    quarter: str = ""
    coverage: float = 0.0
    available: bool = True
    note: str = ""


@dataclass(frozen=True)
class PortfolioExposure:
    """组合行业暴露（契约 4.8）。

    恒等式：coverage + uncovered = 1 − cash_weight。
    显式现金只出现在 cash_weight，不重复计入 uncovered。

    unmapped_weight 是「未映射」组的权重，**已经算在 coverage 里**，单列出来是为了
    让「行业权重和 ≤ 组合股票权重」这句验收能一眼对上：
    coverage − unmapped_weight 才是真正落到行业上的权重。
    """

    industries: tuple[IndustryWeight, ...] = ()
    coverage: float = 0.0
    uncovered: float = 0.0
    unmapped_weight: float = 0.0
    funds: tuple[FundExposure, ...] = ()
    cash_weight: float = 0.0
    notes: tuple[str, ...] = field(default_factory=tuple)
