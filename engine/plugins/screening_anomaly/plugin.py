"""异动清单插件。

按来源类型分三级窗口检测（v0.6 方案 A）：价格 1 月、行业 1 季度、公告 1 年。
数据全部来自 `ctx.data`，本插件不发起任何请求。

缺数据时降级说明原因，不返回空 `data` 假装成功——「没有检测到」和
「没检测」是两件事，说明里必须能区分。
"""

from __future__ import annotations

from dataclasses import asdict

from engine.attribution.events import DISCLAIMER
from engine.codes import normalize_security_code
from engine.runtime import AlgorithmPlugin, PluginContext, PluginResult
from engine.screening import detect_anomalies


def run(ctx: PluginContext) -> PluginResult:
    holdings = ctx.data.get("holdings") or []
    codes = [normalize_security_code(row.get("code")) for row in holdings if row.get("code")]
    names = {
        normalize_security_code(row.get("code")): str(row.get("name", ""))
        for row in holdings
        if row.get("code")
    }

    # 基金内权重：异动要按对组合的影响筛，低权重持仓的涨跌不该占位置
    weights = {
        normalize_security_code(row.get("code")): float(row.get("weight") or 0.0)
        for row in holdings
        if row.get("code")
    }

    found, notes = detect_anomalies(
        quotes=ctx.data.get("quotes") or None,
        names=names,
        industry_map=ctx.data.get("industry_map") or None,
        industry_bars=ctx.data.get("industry_bars") or None,
        notices=ctx.data.get("events_yearly") or None,
        fund_code=str(ctx.fund.get("code", "")),
        holding_codes=codes,
        weights=weights,
    )

    if not found:
        # 没有异动不等于检测失败：说明里已经写了各类的检测情况。
        # 免责声明两个分支都要给——「本期无异动」同样不能当投资建议读。
        return PluginResult(
            status="ready",
            data={"anomalies": [], "count": 0},
            notes=(*notes, "本期未检出异动", DISCLAIMER),
        )

    return PluginResult(
        status="ready",
        data={
            "anomalies": [asdict(item) for item in found],
            "count": len(found),
        },
        notes=(*notes, DISCLAIMER),
    )


PLUGIN = AlgorithmPlugin(
    id="screening.anomaly",
    title="异动清单",
    run=run,
    version="0.6.0",
    status="ready",
    description="按价格（1 月）、行业（1 季度）、公告（1 年）三级窗口筛选异动",
    inputs="quotes / industry_map / industry_bars / events_yearly / holdings",
    outputs="Anomaly[{code, name, date, kind, value, note, window, source, url}]",
    owner="Ramon",
    tags=("screening",),
)
