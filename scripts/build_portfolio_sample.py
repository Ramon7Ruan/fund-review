"""用 tests/fixtures 的真实样本生成组合报告样例（供桌面交付物展示）。

不联网、不启动后端：直接按 /api/portfolio/review 的响应结构组装快照，
交给 api.report.render_portfolio 渲染，与页面导出走的是同一条路径。

用法：
    python scripts/build_portfolio_sample.py <out.html>          # 真实样本：三只基金都可用
    python scripts/build_portfolio_sample.py <out.html> --demo   # 演示样本：一只不可用 + 出现未映射
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from api.report import render_portfolio  # noqa: E402
from engine.portfolio import compute_portfolio_exposure  # noqa: E402
from engine.returns import compute_portfolio_curve, compute_portfolio_return  # noqa: E402

FIXTURES = ROOT / "tests" / "fixtures"
MONTH = "2026-10"
WEIGHTS = {"110022": 0.4, "003095": 0.4, "519674": 0.2}
DEMO_DOWN = "519674"
DEMO_UNMAPPED = "000568"  # 演示未映射：把这只的行业映射抹掉


def main(out: Path, demo: bool) -> None:
    funds = json.loads((FIXTURES / "funds.json").read_text(encoding="utf-8"))
    industry_map = json.loads((FIXTURES / "industry_map.json").read_text(encoding="utf-8"))
    mapping = dict(industry_map["map"])
    if demo:
        mapping.pop(DEMO_UNMAPPED, None)

    index_map = {code: item["nav_total_return"] for code, item in funds.items()}
    errors: list[str] = []
    if demo:
        # 演示「单只净值抓取失败」：该基金不参与收益与曲线，权重进 unavailable_weight
        index_map.pop(DEMO_DOWN)
        errors.append(f"{DEMO_DOWN} 净值不可用：数据源超时")

    result = compute_portfolio_return(WEIGHTS, index_map, MONTH)
    curve = compute_portfolio_curve(WEIGHTS, index_map, MONTH, total_return=result.total_return)

    holdings_map = {
        code: [dict(row) for row in item["holdings"]]
        for code, item in funds.items()
        if code in index_map or demo
    }
    quarters = {code: item["disclosure_quarter"] for code, item in funds.items()}
    for rows in holdings_map.values():
        for row in rows:
            row["industry"] = mapping.get(str(row["code"]), "") or ""

    unavailable = {item.fund_code for item in result.contributions if not item.available}
    exposure = compute_portfolio_exposure(
        WEIGHTS,
        holdings_map,
        quarters=quarters,
        unavailable=unavailable,
        cash_weight=result.cash_weight,
    )

    meta: dict[str, object] = {
        "include": ["returns", "curve", "exposure"],
        "fetch": {
            "requested": len(WEIGHTS),
            "completed": len(WEIGHTS) - len(unavailable),
            "failed": len(unavailable),
        },
        "holdings": {},
        "industry_map": {
            "source": industry_map["source"],
            "as_of": industry_map["as_of"],
            "mapped": len(mapping),
            "requested": len(mapping) + (1 if demo else 0),
        },
    }
    holdings_meta: dict[str, object] = {}
    for code, item in funds.items():
        meta[code] = {
            "source": "akshare.eastmoney",
            "dividend_source": "akshare.eastmoney",
            "cached": True,
        }
        holdings_meta[code] = {
            "source": "akshare.eastmoney",
            "quarter": item["disclosure_quarter"],
            "count": len(item["holdings"]),
        }
    meta["holdings"] = holdings_meta

    snapshot = {
        "month": MONTH,
        "status": result.status,
        "weights": result.weights,
        "total_return": result.total_return,
        "contributions": [
            {
                "fund_code": item.fund_code,
                "weight": item.weight,
                "period_return": item.period_return,
                "contribution": item.contribution,
                "available": item.available,
            }
            for item in result.contributions
        ],
        "cash_weight": result.cash_weight,
        "unavailable_weight": result.unavailable_weight,
        "residual_return": result.residual_return,
        "notes": [
            *result.notes,
            *curve.notes,
            *exposure.notes,
            f"抓取完成 {meta['fetch']['completed']}/{len(WEIGHTS)}，失败 {len(unavailable)}",
        ],
        "errors": errors,
        "meta": meta,
        "curve": {
            "points": [{"date": point.date, "index": point.index} for point in curve.points],
            "total_return": curve.total_return,
            "max_drawdown": curve.max_drawdown,
            "filled_days": list(curve.filled_days),
            "start": curve.start,
            "end": curve.end,
            "unavailable_weight": curve.unavailable_weight,
            "notes": list(curve.notes),
        },
        "exposure": {
            "industries": [
                {"industry": item.industry, "weight": item.weight} for item in exposure.industries
            ],
            "coverage": exposure.coverage,
            "uncovered": exposure.uncovered,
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
        },
    }

    out.write_text(render_portfolio(snapshot), encoding="utf-8")
    mapped = exposure.coverage - exposure.unmapped_weight
    print(f"[{'演示' if demo else '真实'}样本] 组合收益 {result.total_return * 100:.4f}%")
    print(f"  曲线末值 {curve.points[-1].index:.6f}  最大回撤 {curve.max_drawdown * 100:.2f}%")
    print(
        f"  覆盖 {exposure.coverage * 100:.2f}%  未映射 {exposure.unmapped_weight * 100:.2f}%"
        f"  落到行业 {mapped * 100:.2f}%  未覆盖 {exposure.uncovered * 100:.2f}%"
        f"  不可用 {result.unavailable_weight * 100:.2f}%"
    )
    print(f"  写出 {out}（{out.stat().st_size} 字节）")


if __name__ == "__main__":
    args = [item for item in sys.argv[1:] if not item.startswith("--")]
    target = Path(args[0]) if args else ROOT / "portfolio-sample.html"
    main(target, "--demo" in sys.argv)
