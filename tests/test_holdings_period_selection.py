"""持仓选期口径的测试（v0.9.1）。

审查发现的缺陷：`get_holdings` 取 `rows[0]` 当最新一期，而数据源按季度**升序**
返回，于是永远拿到当年最旧的一期——十一月回顾用的是年初持仓，
分项合计与组合收益完全脱节（002910 曾因此出现 −16.5% 的假残差）。

同时补上另一个之前不存在的约束：选期必须带月份上限。季报在季末之后才披露，
一月回顾用当年 Q1 等于用了**尚未发生**的持仓。

本文件三个层面都测：纯函数、取数层、以及「顺序无关」这条不变量。
"""

from __future__ import annotations

import pytest

from data_pipeline.cache.store import MemoryCache
from data_pipeline.fallback import SourceChain
from data_pipeline.fund_store import FundDataStore
from data_pipeline.service import DataService
from data_pipeline.sources.akshare_source import SourceUnavailable
from engine.holdings import (
    build_periods,
    period_end_month,
    select_period_for_month,
    top_positions,
)


def _quarter_rows(quarter: str, weights: list[float], start_code: int = 600000) -> list[dict]:
    return [
        {
            "code": f"{start_code + i:06d}",
            "name": f"标的{i}",
            "weight": weight,
            "quarter": quarter,
        }
        for i, weight in enumerate(weights)
    ]


def _fail(*args):
    raise SourceUnavailable("offline")


def _service(tmp_path, holdings_by_year: dict[str, list[dict]]):
    """构造一个能按年份返回持仓的服务；不存在的年份视为不可用。"""

    def fetch_holdings(code, year):  # noqa: ARG001
        rows = holdings_by_year.get(str(year))
        if not rows:
            raise SourceUnavailable(f"{year} 无数据")
        return rows

    return DataService(
        cache=MemoryCache(),
        fund_store=FundDataStore(tmp_path / "fund.db"),
        nav_chain=SourceChain("净值", [("remote", _fail)]),
        holdings_chain=SourceChain("持仓", [("remote", fetch_holdings)]),
    )


# ---------- 纯函数：季末月与选期 ----------


def test_period_end_month_maps_quarter_to_month() -> None:
    assert period_end_month("2026年1季度股票投资明细") == "2026-03"
    assert period_end_month("2026年2季度股票投资明细") == "2026-06"
    assert period_end_month("2026年3季度股票投资明细") == "2026-09"
    assert period_end_month("2026年4季度股票投资明细") == "2026-12"
    assert period_end_month("看不懂的期次") == ""


def test_select_period_takes_latest_quarter_not_before_month() -> None:
    """十一月回顾必须取 Q3：Q4 的持仓要到 12 月末才成立。"""
    periods = build_periods(
        _quarter_rows("2026年1季度股票投资明细", [0.1])
        + _quarter_rows("2026年2季度股票投资明细", [0.1])
        + _quarter_rows("2026年3季度股票投资明细", [0.1])
        + _quarter_rows("2026年4季度股票投资明细", [0.1])
    )
    picked = select_period_for_month(periods, "2026-11")
    assert picked is not None
    assert picked.quarter == "2026年3季度股票投资明细"


def test_select_period_excludes_future_quarter() -> None:
    """一月回顾时当年 Q1 尚未发生（3 月末才成立），不能选。"""
    periods = build_periods(_quarter_rows("2026年1季度股票投资明细", [0.1]))
    assert select_period_for_month(periods, "2026-01") is None


def test_select_period_prefers_q3_when_month_is_q3_end() -> None:
    """9 月回顾：Q3 的季末就是 9 月末，可以选。"""
    periods = build_periods(_quarter_rows("2026年3季度股票投资明细", [0.1]))
    assert select_period_for_month(periods, "2026-09") is not None


# ---------- 取数层：顺序无关 ----------


def test_get_holdings_picks_latest_quarter_regardless_of_row_order(tmp_path) -> None:
    """**回归用例**：数据源按升序返回时，不能把 Q1 当最新。

    这正是原缺陷的形状——`rows[0]` 是 Q1，被当成「最新一期」。
    """
    ascending = (
        _quarter_rows("2026年1季度股票投资明细", [0.3])
        + _quarter_rows("2026年2季度股票投资明细", [0.25])
        + _quarter_rows("2026年3季度股票投资明细", [0.2])
    )
    service = _service(tmp_path, {"2026": ascending})

    rows, meta = service.get_holdings("110022", "2026", "2026-11")

    assert meta["quarter"] == "2026年3季度股票投资明细"
    assert meta["quarter_end"] == "2026-09"
    assert len(rows) == 1
    assert rows[0]["weight"] == pytest.approx(0.2)
    service.close()


def test_get_holdings_refuses_future_quarter(tmp_path) -> None:
    """二月回顾时当年 Q1 尚未成立（3 月末），上一年也没数据 → 给空，不拿未来数据顶。"""
    service = _service(tmp_path, {"2026": _quarter_rows("2026年1季度股票投资明细", [0.3])})

    rows, meta = service.get_holdings("110022", "2026", "2026-02")

    assert rows == []
    assert meta["count"] == 0
    assert meta["quarter"] == ""
    service.close()


def test_get_holdings_uses_only_available_quarter_when_stale(tmp_path) -> None:
    """只有 Q1 时，十一月回顾就用 Q1——它是「旧但合法」的一期。

    这一点和原缺陷的区别在于：`meta.quarter` 会如实告诉调用方这是哪一期，
    界面据此显示期次，不会把年初持仓当成当季持仓。
    """
    service = _service(tmp_path, {"2026": _quarter_rows("2026年1季度股票投资明细", [0.3])})

    rows, meta = service.get_holdings("110022", "2026", "2026-11")

    assert meta["quarter"] == "2026年1季度股票投资明细"
    assert meta["quarter_end"] == "2026-03"
    assert len(rows) == 1
    service.close()


def test_get_holdings_rolls_back_a_year_in_q1(tmp_path) -> None:
    """一月回顾要用上一年 Q4：本年度的 Q1 尚未结束。

    这是跨年场景，原实现完全没处理，会返回空持仓并静默降级。
    """
    service = _service(
        tmp_path,
        {
            "2026": _quarter_rows("2026年1季度股票投资明细", [0.3]),
            "2025": _quarter_rows("2025年4季度股票投资明细", [0.4]),
        },
    )

    rows, meta = service.get_holdings("110022", "2026", "2026-01")

    assert meta["quarter"] == "2025年4季度股票投资明细"
    assert meta["period_year"] == "2025"
    assert meta["quarter_end"] == "2025-12"
    assert len(rows) == 1
    service.close()


def test_get_holdings_truncates_full_disclosure_to_top_ten(tmp_path) -> None:
    """年报/中报披露全持仓，统一截到前十大，否则与季报不可比、抓取量翻几倍。"""
    full = _quarter_rows("2026年3季度股票投资明细", [0.01 * (i + 1) for i in range(23)])
    service = _service(tmp_path, {"2026": full})

    rows, meta = service.get_holdings("110022", "2026", "2026-11")

    assert len(rows) == 10
    assert meta["count"] == 10
    weights = [row["weight"] for row in rows]
    assert weights == sorted(weights, reverse=True)
    assert weights[0] == pytest.approx(0.23)
    service.close()


def test_get_holdings_returns_all_when_chain_unavailable(tmp_path) -> None:
    """链上全挂时退回本地导入快照；快照不带 quarter，不能被选期过滤掉。"""
    service = _service(tmp_path, {})
    service.import_holdings_csv(
        "fund_code,as_of,stock_code,stock_name,weight\n110022,2026-10-30,600519,贵州茅台,0.1\n"
    )

    # 快照窗口按自然月取，as_of=2026-10-30 落在 10 月
    rows, meta = service.get_holdings("110022", "2026", "2026-10")

    assert meta["source"] == "local_import"
    assert [row["code"] for row in rows] == ["600519"]
    service.close()


# ---------- 不变式：前十大口径 ----------


def test_top_positions_is_stable_and_capped() -> None:
    positions = [{"code": str(i), "weight": 0.01 * (i + 1)} for i in range(15)]
    picked = top_positions(positions)
    assert len(picked) == 10
    assert [p["weight"] for p in picked] == sorted((p["weight"] for p in positions), reverse=True)[
        :10
    ]
