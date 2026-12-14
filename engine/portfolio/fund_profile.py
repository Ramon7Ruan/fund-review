"""基金风格画像的三项指标（v0.9 M3，issue #50）。

纯函数：不抓数、不读缓存、不依赖 ``DataService``。输入是已经取好的
复权净值指数与披露持仓，输出是一个 dict。

三项指标：

| 指标 | 口径 | 数据 |
|---|---|---|
| 风险等级 | 近 1 年年化波动率，并用同期最大回撤校正 | 复权净值指数 |
| 权益敞口 | 按基金类型估算（见 ``equity_exposure_map``） | 名录类型 |
| 持仓集中度 | 前十大权重合计、前三大行业占已映射权重 | 披露持仓 |

**风险等级必须用复权净值指数**（``total_return_index``），不能用户值净值：
除息日单位净值会假性下跌，把波动率和回撤都算大。

**窗口以回顾月末为终点**向前 365 天，不能用「最近 N 个点」——用户回顾历史月份时，
全历史里包含该月之后的数据，会把未来数据算进波动率。
（v0.9.1 的持仓选期犯过同一类错误。）
"""

from __future__ import annotations

import calendar
import statistics
from collections.abc import Mapping, Sequence
from datetime import date, timedelta
from typing import Any

from engine.portfolio.equity_exposure_map import equity_exposure_of

#: 年化换算用的交易日数
TRADING_DAYS_PER_YEAR = 252

#: 风险档上下界：``(波动率上限, 档位)``，升序。超过最后一条即 R5。
RISK_BANDS: tuple[tuple[float, int], ...] = (
    (0.03, 1),
    (0.10, 2),
    (0.20, 3),
    (0.30, 4),
)

#: 各档的最大回撤上限。波动率落在某档但回撤超过该档上限时上调一档。
#: R5 没有上限（实测高波主题基金回撤到 −50%），不再上调。
DRAWDOWN_CAPS: dict[int, float] = {1: 0.03, 2: 0.10, 3: 0.20, 4: 0.30}

#: 少于这个交易日数不评级：历史太短，波动率不可靠。
MIN_TRADING_DAYS = 200

#: 窗口长度（自然日）
WINDOW_DAYS = 365

#: 集中度分档边界：``(上限, 档)``
CONCENTRATION_BANDS: tuple[tuple[float, str], ...] = ((0.40, "low"), (0.60, "mid"))


def _month_end(month: str) -> date:
    year, number = (int(part) for part in str(month).split("-")[:2])
    return date(year, number, calendar.monthrange(year, number)[1])


def window_bounds(month: str) -> tuple[str, str]:
    """回顾月对应的窗口 ``[月末 − 365 天, 月末]``（ISO 字符串，闭区间）。"""
    end = _month_end(month)
    return (end - timedelta(days=WINDOW_DAYS)).isoformat(), end.isoformat()


def _window_points(points: Sequence[Mapping[str, Any]], month: str) -> list[dict[str, Any]]:
    """按窗口过滤，**保持数据源原样的键名**（``total_return_index``）。

    不在这里改键名，是为了让 ``annualized_volatility`` / ``max_drawdown``
    能直接吃 ``service.get_nav_adjusted`` 的输出，不必先转换一层。
    """
    start, end = window_bounds(month)
    return [
        dict(point)
        for point in points
        if start <= str(point.get("date", "")) <= end
        and point.get("total_return_index") is not None
    ]


def annualized_volatility(points: Sequence[Mapping[str, Any]]) -> float | None:
    """日收益的样本标准差 × sqrt(252)。不足两个点返回 ``None``。

    **前提：``points`` 必须按日期升序。** 本函数不做排序——相邻配对是按列表
    顺序取的，乱序输入会变成随机配对，波动率静默算错且不会报错。调用链上
    ``get_nav_adjusted`` 已按日期升序返回，``_window_points`` 过滤时也不改变顺序。

    用样本标准差（``ddof=1``）。n≈250 时与总体标准差相差约 0.2%，
    实测不影响任何一只基准基金的档位。
    """
    values = [float(point["total_return_index"]) for point in points]
    # 长度故意差 1（相邻配对），所以显式 strict=False
    pairs = zip(values, values[1:], strict=False)
    returns = [later / earlier - 1.0 for earlier, later in pairs if earlier > 0]
    if len(returns) < 2:
        return None
    return statistics.stdev(returns) * (TRADING_DAYS_PER_YEAR**0.5)


def max_drawdown(points: Sequence[Mapping[str, Any]]) -> float | None:
    """窗口内复权指数的最大回撤（负数或 0）。不足两个点返回 ``None``。

    **前提：``points`` 必须按日期升序。** 回撤的定义依赖时间顺序——拿乱序的
    点算「峰值到谷底」会得到偏小甚至 0 的回撤，且不会报错。上游已保证升序。
    """
    values = [float(point["total_return_index"]) for point in points]
    if len(values) < 2:
        return None
    peak = values[0]
    worst = 0.0
    for value in values:
        peak = max(peak, value)
        worst = min(worst, value / peak - 1.0)
    return worst


def band_of(volatility: float) -> int:
    """年化波动率 → 原始档位（1–5），未做回撤校正。"""
    for upper, level in RISK_BANDS:
        if volatility < upper:
            return level
    return 5


def apply_drawdown_correction(level: int, drawdown: float) -> int:
    """回撤超过本档上限则上调一档；R5 不再上调。

    为什么需要：波动率会低估尾部风险。110022 的年化波动 16.18% 落 R3，
    但最大回撤 −27.31% 远超 R3 的 20% 上限——只看波动率会把它判得偏保守。
    """
    cap = DRAWDOWN_CAPS.get(level)
    if cap is None or abs(drawdown) <= cap:
        return level
    return min(level + 1, 5)


def risk_level(
    points: Sequence[Mapping[str, Any]], *, month: str
) -> tuple[int | None, dict[str, Any]]:
    """风险等级与计算依据。

    返回 ``(档位或 None, {vol, max_drawdown, days})``。
    窗口内不足 ``MIN_TRADING_DAYS`` 个交易日时档位为 ``None``，
    ``vol`` / ``max_drawdown`` 也一并给 ``None``——数据不足就是不足，
    不要按现有天数折算出一个不可靠的数。

    ``points`` 需按日期升序（下游的波动率与回撤都按列表顺序取相邻点）。
    """
    window = _window_points(points, month)
    days = len(window)
    basis: dict[str, Any] = {"vol": None, "max_drawdown": None, "days": days}
    if days < MIN_TRADING_DAYS:
        return None, basis

    volatility = annualized_volatility(window)
    drawdown = max_drawdown(window)
    if volatility is None or drawdown is None:
        return None, basis

    basis["vol"] = volatility
    basis["max_drawdown"] = drawdown
    return apply_drawdown_correction(band_of(volatility), drawdown), basis


def _concentration_band(value: float) -> str:
    for upper, name in CONCENTRATION_BANDS:
        if value < upper:
            return name
    return "high"


def holding_concentration(
    rows: Sequence[Mapping[str, Any]],
) -> tuple[dict[str, float | None] | None, str | None]:
    """基金**内部**的持仓集中度与分档。

    返回 ``({top10_weight, top3_industry_share}, band)``。

    - 没有持仓披露（债券/货币）→ ``(None, None)``，**不是 low**
    - 没有任何行业映射 → ``top3_industry_share`` 为 ``None``
    - 两项分档不一致时取**较高**一档：任一维度集中就是集中
    """
    if not rows:
        return None, None

    weights = [float(row.get("weight") or 0.0) for row in rows]
    # 先 round 再判档：权重来自披露数据（4 位小数），求和的浮点噪声不该翻转阈值。
    # Python 3.12 起 sum() 对 float 用补偿求和，3.11 是朴素累加——同样十份 0.04，
    # 3.13 得 0.4（判 mid），3.11 得 0.39999999999999997（判 low），CI 因此挂过。
    top10_weight = round(sum(weights), 6)

    by_industry: dict[str, float] = {}
    for row in rows:
        industry = str(row.get("industry") or "").strip()
        if industry:
            by_industry[industry] = by_industry.get(industry, 0.0) + float(row.get("weight") or 0.0)

    top3_share: float | None = None
    if by_industry:
        mapped_total = sum(by_industry.values())
        if mapped_total > 0:
            top3 = sorted(by_industry.values(), reverse=True)[:3]
            top3_share = round(sum(top3) / mapped_total, 6)

    bands = [_concentration_band(top10_weight)]
    if top3_share is not None:
        bands.append(_concentration_band(top3_share))
    # low < mid < high，取较高档
    order = {"low": 0, "mid": 1, "high": 2}
    band = max(bands, key=lambda name: order[name])

    return {"top10_weight": top10_weight, "top3_industry_share": top3_share}, band


def build_fund_profile(
    fund_code: str,
    index_points: Sequence[Mapping[str, Any]],
    holdings_rows: Sequence[Mapping[str, Any]] | None,
    fund_type: str | None,
    *,
    month: str,
) -> dict[str, Any]:
    """组装单只基金的画像。

    参数：
        fund_code: 基金代码。
        index_points: **全历史**复权净值指数，即 ``service.get_nav_adjusted(code)``
            的输出 ``[{date, total_return_index}]``，不需要预先按月过滤。
        holdings_rows: 披露持仓（前十大），没有则传 ``None`` 或空列表。
        fund_type: 名录类型字符串。
        month: 回顾月 ``YYYY-MM``，决定风险档的窗口终点。
    """
    level, basis = risk_level(index_points, month=month)
    concentration, band = holding_concentration(holdings_rows or [])
    return {
        "fund_code": fund_code,
        "risk_level": level,
        "risk_basis": basis,
        "equity_exposure": equity_exposure_of(fund_type),
        "equity_source": "type_estimate",
        "holding_concentration": concentration,
        "holding_concentration_band": band,
    }
