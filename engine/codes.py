"""证券代码归一。

A 股、港股、美股的代码写法不同，**只有 A 股短码需要补零**：

- A 股：6 位数字（`600519`、`000001`）
- 港股：5 位数字（`00700` 腾讯、`09988` 阿里）
- 美股：字母（`AAPL`、`NVDA`）

早先一律 `str(code).zfill(6)`，于是港美代码被改写成**另一只 A 股**：

    00700（腾讯）→ 000700（模塑科技）
    AAPL         → 00AAPL（不存在的代码）

后果分两种：多数是取不到行情（报错或 missing），少数「补零后正好是真实
A 股代码」时会拿到**另一只股票**的行情而不报错——静默算错，比报错更糟。
"""

from __future__ import annotations


def normalize_security_code(value: object) -> str:
    """把一个代码归一到可比较的形式。

    规则按市场区分，不再无条件补零：

    - 含字母 → 视为美股/其他字母代码，原样返回（转大写）
    - 5 位数字 → 视为港股，原样返回
    - 6 位数字 → A 股/场内，原样返回
    - 更短的数字 → 视为 A 股短码（如 `1` 表示 `000001`），补零到 6 位
    """
    code = str(value or "").strip()
    if not code:
        return ""
    if any(ch.isalpha() for ch in code):
        return code.upper()
    if not code.isdigit():
        return code
    if len(code) < 5:
        return code.zfill(6)
    return code


def is_a_share(code: str) -> bool:
    """是否为 A 股 6 位数字代码。港股、美股、短码都返回 False。"""
    return len(code) == 6 and code.isdigit()
