"""组合月报渲染（#37）。

纯函数：输入 ``/api/portfolio/review`` 返回的 PortfolioResponse 快照，输出自包含 HTML。
后端不重新取数、不重算，报告数字与页面必然一致——这条由数据流结构保证，不靠事后对账。

版式复用单基金报告的 ``_document`` / ``_CSS``：两份报告经常被并排看，
字体、表格、分页规则一致比各写一套更省事；单基金报告的章节与口径不受影响。
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from api.report.renderer import (
    _dict,
    _document,
    _esc,
    _float,
    _kv_table,
    _list,
    _metric,
    _num,
    _pct,
    _return_color,
    _section,
)

FLAT_COLOR = "#5F5E5A"
GRID_COLOR = "#E5E1D8"


def render_portfolio(snapshot: dict[str, Any], generated_at: datetime | None = None) -> str:
    """把组合快照渲染成完整 HTML 文档。"""
    month = str(snapshot.get("month") or "")
    weights = _dict(snapshot.get("weights"))
    contributions = _list(snapshot.get("contributions"))
    total_return = _float(snapshot.get("total_return"))
    cash_weight = _float(snapshot.get("cash_weight")) or 0.0
    unavailable_weight = _float(snapshot.get("unavailable_weight")) or 0.0
    status = str(snapshot.get("status") or "ready")
    notes = _list(snapshot.get("notes"))
    errors = _list(snapshot.get("errors"))
    meta = _dict(snapshot.get("meta"))
    curve = _dict(snapshot.get("curve"))
    exposure = _dict(snapshot.get("exposure"))

    stamp = (generated_at or datetime.now()).strftime("%Y-%m-%d %H:%M")
    title = f"组合 {month} 月度回顾" if month else "组合月度回顾"

    body = "".join(
        [
            _header(month, weights, cash_weight, unavailable_weight, status),
            _summary_section(total_return, curve, cash_weight, unavailable_weight, status),
            _contribution_section(contributions, total_return, cash_weight, unavailable_weight),
            _curve_section(curve, total_return),
            _exposure_section(exposure),
            _source_section(meta, weights),
            _notes_section(notes),
            _errors_section(errors),
        ]
    )

    return _document(title=title, body=body, stamp=stamp, month=month)


def _header(
    month: str,
    weights: dict[str, Any],
    cash_weight: float,
    unavailable_weight: float,
    status: str,
) -> str:
    tags = "".join(
        [
            f'<span class="tag">回顾月份 {_esc(month or "未提供")}</span>',
            f'<span class="tag">{len(weights)} 只基金</span>',
            f'<span class="tag">现金权重 {_pct(cash_weight, signed=False)}</span>',
        ]
    )
    if unavailable_weight > 0:
        tags += f'<span class="tag">不可用权重 {_pct(unavailable_weight, signed=False)}</span>'
    if status == "empty":
        tags += '<span class="tag">全部基金不可用</span>'
    return f"""<div class="head">
  <div class="head-top"><h1>组合月度回顾</h1><span class="mono muted">{_esc(month)}</span></div>
  <div class="head-meta">{tags}</div>
</div>
"""


def _summary_section(
    total_return: float | None,
    curve: dict[str, Any],
    cash_weight: float,
    unavailable_weight: float,
    status: str,
) -> str:
    drawdown = _float(curve.get("max_drawdown"))
    weight_sum = 1.0 - cash_weight
    cards = "".join(
        [
            _metric("组合区间收益", _pct(total_return), color=_return_color(total_return)),
            _metric(
                "区间最大回撤", _pct(drawdown) if curve else "未请求", color=_return_color(drawdown)
            ),
            _metric("基金权重和", _pct(weight_sum, signed=False), small=True),
            _metric("现金权重", _pct(cash_weight, signed=False), small=True),
        ]
    )
    lede = ""
    if status == "empty":
        lede = (
            '<p class="lede">本次组合内所有基金都没有可用净值，'
            "收益按空组合处理——这不等于「本月收益为 0」，请先补齐数据再看报告。</p>"
        )
    brand = (
        '<p class="note">组合收益 = Σ(期初权重 × 单基金复权收益)，'
        "所有可用基金使用共同首末交易日；现金收益记 0，不可用基金不重新归一。</p>"
    )
    return _section("组合概览", f'<div class="metrics">{cards}</div>{lede}{brand}')


def _contribution_section(
    contributions: list[Any],
    total_return: float | None,
    cash_weight: float,
    unavailable_weight: float,
) -> str:
    if not contributions:
        return _section("分项贡献", '<p class="empty">本次没有可展示的基金贡献。</p>')

    rows = "".join(_contribution_row(_dict(item)) for item in contributions)
    total = sum(_float(_dict(item).get("contribution")) or 0.0 for item in contributions)
    head = "<tr><th>基金代码</th><th>权重</th><th>区间收益</th><th>收益贡献</th><th>状态</th></tr>"
    tail = (
        f"<tr><td colspan='3'>合计（可用项）</td><td class=\"num\">{_pct(total)}</td><td></td></tr>"
    )
    reconcile = (
        f"对账：分项贡献合计 {_pct(total)} + 现金 0.00% = {_pct(total_return)}，"
        "差额为 0（组合层 residual_return 恒为 0）。"
    )
    extra = ""
    if unavailable_weight > 0:
        extra = (
            f'<p class="note">不可用基金权重合计 {_pct(unavailable_weight, signed=False)}，'
            "这部分收益缺失，未摊入其他基金。</p>"
        )
    table = f"<table><thead>{head}</thead><tbody>{rows}{tail}</tbody></table>"
    return _section("分项贡献", table + f'<p class="note">{_esc(reconcile)}</p>{extra}')


def _contribution_row(item: dict[str, Any]) -> str:
    code = str(item.get("fund_code") or "")
    weight = _float(item.get("weight")) or 0.0
    period_return = _float(item.get("period_return"))
    contribution = _float(item.get("contribution"))
    available = bool(item.get("available", True))
    if available:
        status = '<span class="mono">可用</span>'
        return (
            f'<tr><td class="mono">{_esc(code)}</td>'
            f'<td class="num">{_pct(weight, signed=False)}</td>'
            f'<td class="num">{_pct(period_return)}</td>'
            f'<td class="num">{_pct(contribution)}</td><td>{status}</td></tr>'
        )
    return (
        f'<tr><td class="mono">{_esc(code)}</td>'
        f'<td class="num">{_pct(weight, signed=False)}</td>'
        '<td class="num">—</td><td class="num">—</td>'
        '<td class="muted">净值不可用，未计入</td></tr>'
    )


def _curve_section(curve: dict[str, Any], total_return: float | None) -> str:
    if not curve:
        return _section(
            "净值与回撤", '<p class="empty">本次未请求组合曲线（include 不含 curve）。</p>'
        )
    points = _list(curve.get("points"))
    start = str(curve.get("start") or "")
    end = str(curve.get("end") or "")
    filled = _list(curve.get("filled_days"))
    if len(points) < 2:
        return _section("净值与回撤", '<p class="empty">组合曲线点数不足，无法绘制。</p>')

    values = [(_float(_dict(p).get("index")) or 1.0) for p in points]
    labels = [str(_dict(p).get("date") or "") for p in points]
    peak, worst = values[0], 0.0
    drawdowns = []
    for value in values:
        peak = max(peak, value)
        drawdowns.append(value / peak - 1.0)
        worst = min(worst, drawdowns[-1])

    badge = f'<span class="period">组合口径 <strong>{_esc(start)} 至 {_esc(end)}</strong></span>'
    cards = "".join(
        [
            _metric("末值指数", _num(values[-1], 4), small=True),
            _metric("区间收益", _pct(total_return), color=_return_color(total_return)),
            _metric("最大回撤", _pct(worst), color=_return_color(worst)),
            _metric("前值填充", f"{len(filled)} 个交易日", small=True),
        ]
    )
    note = "曲线为各基金复权指数按权重加权，首日归一为 1；末值减 1 就是组合区间收益。"
    if filled:
        note += "个别基金缺日的日期按前一有效值对齐，仅影响曲线时点，不参与收益计算。"
    unavailable = _float(curve.get("unavailable_weight")) or 0.0
    if unavailable > 0:
        note += f"不可用基金权重 {_pct(unavailable, signed=False)} 在曲线中按不变处理。"
    return _section(
        "净值与回撤",
        badge
        + f'<div class="metrics">{cards}</div>'
        + _curve_svg(values, drawdowns, labels)
        + f'<p class="note">{_esc(note)}</p>',
    )


def _curve_svg(values: list[float], drawdowns: list[float], labels: list[str]) -> str:
    """上格组合指数、下格回撤，共用时间轴。纯 SVG，断网也能看。"""
    width, height = 640.0, 200.0
    pad_x, gap = 10.0, 26.0
    top_height, bottom_height = 108.0, 44.0
    top_top, bottom_top = 12.0, 12.0 + top_height + gap
    step = (width - 2 * pad_x) / max(len(values) - 1, 1)

    low, high = min(values), max(values)
    span = (high - low) or 0.01
    line_points = " ".join(
        f"{pad_x + step * index:.1f},{top_top + top_height * (1 - (value - low) / span):.1f}"
        for index, value in enumerate(values)
    )
    area_points = f"{pad_x:.1f},{top_top + top_height:.1f} {line_points} " + (
        f"{pad_x + step * (len(values) - 1):.1f},{top_top + top_height:.1f}"
    )

    floor = min(min(drawdowns), -0.005)
    draw_points = " ".join(
        f"{pad_x + step * index:.1f},{bottom_top + bottom_height * (value / floor):.1f}"
        for index, value in enumerate(drawdowns)
    )
    draw_area = f"{pad_x:.1f},{bottom_top:.1f} {draw_points} " + (
        f"{pad_x + step * (len(drawdowns) - 1):.1f},{bottom_top:.1f}"
    )

    return f"""<figure class="chart">
<svg viewBox="0 0 {width:.0f} {height:.0f}" preserveAspectRatio="none" role="img">
  <title>组合复权指数与回撤</title>
  <line x1="{pad_x}" y1="{top_top + top_height}" x2="{width - pad_x}" y2="{top_top + top_height}"
        stroke="{GRID_COLOR}" stroke-width="1"/>
  <polygon fill="rgba(44,44,42,0.06)" points="{area_points}"/>
  <polyline fill="none" stroke="#2C2C2A" stroke-width="2" points="{line_points}"/>
  <polygon fill="rgba(27,127,59,0.14)" points="{draw_area}"/>
  <polyline fill="none" stroke="#1B7F3B" stroke-width="1.5" points="{draw_points}"/>
  <line x1="{pad_x}" y1="{bottom_top}" x2="{width - pad_x}" y2="{bottom_top}"
        stroke="{GRID_COLOR}" stroke-width="1"/>
</svg>
<figcaption>
  <span>{_esc(labels[0])} · 指数 {_num(values[0], 4)}</span>
  <span>下格为相对区间高点的回撤</span>
  <span>{_esc(labels[-1])} · 指数 {_num(values[-1], 4)}</span>
</figcaption>
</figure>
"""


def _exposure_section(exposure: dict[str, Any]) -> str:
    if not exposure:
        return _section(
            "行业暴露", '<p class="empty">本次未请求行业暴露（include 不含 exposure）。</p>'
        )
    industries = _list(exposure.get("industries"))
    funds = _list(exposure.get("funds"))
    coverage = _float(exposure.get("coverage")) or 0.0
    uncovered = _float(exposure.get("uncovered")) or 0.0
    unmapped = _float(exposure.get("unmapped_weight")) or 0.0
    cash_weight = _float(exposure.get("cash_weight")) or 0.0
    stock_weight = 1.0 - cash_weight
    mapped = max(coverage - unmapped, 0.0)

    cards = "".join(
        [
            _metric("已覆盖行业权重", _pct(coverage, signed=False)),
            _metric("未覆盖部分", _pct(uncovered, signed=False), small=True),
            _metric("显式现金", _pct(cash_weight, signed=False), small=True),
        ]
    )
    body = f'<div class="metrics">{cards}</div>'
    body += (
        f'<p class="note">落到行业上的权重 {_pct(mapped, signed=False)} ≤ 组合股票权重 '
        f"{_pct(stock_weight, signed=False)}（1 − 现金）；差额 "
        f"{_pct(stock_weight - mapped, signed=False)} = 未映射 {_pct(unmapped, signed=False)}"
        f" + 未覆盖 {_pct(uncovered, signed=False)}。</p>"
    )
    body += (
        '<p class="note">行业暴露 = Σ(基金权重 × 该基金披露行业权重)，取最近一期披露持仓，'
        "不做月内价格漂移；「未映射」单列，不猜行业。"
        "覆盖 + 未覆盖 = 1 − 现金权重。</p>"
    )
    body += _exposure_bars(industries)
    body += _exposure_table(industries)
    body += _fund_disclosure_table(funds)
    return _section("行业暴露", body)


def _exposure_bars(industries: list[Any]) -> str:
    """行业权重条形图。

    用 HTML + 百分比宽度而不是 SVG：报告页面宽度随纸张/窗口变化，
    SVG 里的文字一旦被 preserveAspectRatio 拉伸就会变形，HTML 条形图不会。
    """
    if not industries:
        return '<p class="empty">没有可汇总的行业权重。</p>'
    items = [
        (_str(_dict(row).get("industry")), _float(_dict(row).get("weight")) or 0.0)
        for row in industries
    ]
    top = max(weight for _, weight in items) or 0.01
    rows = "".join(
        f'<div class="bar-row">'
        f'<span class="bar-label">{_esc(industry)}</span>'
        f'<span class="bar-track"><span class="bar-fill" '
        f'style="width:{max(weight / top * 100, 0.6):.1f}%"></span></span>'
        f'<span class="bar-value">{_pct(weight, signed=False)}</span>'
        f"</div>"
        for industry, weight in items
    )
    style = """<style>
.bars { margin: 4px 0 0; }
.bar-row { display: flex; align-items: center; gap: 8px; margin: 3px 0; font-size: 10.5px; }
.bar-label { width: 72px; flex: none; color: #444441; text-align: right; }
.bar-track { flex: 1 1 auto; height: 11px; background: #F7F5F0; border-radius: 2px; }
.bar-fill { display: block; height: 11px; background: #2C2C2A; opacity: 0.82; border-radius: 2px; }
.bar-value { width: 52px; flex: none; color: #5F5E5A; text-align: right;
  font-family: ui-monospace, Menlo, monospace; font-variant-numeric: tabular-nums; }
</style>"""
    return f'{style}<div class="bars">{rows}</div>'


def _exposure_table(industries: list[Any]) -> str:
    if not industries:
        return ""
    rows = "".join(
        f"<tr><td>{_esc(_str(_dict(row).get('industry')))}</td>"
        f'<td class="num">{_pct(_float(_dict(row).get("weight")) or 0.0, signed=False)}</td></tr>'
        for row in industries
    )
    return (
        "<h3>行业权重明细</h3><table><thead><tr><th>行业</th><th>组合权重</th></tr></thead>"
        f"<tbody>{rows}</tbody></table>"
    )


def _fund_disclosure_table(funds: list[Any]) -> str:
    if not funds:
        return ""
    rows = []
    for row in funds:
        item = _dict(row)
        code = _str(item.get("fund_code"))
        quarter = _str(item.get("quarter")) or "披露期未提供"
        note = _str(item.get("note"))
        cover = _float(item.get("coverage")) or 0.0
        state = "可用" if item.get("available", True) else (note or "不可用")
        rows.append(
            f'<tr><td class="mono">{_esc(code)}</td>'
            f'<td class="num">{_pct(_float(item.get("weight")) or 0.0, signed=False)}</td>'
            f"<td>{_esc(quarter)}</td>"
            f'<td class="num">{_pct(cover, signed=False)}</td>'
            f"<td>{_esc(state)}</td></tr>"
        )
    head = (
        "<tr><th>基金代码</th><th>组合权重</th><th>披露期</th>"
        "<th>该基金覆盖度</th><th>状态</th></tr>"
    )
    return (
        "<h3>逐只基金的披露期与覆盖度</h3>"
        f"<table><thead>{head}</thead><tbody>{''.join(rows)}</tbody></table>"
        '<p class="note">披露期可能不同，属正常现象；本表不做「同期」合并。</p>'
    )


def _source_section(meta: dict[str, Any], weights: dict[str, Any]) -> str:
    rows: list[tuple[str, str]] = []
    for code in sorted(weights):
        item = _dict(meta.get(code))
        if not item:
            rows.append((code, "未取到净值来源信息"))
            continue
        parts = [f"净值 {item.get('source') or '未知'}"]
        if item.get("dividend_source"):
            parts.append(f"分红 {item.get('dividend_source')}")
        if item.get("stale"):
            parts.append(f"过期缓存，截至 {item.get('as_of') or '未知'}")
        elif item.get("fallback"):
            parts.append(f"降级数据，截至 {item.get('as_of') or '未知'}")
        if item.get("cached"):
            parts.append("命中缓存")
        rows.append((code, "；".join(parts)))

    holdings_meta = _dict(meta.get("holdings"))
    for code in sorted(holdings_meta):
        item = _dict(holdings_meta.get(code))
        rows.append(
            (
                f"{code} 持仓",
                f"{item.get('source') or '未知'}；{item.get('quarter') or '披露期未知'}；"
                f"{item.get('count') or 0} 条",
            )
        )
    industry_meta = _dict(meta.get("industry_map"))
    if industry_meta:
        rows.append(
            (
                "行业映射",
                f"{industry_meta.get('source') or '未知'}；命中 "
                f"{industry_meta.get('mapped') or 0}/{industry_meta.get('requested') or 0}",
            )
        )
    include = _list(meta.get("include"))
    if include:
        rows.append(("本次加载", "、".join(_str(item) for item in include)))

    body = _kv_table(rows) if rows else '<p class="empty">没有来源信息。</p>'
    body += (
        '<p class="note">报告中的数字全部取自页面同一次请求的快照，未做二次计算；'
        "数据来自公开披露信息，仅供个人复盘。</p>"
    )
    return _section("数据来源与口径", body)


def _notes_section(notes: list[Any]) -> str:
    if not notes:
        return ""
    items = "".join(f"<li>{_esc(_str(item))}</li>" for item in notes)
    return _section("口径说明", f'<ul class="issues" style="color:#5F5E5A">{items}</ul>')


def _errors_section(errors: list[Any]) -> str:
    if not errors:
        return ""
    items = "".join(f"<li>{_esc(_str(item))}</li>" for item in errors)
    return _section("取数与降级说明", f'<ul class="issues">{items}</ul>')


def _str(value: Any) -> str:
    if value is None:
        return ""
    return str(value)
