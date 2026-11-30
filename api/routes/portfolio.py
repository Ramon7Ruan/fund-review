"""组合收益接口。

与单基金 /api/review 并列：接受多只基金与期初权重/金额，返回组合区间收益；
``include`` 里显式要 ``curve`` / ``exposure`` 时再补齐组合曲线与行业暴露。

三条实现要求（契约 6.2）：不重复实现抓取、不跑插件、单只失败不返回 500。
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse

from api.deps import get_service
from api.report import render_portfolio
from api.schemas import PortfolioRequest, PortfolioResponse
from data_pipeline.service import DataService
from data_pipeline.sources.akshare_source import SourceUnavailable
from engine.portfolio import compute_portfolio_exposure
from engine.returns import compute_portfolio_curve, compute_portfolio_return

router = APIRouter(prefix="/api", tags=["portfolio"])

# 抓取并发度：4 是数据源限流下的稳妥值，再多容易被风控
FETCH_WORKERS = 4


def _fetch_nav_one(
    code: str, month: str, service: DataService
) -> tuple[str, list[dict], dict[str, Any], str | None]:
    """抓取单只基金的复权序列；失败时返回错误文本，不抛给调用方。"""
    try:
        rows, nav_meta = service.get_nav_adjusted(code, month)
        return code, rows, nav_meta, None
    except SourceUnavailable as exc:
        return code, [], {}, f"{code} 净值不可用：{exc}"
    except Exception as exc:  # noqa: BLE001 - 单只失败不能拖垮整个组合
        return code, [], {}, f"{code} 净值抓取失败：{type(exc).__name__}: {exc}"


def _fetch_holdings_one(
    code: str, year: str, month: str, service: DataService
) -> tuple[str, list[dict], dict[str, Any], str | None]:
    """抓取单只基金最近一期披露持仓；失败只记录，不拖垮组合。"""
    try:
        rows, meta = service.get_holdings(code, year, month)
        return code, rows, meta, None
    except SourceUnavailable as exc:
        return code, [], {}, f"{code} 持仓不可用：{exc}"
    except Exception as exc:  # noqa: BLE001 - 同上
        return code, [], {}, f"{code} 持仓抓取失败：{type(exc).__name__}: {exc}"


def _curve_payload(curve: Any) -> dict[str, Any]:
    return {
        "points": [{"date": point.date, "index": point.index} for point in curve.points],
        # 曲线自己算出来的末值减一，页面与报告直接引用，不必再从 points[-1] 反推
        "total_return": curve.total_return,
        "max_drawdown": curve.max_drawdown,
        "filled_days": list(curve.filled_days),
        "start": curve.start,
        "end": curve.end,
        "unavailable_weight": curve.unavailable_weight,
        "notes": list(curve.notes),
    }


def _exposure_payload(exposure: Any) -> dict[str, Any]:
    return {
        "industries": [
            {"industry": item.industry, "weight": item.weight} for item in exposure.industries
        ],
        "coverage": exposure.coverage,
        "uncovered": exposure.uncovered,
        # 「未映射」已含在 coverage 内，单独给出便于页面与报告说明差额构成
        "unmapped_weight": exposure.unmapped_weight,
        "cash_weight": exposure.cash_weight,
        "funds": [
            {
                "fund_code": item.fund_code,
                "weight": item.weight,
                "quarter": item.quarter,
                "coverage": item.coverage,
                "available": item.available,
                "note": item.note,
            }
            for item in exposure.funds
        ],
        "notes": list(exposure.notes),
    }


def _build_exposure(
    weights: dict[str, float],
    codes: list[str],
    month: str,
    cash_weight: float,
    unavailable: set[str],
    service: DataService,
    errors: list[str],
    meta: dict[str, Any],
) -> dict[str, Any] | None:
    """抓持仓 + 行业映射，汇总成组合行业暴露。整体失败时返回 None 并写 errors。"""
    year = month[:4]
    holdings_map: dict[str, list[dict]] = {}
    quarters: dict[str, str] = {}
    meta["holdings"] = {}

    with ThreadPoolExecutor(max_workers=min(FETCH_WORKERS, len(codes)) or 1) as executor:
        futures = {
            executor.submit(_fetch_holdings_one, code, year, month, service): code for code in codes
        }
        for future in as_completed(futures):
            code, rows, holdings_meta, error = future.result()
            if error is not None:
                errors.append(error)
                continue
            holdings_map[code] = rows
            quarters[code] = str(holdings_meta.get("quarter") or "")
            meta["holdings"][code] = {
                "source": holdings_meta.get("source"),
                "quarter": holdings_meta.get("quarter"),
                "count": holdings_meta.get("count"),
                "as_of": holdings_meta.get("as_of"),
            }

    stock_codes = sorted({str(row["code"]) for rows in holdings_map.values() for row in rows})
    industry_map: dict[str, str] = {}
    if stock_codes:
        try:
            industry_map, industry_meta = service.get_industry_map(stock_codes)
            meta["industry_map"] = {
                "source": industry_meta.get("source"),
                "as_of": industry_meta.get("as_of"),
                "mapped": len(industry_map),
                "requested": len(stock_codes),
            }
            errors.extend(industry_meta.get("attempts", []) or [])
        except SourceUnavailable as exc:
            # 行业映射拿不到不是错误路径的终点：「未映射」组照样能出结果
            errors.append(f"行业映射不可用，暴露归入未映射组：{exc}")

    for rows in holdings_map.values():
        for row in rows:
            row["industry"] = industry_map.get(str(row["code"]), row.get("industry", "")) or ""

    exposure = compute_portfolio_exposure(
        weights,
        holdings_map,
        quarters=quarters,
        unavailable=unavailable,
        cash_weight=cash_weight,
    )
    meta["exposure"] = {
        "funds": len(holdings_map),
        "industries": len(exposure.industries),
        "coverage": exposure.coverage,
        "uncovered": exposure.uncovered,
    }
    return _exposure_payload(exposure)


@router.post("/portfolio/review", response_model=PortfolioResponse)
def portfolio_review(
    payload: PortfolioRequest, service: DataService = Depends(get_service)
) -> PortfolioResponse:
    try:
        weights, _cash_weight = payload.resolve_weights()
        include = payload.normalized_include()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    codes = sorted(weights)
    index_map: dict[str, list[dict]] = {}
    errors: list[str] = []
    notes: list[str] = []
    meta: dict[str, Any] = {"include": include}

    fetch_meta: dict[str, Any] = {
        "requested": len(codes),
        "completed": 0,
        "failed": 0,
    }

    with ThreadPoolExecutor(max_workers=min(FETCH_WORKERS, len(codes)) or 1) as executor:
        futures = {
            executor.submit(_fetch_nav_one, code, payload.month, service): code for code in codes
        }
        for future in as_completed(futures):
            code, rows, nav_meta, error = future.result()
            fetch_meta["completed"] += 1
            if error is not None:
                fetch_meta["failed"] += 1
                errors.append(error)
                index_map[code] = []
                continue

            index_map[code] = rows
            meta[code] = {
                "source": nav_meta.get("source"),
                "dividend_source": nav_meta.get("dividend_source"),
                "fallback": nav_meta.get("fallback", False),
                "cached": nav_meta.get("cached", False),
                "stale": nav_meta.get("stale", False),
                "as_of": nav_meta.get("as_of"),
                "warnings": nav_meta.get("warnings", []),
                "attempts": nav_meta.get("attempts", []),
            }
            notes.extend(f"{code}: {warning}" for warning in nav_meta.get("warnings", []) or [])

    meta["fetch"] = fetch_meta

    try:
        result = compute_portfolio_return(weights, index_map, payload.month)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    notes.extend(result.notes)

    curve: dict[str, Any] | None = None
    if "curve" in include:
        try:
            curve_result = compute_portfolio_curve(
                weights, index_map, payload.month, total_return=result.total_return
            )
        except ValueError as exc:
            # 曲线与收益对不上是算法问题，明确报错，不给一条画错的线
            errors.append(f"组合曲线不可用：{exc}")
        else:
            curve = _curve_payload(curve_result)
            notes.extend(curve_result.notes)

    exposure: dict[str, Any] | None = None
    if "exposure" in include:
        unavailable = {item.fund_code for item in result.contributions if not item.available}
        exposure = _build_exposure(
            weights,
            codes,
            payload.month,
            result.cash_weight,
            unavailable,
            service,
            errors,
            meta,
        )

    notes.append(
        f"抓取完成 {fetch_meta['completed']}/{fetch_meta['requested']}，失败 {fetch_meta['failed']}"
    )

    return PortfolioResponse(
        month=result.month,
        status=result.status,
        weights=result.weights,
        total_return=result.total_return,
        contributions=[
            {
                "fund_code": c.fund_code,
                "weight": c.weight,
                "period_return": c.period_return,
                "contribution": c.contribution,
                "available": c.available,
            }
            for c in result.contributions
        ],
        cash_weight=result.cash_weight,
        unavailable_weight=result.unavailable_weight,
        residual_return=result.residual_return,
        notes=notes,
        errors=errors,
        meta=meta,
        curve=curve,
        exposure=exposure,
    )


@router.post("/portfolio/report", response_class=HTMLResponse)
def export_portfolio_report(payload: PortfolioResponse) -> HTMLResponse:
    """把组合页面已经渲染过的快照渲染成自包含 HTML（可打印为 PDF）。

    与单基金 /api/report 同一思路：后端不重新取数、不重算，报告数字与页面必然一致。
    """
    document = render_portfolio(payload.model_dump())
    return HTMLResponse(
        content=document,
        headers={
            "Content-Disposition": 'inline; filename="fund-review-portfolio.html"',
            "Cache-Control": "no-store",
        },
    )
