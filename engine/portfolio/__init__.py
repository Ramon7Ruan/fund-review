"""组合层聚合：把多只基金的持仓汇总成组合视图。

收益计算在 engine/returns，本包处理持仓口径的聚合（行业暴露、个股穿透）。
"""

from engine.portfolio.attribution import build_attribution, build_holdings_detail
from engine.portfolio.exposure import compute_portfolio_exposure
from engine.portfolio.fund_detail import build_fund_details
from engine.portfolio.penetration import (
    FundSource,
    PenetratedPortfolio,
    PenetratedPosition,
    penetrate_portfolio,
)
from engine.portfolio.types import (
    UNMAPPED_INDUSTRY,
    FundExposure,
    IndustryWeight,
    PortfolioExposure,
)

__all__ = [
    "UNMAPPED_INDUSTRY",
    "FundExposure",
    "FundSource",
    "IndustryWeight",
    "PenetratedPortfolio",
    "PenetratedPosition",
    "PortfolioExposure",
    "build_attribution",
    "build_fund_details",
    "build_holdings_detail",
    "compute_portfolio_exposure",
    "penetrate_portfolio",
]
