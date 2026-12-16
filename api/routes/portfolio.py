"""组合收益接口。

与单基金 /api/review 并列：接受多只基金与期初权重/金额，返回组合区间收益；
``include`` 里显式要 ``curve`` / ``exposure`` 时再补齐组合复权曲线与行业暴露。
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse

from api.deps import get_service
from api.report import render_portfolio
from api.schemas import PortfolioRequest, PortfolioResponse
from data_pipeline.service import DataService, window_bounds
from data_pipeline.sources.akshare_source import SourceUnavailable
from engine.codes import normalize_security_code
from engine.portfolio import (
    build_attribution,
    build_fund_details,
    build_holdings_detail,
    compute_portfolio_exposure,
    penetrate_portfolio,
)
from engine.portfolio.fund_profile import build_fund_profile
from engine.portfolio.fund_profile import window_bounds as risk_window_bounds
from engine.portfolio.industry_context import build_industry_context, select_industries
from engine.portfolio.momentum import compute_momentum
from engine.returns import compute_portfolio_curve, compute_portfolio_return
from engine.screening import detect_anomalies

router = APIRouter(prefix="/api", tags=["portfolio"])

# 持仓抓取的并发度：4 是数据源限流下的稳妥值，再多容易被风控。
# 真正碰 akshare/V8 的那一下由 akshare_source 的 @serialized 串起来，这里只是派发。
FETCH_WORKERS = 4


def _fetch_nav_one(
    code: str, month: str, service: DataService
) -> tuple[str, list[dict], dict[str, Any], str | None]:
    """串行抓取单只基金的数据；失败时返回错误文本，不抛给调用方。

    这里本身不加锁：即使将来这里改回并发调度，akshare 的并发限制也由
    ``akshare_source`` 的 ``@serialized`` 兜住（纵深防御），缓存读写与字段
    标准化照旧并行。详见 ``data_pipeline/sources/akshare_guard.py``。
    """
    error: str | None = None
    try:
        rows, nav_meta = service.get_nav_adjusted(code, month)
    except SourceUnavailable as exc:
        rows, nav_meta = [], {}
        error = f"{code} 净值不可用：{exc}"
    except Exception as exc:  # noqa: BLE001 - 单只失败不能拖垮整个组合
        rows, nav_meta = [], {}
        error = f"{code} 净值抓取失败：{type(exc).__name__}: {exc}"

    # 基本信息只用于展示；获取失败不能影响已经可用的净值与收益。
    try:
        fund = service.get_fund(code)
    except Exception:  # noqa: BLE001 - 基本信息允许降级
        fund = {}
    nav_meta = {
        **nav_meta,
        "name": fund.get("name") or f"基金 {code}",
        "type": fund.get("type") or "",
    }
    return code, rows, nav_meta, error


def _fetch_holdings_one(
    code: str, year: str, month: str, service: DataService
) -> tuple[str, list[dict], dict[str, Any], str | None]:
    """抓取单只基金最近一期披露持仓；失败只记录，不拖垮组合。

    与净值抓取同构：线程池只管派发，真正的 akshare 调用由
    ``akshare_source`` 的 ``@serialized`` 串行化——持仓接口同样经 py_mini_racer
    （V8），冷缓存下并发首调一样会崩进程。锁在数据源层，因此这层不需要再加。
    """
    try:
        rows, meta = service.get_holdings(code, year, month)
        return code, rows, meta, None
    except SourceUnavailable as exc:
        return code, [], {}, f"{code} 持仓不可用：{exc}"
    except Exception as exc:  # noqa: BLE001 - 同上
        return code, [], {}, f"{code} 持仓抓取失败：{type(exc).__name__}: {exc}"


def _fetch_full_index(code: str, service: DataService) -> tuple[list[dict], str | None]:
    """取单只基金的**全历史**复权净值指数。

    风险档要近 1 年，而 ``_fetch_nav_one`` 只取当月点，所以这里另取一次。
    ``get_nav_adjusted`` 内部的净值与分红都带缓存，这里**不产生新的网络请求**。
    """
    try:
        rows, _meta = service.get_nav_adjusted(code)
    except SourceUnavailable as exc:
        return [], f"{code} 复权净值不可用：{exc}"
    except Exception as exc:  # noqa: BLE001 - 单只失败不能拖垮组合
        return [], f"{code} 复权净值抓取失败：{type(exc).__name__}: {exc}"
    return rows, None


def _build_fund_profiles(
    codes: list[str],
    month: str,
    index_map: dict[str, list[dict]],
    holdings_map: dict[str, list[dict]],
    service: DataService,
    errors: list[str],
) -> list[dict]:
    """每只基金一份风格画像（v0.9 M3）。

    **始终计算**，不进 ``include`` 判断：前端的风控适配卡不能因为用户没勾
    exposure 就拿不到画像。持仓没取时集中度给 ``null``，不为画像新增抓取。

    类型取**名录口径**（``service.get_fund_type``），不是 ``get_fund`` 的雪球口径：
    权益敞口映射表按名录建，两套标签混用会大量落到「未知」。
    """
    profiles: list[dict] = []
    for code in codes:
        try:
            fund_type = service.get_fund_type(code)
        except Exception:  # noqa: BLE001 - 类型拿不到只影响敞口，不影响风险档
            fund_type = ""

        points: list[dict] = []
        if index_map.get(code):
            points, error = _fetch_full_index(code, service)
            if error:
                errors.append(error)
        # 净值不可用时 risk_level 为 null，但**权益敞口照常给**：
        # 它来自基金类型，与净值是否取到无关。给 null 会把这只基金排除在
        # 权益合计之外，系统性低估组合的权益敞口。

        profiles.append(
            build_fund_profile(
                code,
                points,
                holdings_map.get(code) or [],
                fund_type,
                month=month,
            )
        )
    return profiles


def _curve_payload(curve: Any) -> dict[str, Any]:
    return {
        "points": [{"date": point.date, "index": point.index} for point in curve.points],
        # 曲线自己算出来的末值减一，页面直接引用，不必再从 points[-1] 反推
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


def _fetch_holdings_and_industry(
    codes: list[str],
    month: str,
    service: DataService,
    errors: list[str],
    meta: dict[str, Any],
) -> tuple[dict[str, list[dict]], dict[str, str], dict[str, str], list[str]]:
    """抓每只基金的披露持仓并映射行业。

    抽出来是因为**暴露与异动都要用它**——异动检测的「直接相关」判定、
    行情抓取、行业日线全依赖同一份去重后的持仓个股。不抽的话两者会各抓一遍。

    返回 ``(holdings_map, quarters, industry_map, stock_codes)``。
    单只基金失败只记 errors，不阻塞其余基金。
    """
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

    return holdings_map, quarters, industry_map, stock_codes


def _build_exposure(
    weights: dict[str, float],
    holdings_map: dict[str, list[dict]],
    quarters: dict[str, str],
    cash_weight: float,
    unavailable: set[str],
    meta: dict[str, Any],
) -> dict[str, Any] | None:
    """把已抓到的持仓汇总成组合行业暴露。纯计算，不再抓数。"""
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


def _build_penetration(
    weights: dict[str, float],
    holdings_map: dict[str, list[dict]],
    quarters: dict[str, str],
    industry_map: dict[str, str],
    stock_codes: list[str],
    month: str,
    quotes: dict[str, list[dict]],
    result: Any,
    unavailable: set[str],
    service: DataService,
    errors: list[str],
    meta: dict[str, Any],
) -> Any:
    """跑一次穿透。收益拆解与持仓明细共用这个结果。

    组合接口此前**没有取行业指数收益**（暴露只用持仓自带的 industry 字段），
    而拆解的「行业部分」与「个股超额」需要它，所以在这里补一次。
    """
    if not stock_codes:
        return None

    # 行情由调用方抓一次传进来：异动清单也要同一份，各抓一遍会把
    # 同一条缺失信息重复写进 errors（审查报告 P3-2b）。
    if not quotes:
        errors.append("个股行情不可用，拆解不可算")
        return None

    industry_returns: dict[str, float] = {}
    industries = sorted({value for value in industry_map.values() if value})
    if industries:
        try:
            industry_returns, bench_meta = service.get_industry_returns(month, industries)
            errors.extend(bench_meta.get("missing", []) or [])
            meta["industry_returns"] = {
                "source": bench_meta.get("source"),
                "count": bench_meta.get("count"),
            }
        except SourceUnavailable as exc:
            # 行业收益拿不到只影响「超额」，贡献仍可算
            errors.append(f"行业指数收益不可用，个股超额不可算：{exc}")

    # 个股收益必须与组合收益同区间，否则差额会被当成残差吞掉（审查报告 P1-2）。
    # 区间直接取自 compute_portfolio_return 算出的共同首末交易日；
    # 不再从 curve 拿、也不在没请求 curve 时回退自然月首末——净值延迟（QDII/FOF）
    # 时三者并不相等。
    start, end = result.start, result.end
    if not start or not end:
        errors.append("穿透区间缺失：组合收益没有共同首末交易日，拆解不可算")
        return None

    try:
        return penetrate_portfolio(
            weights,
            holdings_map,
            quotes,
            industry_map,
            industry_returns,
            start=start,
            end=end,
            quarters=quarters,
            unavailable=unavailable,
        )
    except ValueError as exc:
        errors.append(f"持仓穿透失败：{exc}")
        return None


def _build_anomalies(
    stock_codes: list[str],
    holdings_map: dict[str, list[dict]],
    industry_map: dict[str, str],
    month: str,
    quotes: dict[str, list[dict]],
    weights: dict[str, float],
    service: DataService,
    errors: list[str],
) -> dict[str, Any]:
    """组合异动清单：把全部持仓个股去重后统一检测。

    与单基金插件共用 `detect_anomalies`，只是喂给它的范围不同——组合可能有多只基金
    持有同一只股票，去重后只检测一次。

    公告用 `window="1m"` 且 `include_fund_notices=False`：首页要的是「一个月内的公告」，
    而组合有多只基金，把某一只的基金公告混进来语义不对。

    任一环节失败只写 errors 并跳过对应检测类型，不阻塞收益、暴露与其他异动类型。
    """
    if not stock_codes:
        return {
            "items": [],
            "count": 0,
            "notes": ["组合没有可检测的持仓个股"],
        }

    names = {
        normalize_security_code(row["code"]): str(row.get("name") or row["code"])
        for rows in holdings_map.values()
        for row in rows
    }
    # 穿透权重：同一只股票可能被多只基金持有，权重累加。
    # 异动按「对组合的影响」排序才有意义——0.9% 权重的股票涨停只影响 9bp。
    weight_by_code: dict[str, float] = {}
    for fund_code, fund_weight in weights.items():
        for row in holdings_map.get(fund_code, []):
            code = normalize_security_code(row.get("code"))
            weight_by_code[code] = weight_by_code.get(code, 0.0) + fund_weight * float(
                row.get("weight") or 0.0
            )

    industry_bars: dict[str, list[dict]] = {}
    industries = sorted({value for value in industry_map.values() if value})
    if industries:
        try:
            q_start, q_end = window_bounds(month, "1q")
            industry_bars, bars_meta = service.get_industry_bars(industries, q_start, q_end)
            errors.extend(bars_meta.get("missing", []) or [])
        except SourceUnavailable as exc:
            errors.append(f"行业日线不可用，行业异动未检测：{exc}")

    notices: list[dict] = []
    try:
        notices, events_meta = service.get_events(
            "",
            stock_codes,
            month,
            window="1m",
            include_fund_notices=False,
        )
        errors.extend(events_meta.get("missing", []) or [])
    except SourceUnavailable as exc:
        errors.append(f"公告不可用，公告异动未检测：{exc}")

    found, notes = detect_anomalies(
        quotes=quotes or None,
        names=names,
        industry_map=industry_map or None,
        industry_bars=industry_bars or None,
        notices=notices or None,
        fund_code="",
        holding_codes=stock_codes,
        notice_window_label="1 月",
        weights=weight_by_code,
    )
    return {
        "items": [asdict(item) for item in found],
        "count": len(found),
        "notes": list(notes),
    }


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
        "mode": "serial",
    }

    # akshare 的 py_mini_racer/V8 首次初始化不是线程安全的，多线程会让
    # 整个服务进程 abort。契约允许「并发或阶段反馈」，这里选择串行 + 进度。
    for code in codes:
        code, rows, nav_meta, error = _fetch_nav_one(code, payload.month, service)
        fetch_meta["completed"] += 1
        meta[code] = {
            "name": nav_meta.get("name"),
            "type": nav_meta.get("type"),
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
        if error is not None:
            fetch_meta["failed"] += 1
            errors.append(error)
            index_map[code] = []
            continue

        index_map[code] = rows

    meta["fetch"] = fetch_meta

    try:
        result = compute_portfolio_return(weights, index_map, payload.month)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    notes.extend(result.notes)
    # momentum 依赖曲线，所以请求 momentum 时也要算曲线（算完只在请求 curve 时返回）。
    # 不这么做的话，单独要 momentum 会拿到 null，像是算法坏了。
    curve: dict[str, Any] | None = None
    momentum: dict[str, Any] | None = None
    if "curve" in include or "momentum" in include:
        try:
            curve_result = compute_portfolio_curve(
                weights, index_map, payload.month, total_return=result.total_return
            )
        except ValueError as exc:
            # 曲线与收益对不上是算法问题，明确报错，不给一条画错的线
            errors.append(f"组合曲线不可用：{exc}")
        else:
            notes.extend(curve_result.notes)
            if "curve" in include:
                curve = _curve_payload(curve_result)
            if "momentum" in include:
                points = [
                    {"date": point.date, "index": point.index} for point in curve_result.points
                ]
                momentum = compute_momentum(points)

    exposure: dict[str, Any] | None = None
    anomalies: dict[str, Any] | None = None
    attribution: dict[str, Any] | None = None
    holdings_detail: dict[str, Any] | None = None

    # 画像要用它：未请求持仓时保持空 dict，集中度给 null
    holdings_map: dict[str, list[dict]] = {}

    need_holdings = (
        "exposure" in include
        or "anomalies" in include
        or "attribution" in include
        or "holdings_detail" in include
        or "style_detail" in include
    )
    # 暴露、异动、拆解、明细都要持仓与行业映射：抓一次共用，不各抓一遍
    if need_holdings:
        unavailable = {item.fund_code for item in result.contributions if not item.available}
        holdings_map, quarters, industry_map, stock_codes = _fetch_holdings_and_industry(
            codes, payload.month, service, errors, meta
        )

        # 个股行情也只抓一次：异动与拆解都要同一份，抓两遍会把同一条缺失
        # 信息重复写进 errors（审查报告 P3-2b）。
        quotes: dict[str, list[dict]] = {}
        if stock_codes and (
            "anomalies" in include or "attribution" in include or "holdings_detail" in include
        ):
            try:
                quotes, quotes_meta = service.get_quotes(stock_codes, payload.month)
                errors.extend(quotes_meta.get("missing", []) or [])
            except SourceUnavailable as exc:
                errors.append(f"个股行情不可用，价格异动与拆解不可算：{exc}")

        if "exposure" in include:
            exposure = _build_exposure(
                weights,
                holdings_map,
                quarters,
                result.cash_weight,
                unavailable,
                meta,
            )

        if "anomalies" in include:
            anomalies = _build_anomalies(
                stock_codes,
                holdings_map,
                industry_map,
                payload.month,
                quotes,
                weights,
                service,
                errors,
            )

        # 拆解与明细共用同一份穿透结果（v0.8）：只是排序不同，不各算一遍
        if "attribution" in include or "holdings_detail" in include:
            penetrated = _build_penetration(
                weights,
                holdings_map,
                quarters,
                industry_map,
                stock_codes,
                payload.month,
                quotes,
                result,
                unavailable,
                service,
                errors,
                meta,
            )
            if penetrated is not None:
                if "attribution" in include:
                    attribution, attr_errors = build_attribution(penetrated, result.total_return)
                    errors.extend(attr_errors)
                if "holdings_detail" in include:
                    holdings_detail = build_holdings_detail(penetrated)

    fund_profiles = _build_fund_profiles(
        codes, payload.month, index_map, holdings_map, service, errors
    )

    # v0.10：逐只持仓摘要与行业行情只在显式请求 style_detail 时返回，旧响应不变。
    fund_details: list[dict[str, Any]] | None = None
    industry_context: dict[str, Any] | None = None
    if "style_detail" in include:
        holdings_meta = meta.get("holdings") if isinstance(meta.get("holdings"), dict) else {}
        fund_details = build_fund_details(codes, weights, holdings_map, holdings_meta)
        selected, omitted = select_industries(fund_details, weights)
        start, end = risk_window_bounds(payload.month)
        bars: dict[str, list[dict]] = {}
        sources: dict[str, str] = {}
        missing_reasons: dict[str, str] = {}
        as_of = None
        if selected:
            try:
                bars, bars_meta = service.get_industry_bars(selected, start, end)
                sources = {
                    name: source
                    for name, source in (bars_meta.get("sources") or {}).items()
                    if isinstance(source, str)
                }
                as_of = bars_meta.get("as_of")
                raw_missing = bars_meta.get("missing") or []
                errors.extend(raw_missing)
                for message in raw_missing:
                    text = str(message)
                    name, _, reason = text.partition("：")
                    if name in selected:
                        missing_reasons[name] = reason or text
                meta["industry_context"] = {
                    "window": {"start": start, "end": end},
                    "requested": len(selected),
                    "available": len(bars),
                    "source": bars_meta.get("source"),
                }
            except SourceUnavailable as exc:
                errors.append(f"行业日线不可用，行业行情对照不可算：{exc}")
                missing_reasons = {name: "行业日线不可用" for name in selected}
        industry_context = build_industry_context(
            bars,
            selected,
            start,
            end,
            sources=sources,
            as_of=as_of if isinstance(as_of, str) else None,
            missing_reasons=missing_reasons,
            omitted=omitted,
        )

    notes.append(
        f"串行抓取完成 {fetch_meta['completed']}/{fetch_meta['requested']}，"
        f"失败 {fetch_meta['failed']}"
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
        anomalies=anomalies,
        attribution=attribution,
        holdings_detail=holdings_detail,
        momentum=momentum,
        fund_profiles=fund_profiles,
        fund_details=fund_details,
        industry_context=industry_context,
    )


def _report_filename(payload: PortfolioResponse) -> str:
    """报告文件名带上月份与基金代码，多次导出不会互相覆盖。

    代码最多列 3 只，其余折成 ``etcN``；基金代码在 4.7 已校验为 6 位数字，
    月份是 ``YYYY-MM``，两者都不会引入路径字符。
    """
    codes = sorted(payload.weights)
    if not codes:
        return f"portfolio-{payload.month}-portfolio.html"
    joined = "-".join(codes[:3])
    if len(codes) > 3:
        joined = f"{joined}-etc{len(codes)}"
    return f"portfolio-{payload.month}-{joined}.html"


@router.post("/portfolio/report", response_class=HTMLResponse)
def export_portfolio_report(payload: PortfolioResponse) -> HTMLResponse:
    """把组合页面已经渲染过的快照渲染成自包含 HTML（可打印为 PDF）。

    与单基金 /api/report 同一思路：后端不重新取数、不重算，报告数字与页面必然一致。
    """
    document = render_portfolio(payload.model_dump())
    return HTMLResponse(
        content=document,
        headers={
            "Content-Disposition": f'inline; filename="{_report_filename(payload)}"',
            "Cache-Control": "no-store",
        },
    )
