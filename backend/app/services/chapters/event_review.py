"""任务内候选的局部核验，不执行正式采用。"""
import json
from collections import Counter
from copy import deepcopy
from dataclasses import dataclass
from types import SimpleNamespace

from pydantic import ValidationError

from app.core.contracts.source_analysis import CANDIDATE_RELATIONS, AnalysisResult, ObjectRelation, Reading
from app.services.chapters.candidate_json import parse_candidate
from app.services.chapters.analysis import validate_reading
from app.services.chapters.ownership_review import affected_slots
from app.services.chapters.source_lookup import SourceLookup
from app.services.directing.errors import DirectingOutputError
from app.services.story_facts.adoption import Candidate, review_adoption
from app.services.story_facts.coverage import Coverage, Selection, check_coverage
from app.services.story_facts.event_relations import EventLink, check_links
from app.services.story_facts.events import Event

Position = tuple[int, int, int]


@dataclass
class RelationIssue:
    """段、事件和关系均使用候选内的零起始序号。"""
    position: Position
    link: dict
    reasons: dict[str, str]
    source: tuple[int, int] | None
    allowed: tuple[str, ...] = ('关系', '有依据的事件角色')
    missing_participants: tuple[str, ...] = ()


@dataclass
class EventReport:
    """仅表示任务内验证进度。"""
    verified: AnalysisResult | None
    issues: list[RelationIssue]
    pending: list[Position]
    blocked: str | None = None

    deviations: tuple[tuple, ...] = ()
    structure_checked: bool = False
    location_checked: bool = False

    @property
    def complete(self):
        return not (self.issues or self.pending or self.blocked)

    def feedback(self) -> str | None:
        """给调用方的首个失败步骤及重交范围，保留原始 blocked 原因供独立核对。"""
        if not self.structure_checked:
            return (f"解析及完整性未通过（{self.blocked}），未进入结构、原文定位和关系核验。"
                    "仅重交当前范围的完整响应")
        if not self.location_checked:
            return f"{self.blocked}。未进入原文定位和关系核验。仅修正所列结构问题"
        if self.verified is None:
            return f"{self.blocked}。未进入基于出处的关系核验。仅修正当前范围的原文定位"
        if self.blocked:
            return self.blocked
        if self.issues or self.pending:
            return "关系核验未通过。仅按问题位置及允许范围修正，保留已核实的引用"
        return None


class CandidateRejected(ValueError):
    """候选未进入定位，或在当前窗口内定位失败。"""


def location_failure(basis, rows, window):
    """同文依次匹配。错序仍独立核对并集，重复标注不参与正文计数。"""
    left, right = window
    source = basis.raw_text[left:right]
    cursors = {}
    body = []
    for index, row in enumerate(rows):
        quote = row.excerpt
        start = source.find(quote, cursors.get(quote, 0))
        if start < 0:
            start = source.find(quote)
            if start < 0 or source.find(quote, start + 1) >= 0:
                return f'原文定位拒绝：classifications.{index} 无法唯一定位'
        cursors[quote] = start + len(quote)
        body.append(Selection('window', quote, start))
    result = check_coverage(source, {'window': (0, len(source))}, body, {})
    # 授权间隔虽已等长屏蔽，却可能被两端缺口夹在中间，须分开退回。
    problems = []
    for kind, (a, b) in result.body_errors:
        if kind != 'gap' or not basis.authorized:
            problems.append((kind, left + a, left + b))
            continue
        for start, end in basis.authorized:
            begin, stop = max(left + a, start), min(left + b, end)
            if begin < stop and (gap := basis.raw_text[begin:stop].strip()):
                begin = basis.raw_text.index(gap, begin, stop)
                problems.append((kind, begin, begin + len(gap)))
    if not problems:
        return None
    errors = [f'{kind} [{a},{b})' for kind, a, b in problems[:8]]
    if len(problems) > len(errors):
        duplicates = sum(kind == 'duplicate' for kind, _, _ in problems)
        errors.append(f'共 {len(problems)} 处问题，其中重复覆盖 {duplicates} 处，仅列前 8 处')
    return '原文定位拒绝：' + '、'.join(errors)


class EventReview:
    """先用原文契约定位事件，再独立检查本事件的关系。"""

    def __init__(self, basis, candidate, *, required=None, window=None):
        self.basis = basis
        self.window = window
        body = deepcopy(candidate)
        self.reviews = []
        self.links = {}
        self._checks = {}
        self.required = dict(required or {})
        self.events = []
        self.deviations = []
        self.base = None
        self.failure = None
        self.location_error = None
        rows = body.get('classifications') if isinstance(body, dict) else None
        for i, passage in enumerate(rows if isinstance(rows, list) else []):
            if not isinstance(passage, dict):
                continue
            # 仅接受纯排版说明，混入任何指令仍交由严格契约拒绝。
            note = passage.get('references_note')
            if isinstance(note, str) and note.strip() in ('以下摘录按原文排列', '以下摘录按原文排列。'):
                del passage['references_note']
                self.deviations.append(('classifications', i, 'references_note'))
            events = passage.get('events')
            if not isinstance(events, list):
                continue
            for j, event in enumerate(events):
                if not isinstance(event, dict):
                    continue
                links = event.pop('relations', [])
                if not isinstance(links, list):
                    event['relations'] = links
                    continue
                self.links[i, j] = links
        try:
            from app.output_tracing import validation
            with validation('EventReading', fields=('classifications', 'events', 'references_note')):
                reading = Reading.model_validate(body)
        except ValidationError as error:
            self.failure = '结构拒绝：' + '、'.join(
                ('.'.join(map(str, item['loc'])) or '响应')
                + ('（非许可的排版说明）' if item['loc'][-1:] == ('references_note',) else '')
                for item in error.errors())
            self.links.clear()
            return
        self.events = [event for row in reading.classifications for event in row.events]
        try:
            self.base = validate_reading(SimpleNamespace(text=json.dumps(body)), SourceLookup(basis),
                                         basis, *(window or (0, len(basis.raw_text))), candidate=True)
        except DirectingOutputError:
            if window:
                self.location_error = location_failure(basis, reading.classifications, window)

    def receive(self, text: str, finish: str | None) -> EventReport:
        """按同一依据独立核验另一次完整提交，不覆盖已有进度。"""
        return self.from_response(self.basis, text, finish, required=self.required, window=self.window)

    @classmethod
    def from_response(cls, basis, text, finish, *, required=None, window=None) -> EventReport:
        """仅在提供方已确认完整时解析整份 JSON。"""
        if finish != 'stop':
            return EventReport(None, [], [], '截断' if finish == 'length' else '完整性不明')
        if not text or not text.strip():
            return EventReport(None, [], [], '空输出')
        try:
            body = parse_candidate(text)
        except (ValueError, RecursionError):
            return EventReport(None, [], [], '无法解析')
        return cls(basis, body, required=required, window=window).report()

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
        blocked = None if result else '原文定位未通过，无法核实出处'
        for index, ((i, j), event) in enumerate(zip(self.links, result.events if result else self.events, strict=True)):
            links = self.links[i, j]
            if any(p.ref or p.kind for p in event.participants) or any(
                    isinstance(row, dict) and row.get('kind') in CANDIDATE_RELATIONS for row in links):
                paused = {slot: review for review in self.reviews if review['event'] == index
                          for slot in affected_slots(links, review)}
                reason = _review_refs(event, links, i, j, issues, result is not None, paused)
                blocked = blocked or reason
                continue
            counts = Counter(p.name for p in event.participants)
            for k, raw in enumerate(self.links[i, j]):
                # 事件出处固定，只有端点重名数或关系内容改变才需重验。
                names = endpoint_names(raw)
                signature = (i, j, json.dumps(raw, sort_keys=True),
                             tuple(counts[n] for n in names))
                if signature not in self._checks:
                    self._checks[signature] = _check_link(raw, counts, event, result is not None)
                link, reasons = self._checks[signature]
                # 角色及持有变化可独立编辑，须在端点缓存之外重新核对。
                if result and not reasons and _transfer_only(link, event, links):
                    issues.append(RelationIssue((i, j, k), deepcopy(raw), {'ownership': '交接缺少独立所属依据'},
                                                (event.start, event.end), ('查证原文', '保留未决')))
                    continue
                if not reasons:
                    if result:
                        event.relations.append(link.model_copy(deep=True))
                    continue
                source = (event.start, event.end) if result else None
                missing = tuple(side for side in ('subject', 'target')
                                if link and side in reasons and not counts[getattr(link, side)])
                issues.append(RelationIssue((i, j, k), deepcopy(raw), reasons.copy(), source,
                                            missing_participants=missing))
            if result and any(p.name not in event.excerpt for p in event.participants):
                blocked = '参与者缺少本事件原文依据'
                event.participants = [p for p in event.participants if p.name in event.excerpt]
        return EventReport(result, issues, pending, self.failure or self.location_error or blocked, tuple(self.deviations),
                           structure_checked=True, location_checked=self.failure is None)


def _review_refs(event, rows, i, j, issues, located, paused):
    """显式引用只在本事件内有效。仅被谈论不算动作职责。"""
    eid = f'{i}/{j}'
    participants = {p.ref: dict(roles=[] if p.role == '仅被谈论' else [p.role])
                    for p in event.participants}
    if None in participants or len(participants) != len(event.participants):
        return '事件参与者引用缺失或重复'
    if located and any(p.name not in event.excerpt for p in event.participants):
        return '参与者缺少本事件原文依据'
    source = (event.start, event.end) if located else None
    kinds = {(eid, p.ref): p.kind for p in event.participants}
    submitted = Event(event_id=eid, action=event.action, participants=participants)
    links = []
    parsed = {}
    for k, raw in enumerate(rows):
        link, reasons = _parse_link(raw)
        if reasons:
            issues.append(RelationIssue((i, j, k), raw, reasons, source))
            continue
        links.append(EventLink(eid, str(k), link.kind, (eid, link.subject), (eid, link.target)))
        parsed[k] = link
    report = check_links([submitted], links, kinds=kinds)
    accepted = {}
    for k, link in parsed.items():
        key = eid, str(k)
        reasons = {'subject' if side == 'source' else 'target': '本事件缺少参与者'
                   for side in report.missing.get(key, ())}
        missing = tuple(reasons)
        if not reasons:
            if key in report.link_errors:
                reasons['relation'] = report.link_errors[key]
            elif report.links[key].status != 'confirmed':
                reasons['kind'] = report.links[key].status
        if reasons:
            issues.append(RelationIssue((i, j, k), rows[k], reasons, source, missing_participants=missing))
        elif k in paused:
            review = paused[k]
            issues.append(RelationIssue((i, j, k), rows[k], {'ownership': review['outcome']},
                                        tuple(review['evidence']), ('成组待查',)))
        elif located:
            accepted[k] = link
    if located:
        adopt_links(event, rows, accepted, i, j, issues)
        if len(accepted) < len(rows):
            # 仅由待核关系引入的人物不随动作写入，原候选仍可按引用修正。
            linked = {ref for link in accepted.values() for ref in (link.subject, link.target)}
            event.participants = [p for p in event.participants if p.role != '仅被谈论' or p.ref in linked]
            if eid in report.event_errors:
                submitted.participants = {p.ref: submitted.participants[p.ref] for p in event.participants}
                report = check_links([submitted], [link for link in links if int(link.judgment) in accepted],
                                     kinds=kinds)
    return report.event_errors.get(eid)


def adopt_links(event, rows, accepted, i, j, issues, bindings=None):
    """同一交接物的结束与成立共同生效。其他关系沿用独立核验结果。"""
    span = event.start, event.end
    bindings = bindings or {}
    assertions = {}
    for k, link in accepted.items():
        identity = (link.kind, bindings.get(link.subject, link.subject), bindings.get(link.target, link.target))
        assertions.setdefault(identity, {}).setdefault(link.status, []).append(k)
    for statuses in assertions.values():
        if '成立' in statuses and '否定' in statuses:
            for k in statuses['成立'] + statuses['否定']:
                del accepted[k]
                issues.append(RelationIssue((i, j, k), rows[k], {'relation': '同一事件的关系成立与否定冲突'}, span))
        elif bindings:
            for indices in statuses.values():
                for duplicate in indices[1:]:
                    del accepted[duplicate]
                    issues.append(RelationIssue((i, j, duplicate), rows[duplicate], {'relation': '重复判断'}, span))
    transfers = {}
    for index, row in enumerate(rows):
        if (isinstance(row, dict) and row.get('kind') in ('holds', 'owns')
                and row.get('status') in ('成立', '结束') and isinstance(row.get('target'), str)):
            transfers.setdefault((row['kind'], bindings.get(row['target'], row['target'])), []).append(index)
    for indices in transfers.values():
        if len({rows[k]['status'] for k in indices}) < 2:
            continue
        keys = {str(k) for k in indices}
        facts = {str(k): Candidate(event.excerpt) for k in indices if k in accepted}
        review = review_adoption(
            facts, Coverage(locations={key: [span] for key in facts}),
            revision=event.excerpt, authorized=keys, required=keys,
            dependencies={key: keys - {key} for key in keys})
        for k in indices:
            if k in accepted and str(k) not in review.eligible:
                del accepted[k]
                issues.append(RelationIssue((i, j, k), rows[k], {'relation': '交接另一端待核对'}, span))
    event.relations.extend(accepted.values())


def _parse_link(raw):
    try:
        link = ObjectRelation.model_validate(raw)
    except ValidationError as error:
        reasons = {}
        for failure in error.errors():
            field = next(iter(failure['loc']), 'relation')
            if failure['type'] == 'extra_forbidden':
                reasons[field] = '未授权的额外字段'
                continue
            reasons[field] = ('端点为空' if field in ('subject', 'target') and failure['type']
                              in ('missing', 'string_too_short') else '关系结构错误')
        return None, reasons
    return link, {}


def _transfer_only(link, event, rows):
    """交接角色及同一物品的持有变化均不能单独证明所属。"""
    if link.kind != '所属' or link.status != '成立':
        return False
    if any(p.name == link.target and p.role in ('递交者', '接收者') for p in event.participants):
        return True
    holders = [(row.get('subject'), row.get('status')) for row in rows if isinstance(row, dict)
               and row.get('kind') == '持有' and row.get('target') == link.subject]
    return any(person == link.target and state in ('成立', '结束') for person, state in holders) and all(
        any(state == expected for _, state in holders) for expected in ('成立', '结束'))


def _check_link(raw, counts, event, located):
    link, reasons = _parse_link(raw)
    if link:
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
