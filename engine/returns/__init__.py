"""收益计算包：区间收益、组合收益、组合曲线、权重漂移。

本包只做算术，不发起网络请求。数据由调用方准备好后传入。
"""

from engine.returns.core import (
    MAX_GAP_TRADING_DAYS,
    compute_interval_return,
    compute_portfolio_return,
    compute_segmented_portfolio_return,
    compute_weight_drift,
)
from engine.returns.curve import compute_portfolio_curve
from engine.returns.types import (
    CurvePoint,
    NavPoint,
    PortfolioContribution,
    PortfolioCurve,
    PortfolioReturn,
    ReturnSummary,
)

__all__ = [
    "MAX_GAP_TRADING_DAYS",
    "NavPoint",
    "ReturnSummary",
    "CurvePoint",
    "PortfolioContribution",
    "PortfolioReturn",
    "PortfolioCurve",
    "compute_interval_return",
    "compute_weight_drift",
    "compute_portfolio_return",
    "compute_segmented_portfolio_return",
    "compute_portfolio_curve",
]
