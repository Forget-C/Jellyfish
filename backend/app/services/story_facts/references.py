"""按本次原文和给定指代复核事件参与者。"""
from dataclasses import dataclass, field

from .coverage import Selection, Span, check_coverage
from .events import Event


@dataclass(frozen=True)
class Annotation:
    """选段包含原始提及或省略处的动作，可附前文依据。"""
    revision: str
    selections: list[Selection]
    identity_id: str | None
    stage: str | None = None
    anonymous: bool = False


@dataclass
class ReferenceReview:
    given: dict[str, Annotation]
    locations: dict[str, list[Span]]
    ready: dict[str, Event] = field(default_factory=dict)
    stages: dict[str, dict[str, str]] = field(default_factory=dict)
    pending: dict[str, dict[str, str]] = field(default_factory=dict)
    questions: dict[str, list[Selection]] = field(default_factory=dict)


def bind_references(source: str, units: dict[str, Span], revision: str,
                    events: list[Event], given: dict[str, Annotation], *,
                    clues: dict[str, list[Selection]] | None = None) -> ReferenceReview:
    """只消费本版本预置指代，不回写原事件或身份。"""
    refs = {key: item.selections for key, item in given.items() if item.revision == revision}
    coverage = check_coverage(source, units, [], refs)
    result = ReferenceReview(given.copy(), coverage.locations, questions=clues or {})
    for original in events:
        event = original.model_copy(deep=True)
        errors = {}
        stages = {}
        for ref, person in event.participants.items():
            for key in person.mentions:
                item = given.get(key)
                if item is None:
                    errors[key] = 'missing'
                elif key not in coverage.locations:
                    errors[key] = 'stale'
                elif not item.identity_id and not item.anonymous:
                    errors[key] = 'unresolved'
                elif (person.identity_id and person.identity_id != item.identity_id
                      or item.stage and ref in stages and stages[ref] != item.stage):
                    errors[key] = 'conflict'
                else:
                    person.identity_id = item.identity_id
                    if item.stage:
                        stages[ref] = item.stage
        if errors:
            result.pending[event.event_id] = errors
        else:
            result.ready[event.event_id] = event
            result.stages[event.event_id] = stages
    return result
