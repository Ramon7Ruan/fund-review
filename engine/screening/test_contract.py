"""异动检测包的契约测试。"""

from __future__ import annotations

import pytest

from engine.screening import Anomaly, AnomalyRule, core, detect_anomalies
from engine.screening._template import detect
from engine.screening.notice_rules import keep_notice


def test_default_thresholds() -> None:
    rule = AnomalyRule()
    assert rule.price_move_pct == 0.05
    assert rule.volume_ratio == 2.0
    assert rule.relative_pct == 0.04
    assert rule.industry_move_pct == 0.15
    assert rule.notice_max_per_code == 3


def test_anomaly_is_fact_only() -> None:
    anomaly = Anomaly(code="600519", name="贵州茅台", date="2026-10-15", kind="price", value=-0.062)
    assert anomaly.kind == "price"
    assert anomaly.note == ""
    # 新字段有默认值，旧构造方式不受影响
    assert anomaly.window == "1m"
    assert anomaly.source == ""
    assert anomaly.url == ""


def test_empty_input_returns_empty_result_with_notes() -> None:
    """没有数据时不抛错，返回空结果并说明缺了什么。"""
    found, notes = detect_anomalies()
    assert found == ()
    assert any("没有个股行情" in note for note in notes)
    assert any("没有行业日线" in note for note in notes)
    assert any("没有公告数据" in note for note in notes)


def test_unimplemented_kinds_are_documented() -> None:
    """量能与相对异动本轮未实现，必须在模块文档里写明，不能假装检测过。

    这句不再往每次调用的 notes 里追加——首页会看到重复噪音（审查报告 P3-2h），
    所以改成「文档里必须有、运行时不该有」。
    """
    doc = core.__doc__ or ""
    assert "量能" in doc and "相对" in doc and "未实现" in doc

    _, notes = detect_anomalies()
    assert not any("未实现" in note for note in notes)


def test_template_is_stub() -> None:
    with pytest.raises(NotImplementedError):
        detect({})


# ---------- 价格异动 ----------


def test_price_anomaly_detected_above_threshold() -> None:
    found, _ = detect_anomalies(
        quotes={
            "600519": [
                {"date": "2026-11-02", "close": 100.0},
                {"date": "2026-11-03", "close": 106.0},
            ]
        },
        names={"600519": "贵州茅台"},
    )
    assert len(found) == 1
    hit = found[0]
    assert hit.kind == "price"
    assert hit.window == "1m"
    assert hit.name == "贵州茅台"
    assert hit.value == pytest.approx(0.06)
    assert "不复权" in hit.note


def test_price_below_threshold_not_reported() -> None:
    found, _ = detect_anomalies(
        quotes={
            "600519": [
                {"date": "2026-11-02", "close": 100.0},
                {"date": "2026-11-03", "close": 103.0},
            ]
        }
    )
    assert found == ()


def test_price_drop_is_reported_with_negative_value() -> None:
    found, _ = detect_anomalies(
        quotes={
            "600519": [
                {"date": "2026-11-02", "close": 100.0},
                {"date": "2026-11-03", "close": 92.0},
            ]
        }
    )
    assert len(found) == 1
    assert found[0].value == pytest.approx(-0.08)


def test_price_ignores_malformed_bars() -> None:
    """缺字段或收盘价非数字的记录不能参与计算，也不能让整体抛错。"""
    found, _ = detect_anomalies(
        quotes={
            "600519": [
                {"date": "2026-11-02"},
                {"date": "2026-11-03", "close": "106.0"},
                {"date": "2026-11-04", "close": 100.0},
                {"date": "2026-11-05", "close": 110.0},
            ]
        }
    )
    assert len(found) == 1
    assert found[0].date == "2026-11-05"


def test_price_skips_zero_base() -> None:
    """前值收盘为 0 时不能除零。"""
    found, _ = detect_anomalies(
        quotes={
            "600519": [
                {"date": "2026-11-02", "close": 0.0},
                {"date": "2026-11-03", "close": 100.0},
            ]
        }
    )
    assert found == ()


# ---------- 行业异动 ----------


def _industry_bars(moves: dict[str, float]) -> dict[str, list[dict[str, object]]]:
    return {
        name: [
            {"date": "2026-08-03", "close": 1.0},
            {"date": "2026-11-30", "close": 1.0 + move},
        ]
        for name, move in moves.items()
    }


def test_industry_threshold_is_the_only_trigger() -> None:
    """排名不作触发条件：持仓行业少时「前/后 N」几乎等于全报。"""
    found, _ = detect_anomalies(
        industry_bars=_industry_bars({"A": 0.05, "B": 0.01, "C": -0.02}),
        rule=AnomalyRule(industry_move_pct=0.04),
    )
    assert {item.name for item in found} == {"A"}
    assert all(item.window == "1q" for item in found)
    assert "排名第 1" in found[0].note


def test_industry_large_move_triggers_regardless_of_rank() -> None:
    found, _ = detect_anomalies(
        industry_bars=_industry_bars({"A": 0.30, "B": 0.01, "C": -0.02, "D": -0.31}),
        rule=AnomalyRule(industry_move_pct=0.25),
    )
    assert {item.name for item in found} == {"A", "D"}


def test_industry_note_carries_rank_and_move() -> None:
    found, _ = detect_anomalies(
        industry_bars=_industry_bars({"A": 0.20, "B": 0.05}),
        rule=AnomalyRule(industry_move_pct=0.15),
    )
    assert len(found) == 1
    assert "季度涨跌" in found[0].note
    assert "排名第 1" in found[0].note


def test_industry_without_bars_reports_reason() -> None:
    found, notes = detect_anomalies(industry_bars={"A": [{"date": "2026-08-03", "close": 1.0}]})
    assert found == ()
    assert any("没有可用的行业日线" in note for note in notes)


# ---------- 公告异动 ----------


def _notice(
    title: str, code: str = "600519", url: str = "https://x.com/a", date: str = "2026-06-01"
):
    return {"title": title, "code": code, "url": url, "date": date}


def test_notice_keeps_important_and_drops_routine() -> None:
    found, notes = detect_anomalies(
        notices=[
            _notice("关于回购公司股份的公告"),
            _notice("第五届董事会决议公告"),
            _notice("2026年第三季度报告"),
        ],
        holding_codes=["600519"],
    )
    assert len(found) == 1
    assert "回购" in found[0].note
    assert found[0].kind == "notice"
    assert found[0].window == "1y"
    assert any("例行公告未展示" in note for note in notes)


def test_notice_requires_traceable_url() -> None:
    """没有 http(s) 原文链接的公告不能进清单——可溯源是硬要求。"""
    found, notes = detect_anomalies(
        notices=[_notice("关于回购公司股份的公告", url="")],
        holding_codes=["600519"],
    )
    assert found == ()
    assert any("来源不可核验" in note for note in notes)


def test_notice_must_relate_to_holdings() -> None:
    found, notes = detect_anomalies(
        notices=[_notice("关于回购公司股份的公告", code="000001")],
        holding_codes=["600519"],
    )
    assert found == ()
    assert any("与持仓无关" in note for note in notes)


def test_notice_limited_per_code() -> None:
    notices = [_notice(f"关于第 {i} 次增持股份的公告", date=f"2026-0{i}-01") for i in range(1, 6)]
    found, _ = detect_anomalies(
        notices=notices,
        holding_codes=["600519"],
        rule=AnomalyRule(notice_max_per_code=2),
    )
    assert len(found) == 2
    # 保留最近的，不按「重要程度」排序
    assert found[0].date == "2026-05-01"


def test_notice_total_cap_applies() -> None:
    """13 只持仓 × 3 条会撑爆卡片，总量上限按日期倒序截断。"""
    notices = [
        _notice(f"关于第 {i} 次增持股份的公告", code=f"60000{i}", date=f"2026-{i:02d}-01")
        for i in range(1, 6)
    ]
    found, notes = detect_anomalies(
        notices=notices,
        holding_codes=[f"60000{i}" for i in range(1, 6)],
        rule=AnomalyRule(notice_max_per_code=3, notice_max_total=2),
    )
    assert len(found) == 2
    assert found[0].date == "2026-05-01"
    assert any("总量上限" in note for note in notes)


def test_notice_includes_fund_own_announcements() -> None:
    found, _ = detect_anomalies(
        notices=[_notice("关于变更基金经理的公告", code="110022")],
        fund_code="110022",
    )
    assert len(found) == 1
    assert found[0].code == "110022"


# ---------- 关键词规则 ----------


def test_keep_notice_prefers_drop_terms() -> None:
    """同时命中保留词与排除词时按排除处理，避免例行公告稀释重点。"""
    assert keep_notice("关于回购公司股份的公告") is True
    assert keep_notice("关于回购股份进展的公告") is False
    assert keep_notice("关于首次回购公司股份暨回购进展的公告") is True
    assert keep_notice("2026年第三季度报告") is False
    assert keep_notice("") is False


# ---------- 组合使用 ----------


def test_all_three_kinds_together() -> None:
    found, notes = detect_anomalies(
        quotes={
            "600519": [
                {"date": "2026-11-02", "close": 100.0},
                {"date": "2026-11-03", "close": 106.0},
            ]
        },
        names={"600519": "贵州茅台"},
        industry_bars=_industry_bars({"食品饮料": 0.2}),
        notices=[_notice("关于回购公司股份的公告")],
        fund_code="110022",
        holding_codes=["600519"],
    )
    kinds = {item.kind for item in found}
    assert kinds == {"price", "industry", "notice"}
    assert len(notes) >= 3


# ---------- 影响门槛（v0.9.4）----------


def _price_quotes(move: float) -> dict[str, list[dict]]:
    return {
        "600519": [
            {"date": "2026-11-03", "close": 100.0},
            {"date": "2026-11-04", "close": 100.0 * (1 + move)},
        ]
    }


def test_impact_floor_drops_low_weight_move() -> None:
    """0.9% 权重的股票涨停只影响 9bp，不该占异动的位置。"""
    found, notes = detect_anomalies(
        quotes=_price_quotes(0.10),
        weights={"600519": 0.009},
    )
    assert found == ()
    assert any("已过滤" in note for note in notes)


def test_impact_floor_keeps_meaningful_move() -> None:
    """同样是涨停，10% 权重影响 1%，要报。"""
    found, _ = detect_anomalies(
        quotes=_price_quotes(0.10),
        weights={"600519": 0.10},
    )
    assert len(found) == 1
    assert found[0].kind == "price"


def test_impact_floor_keeps_big_move_on_small_weight() -> None:
    """权重 2%、涨 20% → 影响 40bp，超过 10bp 门槛，保留。"""
    found, _ = detect_anomalies(
        quotes=_price_quotes(0.20),
        weights={"600519": 0.02},
    )
    assert len(found) == 1


def test_without_weights_nothing_is_filtered() -> None:
    """不传权重时保持旧行为：单测可以直接构造数据，不受门槛影响。"""
    found, notes = detect_anomalies(quotes=_price_quotes(0.10))
    assert len(found) == 1
    assert not any("已过滤" in note for note in notes)


def test_notice_floor_uses_weight_not_magnitude() -> None:
    """公告没有幅度，用权重下限近似：0.5% 的持仓公告不报。"""
    notice = {
        "code": "600519",
        "title": "贵州茅台:关于回购公司股份的公告",
        "date": "2026-11-28",
        "url": "https://data.eastmoney.com/notices/detail/600519/x.html",
        "event_type": "stock_notice",
    }
    dropped, notes = detect_anomalies(
        quotes=_price_quotes(0.0),
        notices=[notice],
        fund_code="",
        holding_codes=["600519"],
        weights={"600519": 0.005},
    )
    assert dropped == ()
    assert any("已过滤" in note for note in notes)

    kept, _ = detect_anomalies(
        quotes=_price_quotes(0.0),
        notices=[notice],
        fund_code="",
        holding_codes=["600519"],
        weights={"600519": 0.05},
    )
    assert any(item.kind == "notice" for item in kept)
