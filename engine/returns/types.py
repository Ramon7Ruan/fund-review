"""收益计算的数据类型。"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class NavPoint:
    """一个净值点。date 为 ISO 字符串 YYYY-MM-DD。"""

    date: str
    nav: float


@dataclass(frozen=True)
class ReturnSummary:
    """区间收益摘要。"""

    start_date: str
    end_date: str
    start_nav: float
    end_nav: float
    period_return: float
    max_drawdown: float
    points: int = 0


@dataclass(frozen=True)
class WeightDriftResult:
    """权重漂移结果：从期初权重推到期末权重。"""

    start_weights: dict[str, float] = field(default_factory=dict)
    end_weights: dict[str, float] = field(default_factory=dict)
    residual_weight: float = 0.0


@dataclass(frozen=True)
class PortfolioContribution:
    """单只基金对组合收益的贡献。

    不可用基金的 period_return / contribution 为 None，available 为 False。
    """

    fund_code: str
    weight: float
    period_return: float | None
    contribution: float | None
    available: bool = True


@dataclass(frozen=True)
class CurvePoint:
    """组合曲线上的一天。index 为该日的组合复权指数，首日锚定为 1。"""

    date: str
    index: float


@dataclass(frozen=True)
class PortfolioCurve:
    """组合复权曲线（契约 4.9）。

    对账：points[-1].index − 1 = total_return = PortfolioReturn.total_return，容差 1e-8。
    filled_days 是被前值填充过的日期，只用于时间轴对齐，不参与收益计算。
    """

    month: str = ""
    points: tuple[CurvePoint, ...] = ()
    total_return: float = 0.0
    max_drawdown: float = 0.0
    filled_days: tuple[str, ...] = ()
    start: str = ""
    end: str = ""
    unavailable_weight: float = 0.0
    notes: tuple[str, ...] = ()


@dataclass(frozen=True)
class PortfolioReturn:
    """组合收益结果。

    对账：Σ available contributions.contribution + cash_weight × 0
    + residual_return = total_return
    """

    month: str = ""
    status: str = "ready"
    #: 组合收益所用的共同首末交易日（各可用基金净值的交集）。
    #: 穿透个股时**必须**用同一区间，否则个股收益与组合收益不可比，
    #: 差额会被当成残差吞掉（审查报告 P1-2）。空表示没有可用区间。
    start: str = ""
    end: str = ""
    weights: dict[str, float] = field(default_factory=dict)
    total_return: float = 0.0
    contributions: tuple[PortfolioContribution, ...] = ()
    cash_weight: float = 0.0
    unavailable_weight: float = 0.0
    residual_return: float = 0.0
    notes: tuple[str, ...] = ()
    segments: tuple[dict, ...] = ()  # 分段明细（v0.2 用）
