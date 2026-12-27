"""Map canvas preview diagnostics to the shared attempt budget."""

from collections import defaultdict
from dataclasses import dataclass
from hashlib import sha256
import json
import re

from app.schemas.canvas_assistant_edit import (
    CanvasAssistantEditGroup, CanvasAssistantProposalIssue, ProposedCanvasBatchGroup,
)
from app.services.chat.execution_budget import AttemptBudget, AttemptUsage


PREVIEW_ATTEMPT_LIMIT = 3
_BATCH_SCOPE = 'preview_batch_shape'
_EXHAUSTED = '此问题的预演额度已用完。请交付已有设计、询问用户或在新轮次继续。'


class StoppedPreview(AttemptUsage):
    """Keep the last unresolved cause on the server when a later call is skipped."""

    diagnostic: str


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

    def fingerprint(self, issues: list[CanvasAssistantProposalIssue]) -> str:
        return _digest((sorted(_digest(_effective_input(change)) for change in self.changes),
                        sorted((issue.field or '', issue.message) for issue in issues)))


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

    def overlaps(self, summary: CanvasAssistantEditGroup) -> bool:
        """Avoid retaining a previously valid group that this batch is replacing."""
        requested = {scope for group in self.groups.values() for scope in group.operation_scopes if scope}
        for edit in summary.edits:
            if edit.origin_reference and _digest(('new_card', edit.origin_reference)) in requested:
                return True
            if _digest((edit.card_id, _target_identity(edit.target.model_dump(mode='json')))) in requested:
                return True
        return False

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

    def record(self, issues: list[CanvasAssistantProposalIssue], blocked: dict[int, str]) -> tuple[dict, ...]:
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
                fingerprint = self.groups[number].fingerprint(detected) if number else _digest([
                    len(self.groups), [issue.message for issue in detected],
                ])
                self.budget.spend(scope, fingerprint=fingerprint)
                usage = self.budget.usage[scope]
                if usage.reason:
                    reason = '候选与诊断未变化。' if usage.reason == 'unchanged' else ''
                    detected[0].message = (
                        f'{detected[0].message} {reason}已预演 {usage.used} 次，'
                        f'其中自动修正 {usage.used - 1} 次。{_EXHAUSTED}'
                    )
                    self.budget.usage[scope] = StoppedPreview(**usage.model_dump(), diagnostic=detected[0].message)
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
