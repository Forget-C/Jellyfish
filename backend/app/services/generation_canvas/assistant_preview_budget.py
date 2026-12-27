"""Map canvas preview diagnostics to the shared attempt budget."""

from collections import defaultdict
from dataclasses import dataclass
from hashlib import sha256
import json
import re

from app.agent_execution import Judgment
from app.schemas.canvas_assistant_edit import (
    CanvasAssistantEditGroup, CanvasAssistantProposalIssue, ProposedCanvasBatchGroup,
)
from app.services.chat.execution_budget import AttemptBudget, AttemptUsage


PREVIEW_ATTEMPT_LIMIT = 3
_BATCH_SCOPE = 'preview_batch_shape'
_EXHAUSTED = '此问题的预演额度已用完。请交付已有设计或询问用户。仅追加时间不会重置预演次数。'


class PreviewHistory(AttemptUsage):
    """The first two failed judgments suffice for the three-preview window."""

    judgments: tuple[Judgment, ...]


class StoppedPreview(AttemptUsage):
    """Keep the last unresolved cause on the server when a later call is skipped."""

    diagnostic: str
    missing: tuple[str, ...] = ()


def _digest(value) -> str:
    encoded = json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
    return sha256(encoded).hexdigest()


def auxiliary_preview_scope(name: str, arguments: dict) -> str:
    """Group legacy preview edits by the kind and stable target of the operation."""
    if name == 'preview_canvas_layout':
        cards = arguments.get('card_ids')
        cards = sorted({card for card in cards if isinstance(card, str)}) if isinstance(cards, list) else []
        return _digest((name, cards))
    change = arguments.get('change')
    change = change if isinstance(change, dict) else {}
    return _digest((name, *(change.get(key) if isinstance(change.get(key), str) else None for key in (
        'kind', 'card_id', 'source_card', 'target_card', 'target_port', 'card_type',
    ))))


def preview_fingerprint(arguments, diagnostic) -> str:
    """Compare the submitted input and diagnostic without storing either."""
    return _digest((arguments, diagnostic))


def _operation_data(operation: dict) -> dict:
    nested = operation.get('change')
    return nested if isinstance(nested, dict) else operation


_TARGET_IDENTITIES = {
    'video_prompt_segment': ('segment_id',),
    'acceptance_requirement': ('requirement_id',),
    'model_prompt_segment': ('segment_id',),
    'design_text_field': ('field_name',),
    'release_binding': ('binding_id',),
    'disconnect_cards': ('edge_id',),
}


def _target_identity(target):
    if not isinstance(target, dict):
        return None
    kind = target.get('kind')
    if not isinstance(kind, str):
        return None
    identity = (target.get(key) for key in _TARGET_IDENTITIES.get(kind, ()))
    return kind, tuple(value if isinstance(value, str) else None for value in identity)


def _operation_scope(operation) -> str | None:
    if not isinstance(operation, dict):
        return None
    data = _operation_data(operation)
    if isinstance(data.get('card_id'), str):
        return _digest((data['card_id'], _target_identity(data.get('target'))))
    if isinstance(data.get('reference'), str):
        return _digest(('new_card', data['reference']))
    if isinstance(data.get('source_card'), str) and isinstance(data.get('target_card'), str):
        return _digest((operation.get('kind'), data['source_card'], data['target_card'], data.get('target_port')))
    return None


def _effective_input(operation):
    if not isinstance(operation, dict):
        return operation
    data = _operation_data(operation)
    target = data.get('target')
    value = data.get('text')
    if isinstance(target, dict) and target.get('kind') == 'video_duration' and isinstance(value, str):
        value = value.strip()
        if re.fullmatch(r'[+-]?\d+\.\d+', value):
            value = value.rstrip('0').rstrip('.')
        data = {**data, 'text': value}
    return {**data, 'kind': operation.get('kind')}


@dataclass(frozen=True)
class _Group:
    changes: list

    @property
    def operation_scopes(self) -> list[str | None]:
        return [_operation_scope(change) for change in self.changes]

    @property
    def scope(self) -> str:
        return _digest(sorted({scope for scope in self.operation_scopes if scope}))

    def issue_scope(self, issue: CanvasAssistantProposalIssue) -> str:
        if issue.operation and 1 <= issue.operation <= len(self.changes):
            return self.operation_scopes[issue.operation - 1] or self.scope
        return self.scope

    def judgment(self, issues: list[CanvasAssistantProposalIssue]) -> Judgment:
        candidate = _digest(sorted(_digest(_effective_input(change)) for change in self.changes))
        diagnosis = _digest(sorted(_digest((issue.field, issue.source_card, issue.target_card,
                                             sorted(issue.candidate_ids or ()))) for issue in issues))
        return Judgment(candidate, diagnosis, 'preview_canvas_changes')


class CanvasPreviewAttempts:
    """Bound retries for the same unresolved edit or malformed group."""

    def __init__(self, groups: list, previous: dict[str, AttemptUsage]) -> None:
        self.budget = AttemptBudget(PREVIEW_ATTEMPT_LIMIT, previous)
        self.groups = {}
        self.invalid_batch_size = not 1 <= len(groups) <= 8
        for index, group in enumerate(groups, start=1):
            raw = group.model_dump(mode='json') if isinstance(group, ProposedCanvasBatchGroup) else group
            changes = raw.get('changes') if isinstance(raw, dict) else None
            self.groups[index] = _Group(changes if isinstance(changes, list) else [])

    def overlaps(self, summary: CanvasAssistantEditGroup, number: int | None = None) -> bool:
        """Avoid retaining a previously valid group that this batch is replacing."""
        groups = (self.groups[number],) if number is not None else self.groups.values()
        requested = {scope for group in groups for scope in group.operation_scopes if scope}
        for edit in summary.edits:
            if edit.origin_reference and _digest(('new_card', edit.origin_reference)) in requested:
                return True
            if _digest((edit.card_id, _target_identity(edit.target.model_dump(mode='json')))) in requested:
                return True
        return False

    def mark_regressions(self, issues, previous) -> None:
        """A failed replacement invalidates the prior approval unit as a whole."""
        for issue in issues:
            if issue.group in self.groups:
                titles = [group.title for group in previous if self.overlaps(group, issue.group)]
                if titles:
                    issue.message += f" 原预演组「{'、'.join(titles)}」回退，关联修改需整组重新核对。"

    def reassess(self, observed: set[str]) -> None:
        """Only a newly satisfied detail dependency can release an early stop."""
        for scope, prior in self.budget.usage.items():
            if (isinstance(prior, StoppedPreview) and prior.reason == 'unchanged'
                    and prior.used < PREVIEW_ATTEMPT_LIMIT and prior.missing and observed.issuperset(prior.missing)):
                self.budget.usage[scope] = AttemptUsage(used=prior.used)

    def blocked(self) -> dict[int, str]:
        """Preserve group positions while skipping exhausted independent work."""
        if self.invalid_batch_size and self.budget.blocked(_BATCH_SCOPE):
            return {0: _BATCH_SCOPE}
        blocked = {}
        for number, group in self.groups.items():
            scopes = [group.scope, *(scope for scope in group.operation_scopes if scope)]
            exhausted = next((scope for scope in scopes if self.budget.blocked(scope)), None)
            if exhausted:
                blocked[number] = exhausted
        return blocked

    def record(self, issues: list[CanvasAssistantProposalIssue], blocked: dict[int, str], detail_gaps) -> tuple[dict, ...]:
        """Account once per failed problem and return model-facing receipts."""
        failures = defaultdict(list)
        for issue in issues:
            if self.invalid_batch_size and issue.group is None and 0 not in blocked:
                failures[(0, _BATCH_SCOPE)].append(issue)
            if issue.group in self.groups and issue.group not in blocked:
                group = self.groups[issue.group]
                failures[(issue.group, group.issue_scope(issue))].append(issue)
        receipts = {number: {'scope': scope, **self.budget.report(scope)} for number, scope in blocked.items()}
        counted = set()
        for (number, scope), detected in failures.items():
            if scope not in counted:
                prior = self.budget.usage.get(scope)
                history = prior.judgments if isinstance(prior, PreviewHistory) else ()
                judgment = self.groups[number].judgment(detected) if number else Judgment(
                    _digest(len(self.groups)), 'batch_size', 'preview_canvas_changes')
                repetition = judgment.repetition(history, alternative=False)
                self.budget.spend(scope, fingerprint=_digest((judgment.candidate, judgment.diagnosis)))
                usage = self.budget.usage[scope]
                if not usage.reason:
                    self.budget.usage[scope] = PreviewHistory(**usage.model_dump(), judgments=(*history, judgment))
                else:
                    reason = {'no_progress': '候选与诊断未变化。', 'judgment_cycle': '在无效候选间往返。'}.get(repetition, '')
                    missing = detail_gaps.get((number, detected[0].operation), ())
                    notice = ('本组暂停，补齐上述正文后可用剩余一次机会重验。'
                              if missing and usage.used < PREVIEW_ATTEMPT_LIMIT else _EXHAUSTED)
                    detected[0].message = (
                        f'{detected[0].message} {reason}已预演 {usage.used} 次，'
                        f'其中自动修正 {usage.used - 1} 次。{notice}'
                    )
                    self.budget.usage[scope] = StoppedPreview(**usage.model_dump(), diagnostic=detected[0].message, missing=missing)
                counted.add(scope)
            status = {'scope': scope, **self.budget.report(scope)}
            prior = receipts.get(number)
            if prior is None or status['remaining'] < prior['remaining']:
                receipts[number] = status
        return tuple({'group': number or None, **status} for number, status in sorted(receipts.items()))

    @staticmethod
    def exhausted_issues(blocked: dict[int, str], previous: dict[str, AttemptUsage]) -> list[CanvasAssistantProposalIssue]:
        """Provide an actionable issue for each group skipped by the budget."""
        return [CanvasAssistantProposalIssue(
            group=number or None, message=usage.diagnostic if isinstance(usage, StoppedPreview) else _EXHAUSTED,
        ) for number, scope in blocked.items() if (usage := previous.get(scope))]
