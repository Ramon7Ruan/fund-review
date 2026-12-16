"""v0.10 风格适配解读文案红线扫描。

PRD §5.7 禁止：
- 买卖 / 调仓建议与收益预测；
- 把相关性写成因果（因为 / 导致）；
- 优劣评价与评分化表达。

只扫描本版新增的解读文案与适配卡。先去掉注释与「不构成投资建议」固定免责声明，
避免内部说明与合规提示造成误报；问卷选项里的「减仓 / 加仓」不在本扫描范围。
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "web" / "src" / "features" / "style"

FILES = (
    "diagnose.ts",
    "FundDiagnosisCard.tsx",
    "FundDiagnosisSection.tsx",
    "StyleMatchCard.tsx",
)

BANNED = (
    "建议",
    "应该",
    "推荐",
    "买入",
    "卖出",
    "加仓",
    "减仓",
    "换掉",
    "跑赢",
    "跑输",
    "抄底",
    "避雷",
    "导致",
    "因为",
    "得分",
    "评分",
    "成绩",
    "更成熟",
    "更专业",
    "更好",
    "百分比得分",
    "评分条",
    "综合评分",
    "匹配度评分",
)

BANNED_REGEX = ((re.compile(r"(?<!部)(?<!百)分数"), "分数"),)


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*[\s\S]*?\*/", "", text)
    return re.sub(r"//[^\n]*", "", text)


def visible_text(text: str) -> str:
    cleaned = strip_comments(text).replace("不构成投资建议", "")
    return cleaned


def test_v10_copy_has_no_advice_causal_or_score_words() -> None:
    violations: list[str] = []
    for name in FILES:
        path = ROOT / name
        assert path.exists(), f"应扫描的文件不存在：{path}"
        visible = visible_text(path.read_text(encoding="utf-8"))
        for phrase in BANNED:
            if phrase in visible:
                violations.append(f"{name}: {phrase}")
        for pattern, label in BANNED_REGEX:
            if pattern.search(visible):
                violations.append(f"{name}: {label}")

    assert violations == [], "发现红线文案：" + "；".join(violations)


def test_v10_copy_does_not_say_animal_suffix_dang() -> None:
    """v0.10 命名规则：动物名后不带「档」后缀；差值量词不算。"""
    pattern = re.compile(r"[企鹅大象猫狼狮子]档")
    violations = [
        name
        for name in FILES
        if pattern.search(visible_text((ROOT / name).read_text(encoding="utf-8")))
    ]
    assert violations == [], "发现动物名带「档」后缀：" + "、".join(violations)
