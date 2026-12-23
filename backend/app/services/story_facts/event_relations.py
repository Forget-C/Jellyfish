"""核对事件内的对象关系。引用始终带事件编号。"""
from dataclasses import dataclass, field

from app.core.story_relations import Endpoint
from app.services.story_facts.events import Event, check_event
from app.services.story_facts.relations import ChapterRelation, chapter_relation

ScopedRef = tuple[str, str]


@dataclass(frozen=True)
class EventLink:
    """按关系目录正向提交的事件内判断。"""
    event_id: str
    judgment: str
    code: str
    source: ScopedRef | None = None
    target: ScopedRef | None = None


@dataclass
class LinkReport:
    """关系以事件和判断编号定位，关系内部保留本地参与者编号。"""
    link_errors: dict[ScopedRef, str] = field(default_factory=dict)
    missing: dict[ScopedRef, tuple[str, ...]] = field(default_factory=dict)
    valid_ends: dict[ScopedRef, dict[str, str]] = field(default_factory=dict)
    event_errors: dict[str, str] = field(default_factory=dict)
    events: dict[str, Event] = field(default_factory=dict)
    links: dict[ScopedRef, ChapterRelation] = field(default_factory=dict)


def check_links(events: list[Event], links: list[EventLink], *, kinds=None) -> LinkReport:
    """调用方给出独立核对过的剧情联系及对象类型。"""
    report = LinkReport()
    members = {(event.event_id, ref) for event in events for ref in event.participants}
    unique = {}
    for link in links:
        key = link.event_id, link.judgment
        if unique.setdefault(key, link) != link:
            report.link_errors[key] = "同一判断存在冲突引用"
    for key, link in unique.items():
        if key in report.link_errors:
            continue
        ends = {"source": link.source, "target": link.target}
        valid = {side: ref[1] for side, ref in ends.items()
                 if isinstance(ref, tuple) and ref in members and ref[0] == link.event_id}
        report.valid_ends[key] = valid
        if len(valid) < 2:
            report.missing[key] = tuple(side for side in ends if side not in valid)
            continue
        source = Endpoint(link.source[1], (kinds or {}).get(link.source))
        target = Endpoint(link.target[1], (kinds or {}).get(link.target))
        try:
            report.links[key] = chapter_relation(link.code, source, target)
        except ValueError as exc:
            report.link_errors[key] = str(exc)
    for event in events:
        pairs = [(r.source, r.target) for (eid, _), r in report.links.items()
                 if eid == event.event_id and r.status == "confirmed"]
        try:
            report.events[event.event_id] = check_event(event.model_dump(), associations=pairs)
        except ValueError as exc:
            report.event_errors[event.event_id] = str(exc)
    return report
