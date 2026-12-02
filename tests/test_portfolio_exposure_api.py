"""组合行业暴露接口测试（#36 验收）。

假服务不访问网络：每只基金披露一只食品饮料 10%，组合权重各 50%。
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from data_pipeline.sources.akshare_source import SourceUnavailable
from tests.conftest import make_client, review
from tests.fakes import FailingService, FakeService


def test_exposure_only_returned_when_requested(client: TestClient) -> None:
    assert review(client)["exposure"] is None


def test_exposure_aggregates_disclosure_weights(client: TestClient) -> None:
    exposure = review(client, ["returns", "exposure"])["exposure"]

    assert exposure is not None
    industries = {item["industry"]: item["weight"] for item in exposure["industries"]}
    assert industries == pytest.approx({"食品饮料": 0.1})
    assert exposure["coverage"] == pytest.approx(0.1)
    assert exposure["uncovered"] == pytest.approx(0.9)
    assert exposure["coverage"] + exposure["uncovered"] == pytest.approx(
        1 - exposure["cash_weight"]
    )
    assert {item["quarter"] for item in exposure["funds"]} == {"2026年1季度股票投资明细"}


def test_exposure_marks_unavailable_fund() -> None:
    with make_client(FailingService({"003095"})) as client:
        exposure = review(client, ["returns", "exposure"])["exposure"]

    funds = {item["fund_code"]: item for item in exposure["funds"]}
    assert funds["003095"]["available"] is False
    assert funds["003095"]["coverage"] == pytest.approx(0.0)
    # 只有 110022 的 50% × 10% 进覆盖，剩下 95% 是未覆盖
    assert exposure["coverage"] == pytest.approx(0.05)
    assert exposure["uncovered"] == pytest.approx(0.95)


def test_exposure_reports_unmapped_weight(client: TestClient) -> None:
    """验收：行业权重之和不超过组合股票权重，差额可解释。

    接口要给出 unmapped_weight，「落到行业上的权重」才算得出来；
    假服务披露的食品饮料有行业映射，所以未映射为 0。
    """
    exposure = review(client, ["returns", "exposure"])["exposure"]

    assert exposure["unmapped_weight"] == pytest.approx(0.0)
    mapped = exposure["coverage"] - exposure["unmapped_weight"]
    stock_weight = 1 - exposure["cash_weight"]
    assert mapped <= stock_weight + 1e-9
    assert mapped + exposure["unmapped_weight"] + exposure["uncovered"] == pytest.approx(
        stock_weight
    )


class _NoIndustryService(FakeService):
    """申万映射整体不可用：实测该源会返回空数据，属于已知降级路径。"""

    def get_industry_map(self, codes):
        raise SourceUnavailable("申万行业接口返回空数据")


def test_exposure_degrades_to_unmapped_when_industry_source_down() -> None:
    """行业映射挂掉不等于暴露消失：整块归入未映射组，对账照样成立。

    这条路径此前只有实现没有测试。降级的原则是「宁可标未映射，不要假装覆盖」——
    把权重藏进 uncovered 会让人误以为是数据缺口，而实际是映射缺口。
    """
    with make_client(_NoIndustryService()) as client:
        body = review(client, ["returns", "exposure"])

    exposure = body["exposure"]
    assert exposure is not None

    # 全部权重归入未映射组，不留一条行业明细
    assert [item["industry"] for item in exposure["industries"]] == [
        exposure["industries"][0]["industry"]
    ]
    assert "未映射" in exposure["industries"][0]["industry"]
    assert exposure["unmapped_weight"] == pytest.approx(exposure["coverage"])

    # 对账恒等式不受降级影响
    stock_weight = 1 - exposure["cash_weight"]
    assert exposure["coverage"] + exposure["uncovered"] == pytest.approx(stock_weight)

    # 降级原因必须写在 errors 里，不能悄悄发生
    assert any("行业映射不可用" in item for item in body["errors"])
