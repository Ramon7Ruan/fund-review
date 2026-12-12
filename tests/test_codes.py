"""证券代码归一的测试（v0.9.4）。

早先所有代码统一 `zfill(6)`，把港美代码改写成**另一只 A 股**：

    00700（腾讯）→ 000700（模塑科技）
    AAPL         → 00AAPL

后果分两种：多数取不到行情；少数「补零后正好是真实 A 股」时会拿到
另一只股票的行情而不报错——静默算错，比报错更糟。
"""

from __future__ import annotations

import pytest

from engine.codes import is_a_share, normalize_security_code


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        # A 股 6 位：不动
        ("600519", "600519"),
        ("000001", "000001"),
        # 港股 5 位：**不能**补零
        ("00700", "00700"),
        ("09988", "09988"),
        # 美股字母：大写保留
        ("aapl", "AAPL"),
        ("NVDA", "NVDA"),
        # A 股短码（数据源丢失前导零）：补到 6 位
        ("1", "000001"),
        ("2594", "002594"),
        # 空值
        ("", ""),
        (None, ""),
    ],
)
def test_normalize_keeps_market_conventions(raw, expected) -> None:
    assert normalize_security_code(raw) == expected


def test_hk_code_is_not_turned_into_an_a_share() -> None:
    """回归：00700（腾讯）不能被补成 000700（模塑科技）。"""
    assert normalize_security_code("00700") != "000700"


def test_is_a_share_only_for_six_digit_numeric() -> None:
    assert is_a_share("600519")
    assert not is_a_share("00700")
    assert not is_a_share("AAPL")
    assert not is_a_share("00001")


def test_short_a_share_is_normalized_then_recognized() -> None:
    """短码先归一再看市场：`1` → `000001` 是 A 股。"""
    assert is_a_share(normalize_security_code("1"))
