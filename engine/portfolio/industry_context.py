"""行业行情对照事实（v0.10 M2）。

纯函数：把申万一级行业指数日线整理成前端「行业本身在波动吗」需要的
``IndustryContext``。不抓数、不读缓存、不依赖 ``DataService``。

口径（与基金风险档同源）：

- 窗口 = ``[回顾月末 − 365 天, 回顾月末]``，复用
  ``engine.portfolio.fund_profile.window_bounds``，不得使用之后的数据；
- 年化波动 / 最大回撤直接复用 ``fund_profile.annualized_volatility`` /
  ``max_drawdown``（把 close 包装成 ``total_return_index`` 后传入），不另写公式；
- 窗口内不足 200 个交易日时整项指标为 ``None``，不拿短窗口硬算；
- 单个行业缺失只进 ``missing``，不阻塞其他行业。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date, timedelta
from typing import Any

from engine.portfolio.fund_profile import (
    MIN_TRADING_DAYS,
    annualized_volatility,
    max_drawdown,
)
from engine.portfolio.types import UNMAPPED_INDUSTRY

#: 每只基金参与行业对照的行业数（按基金内权重取前 N 个）。
FUND_TOP_INDUSTRIES = 3

#: 单次请求最多抓取的行业数；超出部分写入 missing。
MAX_INDUSTRIES = 12

#: 近 3 个月涨跌的回看天数（自然日）。
RECENT_DAYS = 90

_NOTES = ["行业收益为价格指数口径，不含分红；行业指数不是基金业绩基准。"]


def rank_industries(
    fund_details: Sequence[Mapping[str, Any]],
    weights: Mapping[str, float],
) -> list[str]:
    """按「组合权重 × 基金内行业权重」给已映射行业排序（去重）。

    后端不知道用户档案，因此按全部基金的持仓事实排序；前端只展示偏离基金
    需要的行业。未映射行业不请求指数。
    """
    scores: dict[str, float] = {}
    for detail in fund_details:
        if detail.get("holdings_status") != "available":
            continue
        holdings = detail.get("holdings")
        if not isinstance(holdings, Mapping):
            continue
        fund_code = str(detail.get("fund_code") or "")
        fund_weight = float(weights.get(fund_code, 0.0))
        industries = holdings.get("industries")
        if not isinstance(industries, Sequence):
            continue
        mapped = [
            item
            for item in industries
            if isinstance(item, Mapping)
            and str(item.get("industry") or "") not in {"", UNMAPPED_INDUSTRY}
        ]
        mapped.sort(
            key=lambda item: (-float(item.get("weight_in_fund") or 0.0), str(item.get("industry")))
        )
        for item in mapped[:FUND_TOP_INDUSTRIES]:
            industry = str(item.get("industry"))
            score = fund_weight * float(item.get("weight_in_fund") or 0.0)
            scores[industry] = scores.get(industry, 0.0) + score
    return [
        industry for industry, _ in sorted(scores.items(), key=lambda pair: (-pair[1], pair[0]))
    ]


def select_industries(
    fund_details: Sequence[Mapping[str, Any]],
    weights: Mapping[str, float],
    limit: int = MAX_INDUSTRIES,
) -> tuple[list[str], list[str]]:
    """返回 ``(本次抓取的行业, 超出上限的行业)``。"""
    ranked = rank_industries(fund_details, weights)
    return ranked[:limit], ranked[limit:]


def _window_points(bars: Sequence[Mapping[str, Any]], start: str, end: str) -> list[dict[str, Any]]:
    points: list[dict[str, Any]] = []
    for bar in bars:
        if not isinstance(bar, Mapping):
            continue
        date_text = str(bar.get("date") or "")
        close = bar.get("close")
        if not start <= date_text <= end:
            continue
        if not isinstance(close, (int, float)):
            continue
        points.append({"date": date_text, "close": float(close)})
    points.sort(key=lambda point: point["date"])
    return points


def _return_between(points: Sequence[Mapping[str, Any]], start: str, end: str) -> float | None:
    subset = [point for point in points if start <= point["date"] <= end]
    if len(subset) < 2:
        return None
    first = float(subset[0]["close"])
    last = float(subset[-1]["close"])
    if first <= 0:
        return None
    return last / first - 1.0


def _recent_start(end: str) -> str:
    return (date.fromisoformat(end) - timedelta(days=RECENT_DAYS)).isoformat()


def _industry_item(
    industry: str,
    bars: Sequence[Mapping[str, Any]],
    start: str,
    end: str,
    source: str | None,
    as_of: str | None,
) -> tuple[dict[str, Any], str | None]:
    points = _window_points(bars, start, end)
    days = len(points)
    item: dict[str, Any] = {
        "industry": industry,
        "volatility": None,
        "max_drawdown": None,
        "return_1y": None,
        "return_3m": None,
        "days": days,
        "source": source,
        "as_of": as_of,
    }
    if days < MIN_TRADING_DAYS:
        reason = (
            f"交易日不足 {MIN_TRADING_DAYS} 日（{days} 日），不计算"
            if bars
            else "行业日线数据不可用或未返回"
        )
        return item, reason

    adjusted = [{"date": point["date"], "total_return_index": point["close"]} for point in points]
    item["volatility"] = annualized_volatility(adjusted)
    item["max_drawdown"] = max_drawdown(adjusted)
    item["return_1y"] = _return_between(points, start, end)
    item["return_3m"] = _return_between(points, _recent_start(end), end)
    return item, None


def build_industry_context(
    industry_bars: Mapping[str, Sequence[Mapping[str, Any]]],
    industries: Sequence[str],
    start: str,
    end: str,
    *,
    sources: Mapping[str, str] | None = None,
    as_of: str | None = None,
    missing_reasons: Mapping[str, str] | None = None,
    omitted: Sequence[str] = (),
) -> dict[str, Any]:
    """组装 ``IndustryContext``。

    ``industries`` 是本次请求的行业（已按选择规则排好序）；``missing_reasons``
    可携带抓取失败原因（如服务层返回的缺失说明）；``omitted`` 是因上限未抓取的行业。
    """
    source_by_industry = sources or {}
    reasons = missing_reasons or {}
    items: list[dict[str, Any]] = []
    missing: list[dict[str, str]] = []

    for industry in industries:
        if industry in {UNMAPPED_INDUSTRY, ""}:
            missing.append(
                {"industry": industry or UNMAPPED_INDUSTRY, "reason": "未映射行业没有对应申万指数"}
            )
            continue
        bars = industry_bars.get(industry) or []
        if not bars:
            missing.append(
                {
                    "industry": industry,
                    "reason": reasons.get(industry) or "行业日线数据不可用或未返回",
                }
            )
            continue
        source = source_by_industry.get(industry)
        item, short_reason = _industry_item(industry, bars, start, end, source, as_of)
        items.append(item)
        if short_reason:
            missing.append({"industry": industry, "reason": short_reason})

    for industry in omitted:
        missing.append(
            {
                "industry": industry,
                "reason": f"超出单次抓取上限（{MAX_INDUSTRIES} 个行业），本次未加载",
            }
        )

    notes = list(_NOTES)
    if not industries and not omitted:
        notes.append("没有可对照的已映射行业（持仓未披露或行业未映射）。")

    return {
        "window": {"start": start, "end": end},
        "min_days": MIN_TRADING_DAYS,
        "industries": items,
        "missing": missing,
        "notes": notes,
    }
