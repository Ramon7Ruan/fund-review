"""v0.9 文案红线扫描（#53）。

扫描前端非测试源码，确保用户可见文案不出现买卖动作词与评分化表达。
先去掉注释，避免内部说明（例如「不作为推荐语」）造成误报。
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "web" / "src"

# 验收原文：不含「建议买入/卖出/推荐」；无分数、百分比得分、评分条。
# 命名原则另要求不出现「更成熟/更专业/更好」这类高低比较措辞。
BANNED = (
    "建议买入",
    "建议卖出",
    "推荐买入",
    "推荐卖出",
    "推荐基金",
    "推荐",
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

# 「分数」单独用正则匹配：排除「部分数据」「百分数」这两处合法用词里的子串。
BANNED_REGEX = ((re.compile(r"(?<!部)(?<!百)分数"), "分数"),)


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*[\s\S]*?\*/", "", text)
    return re.sub(r"//[^\n]*", "", text)


def source_files() -> list[Path]:
    return [
        path
        for path in ROOT.rglob("*")
        if path.suffix in {".ts", ".tsx"} and ".test." not in path.name
    ]


def test_v09_copy_has_no_action_words_or_score_meters() -> None:
    files = source_files()
    assert files, "前端源码不应为空"

    violations: list[str] = []
    for path in files:
        visible = strip_comments(path.read_text(encoding="utf-8"))
        for phrase in BANNED:
            if phrase in visible:
                violations.append(f"{path.relative_to(ROOT)}: {phrase}")
        for pattern, label in BANNED_REGEX:
            if pattern.search(visible):
                violations.append(f"{path.relative_to(ROOT)}: {label}")

    assert violations == [], "发现红线文案：" + "；".join(violations)
