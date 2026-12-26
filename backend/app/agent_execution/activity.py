"""由宿主给出同一时间轴的可信活动事实。"""

from dataclasses import dataclass


ACTIVE = ("model", "tool", "review", "retry_wait")
PAUSED = ("queue", "human_wait", "released_wait", "downtime")


@dataclass(frozen=True)
class Activity:
    """按预算单位给出左闭右开的秒区间。"""

    kind: str
    start: int
    end: int | None
    trusted_until: int | None = None

    def __post_init__(self):
        if self.kind not in ACTIVE + PAUSED:
            raise ValueError("未知活动类型")
        if (self.end is None) == (self.trusted_until is None):
            raise ValueError("须给出唯一的结束时间或中断前可信边界")
        if any(not isinstance(t, int) or isinstance(t, bool) or t < 0
               for t in (self.start, self.boundary)) or self.start > self.boundary:
            raise ValueError("须按时间顺序提供非负整数秒")

    @property
    def boundary(self) -> int:
        """本段可以核算到的时间。"""
        return self.end if self.end is not None else self.trusted_until


def merge_activity(previous, activities):
    """中断末段只计至宿主可证实的边界，保留并集供后续重放。"""
    intervals = list(previous)
    for item in activities:
        if item.kind in ACTIVE and item.start < item.boundary:
            intervals.append((item.start, item.boundary))
    merged = []
    for start, end in sorted(intervals):
        if merged and start <= merged[-1][1]:
            merged[-1] = merged[-1][0], max(end, merged[-1][1])
        else:
            merged.append((start, end))
    return tuple(merged)
