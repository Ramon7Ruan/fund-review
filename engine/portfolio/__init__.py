"""组合层聚合：把多只基金的持仓汇总成组合视图。

收益计算在 engine/returns，本包只处理持仓口径的聚合（行业暴露）。
"""

from engine.portfolio.exposure import compute_portfolio_exposure
from engine.portfolio.types import (
    UNMAPPED_INDUSTRY,
    FundExposure,
    IndustryWeight,
    PortfolioExposure,
)

__all__ = [
    "UNMAPPED_INDUSTRY",
    "FundExposure",
    "IndustryWeight",
    "PortfolioExposure",
    "compute_portfolio_exposure",
]
