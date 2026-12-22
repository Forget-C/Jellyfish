"""任务内候选的局部核验，不执行正式采用。"""
import json
from collections import Counter
from copy import deepcopy
from dataclasses import dataclass
from types import SimpleNamespace

from pydantic import ValidationError

from app.core.contracts.source_analysis import AnalysisResult, ObjectRelation, StoryEvent
from app.services.chapters.analysis import validate_reading
from app.services.chapters.source_lookup import SourceLookup
from app.services.directing.errors import DirectingOutputError

Position = tuple[int, int, int]


@dataclass
class RelationIssue:
    """段、事件和关系均使用候选内的零起始序号。"""
    position: Position
    link: dict
    reasons: dict[str, str]
    source: tuple[int, int] | None
    allowed: tuple[str, ...] = ('关系', '有依据的事件角色')


@dataclass
class EventReport:
    """仅表示任务内验证进度。"""
    verified: AnalysisResult | None
    issues: list[RelationIssue]
    pending: list[Position]
    blocked: str | None = None

    @property
    def complete(self):
        return not (self.issues or self.pending or self.blocked)


class EventReview:
    """先用原文契约定位事件，再独立检查本事件的关系。"""

    def __init__(self, basis, candidate, *, required=None, window=None):
        body = deepcopy(candidate)
        self.links = {}
        self._checks = {}
        self.required = dict(required or {})
        self.events = []
        for i, passage in enumerate(body['classifications']):
            for j, event in enumerate(passage.get('events', [])):
                links = event.pop('relations', [])
                if not isinstance(links, list):
                    raise ValueError('关系须按事件提交列表')
                self.links[i, j] = links
                self.events.append(StoryEvent.model_validate(event))
        try:
            self.base = validate_reading(SimpleNamespace(text=json.dumps(body)), SourceLookup(basis),
                                         basis, *(window or (0, len(basis.raw_text))))
        except DirectingOutputError:
            self.base = None

    def submit(self, event: tuple[int, int], link: dict):
        """追加一项关系，目标事件须已提交。"""
        if event not in self.links:
            raise ValueError('未提交该事件')
        self.links[event].append(deepcopy(link))

    def report(self):
        """问题关系只保留在反馈中。"""
        result = self.base.model_copy(deep=True) if self.base else None
        issues = []
        pending = [(*key, k) for key, count in self.required.items()
                   for k in range(len(self.links.get(key, [])), count)]
        blocked = None if result else '事件结构或原文定位未通过，无法核实出处'
        for (i, j), event in zip(self.links, result.events if result else self.events, strict=True):
            counts = Counter(p.name for p in event.participants)
            for k, raw in enumerate(self.links[i, j]):
                # 事件出处固定，只有端点重名数或关系内容改变才需重验。
                names = endpoint_names(raw)
                signature = (i, j, json.dumps(raw, sort_keys=True),
                             tuple(counts[n] for n in names))
                if signature not in self._checks:
                    self._checks[signature] = _check_link(raw, counts, event, result is not None)
                link, reasons = self._checks[signature]
                if not reasons:
                    if result:
                        event.relations.append(link.model_copy(deep=True))
                    continue
                source = (event.start, event.end) if result else None
                issues.append(RelationIssue((i, j, k), deepcopy(raw), reasons.copy(), source))
            if result and any(p.name not in event.excerpt for p in event.participants):
                blocked = '参与者缺少本事件原文依据'
                event.participants = [p for p in event.participants if p.name in event.excerpt]
        return EventReport(result, issues, pending, blocked)


def _check_link(raw, counts, event, located):
    link = None
    try:
        link = ObjectRelation.model_validate(raw)
    except ValidationError as error:
        reasons = {}
        for failure in error.errors():
            field = next(iter(failure['loc']), 'relation')
            reasons[field] = ('端点为空' if field in ('subject', 'target') and failure['type']
                              in ('missing', 'string_too_short') else '关系结构错误')
    else:
        reasons = {}
        for side, name in [('subject', link.subject), ('target', link.target)]:
            if not counts[name]:
                reasons[side] = '本事件缺少参与者'
            elif counts[name] > 1:
                reasons[side] = '同名歧义'
            elif link.subject == link.target:
                reasons[side] = '自指'
            elif located and name not in event.excerpt:
                reasons[side] = '原文未见参与者'
    return link, reasons


def endpoint_names(raw):
    """按关系契约去除端点前后空白，用于核对参与者依赖。"""
    if not isinstance(raw, dict):
        return ()
    return tuple(raw[k].strip() for k in ('subject', 'target') if isinstance(raw.get(k), str))
