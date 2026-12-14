"""风险档位的真实数据基准（v0.9 M3，issue #50）。

夹具：`tests/fixtures/fund_profile_benchmark.json`——四只基金近 1 年的复权净值指数，
窗口为 2025-11-30 ~ 2026-11-30（2026-11 回顾），各 242 个交易日。

**只断言档位，不断言波动率数值**：窗口微调会让数值漂移，档位是稳定的。
把具体数值写进断言会把实现细节固化成契约。

110022 是唯一走到回撤校正路径的样本：波动率 16.18% 落 R3，
回撤 −27.31% 超 R3 的 20% 上限 → 升 R4。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from engine.portfolio.fund_profile import (
    MIN_TRADING_DAYS,
    build_fund_profile,
    risk_level,
)

FIXTURE = Path(__file__).parent / "fixtures" / "fund_profile_benchmark.json"
PAYLOAD = json.loads(FIXTURE.read_text(encoding="utf-8"))
MONTH = PAYLOAD["month"]
FUNDS = PAYLOAD["funds"]


def _points(code: str) -> list[dict]:
    entry = FUNDS[code]
    return [
        {"date": date, "total_return_index": index}
        for date, index in zip(entry["dates"], entry["total_return_index"], strict=True)
    ]


@pytest.mark.parametrize("code", sorted(FUNDS))
def test_benchmark_risk_level(code: str) -> None:
    """四只基准基金必须落在验收预期的档位上。"""
    level, _ = risk_level(_points(code), month=MONTH)
    assert level == FUNDS[code]["expected_risk_level"], (
        f"{code} 档位不符：期望 R{FUNDS[code]['expected_risk_level']}，实际 R{level}"
    )


def test_window_has_enough_trading_days() -> None:
    """夹具必须真的有足够点数，否则测试是空转。"""
    for code, entry in FUNDS.items():
        assert len(entry["dates"]) >= MIN_TRADING_DAYS, f"{code} 点数不足"


def test_110022_is_promoted_by_drawdown_correction() -> None:
    """回撤校正路径被真实数据覆盖：波动率落 R3，回撤超限 → R4。

    这条断言是本模块最重要的一条——没有它，「回撤校正」写了也可能从没生效。
    """
    level, basis = risk_level(_points("110022"), month=MONTH)
    assert basis["vol"] < 0.20, "波动率应在 R3 区间（10%–20%）"
    assert basis["max_drawdown"] < -0.20, "回撤应超过 R3 的 20% 上限"
    assert level == 4, "应被回撤校正上调到 R4"


def test_benchmark_equity_exposure_matches_type() -> None:
    """夹具里的类型来自名录，敞口必须都能查到（否则说明用了另一套标签）。"""
    for code, entry in FUNDS.items():
        profile = build_fund_profile(code, _points(code), None, entry["type"], month=MONTH)
        assert profile["equity_exposure"] is not None, (
            f"{code} 的类型「{entry['type']}」没查到敞口——多半是传了雪球口径的类型而不是名录口径"
        )


def test_benchmark_levels_span_the_scale() -> None:
    """四只基准应覆盖 R1/R2/R4/R5；若全落在同一档，说明阈值写错了。"""
    levels = {FUNDS[code]["expected_risk_level"] for code in FUNDS}
    assert levels == {1, 2, 4, 5}
