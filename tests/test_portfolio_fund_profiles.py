"""组合响应里的风格画像接入测试（v0.9 M3，issue #50）。

纯函数口径在 ``test_fund_profile.py`` 与 ``test_fund_profile_benchmark.py``。
这里只测**接线**：

- 画像始终返回，不受 ``include`` 影响（风控适配卡不能因为没勾 exposure 就拿不到）
- 持仓没取时集中度给 ``null``，不为画像新增抓取
- 类型取**名录**口径，不是 ``get_fund`` 的雪球口径
- 净值不可用时 ``risk_level`` 为 ``null``，且不重复报错
"""

from __future__ import annotations

from typing import Any

from data_pipeline.sources.akshare_source import SourceUnavailable
from tests.conftest import make_client, review
from tests.fakes import FakeService


class ProfileService(FakeService):
    """名录口径给「股票型」，雪球口径给「股票型-普通」——两者故意不同。

    权益敞口映射表按名录建；如果实现误用了 ``get_fund`` 的类型，
    敞口会落到「未知」，下面的断言就会失败。
    """

    def get_fund_type(self, code: str) -> str:  # type: ignore[override]
        return "股票型"

    def get_fund(self, code: str) -> dict[str, Any]:
        return {**super().get_fund(code), "type": "股票型-普通"}


class NavUnavailableService(ProfileService):
    """一只基金净值不可用，其余正常。"""

    def get_nav_adjusted(self, code: str, month: str | None = None):
        if code == "003095":
            raise SourceUnavailable("净值源不可用")
        return super().get_nav_adjusted(code, month)


def test_profiles_returned_without_exposure() -> None:
    """include 只要 returns：画像仍要返回，集中度为 null。"""
    client = make_client(ProfileService())
    data = review(client, include=["returns"])

    profiles = {p["fund_code"]: p for p in data["fund_profiles"]}
    assert set(profiles) == {"110022", "003095"}
    for profile in profiles.values():
        assert profile["holding_concentration"] is None
        assert profile["holding_concentration_band"] is None


def test_concentration_present_when_holdings_fetched() -> None:
    client = make_client(ProfileService())
    data = review(client, include=["returns", "exposure"])

    for profile in data["fund_profiles"]:
        assert profile["holding_concentration"] is not None
        assert profile["holding_concentration"]["top10_weight"] > 0
        assert profile["holding_concentration_band"] in {"low", "mid", "high"}


def test_type_comes_from_catalog_not_xueqiu() -> None:
    """回归：敞口必须来自名录类型。

    雪球的「股票型-普通」不在映射表里，用它会得到 null。
    """
    client = make_client(ProfileService())
    data = review(client, include=["returns"])

    for profile in data["fund_profiles"]:
        assert profile["equity_exposure"] == 0.90, (
            "敞口应来自名录口径的「股票型」；落到 null 说明用了 get_fund 的雪球类型"
        )
        assert profile["equity_source"] == "type_estimate"


def test_short_history_gives_null_risk_level() -> None:
    """FakeService 只给两个净值点，远不足 200 个交易日。"""
    client = make_client(ProfileService())
    data = review(client, include=["returns"])

    for profile in data["fund_profiles"]:
        assert profile["risk_level"] is None
        assert profile["risk_basis"]["days"] < 200
        assert profile["risk_basis"]["vol"] is None


def test_unavailable_nav_gives_null_level_without_extra_error() -> None:
    """净值不可用：risk_level 为 null、敞口照常给、不重复报错。"""
    client = make_client(NavUnavailableService())
    data = review(client, include=["returns"])

    profiles = {p["fund_code"]: p for p in data["fund_profiles"]}
    assert set(profiles) == {"110022", "003095"}

    broken = profiles["003095"]
    assert broken["risk_level"] is None
    assert broken["risk_basis"]["days"] == 0
    # 敞口来自类型，与净值无关，必须照常给——给 null 会把基金排除在权益合计之外
    assert broken["equity_exposure"] == 0.90

    healthy = profiles["110022"]
    assert healthy["equity_exposure"] == 0.90

    nav_errors = [e for e in data["errors"] if "003095" in e and "净值" in e]
    assert len(nav_errors) == 1, f"净值不可用应只报一条，实际 {nav_errors}"


def test_profiles_cover_every_fund_in_weights() -> None:
    client = make_client(ProfileService())
    data = review(client, include=["returns"], weights={"110022": 1.0})
    assert [p["fund_code"] for p in data["fund_profiles"]] == ["110022"]
