"""异动检测实现（v0.6 方案 A）。

三类检测器，各自对应一个检测窗口：

| 检测器 | 对象 | 窗口 | 数据源 |
|---|---|---|---|
| 价格 | 持仓个股单日涨跌 | `1m` | `quotes` |
| 行业 | 持仓涉及的行业 | `1q` | `industry_bars` |
| 公告 | 持仓个股 + 基金自身 | `1y` | `events_yearly` |

**时限分级按来源类型，不按语义重要度**——政策法规、行业技术突破没有结构化数据源，
且按重要度排序会触碰归因口径的禁止条款。

所有输入都是可选的：缺哪类数据就跳过哪类检测，并在返回的说明里点名，
不因为缺一类数据整体失败。

**量能（20 日均额倍数）与相对强弱（个股 − 行业）两类规则本轮未实现**：
量能要回溯当月之前的交易日，相对强弱要对齐行业日度序列，数据层都还没有暴露。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from engine.attribution.events import source_of
from engine.screening.notice_rules import keep_notice
from engine.screening.types import Anomaly, AnomalyRule


def _bars_of(series: Sequence[Mapping[str, Any]]) -> list[Mapping[str, Any]]:
    """只留下日期与收盘价都合法的记录，按日期升序。"""
    rows = [
        row
        for row in series
        if isinstance(row, Mapping)
        and isinstance(row.get("date"), str)
        and isinstance(row.get("close"), (int, float))
    ]
    rows.sort(key=lambda row: str(row["date"]))
    return rows


def _detect_price(
    quotes: Mapping[str, Sequence[Mapping[str, Any]]],
    names: Mapping[str, str],
    rule: AnomalyRule,
) -> tuple[list[Anomaly], list[str]]:
    """持仓个股当月单日涨跌超过阈值。

    `value` 是单日涨跌幅（小数）。行情为不复权口径，除权除息日会被算进来——
    这一点写进 `note`，不假装已复权。

    组合有 20+ 只持仓个股时不限量会到 75 条，首页撑不住：
    每只标的按幅度取最大的 `price_max_per_code` 条，再整体取最大的
    `price_max_total` 条。量化异动按幅度筛选是数据展示，不属于口径禁止的
    「按重要程度排序事件」（那条针对公告）。
    """
    grouped: dict[str, list[Anomaly]] = {}
    for code, series in quotes.items():
        rows = _bars_of(series)
        if len(rows) < 2:
            continue
        name = names.get(code) or code
        hits: list[Anomaly] = []
        for previous, current in zip(rows, rows[1:], strict=False):
            base = float(previous["close"])
            if base <= 0:
                continue
            move = float(current["close"]) / base - 1.0
            if abs(move) < rule.price_move_pct:
                continue
            hits.append(
                Anomaly(
                    code=code,
                    name=name,
                    date=str(current["date"]),
                    kind="price",
                    value=round(move, 8),
                    note=f"单日涨跌 {move:+.2%}（行情为不复权口径）",
                    window="1m",
                )
            )
        if hits:
            hits.sort(key=lambda item: abs(item.value), reverse=True)
            grouped[code] = hits[: rule.price_max_per_code]

    found = [item for hits in grouped.values() for item in hits]
    found.sort(key=lambda item: abs(item.value), reverse=True)
    total = len(found)
    found = found[: rule.price_max_total]

    notes = [
        f"价格异动：单日涨跌绝对值 ≥ {rule.price_move_pct:.0%}，"
        f"共 {len(found)} 条（每只标的最多 {rule.price_max_per_code} 条，按幅度取最大）"
    ]
    if total > len(found):
        notes.append(f"另有 {total - len(found)} 条幅度较小的价格异动未展示")
    return found, notes


def _detect_industry(
    industry_bars: Mapping[str, Sequence[Mapping[str, Any]]],
    industry_counts: Mapping[str, float],
    rule: AnomalyRule,
) -> tuple[list[Anomaly], list[str]]:
    """行业季度涨跌超过阈值的进入清单，排名写进 `note` 供参考。

    **只用阈值触发，不用排名**。持仓涉及的行业通常只有 4–6 个，
    在这么少的样本里「排名前/后 3」几乎等于全报，失去筛选意义。
    排名仍然给出，让用户知道这个行业在持仓行业里是强还是弱。
    """
    rows: list[tuple[str, float]] = []
    for industry, series in industry_bars.items():
        bars = _bars_of(series)
        if len(bars) < 2:
            continue
        base = float(bars[0]["close"])
        if base <= 0:
            continue
        rows.append((industry, float(bars[-1]["close"]) / base - 1.0))

    if not rows:
        return [], ["行业异动：没有可用的行业日线"]

    rows.sort(key=lambda item: item[1], reverse=True)
    ranks = {industry: index + 1 for index, (industry, _) in enumerate(rows)}

    found: list[Anomaly] = []
    for industry, move in rows:
        if abs(move) < rule.industry_move_pct:
            continue
        found.append(
            Anomaly(
                code=industry,
                name=industry,
                date="",
                kind="industry",
                value=round(move, 8),
                note=f"季度涨跌 {move:+.2%}；在 {len(rows)} 个持仓行业中排名第 {ranks[industry]}",
                window="1q",
            )
        )

    notes = [
        f"行业异动：季度涨跌绝对值 ≥ {rule.industry_move_pct:.0%}，共 {len(found)} 条"
        f"（参与排名 {len(rows)} 个持仓行业）"
    ]
    if industry_counts:
        # 按只数排序，只说明「哪些行业在持仓里出现得最多」，不是权重排序
        held = "、".join(sorted(industry_counts, key=lambda k: -industry_counts[k])[:5])
        notes.append(f"持仓涉及的行业（按只数）：{held}")
    return found, notes


def _detect_notice(
    notices: Sequence[Mapping[str, Any]],
    allowed: set[str],
    names: Mapping[str, str],
    rule: AnomalyRule,
    window_label: str = "1 年",
) -> tuple[list[Anomaly], list[str]]:
    """个股与基金公告，按标题关键词筛选，每只标的限量。

    可溯源是硬要求：没有 http(s) 原文链接的条目直接丢弃，不进清单。
    丢弃条数写进说明，让「少展示」本身可被检查。

    `window_label` 只影响说明文案——单基金用 1 年窗口，组合首页用 1 月窗口，
    写死成「近 1 年」会让组合页面的说明与实际抓取范围不符。
    """
    grouped: dict[str, list[Anomaly]] = {}
    dropped_untraceable = 0
    dropped_routine = 0
    dropped_unrelated = 0

    for raw in notices:
        title = str(raw.get("title") or "").strip()
        url = str(raw.get("url") or "").strip()
        code = str(raw.get("related_code") or raw.get("code") or "").zfill(6)
        date = str(raw.get("date") or "").strip()
        if not title or not date:
            continue
        if code not in allowed:
            dropped_unrelated += 1
            continue
        if not (url.startswith("http://") or url.startswith("https://")):
            dropped_untraceable += 1
            continue
        if not keep_notice(title):
            dropped_routine += 1
            continue
        grouped.setdefault(code, []).append(
            Anomaly(
                code=code,
                name=names.get(code) or str(raw.get("name") or code),
                date=date,
                kind="notice",
                value=0.0,
                note=title,
                window="1y",
                # 原始公告常不带来源名，按 URL 推断（与归因事件卡同一套规则）
                source=str(raw.get("source") or source_of(url)),
                url=url,
            )
        )

    found: list[Anomaly] = []
    for items in grouped.values():
        # 按日期倒序保留最近的 N 条，不按「重要程度」排序（口径禁止）
        items.sort(key=lambda item: (item.date, item.note), reverse=True)
        found.extend(items[: rule.notice_max_per_code])

    found.sort(key=lambda item: (item.date, item.code), reverse=True)
    truncated = max(0, len(found) - rule.notice_max_total)
    found = found[: rule.notice_max_total]
    notes = [
        f"公告异动：近 {window_label}按标题关键词筛选，每只标的最多 "
        f"{rule.notice_max_per_code} 条，共 {len(found)} 条"
    ]
    if truncated:
        notes.append(f"另有 {truncated} 条较早公告未展示（总量上限 {rule.notice_max_total}）")
    if dropped_routine:
        notes.append(f"{dropped_routine} 条例行公告未展示（关键词排除）")
    if dropped_untraceable:
        notes.append(f"{dropped_untraceable} 条来源不可核验，未展示")
    if dropped_unrelated:
        notes.append(f"{dropped_unrelated} 条与持仓无关，未展示")
    return found, notes


#: 个股异动进入清单的最小组合影响（绝对值 × 权重）。10bp 约等于
#: 一只 2% 权重股票涨跌 5%，或 10% 权重股票涨跌 1%。
MIN_IMPACT = 0.001
#: 公告没有幅度，用权重下限近似：低于 1% 的持仓，其公告对组合无解释力。
MIN_WEIGHT_FOR_NOTICE = 0.01


def detect_anomalies(
    quotes: Mapping[str, Sequence[Mapping[str, Any]]] | None = None,
    rule: AnomalyRule | None = None,
    *,
    names: Mapping[str, str] | None = None,
    industry_map: Mapping[str, str] | None = None,
    industry_bars: Mapping[str, Sequence[Mapping[str, Any]]] | None = None,
    notices: Sequence[Mapping[str, Any]] | None = None,
    fund_code: str = "",
    holding_codes: Sequence[str] | None = None,
    notice_window_label: str = "1 年",
    weights: Mapping[str, float] | None = None,
    min_impact: float = MIN_IMPACT,
    min_weight_for_notice: float = MIN_WEIGHT_FOR_NOTICE,
) -> tuple[tuple[Anomaly, ...], tuple[str, ...]]:
    """按规则筛选异动。返回 `(异动记录, 口径说明)`。

    参数全部可选：缺哪类数据就跳过哪类检测，并在说明里点名，
    不因为缺一类数据整体抛错。

    - `quotes`：`{code: [DailyBar]}`，当月日线
    - `names`：`{code: 名称}`，行情记录里没有名称时用
    - `industry_map`：`{code: industry}`，把持仓归到行业
    - `industry_bars`：`{industry: [{date, close}]}`，季度窗口的行业日线
    - `notices`：公告原始记录
    - `fund_code` / `holding_codes`：判定公告「直接相关」的范围
    - `notice_window_label`：公告实际抓取窗口的文案（单基金 1 年、组合首页 1 月）
    - `weights`：`{code: 该股在组合中的权重}`。给了就按**影响**过滤：
      个股涨跌幅 × 权重不足 `min_impact` 的不报——一只 0.9% 权重的股票涨停
      只带来 9bp 的组合波动，不该占异动卡的位置。公告没有幅度，
      改用权重下限 `min_weight_for_notice` 近似。
      不给则不过滤（保持旧行为，便于单测直接构造）。

    `volume` / `relative` 两类规则本轮不实现（见开发计划 §1.2）。
    """
    active = rule or AnomalyRule()
    name_map = dict(names or {})
    found: list[Anomaly] = []
    notes: list[str] = []

    if quotes:
        price_hits, price_notes = _detect_price(quotes, name_map, active)
        found.extend(price_hits)
        notes.extend(price_notes)
    else:
        notes.append("价格异动：没有个股行情数据，未检测")

    if industry_bars:
        # 行业只按**只数**计数，不是权重——持仓明细里没有行业权重，
        # 所以这里只用来排「哪些行业出现的次数多」，不能当占比解读。
        industry_counts: dict[str, float] = {}
        for industry in (industry_map or {}).values():
            if industry:
                industry_counts[industry] = industry_counts.get(industry, 0.0) + 1.0
        industry_hits, industry_notes = _detect_industry(industry_bars, industry_counts, active)
        found.extend(industry_hits)
        notes.extend(industry_notes)
    else:
        notes.append("行业异动：没有行业日线数据，未检测")

    if notices:
        allowed = {str(fund_code).zfill(6)} if fund_code else set()
        allowed |= {str(code).zfill(6) for code in (holding_codes or [])}
        notice_hits, notice_notes = _detect_notice(
            notices, allowed, name_map, active, notice_window_label
        )
        found.extend(notice_hits)
        notes.extend(notice_notes)
    else:
        notes.append("公告异动：没有公告数据，未检测")

    if weights:
        found, dropped = _apply_impact_floor(found, weights, min_impact, min_weight_for_notice)
        if dropped:
            notes.append(
                f"已过滤 {dropped} 条对组合影响不足的异动"
                f"（个股涨跌幅 × 权重 < {min_impact:.1%}，公告按权重 < "
                f"{min_weight_for_notice:.0%} 判定）"
            )

    return tuple(found), tuple(notes)


def _apply_impact_floor(
    found: list[Anomaly],
    weights: Mapping[str, float],
    min_impact: float,
    min_weight_for_notice: float,
) -> tuple[list[Anomaly], int]:
    """按「对组合的实际影响」过滤异动。

    不按绝对权重一刀切：同样是涨停，10% 权重的持仓影响 1%，0.9% 的只有 9bp，
    前者要报、后者不该占位置。公告没有幅度，退化为权重下限。
    """
    kept: list[Anomaly] = []
    dropped = 0
    for item in found:
        weight = float(weights.get(item.code, 0.0) or 0.0)
        if item.kind == "notice":
            keep = weight >= min_weight_for_notice
        elif item.kind == "price":
            keep = abs(float(item.value)) * weight >= min_impact
        else:  # 行业异动按行业聚合，没有单股权重
            keep = True
        if keep:
            kept.append(item)
        else:
            dropped += 1
    return kept, dropped
