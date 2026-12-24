"""按剧情位置核对章节关系，不使用文本或执行顺序。"""

from dataclasses import dataclass
from datetime import date
from typing import get_args

from app.core.contracts.source_analysis import StateChange

from .relations import ChapterRelation, distinct_relations


@dataclass(frozen=True)
class StoryTime:
    """日期或相对同一参照的日偏移。模糊位置保留可能的最早和最晚值。"""

    earliest: date | int | None
    latest: date | int | None = None
    anchor: str = ""
    layer: str = "现实"
    condition: str = ""

    def __post_init__(self):
        if self.earliest is not None and (
            isinstance(self.earliest, bool) or not isinstance(self.earliest, int if self.anchor else date)
        ):
            raise ValueError("相对时间须有参照，绝对日期无需参照")
        if self.latest is not None and (
            type(self.latest) is not type(self.earliest) or self.latest < self.earliest
        ):
            raise ValueError("时间范围无效")

    def compare(self, other):
        """重叠不证明同一时刻，无法对齐的叙事范围保留未知。"""
        if (self.anchor, self.layer, self.condition) != (other.anchor, other.layer, other.condition):
            return "unknown"
        if self.earliest is None or other.earliest is None:
            return "unknown"
        if (self.latest if self.latest is not None else self.earliest) < other.earliest:
            return "before"
        if (other.latest if other.latest is not None else other.earliest) < self.earliest:
            return "after"
        if self.latest is None and other.latest is None:
            return "same"
        return "overlap"


@dataclass(frozen=True)
class Period:
    """一次有据的关系记录。改变记录变化后的关系，结束仅支持紧邻此前成立。"""

    relation: ChapterRelation
    change: StateChange
    when: StoryTime
    until: StoryTime | None = None
    replaces: tuple[ChapterRelation, ...] = ()

    def __post_init__(self):
        if self.change not in get_args(StateChange):
            raise ValueError("未知关系变化")
        if self.until and (
            self.change in {"ended", "denied"} or self.when.compare(self.until) != "before"
        ):
            raise ValueError("连续成立区间须有明确先后")

    @property
    def start(self):
        """仅明示建立可确定起点。"""
        return self.when if self.change == "started" else None

    @property
    def end(self):
        """否定本身不说明何时结束。"""
        return self.when if self.change == "ended" else self.until

    @property
    def present_immediately_before(self):
        """无法从先前成立推出持续时长。"""
        return self.change in {"continued", "ended"}

    def at(self, moment):
        """仅回答本段依据支持的情况。"""
        if self.relation.status != "confirmed":
            return "unknown"
        order = self.when.compare(moment)
        if order == "same":
            return "absent" if self.change in {"ended", "denied"} else "present"
        if self.until and order == "before":
            if self.until.compare(moment) == "same":
                return "absent"
            if self.until.compare(moment) == "after":
                return "present"
        return "unknown"


def relations_at(history, moment):
    """只在同一可证位置归并关系。until 表示有连续依据且不含结束位置。"""
    rows = tuple(history)
    replacements = [
        row for row in rows
        if row.replaces and row.relation.status == "confirmed"
        and row.change in {"started", "changed"}
        and row.when.compare(moment) in {"before", "same"}
    ]
    return distinct_relations(
        row.relation for row in rows
        if row.at(moment) == "present" and not any(
            row.relation in new.replaces and row.when.compare(new.when) == "before"
            for new in replacements
        )
    )
