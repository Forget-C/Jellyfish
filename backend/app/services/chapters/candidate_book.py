"""一次执行中一个授权片段的自动事件候选，业务调用方提供当前任务快照。"""
import json
from collections import Counter, defaultdict
from copy import deepcopy
from dataclasses import dataclass
from typing import Literal
from uuid import uuid4

from app.agent_execution import Judgment
from app.core.contracts.source_analysis import CANDIDATE_RELATIONS, AnalysisInput, EventParticipant
from app.services.chapters.analysis_scope import gaps
from app.services.chapters.ownership_review import ReviewBasis, affected_slots
from app.services.chapters.dependencies import review_dependencies
from app.services.chapters.event_review import EventReport, CandidateRejected, EventReview, endpoint_names


@dataclass(frozen=True)
class Ownership:
    """由业务服务重读，禁止从模型参数构造。"""
    project: str
    kind: Literal['chapter', 'draft']
    target: str
    task: str
    basis: AnalysisInput


@dataclass
class Receipt:
    """引用按事件、参与者、关系各自的原始提交顺序排列。"""
    report: EventReport
    refs: dict[str, tuple]
    changed: tuple[str, ...]
    stage: dict
    event_indices: dict[tuple[int, int], int]

    def can_finish(self, final: bool | None) -> bool:
        """明确阶段提交保留后续判断。无声明时仅接受每段剧情已有事件判断的封闭目标。"""
        if (final is False or not self.stage['complete'] or self.stage['remaining']
                or self.stage.get('lost_relations')):
            return False
        # 新版关系的结构完整不能替代对归属、持有、保管语义的明确结束判断。
        if final is None and any(link.kind in CANDIDATE_RELATIONS
                                 for event in self.report.verified.events for link in event.relations):
            return False
        return final is True or not missing_actions(self.report.verified)


def missing_actions(result, required=()):
    """同段可以承载多件事，既有交付数及固定正文范围不随重新分类缩减。"""
    counts = Counter((event.start, event.end) for event in result.events)
    targets = Counter(required)
    for row in result.classifications:
        if row.category == '剧情正文':
            targets.setdefault((row.start, row.end), 1)
    return [list(span) for span, minimum in targets.items() if counts[span] < minimum]


def coverage_outcomes(result, stage):
    """只描述本轮正文核对，未决判断不能因摘录已定位而记为无新增。"""
    pending = {i for i, _, _ in stage.get('pending_relations', [])}
    unresolved = {tuple(span) for span in stage.get('missing_actions', [])}
    ready = set(stage.get('verified_events', []))
    findings = {item.passage_start for item in result.features}
    for index, event in enumerate(result.events):
        findings.add(event.start)
        if index not in ready:
            unresolved.add((event.start, event.end))
    outcomes = {}
    for index, row in enumerate(result.classifications):
        span = row.start, row.end
        if row.question or index in pending or span in unresolved or stage.get('blocked'):
            state = 'review'
        elif row.start in findings:
            state = 'checked'
        else:
            state = 'no_additions'
        outcomes.setdefault(state, []).append(list(span))
    return outcomes


def frozen_delivery(basis, window, review):
    """只使用任务授权内仍可定位的原有依据，按出处和动作匹配必要关系。"""
    def active(row):
        return (not row.get('needs_review') and window[0] <= row['start'] < row['end'] <= window[1]
                and basis.raw_text[row['start']:row['end']] == row['excerpt'])

    actions = []
    prior = defaultdict(list)
    for row in basis.prior.get('events', []):
        if active(row):
            span = row['start'], row['end']
            actions.append(span)
            prior[span, row['action']].append(len(row.get('relations', [])))
    for row in basis.classifications:
        span = row['start'], row['end']
        if row['category'] == '剧情正文' and active(row) and span not in actions:
            actions.append(span)
    for key, event in zip(review.links, review.base.events, strict=True):
        if counts := prior.get(((event.start, event.end), event.action)):
            review.required[key] = counts.pop(0)
    return actions


class CandidateBook:
    """由任务执行循环串行使用，不持有正式写入能力。"""

    def __init__(self, owner: Ownership, *, window=None, issued=(), check_coverage=False):
        self._check_coverage = check_coverage
        self._window = tuple(window or (0, len(owner.basis.raw_text)))
        if not 0 <= self._window[0] < self._window[1] <= len(owner.basis.raw_text):
            raise PermissionError('候选不可用')
        self._diagnosed = set()
        self._protected = set()
        self._owner = deepcopy(owner)
        self._history = {}
        self._current = None
        self._review = None
        self._refs = {}
        self._required_actions = []
        self._event_indices = {}
        self._issued = iter(issued)

    def _token(self):
        """按原始分配顺序恢复引用，包含后续撤回的成员。"""
        return next(self._issued, None) or uuid4().hex

    def snapshot(self, owner):
        """只记录通过受理的业务变更，接管时在相同依据上重新复核。"""
        self._check(owner)
        return dict(commands=[[key, signature] for key, (signature, _) in self._history.items()],
                    issued=list(dict.fromkeys(ref for _, receipt in self._history.values() for ref in receipt.refs)))

    def restore(self, owner, commands):
        """重新建立历史回执和最新候选，不触发外部工具。"""
        for key, signature in commands:
            self._apply(owner, key, json.loads(signature))
        if commands and self._check_coverage:
            # 保留原提交回执。只有按相同依据重新通过的当前候选才能标为复用。
            self._current = deepcopy(self._current)
            outcomes = self._current.stage['outcomes']
            if 'checked' in outcomes:
                outcomes['reused'] = outcomes.pop('checked')

    def _check(self, owner):
        if owner != self._owner:
            raise PermissionError('候选不可用')

    def read(self, owner):
        """仅返回当前任务可见的副本。"""
        self._check(owner)
        return deepcopy(self._current)

    def questions(self, owner):
        """只允许对当前缺端补足本事件内的原文定位。"""
        self._check(owner)
        if not self._current:
            return []
        return [(key, key[2] if key[-1] == 'subject' else key[4], '补足出处')
                for key in missing_endpoints(self._current.report)]

    def repeated_problem(self, owner):
        """对照重放后重建的业务进度，忽略提交编号与工具引用。"""
        self._check(owner)
        reports = [item.report for _, item in self._history.values()]
        if len(reports) < 2 or not reports[-1].issues:
            return None

        def judgment(report):
            # 保留所属事件和重复项数量。关系槽位及工具引用仅用于编辑，不参与语义比较。
            issues = sorted(json.dumps((issue.position[:2], issue.source, issue.link, issue.reasons),
                                       sort_keys=True) for issue in report.issues)
            # 正文和事件已冻结，局部编辑只能改动参与者和关系。
            candidate = [(sorted(row.model_dump_json() for row in event.participants),
                          sorted(row.model_dump_json() for row in event.relations))
                         for event in report.verified.events]
            diagnosis = json.dumps((issues, report.pending, report.blocked))
            return Judgment(json.dumps(candidate, sort_keys=True), diagnosis, '局部修正')

        *prior, current = map(judgment, reports)
        reason = current.repetition(tuple(prior), alternative=False)
        return {'no_progress': '无进展', 'judgment_cycle': '判断往返'}.get(reason)

    def resolved_participant(self, owner, name):
        """仅复用已经核验的唯一人工身份，出现多个对应事件时不猜测所问出处。"""
        self._check(owner)
        checked = review_dependencies(owner.basis, self._review)
        matches = [(index, row[name]) for index, row in checked.bindings.items() if name in row]
        if len(matches) == 1:
            index, target = matches[0]
            if any(row['id'] == target and row.get('source') == 'manual' for row in owner.basis.identities):
                return dict(resolved=target, events=[index])
        return None

    def eligible(self, owner):
        """按最新编辑后的候选及固定身份核对可交付的独立范围。"""
        self._check(owner)
        report = self._review.report()
        if report.blocked:
            raise ValueError(report.blocked)
        checked = review_dependencies(owner.basis, self._review)
        result = report.verified
        result.pending_relations = report.pending + [issue.position for issue in checked.relation_issues]
        result.pending_events = [dict(index=i, reasons=reasons) for i, reasons in checked.blockers.items()]
        result.events = list(checked.ready.values())
        result.stages = [deepcopy(self._current.stage)]
        if result.pending_events and self._window != (0, len(owner.basis.raw_text)):
            # 受阻事件不在交付列表里，保留原提交路径才能在合并后定位其原句。
            result.stages[0]['event_sources'] = [
                dict(index=index, classification=i, event=j)
                for (i, j), index in self._current.event_indices.items()]
        return result

    def submitted(self, owner, request, body):
        """按原提交的编号和完整内容判断是否应重放，避免误入后续局部修正。"""
        return self._matches(owner, request, ['submit', body])

    def edited(self, owner, request, ref, value=None, add=None):
        """已受理的修正按原始命令重放，不再依据修正后的未决范围判断。"""
        return self._matches(owner, request, ['edit', ref, value, add])

    def _matches(self, owner, request, command):
        self._check(owner)
        prior = self._history.get(request) if isinstance(request, str) else None
        return prior is not None and prior[0] == json.dumps(command, sort_keys=True)

    def submit(self, owner, request, body):
        """同一提交只处理一次，重放保留原始回执。"""
        return self._apply(owner, request, ['submit', body])

    def edit(self, owner, request, ref, value=None, *, add=None):
        """向事件追加角色或关系，按成员引用替换，省略值则撤回。"""
        return self._apply(owner, request, ['edit', ref, value, add])

    def _apply(self, owner, request, command):
        self._check(owner)
        signature = json.dumps(command, sort_keys=True, allow_nan=False)
        if request in self._history:
            original, receipt = self._history[request]
            if original != signature:
                raise ValueError('提交冲突')
            return deepcopy(receipt)
        if command[0] == 'submit':
            self._start(owner, command[1])
            changed = tuple(self._refs)
        else:
            changed = self._edit(*command[1:])
        report = self._review.report()
        target = owner.basis.authorized or [[0, len(owner.basis.raw_text)]]
        rows = report.verified.classifications
        stage = dict(target=target, verified_ranges=[[r.start, r.end] for r in rows],
                     remaining=list(gaps(owner.basis.raw_text, [r.model_dump() for r in rows], target)),
                     complete=False)
        try:
            checked = review_dependencies(owner.basis, self._review)
        except ValueError as error:
            stage['blocked'] = str(error)
        else:
            stage.update(verified_events=list(checked.ready), optional_questions=checked.questions,
                         dependencies=[dict(index=i, reasons=r) for i, r in checked.blockers.items()],
                         pending_relations=report.pending + [issue.position for issue in checked.relation_issues],
                         complete=report.complete and not checked.blockers and not checked.relation_issues)
            if pending := [issue.position for issue in checked.relation_issues
                           if issue.reasons.get('ownership') == '相关认知待复核']:
                stage['review_required'] = pending
            # 关系按稳定引用跨修正核对，撤回或依赖受阻都不算解决。
            if self._current:
                self._compare_relations(stage, self._current)
            else:
                stage['resolved_relations'] = []
        if self._review.reviews:
            stage['ownership_reviews'] = list(self._review.reviews)
        if self._check_coverage or self._required_actions:
            missing = missing_actions(report.verified, self._required_actions)
            if missing:
                stage['missing_actions'] = missing
                stage['complete'] = False
        if self._check_coverage:
            stage['outcomes'] = coverage_outcomes(report.verified, stage)
        stage['gains'] = []
        for problem in missing_endpoints(report):
            if problem not in self._diagnosed:
                self._diagnosed.add(problem)
                stage['gains'].append(dict(problem=problem, reason='定位缺端'))
        self._current = Receipt(report, self._refs.copy(), changed, stage, self._event_indices)
        self._history[request] = signature, self._current
        return deepcopy(self._current)

    def _compare_relations(self, stage, prior):
        """失效用旧位置，保留和解决用新位置，避免删除造成的序号漂移。"""
        keys = list(self._review.links)

        def accepted(state, refs):
            ready = {keys[index] for index in state.get('verified_events', ())}
            pending = set(state.get('pending_relations', ()))
            return {token: (*path[:2], path[3]) for token, path in refs.items()
                    if path[2] == 'relations' and path[:2] in ready and (*path[:2], path[3]) not in pending}

        before = accepted(prior.stage, prior.refs)
        after = accepted(stage, self._refs)
        unresolved = set(prior.stage.get('pending_relations', ()))
        stage['lost_relations'] = [pos for ref, pos in before.items() if ref not in after]
        stage['retained_relations'] = [pos for ref, pos in after.items() if ref in before]
        stage['resolved_relations'] = [
            pos for ref, pos in after.items() if ref in prior.refs
            and (*prior.refs[ref][:2], prior.refs[ref][3]) in unresolved]

    def _start(self, owner, body):
        if self._current:
            raise PermissionError('候选不可用')
        review = EventReview(owner.basis, body, window=self._window)
        if self._check_coverage and (review.failure or review.location_error):
            raise CandidateRejected(review.failure or review.location_error)
        if not review.base:
            raise PermissionError('候选不可用')
        self._required_actions = frozen_delivery(owner.basis, self._window, review)
        for key, event in zip(review.links, review.events, strict=True):
            self._refs[self._token()] = (*key, 'event')
            for field, rows in [('participants', event.participants), ('relations', review.links[key])]:
                for index in range(len(rows)):
                    self._refs[self._token()] = (*key, field, index)
        self._event_indices = {key: index for index, key in enumerate(review.links)}
        self._review = review

    def protect(self, owner, refs):
        """业务侧采用或人工确认后锁定对应成果及必要依赖。"""
        self._check(owner)
        tokens = set(refs)
        if not tokens.issubset(self._refs):
            raise PermissionError('候选不可用')
        self._protected.update(tokens)

    def _edit(self, ref, value, add):
        if ref not in self._refs:
            raise PermissionError('候选不可用')
        i, j, field, *slot = self._refs[ref]
        if field == 'event' and add == 'ownership_review':
            basis = ReviewBasis.model_validate(value)
            index = self._event_indices[i, j]
            evidence = basis.check(self._review.base.events, index)
            evidence['event'] = index
            slots = affected_slots(self._review.links[i, j], evidence)
            affected = [token for token, path in self._refs.items()
                        if path[:3] == (i, j, 'relations') and path[3] in slots]
            if self._protected.intersection([ref, *affected]):
                raise PermissionError('候选不可用')
            if evidence not in self._review.reviews:
                self._review.reviews.append(evidence)
            return tuple(affected)
        if add is not None:
            if field != 'event' or add not in ('participants', 'relations') or value is None:
                raise PermissionError('候选不可用')
            field = add
        elif field == 'event':
            raise PermissionError('候选不可用')
        event = self._review.base.events[self._event_indices[i, j]]
        links = self._review.links[i, j]
        rows = links if field == 'relations' else event.participants
        if value is not None:
            if not isinstance(value, dict):
                raise ValueError('候选格式无效')
            value = deepcopy(value) if field == 'relations' else EventParticipant.model_validate(value)
        old = rows[slot[0]] if slot else None
        if value == old:
            return ()
        changed = [ref]
        if field == 'participants':
            names = [p.ref or p.name for p in (old, value) if p]
            for token, path in self._refs.items():
                if path[:3] == (i, j, 'relations'):
                    link = links[path[3]]
                    if any(name in names for name in endpoint_names(link)):
                        changed.append(token)
        if self._protected.intersection(changed) or any(
                self._refs[token] == (i, j, 'event') for token in self._protected):
            raise PermissionError('候选不可用')
        if add:
            ref = self._token()
            changed[0] = ref
            self._refs[ref] = (i, j, field, len(rows))
            rows.append(value)
        elif value is None:
            rows.pop(slot[0])
            del self._refs[ref]
            for token, path in self._refs.items():
                if path[:3] == (i, j, field) and path[3] > slot[0]:
                    self._refs[token] = (i, j, field, path[3] - 1)
        else:
            rows[slot[0]] = value
        return tuple(changed)


def missing_endpoints(report):
    """以原文、关系和缺端辨认同一问题，忽略工具编号。"""
    for issue in report.issues:
        for side in issue.missing_participants:
            if issue.source:
                link = issue.link
                yield (*issue.source, link['subject'], link['kind'], link['target'], link['status'], side)
