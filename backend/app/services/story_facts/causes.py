"""按发生次数和剧情范围保留独立的行动联系。"""
from dataclasses import dataclass

from .periods import StoryTime
from .relations import ChapterRelation


@dataclass(frozen=True)
class Occurrence:
    """具体事件、状态或条件在某一次情节中的引用。"""
    ref: str
    kind: str
    episode: str
    when: StoryTime

    def __post_init__(self):
        if self.kind not in {"state", "event", "condition"}:
            raise ValueError("须引用具体状态、事件或条件")
        if not self.ref.strip() or not self.episode.strip():
            raise ValueError("缺少引用或发生次数")


@dataclass(frozen=True)
class Link:
    """一条独立判断，来源作为整体读取。"""
    sources: tuple[Occurrence, ...]
    result: Occurrence
    meaning: str

    def __post_init__(self):
        if self.result in self.sources:
            raise ValueError("不能引用结果自身")
        if self.meaning == "joint":
            if len(set(self.sources)) < 2:
                raise ValueError("共同必要条件须至少有两项")
        elif self.meaning not in {"cause", "before", "possible", "motive", "purpose", "necessary", "inferred"}:
            raise ValueError("联系含义不明")
        elif len(self.sources) != 1:
            raise ValueError("独立判断须逐条表达")

    @property
    def time_issue(self):
        """允许有依据的并发因果。目的可指向将来，不按实际后果核对。"""
        if self.meaning == "purpose":
            return None
        orders = {source.when.compare(self.result.when) for source in self.sources}
        if "after" in orders or ("same" in orders and self.meaning == "before"):
            return "contradiction"
        return "unknown" if orders & {"unknown", "overlap"} else None


def causes_of(result, links):
    """只返回直接有据的原因。"""
    return tuple(link for link in links
                 if link.result == result and link.meaning in {"cause", "joint"}
                 and not link.time_issue)


def resolve_influence(*interpretations: Link | ChapterRelation):
    """仅采纳独立核对后唯一明确的解释。返回 None 时保留旧线索待核。"""
    if len(interpretations) != 1:
        return None
    candidate = interpretations[0]
    if isinstance(candidate, ChapterRelation):
        return candidate if candidate.status == "confirmed" else None
    return candidate if causes_of(candidate.result, interpretations) else None
