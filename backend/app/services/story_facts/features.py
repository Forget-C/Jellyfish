"""章节上下文特征。调用方按独立追踪需求传入已有关系或直接描述。"""
from dataclasses import dataclass
from typing import Literal

from app.services.story_facts.coverage import Selection, check_coverage
from app.services.story_facts.relations import ChapterRelation


@dataclass(frozen=True)
class Subject:
    """参与者编号仅在所属事件内有效。"""

    kind: Literal['mention', 'annotation', 'participant', 'event', 'identity', 'stage']
    ref: str
    event_id: str | None = None

    def __post_init__(self):
        if self.kind == "participant":
            if not self.event_id:
                raise ValueError("参与者缺少所属事件")
        elif self.event_id is not None:
            raise ValueError("仅参与者需要额外指定所属事件")


@dataclass(frozen=True)
class Feature:
    """特征保留剧情范围和原文依据，关系引用不另存描述。"""

    subject: Subject
    scope: str
    sources: tuple[Selection, ...]
    value: str | ChapterRelation
    question: bool = False

    def read(self):
        """从特征所属端读取联系。"""
        if self.question:
            return None
        if isinstance(self.value, ChapterRelation):
            if self.value.status != "confirmed":
                return None
            return self.value.read(self.subject.ref)
        return self.value

    def locate(self, text, units):
        """核对全部原文选段，拒绝缺失或失效的依据。"""
        coverage = check_coverage(text, units, [], {'feature': list(self.sources)})
        if 'feature' not in coverage.locations:
            raise ValueError(coverage.reference_errors or '缺少特征依据')
        return coverage.locations['feature']


def event_features(features: list[Feature], event_id: str, scope: str) -> list[Feature]:
    """只取指定范围内的事件和参与者线索，不沿身份传播。"""
    return [
        item for item in features if item.scope == scope and (
            item.subject == Subject('event', event_id)
            or item.subject.event_id == event_id
        )
    ]
