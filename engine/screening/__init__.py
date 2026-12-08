"""异动检测包：价格、行业、公告三类已实现；量能、相对两类未实现。

**破坏性变更（v0.6）**：`detect_anomalies` 的返回值从
`tuple[Anomaly, ...]` 改为 `tuple[tuple[Anomaly, ...], tuple[str, ...]]`，
即 `(异动记录, 口径说明)`。调用方按旧签名写会拿到两个元素却当成异动列表遍历。

参数也从「只有 quotes」扩成关键字参数（names / industry_map / industry_bars /
notices / fund_code / holding_codes / notice_window_label），全部可选，
缺哪类数据就跳过哪类检测并在说明里点名。

仓库内调用点已同步（api/routes/portfolio.py、plugins/screening_anomaly、
各测试）；跨仓库或第三方如果直接依赖本模块，需要按新签名改。
"""

from engine.screening.core import detect_anomalies
from engine.screening.types import Anomaly, AnomalyRule

__all__ = ["Anomaly", "AnomalyRule", "detect_anomalies"]
