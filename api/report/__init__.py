"""报告导出包。

``render`` 渲染单基金月度回顾，``render_portfolio`` 渲染组合月度回顾，
两者共用同一套版式与样式表。
"""

from api.report.portfolio import render_portfolio
from api.report.renderer import render

__all__ = ["render", "render_portfolio"]
