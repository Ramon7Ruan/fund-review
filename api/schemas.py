"""接口的请求与响应模型。"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

from pydantic import BaseModel, Field


class ReviewRequest(BaseModel):
    fund_code: str = Field(..., pattern=r"^\d{6}$", description="6 位基金代码")
    month: str = Field(..., pattern=r"^\d{4}-\d{2}$", description="YYYY-MM")


class PortfolioRequest(BaseModel):
    month: str = Field(..., description="YYYY-MM")
    weights: dict[str, float] | None = Field(
        default=None, description="{基金代码: 期初权重}，权重和 ≤ 1，差额为现金"
    )
    amounts: dict[str, float] | None = Field(
        default=None, description="{基金代码: 期初投入金额}，单位元，与 weights 二选一"
    )
    cash: float = Field(default=0.0, description="金额模式下的现金金额，单位元")
    include: list[str] = Field(
        default_factory=lambda: ["returns"],
        description=(
            "按需返回的内容：returns / curve / exposure / anomalies / "
            "attribution / holdings_detail / momentum / style_detail"
            "（白名单见 normalized_include）"
        ),
    )

    @staticmethod
    def _validate_codes(codes: Iterable[str]) -> None:
        items = list(codes)
        for code in items:
            if not re.fullmatch(r"\d{6}", str(code)):
                raise ValueError(f"非法基金代码：{code}")
        if len(items) > 20:
            raise ValueError("组合基金条目数不能超过 20")

    def resolve_weights(self) -> tuple[dict[str, float], float]:
        """校验请求并把输入统一换算成权重，返回 (weights, cash_weight)。"""
        if not re.fullmatch(r"\d{4}-\d{2}", self.month):
            raise ValueError("month 必须是 YYYY-MM")
        if not 1 <= int(self.month[5:]) <= 12:
            raise ValueError("month 必须是合法月份")

        if (self.weights is None) == (self.amounts is None):
            raise ValueError("weights 与 amounts 必须二选一")

        if self.weights is not None:
            if not self.weights:
                raise ValueError("组合不能为空")
            self._validate_codes(self.weights)
            if any(weight < 0 for weight in self.weights.values()):
                raise ValueError("权重不能为负")
            total = sum(self.weights.values())
            if total > 1 + 1e-6:
                raise ValueError(f"组合权重和 {total:.4f} 超过 1")
            if total > 1.0:
                # 容差内的浮点溢出：按比例归一到 100%。否则曲线会把超额当已投入，
                # 末值比组合收益多出 (Σw − 1)，恒等校验必挂。
                return {code: weight / total for code, weight in self.weights.items()}, 0.0
            return dict(self.weights), 1.0 - total

        if self.cash < 0:
            raise ValueError("现金不能为负")
        amounts = self.amounts or {}
        # 先校验全部原始条目，避免 0 金额掩盖非法基金代码或超长组合。
        self._validate_codes(amounts)
        if any(amount < 0 for amount in amounts.values()):
            raise ValueError("投入金额不能为负")
        cleaned = {str(code): amount for code, amount in amounts.items() if amount > 0}
        if not cleaned:
            raise ValueError("金额组合不能为空")
        total = sum(cleaned.values()) + self.cash
        if total <= 0:
            raise ValueError("投入总额必须大于 0")
        return {code: amount / total for code, amount in cleaned.items()}, self.cash / total

    def normalized_include(self) -> list[str]:
        """校验 include；空数组等价于 ['returns']。"""
        allowed = {
            "returns",
            "curve",
            "exposure",
            "anomalies",
            "attribution",
            "holdings_detail",
            "momentum",
            "style_detail",
        }
        include = self.include or ["returns"]
        unknown = [item for item in include if item not in allowed]
        if unknown:
            raise ValueError(f"不支持的 include：{', '.join(unknown)}")
        return list(include)


class PortfolioResponse(BaseModel):
    month: str
    status: str = "ready"
    weights: dict[str, float] = Field(default_factory=dict)
    total_return: float
    contributions: list[dict[str, Any]] = Field(default_factory=list)
    cash_weight: float = 0.0
    unavailable_weight: float = 0.0
    residual_return: float = 0.0
    notes: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    meta: dict[str, Any] = Field(default_factory=dict)
    # 只有 include 里显式请求时才返回；未请求保持 null，前端据此区分「没要」与「算不出来」
    curve: dict[str, Any] | None = None
    exposure: dict[str, Any] | None = None
    # 组合异动清单（v0.7）。结构与单基金插件一致：{items, count, notes}。
    # 依赖 exposure 的持仓数据，include 里要 anomalies 时会一并取持仓。
    anomalies: dict[str, Any] | None = None
    # ---------- v0.8 组合分析能力补足 ----------
    # 收益拆解（穿透到个股）。与 holdings_detail 共用同一份穿透结果，不各算一遍。
    attribution: dict[str, Any] | None = None
    # 持仓明细（穿透权重，按权重排）。是 attribution 的另一个视图。
    holdings_detail: dict[str, Any] | None = None
    # 动量摘要（涨跌天数与极值）。只依赖 curve。
    momentum: dict[str, Any] | None = None
    # ---------- v0.9 投资风格自审 ----------
    # 每只基金一份风格画像（风险档 / 权益敞口 / 持仓集中度）。
    # **始终返回**，不受 include 影响：风控适配卡不能因为用户没勾 exposure 就拿不到。
    fund_profiles: list[dict[str, Any]] = Field(default_factory=list)
    # ---------- v0.10 风格适配解读 ----------
    # 逐只基金的披露持仓摘要与行业行情事实。只有 include 含 style_detail 时返回，
    # 未请求保持 None，不影响旧调用方。
    fund_details: list[dict[str, Any]] | None = None
    industry_context: dict[str, Any] | None = None


class PluginResultPayload(BaseModel):
    status: str
    title: str = ""
    data: dict[str, Any] = Field(default_factory=dict)
    notes: list[str] = Field(default_factory=list)
    error: str | None = None


class ReviewResponse(BaseModel):
    fund: dict[str, Any]
    month: str
    nav_series: list[dict[str, Any]]
    holdings: list[dict[str, Any]]
    results: dict[str, PluginResultPayload]
    plugins: list[dict[str, Any]]
    errors: list[str] = Field(default_factory=list)
    meta: dict[str, Any] = Field(default_factory=dict)
    holdings_previous: list[dict[str, Any]] = Field(default_factory=list)
    holdings_changes: list[dict[str, Any]] = Field(default_factory=list)
    holdings_compare: dict[str, Any] = Field(default_factory=dict)


class ErrorBody(BaseModel):
    code: int
    message: str
