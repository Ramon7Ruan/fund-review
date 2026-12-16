"""逐只基金的披露持仓摘要（v0.10 M1）。

纯函数：把 ``holdings_map`` 里已经抓好、已经补过行业的持仓行，整理成前端
「逐只基金解读」需要的 ``FundDetail``。不抓数、不读缓存、不依赖 ``DataService``。

口径：

- 持仓统一为**前十大**（``get_holdings`` 已按前十大截断），``disclosure_scope`` 固定
  ``"top10"``；
- ``weight_in_fund`` 是占基金净值的比例（小数）；``weight_in_portfolio`` 只是按当前
  组合权重做的静态折算，不参与任何匹配判定；
- 行业为空 / 缺失统一归到 ``UNMAPPED_INDUSTRY``，**不丢弃、不猜行业**；
- 三种状态互不混淆：
  ``available``（有披露）、``no_disclosure``（抓取成功但无股票持仓，如债券/货币）、
  ``unavailable``（抓取失败，``holdings`` 为 ``None``）。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from engine.portfolio.types import UNMAPPED_INDUSTRY

#: 权重保留位数：与 holding_concentration 的浮点处理一致。
WEIGHT_DIGITS = 6

#: 每只基金最多返回的前十大个股条数（统一披露口径）。
MAX_TOP_HOLDINGS = 10


def _round_weight(value: float) -> float:
    return round(float(value), WEIGHT_DIGITS)


def _holding_industry(row: Mapping[str, Any]) -> str:
    return str(row.get("industry") or "").strip() or UNMAPPED_INDUSTRY


def _summarize_holdings(
    rows: Sequence[Mapping[str, Any]],
    fund_weight: float,
) -> dict[str, Any]:
    ordered = sorted(
        (
            {
                "code": str(row.get("code") or ""),
                "name": str(row.get("name") or row.get("code") or ""),
                "industry": _holding_industry(row),
                "weight_in_fund": _round_weight(row.get("weight") or 0.0),
            }
            for row in rows
        ),
        key=lambda item: (-item["weight_in_fund"], item["code"]),
    )[:MAX_TOP_HOLDINGS]

    top_holdings = [
        {
            **item,
            "weight_in_portfolio": _round_weight(fund_weight * item["weight_in_fund"]),
        }
        for item in ordered
    ]

    by_industry: dict[str, float] = {}
    for item in ordered:
        by_industry[item["industry"]] = (
            by_industry.get(item["industry"], 0.0) + item["weight_in_fund"]
        )
    industries = [
        {"industry": industry, "weight_in_fund": _round_weight(weight)}
        for industry, weight in sorted(by_industry.items(), key=lambda pair: (-pair[1], pair[0]))
    ]

    total_weight = _round_weight(sum(item["weight_in_fund"] for item in ordered))
    mapped_weight = _round_weight(
        sum(item["weight_in_fund"] for item in ordered if item["industry"] != UNMAPPED_INDUSTRY)
    )
    unmapped_weight = _round_weight(total_weight - mapped_weight)

    return {
        "top_holdings": top_holdings,
        "industries": industries,
        "total_weight": total_weight,
        "mapped_weight": mapped_weight,
        "unmapped_weight": unmapped_weight,
    }


def build_fund_details(
    codes: Sequence[str],
    weights: Mapping[str, float],
    holdings_map: Mapping[str, Sequence[Mapping[str, Any]]],
    holdings_meta: Mapping[str, Mapping[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """为每只基金生成一条 ``FundDetail``。

    ``holdings_meta`` 通常来自路由的 ``meta["holdings"]``（按基金代码存
    ``source / quarter / count / as_of``）。没有这条 meta 说明本次持仓抓取失败
    （或未请求），记为 ``unavailable``，不拿空数组冒充「无股票持仓」。
    """
    meta_by_code = holdings_meta or {}
    details: list[dict[str, Any]] = []

    for code in codes:
        fund_weight = float(weights.get(code, 0.0))
        meta = meta_by_code.get(code)
        rows = holdings_map.get(code) or []

        if rows and meta is None:
            # 容错：调用方直接传了持仓行但漏了 meta，仍按有披露处理，元数据留空。
            meta = {}

        if not rows:
            if meta is None:
                details.append(
                    {
                        "fund_code": code,
                        "holdings_status": "unavailable",
                        "holdings_note": "该基金的披露持仓抓取失败或未返回",
                        "holdings": None,
                    }
                )
            else:
                details.append(
                    {
                        "fund_code": code,
                        "holdings_status": "no_disclosure",
                        "holdings_note": None,
                        "holdings": None,
                    }
                )
            continue

        summary = _summarize_holdings(rows, fund_weight)
        details.append(
            {
                "fund_code": code,
                "holdings_status": "available",
                "holdings_note": None,
                "holdings": {
                    "quarter": meta.get("quarter") or None,
                    "disclosure_scope": "top10",
                    "source": meta.get("source") or None,
                    "as_of": meta.get("as_of"),
                    **summary,
                },
            }
        )

    return details
