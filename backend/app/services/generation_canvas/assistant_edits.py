"""Translate scoped model operations into reviewable edit candidates."""

from copy import copy
import json
import re
from uuid import uuid4

from fastapi import HTTPException
from langchain_core.tools import ToolException
from pydantic import ValidationError

from app.schemas.canvas_assistant import CanvasAssistantFieldRevision, CanvasAssistantReadContext
from app.schemas.canvas_assistant_edit import (
    CanvasAssistantChange, CanvasAssistantEditGroup,
    CanvasAssistantEditTarget,
    CanvasAssistantProposal, CanvasAssistantProposalIssue,
    CanvasAssistantRemovalTarget, ProposedBatchCard, ProposedBatchConnection, ProposedBatchField, ProposedBatchModelCard,
    ProposedBatchRemoval, ProposedCanvasBatchGroup, ProposedFieldEdit,
)
from app.schemas.canvas_assistant_structure import (
    AddCanvasCardTarget, AddModelCard, ConnectCardsTarget, VideoInputTarget, VideoTextUse, VideoCharacterUse,
)
from app.schemas.canvas_edit_intents import (
    AcceptanceRequirementEdit, CardTextEdit, DeleteCardEdit, DesignTextFieldEdit, DisconnectCardsEdit, ModelPromptSegmentEdit,
    ReleaseBindingEdit, VideoDurationEdit, VideoPromptSegmentEdit,
)
from app.schemas.generation_canvas import (
    CanvasDocument, GenerationCanvasEdge, ModelCard, PromptReference, PromptText,
    TextContentCard, VideoModelCard,
)
from app.services.generation_canvas.catalog import CARD_TITLES
from app.services.generation_canvas.editable_fields import apply_text, editable_text, normalize_text
from app.services.generation_canvas.assistant_removals import apply_removal, removal_impact
from app.services.generation_canvas.assistant_structure import (
    append_candidate_edge, assistant_card_configuration, assistant_card_copy, preview_assistant_connection,
)
from app.services.generation_canvas.assistant_video_inputs import adopt_video_input
from app.services.generation_canvas.capabilities import parameter_diagnostics
from app.services.generation_canvas.errors import CanvasDomainError
from app.services.generation_canvas.graph import validate_graph


_DURATION_CHOICE = '视频时长须为正整数秒。请确认可执行的整秒时长，或保留设计值并暂缓这一项。'
SHOT_GROUP_CODE = re.compile(r'(?<![\w-])S\d{2,}(?![\w-])', re.ASCII | re.IGNORECASE)


class ExistingCardChoice(ToolException):
    """Surface potential duplicate creations as choices in the assistant composer."""

    def __init__(self, card_ids):
        self.card_ids = card_ids
        super().__init__('请选择沿用的卡片，或明确要求另建副本：' + '、'.join(card_ids))


def _missing_detail(missing: set[str]) -> str:
    ids = json.dumps(sorted(missing), ensure_ascii=False)
    return (f'本轮尚未核对卡片正文，缺少的 card_ids 为 {ids}。请用 read_canvas 的 detail 视图分批补读，'
            '保留用户已定选择，取得正文后再预演本组。无读取权限、无正文或仅剩必要复核额度时停止本组并说明缺口。')


class _PreviewFieldIssue(ToolException):
    """Locate a field validation result in its original model operation."""

    def __init__(self, field: str | None, message: str, missing=()):
        self.missing = tuple(sorted(missing))
        super().__init__(message)
        self.field = field


def _expand_model_creation(operation):
    """Lower creation-time seconds to the standard field edit in the same approval group."""
    if not isinstance(operation, ProposedBatchCard) or not isinstance(operation.card, ProposedBatchModelCard):
        return (operation,)
    requested = operation.card
    card = AddModelCard(kind=requested.kind, modality=requested.modality, prompt=requested.prompt)
    creation = operation.model_copy(update={'card': card})
    if requested.seconds is None:
        return (creation,)
    duration = ProposedBatchField(kind='edit_field', change=ProposedFieldEdit(
        card_id=operation.reference, target=VideoDurationEdit(kind='video_duration'), text=str(requested.seconds),
    ))
    return creation, duration


def whole_prompt_key(change):
    """Only independent plain-text drafts can compete for the same prompt."""
    target = change.target
    if (isinstance(target, ModelPromptSegmentEdit) and target.basis_ids is not None
            and not (target.match_text or target.text_source_id or target.requirement_id or target.exclude)):
        return change.card_id, target.segment_id
    return None


class CanvasAssistantEditDraft:
    """Build one in-memory preview from the chosen saved cards."""

    def __init__(self, context: CanvasAssistantReadContext, saved_document: CanvasDocument, visible_document=None):
        target_ids = set(context.target_card_ids)
        self.observed_basis_ids: set[str] = set()
        self.unread_card_ids: set[str] = set()
        self.readable_card_ids = {card['id'] for card in context.cards}
        self.cards = {card['id']: card for card in context.cards if card['id'] in target_ids}
        self.saved_cards = {card.id: card for card in saved_document.cards if card.id in self.cards}
        self.visible_document = visible_document or saved_document
        self.proposal: CanvasAssistantProposal | None = None
        self.detail_gaps: dict[tuple[int, int], tuple[str, ...]] = {}
        self.proposal_issues: list[CanvasAssistantProposalIssue] = []
        self.user_request = ''
        self.writing_shot_plan = False
        self.visible_edges = {edge.id for edge in self.visible_document.edges}
        self.unavailable_origins: dict[tuple[str | None, str, str | None], bool] = {}
        self.visible_ids = {card.id for card in self.visible_document.cards}
        self.video_inputs = ({}, {})
        self.default_video_model_id: str | None = None
        self.applied_cards: dict[str, CanvasAssistantChange] = {}
        self.reused_cards: set[str] = set()
        self.repair_exclusions: set[tuple[str, str, str]] = set()

    def applied_context(self, raw_proposal):
        """Index committed creations that are still visible and writable in this turn."""
        if not raw_proposal:
            return []
        proposal = CanvasAssistantProposal.model_validate(raw_proposal)
        applied = ([e for g in proposal.groups if g.state == 'applied' for e in g.edits]
                   if proposal.groups else [proposal] if proposal.state == 'applied' else [])
        summary = []
        for edit in applied:
            if edit.card_id not in self.saved_cards:
                if isinstance(edit.target, AddCanvasCardTarget):
                    key = edit.origin_reference, edit.target.card.model_dump_json(), edit.target.display_title
                    self.unavailable_origins[key] = edit.card_id in self.visible_ids
                continue
            if isinstance(edit.target, AddCanvasCardTarget):
                self.applied_cards[edit.card_id] = edit
                summary.append((edit.card_id, edit.origin_reference, edit.card_name))
            elif isinstance(edit.target, ConnectCardsTarget) and edit.target.source_card in self.cards:
                summary.append((edit.target.source_card, edit.target.target_card, '曾连接'))
        return summary

    def existing_creation(self, card, reference=None, display_title=None):
        """Resolve durable origin plus creation payload; ambiguous identities need a user decision."""
        matches = [edit for edit in self.applied_cards.values()
                   if edit.target.card == card and edit.target.display_title == display_title]
        exact = [edit for edit in matches if reference and edit.origin_reference == reference]
        if len(exact) == 1 and not any(line.startswith('使用已有卡 ') for line in self.user_request.splitlines()):
            return exact[0].card_id
        related = matches or [edit for edit in self.applied_cards.values()
                              if reference and edit.origin_reference == reference and type(edit.target.card) is type(card)]
        if related:
            selected = [edit.card_id for edit in related if f'使用已有卡 {edit.card_id}' in self.user_request
                        or self.copy_requested(edit.card_id)]
            if len(selected) == 1:
                return selected[0]
            raise ExistingCardChoice([edit.card_id for edit in related])
        unavailable = self.unavailable_origins.get((reference, card.model_dump_json(), display_title))
        if unavailable:
            raise ToolException('原卡在当前选区之外，请引用原卡或切换到整张画布后继续。')
        if unavailable is False and not re.search(r'重新创建|重建|重新新建', self.user_request):
            raise ToolException('此前创建的卡片已经移除；如需恢复，请明确要求重建。')
        return None

    def copy_requested(self, source_id):
        """Require the user's copy instruction to cover this source rather than a different clause."""
        choice = self.user_request.splitlines()[-1].strip() if self.user_request else ''
        if choice.startswith('另建副本 '):
            return choice == f'另建副本 {source_id}'
        for clause in re.split(r'[，。；,;\n]|并给|然后', self.user_request):
            if not re.search(r'复制|另建副本|\b(copy|duplicate|clone)\b', clause, re.I):
                continue
            if re.search(r'不要|不用|别|无需|不复制|如果|是否|怎么|[?？]|\b(not|never|if)\b', clause, re.I):
                continue
            named = {key for key, edit in self.applied_cards.items() if key in clause or
                     (edit.origin_reference and re.search(r'(?<![A-Za-z0-9_-])' + re.escape(edit.origin_reference)
                                                          + r'(?![A-Za-z0-9_-])', clause))}
            if named:
                return source_id in named
            if source_id in clause or set(self.cards) == {source_id}:
                return True
            source = self.saved_cards.get(source_id)
            if source and source.type == 'model.video' and '视频卡' in clause:
                count = sum(card.type == source.type for card in self.saved_cards.values())
                return '所有' in clause or '全部' in clause or bool(count == 2 and re.search(r'(两|2)张', clause))
        return False

    @property
    def available(self) -> bool:
        """Only an existing editable card can get a proposal tool."""
        return any(self.cards[card.id]['type'] == card.type
                   for card in self.saved_cards.values())

    def _preview(self, card_id: str, target: CanvasAssistantEditTarget, text: str) -> CanvasAssistantChange | None:
        saved = self.saved_cards.get(card_id)
        if saved is None or self.cards[card_id]['type'] != saved.type:
            raise ToolException('Choose an existing card in the locked scope')
        card = type(saved).model_validate(self.cards[card_id])
        if isinstance(target, ModelPromptSegmentEdit):
            sources = set(target.basis_ids or ())
            if target.text_source_id:
                sources.add(target.text_source_id)
            if card_id in sources:
                raise _PreviewFieldIssue('change.target', '目标卡不能作为自身的创作依据，请用户确认其他来源。')
            if not sources.issubset(self.readable_card_ids):
                raise _PreviewFieldIssue('change.target', '创作依据不存在或超出本轮可读范围，停止本组，请用户确认可用来源。')
            if missing := sources - self.observed_basis_ids:
                raise _PreviewFieldIssue('change.target', _missing_detail(missing), missing)
        if isinstance(target, AcceptanceRequirementEdit) and any(
                source.card_id not in self.readable_card_ids for source in target.sources):
            raise _PreviewFieldIssue('change.target', '请选择当前范围内的验收候选。')
        field = editable_text(card, target, self.visible_document)
        if field is None:
            raise _PreviewFieldIssue('change.target', '请选择支持该编辑的现有字段。')
        try:
            normalized = normalize_text(target, text)
        except CanvasDomainError as error:
            message = error.detail['message']
            if isinstance(target, VideoDurationEdit):
                message = self._duration_feedback(card, text, _DURATION_CHOICE)
            raise _PreviewFieldIssue('change.text', message) from error
        if isinstance(target, ModelPromptSegmentEdit):
            if target.requirement_id:
                raise _PreviewFieldIssue('change.target', '验收要求只能作为写作参考，请直接提供正文。')
            if target.exclude and target.text_source_id:
                raise _PreviewFieldIssue('change.target', '请选定一个操作，替换引用或排除原内容。')
            if target.exclude:
                normalized = ''
            if target.text_source_id:
                from app.services.generation_canvas.prompt_revision import source_text
                normalized = source_text(self.visible_document, target.text_source_id)
                if not normalized:
                    raise _PreviewFieldIssue('change.target', '请选择有内容的文本卡。')
        if (field.text == normalized and not (isinstance(target, ModelPromptSegmentEdit) and target.text_source_id)
                and not (isinstance(target, AcceptanceRequirementEdit) and target.sources)):
            return None
        if isinstance(target, VideoDurationEdit) and not self._supports_duration(card, int(normalized)):
            raise _PreviewFieldIssue('change.text', self._duration_feedback(card, text, '时长超出模型允许范围。'))
        return CanvasAssistantChange(
            card_id=card_id, card_name=self.visible_document.display_titles.get(f'card:{card_id}') or CARD_TITLES[card.type],
            target=target, before=field.text, after=normalized,
        )

    def _supports_duration(self, card: VideoModelCard, seconds: int) -> bool:
        capability = self.video_inputs[1].get(card.model_id)
        if capability is None:
            return True
        return ((capability.min_seconds is None or seconds >= capability.min_seconds)
                and (capability.max_seconds is None or seconds <= capability.max_seconds))

    def _duration_feedback(self, card: VideoModelCard, text: str, message: str) -> str:
        value = json.dumps(text if len(text) <= 48 else text[:48] + '…', ensure_ascii=False)
        capability = self.video_inputs[1].get(card.model_id)
        constraints = []
        if capability:
            if capability.min_seconds is not None:
                constraints.append(f'至少 {capability.min_seconds} 秒')
            if capability.max_seconds is not None:
                constraints.append(f'至多 {capability.max_seconds} 秒')
        allowed = f" 当前模型允许{'、'.join(constraints)}。" if constraints else ''
        return f'{message} 收到 {value}。{allowed}'

    def preview_batch(self, groups: list, *, alternatives: bool = False,
                      blocked: list[CanvasAssistantProposalIssue] | None = None) -> CanvasAssistantProposal | None:
        """Preview independent groups atomically and report failures against original positions."""
        if self.proposal:
            raise ToolException('A preview has already been prepared for this turn')
        self.detail_gaps = {}
        self.proposal_issues = list(blocked or ())
        blocked_groups = {issue.group for issue in self.proposal_issues}
        if not 1 <= len(groups) <= 8:
            self.proposal_issues.append(CanvasAssistantProposalIssue(message='提案须包含 1 至 8 个审批组。'))
            return None
        parsed = {}
        known_operations = {}
        owners: dict[str, set[int]] = {}
        components = {index: {index} for index in range(1, len(groups) + 1)}
        for index, raw in enumerate(groups, start=1):
            group_data = raw.model_dump() if isinstance(raw, ProposedCanvasBatchGroup) else raw
            changes = group_data.get('changes') if isinstance(group_data, dict) else None
            for position, change in enumerate(changes if isinstance(changes, list) else [], start=1):
                if isinstance(change, dict) and change.get('kind') == 'add_card':
                    data = change.get('change', change)
                    reference = data.get('reference') if isinstance(data, dict) else None
                    if isinstance(reference, str):
                        owners.setdefault(reference, set()).add(index)
                try:
                    operation = ProposedCanvasBatchGroup.model_validate({'title': 'Operation', 'changes': [change]}).changes[0]
                    known_operations.setdefault(index, []).append((position, operation))
                except ValidationError:
                    pass
            if index in blocked_groups:
                continue
            try:
                parsed[index] = ProposedCanvasBatchGroup.model_validate(group_data)
            except ValidationError as error:
                for issue in error.errors(include_context=False)[:8]:
                    path = issue['loc']
                    operation = path[1] + 1 if len(path) > 1 and path[0] == 'changes' and isinstance(path[1], int) else None
                    field = '.'.join(str(part) for part in (path[2:] if operation else path))
                    message = issue['msg'][:480]
                    if field == 'add_card.card.add_model_card.seconds' and issue['type'] in ('int_type', 'greater_than'):
                        message = _DURATION_CHOICE
                    value = issue.get('input')
                    if issue['type'] != 'missing' and isinstance(value, (int, float, str)):
                        value = value[:48] + '…' if isinstance(value, str) and len(value) > 48 else value
                        message += f' 收到 {json.dumps(value, ensure_ascii=False)}。'
                    self.proposal_issues.append(CanvasAssistantProposalIssue(
                        group=index, operation=operation, field=field, message=message,
                    ))
        for index, operations in known_operations.items():
            for position, op in operations:
                if isinstance(op, (ProposedBatchConnection, VideoTextUse, VideoCharacterUse)):
                    references = (op.source_card, op.target_card)
                elif isinstance(op, ProposedBatchField):
                    references = (op.change.card_id,)
                else:
                    continue
                for reference in references:
                    origins = owners.get(reference, set())
                    if reference in self.cards or index in origins or not origins:
                        continue
                    if len(origins) != 1:
                        self.proposal_issues.append(self._batch_issue(
                            index, position, op, f'新卡引用 {reference} 对应多个审批组。',
                        ))
                        continue
                    merged = components[index] | components[next(iter(origins))]
                    for member in merged:
                        components[member] = merged
        preview = []
        targets: set[tuple[str, str]] = set()
        drafts = set()
        for first, members in components.items():
            if first != min(members):
                continue
            if any(issue.group in members for issue in self.proposal_issues):
                for member in sorted(members - {issue.group for issue in self.proposal_issues}):
                    self.proposal_issues.append(CanvasAssistantProposalIssue(
                        group=member, message='此组依赖同一审批单元中需要修正的操作。',
                    ))
                continue
            operations = [(member, position, expanded) for member in sorted(members)
                          for position, operation in enumerate(parsed[member].changes, start=1)
                          for expanded in _expand_model_creation(operation)]
            if len(members) > 1:
                operations.sort(key=lambda item: not isinstance(item[2], ProposedBatchCard))
            local = copy(self)
            local.reused_cards = set()
            local.cards = dict(self.cards)
            local.saved_cards = dict(self.saved_cards)
            local.visible_document = self.visible_document.model_copy(deep=True)
            references: dict[str, str] = {}
            edits = []
            candidate = None
            group_targets = set()
            title = ' / '.join(parsed[member].title for member in sorted(members))
            try:
                for member, position, operation in operations:
                    change = self._batch_operation(local, operation, references)
                    if change is None:
                        continue
                    key = change.card_id, change.target.model_dump_json(exclude={'connection_id'})
                    if self._repair_identity(change) in self.repair_exclusions:
                        raise ToolException('此操作已在原提案通过预演，修正请求只处理未完成项。')
                    candidate = whole_prompt_key(change) if alternatives and len(operations) == 1 else None
                    if key in group_targets or (key in targets and (not candidate or candidate not in drafts)):
                        raise ToolException('Each proposed change must appear once')
                    group_targets.add(key)
                    edits.append(change)
                if any(isinstance(edit.target, (ConnectCardsTarget, VideoInputTarget)) for edit in edits):
                    validate_graph(local.visible_document, self.visible_document)
            except ToolException as error:
                submitted = parsed[member].changes[position - 1]
                if isinstance(error, _PreviewFieldIssue) and error.missing:
                    self.detail_gaps[member, position] = error.missing
                field = error.field if isinstance(error, _PreviewFieldIssue) else None
                if isinstance(submitted, ProposedBatchCard) and isinstance(operation, ProposedBatchField):
                    field = 'add_card.card.add_model_card.seconds'
                self.proposal_issues.append(self._batch_issue(
                    member, position, submitted, str(error), getattr(error, 'card_ids', None), field=field,
                ))
            except CanvasDomainError as error:
                self.proposal_issues.append(CanvasAssistantProposalIssue(group=first, message=error.detail['message']))
            else:
                try:
                    title = local._review_shot_group(title, edits)
                except ToolException as error:
                    self.proposal_issues.append(CanvasAssistantProposalIssue(group=first, message=str(error)))
                    continue
                self.reused_cards.update(local.reused_cards)
                if not edits:
                    continue
                if candidate:
                    prompt = getattr(self.saved_cards.get(candidate[0]), 'prompt', None)
                    parts = prompt.segments if prompt else []
                    if not parts or (len(parts) == 1 and parts[0].kind == 'text' and parts[0].id == candidate[1]):
                        drafts.add(candidate)
                targets.update(group_targets)
                if local.reused_cards:
                    title = f'沿用 {len(local.reused_cards)} 张已有卡 · {title}'
                suggestions = dict.fromkeys(parsed[member].suggestion for member in sorted(members) if parsed[member].suggestion)
                suggestion = '；'.join(suggestions)[:500] or None
                group = CanvasAssistantEditGroup(id=str(first), title=title[:100], suggestion=suggestion, edits=edits)
                preview.append(group)
        if preview:
            self.proposal = CanvasAssistantProposal(**preview[0].edits[0].model_dump(), groups=preview)
        return self.proposal

    def _review_shot_group(self, title, edits):
        """Check executable references and model parameters for a shot group."""
        code = SHOT_GROUP_CODE.search(title)
        if not code and not self.writing_shot_plan:
            return title
        cards = {card.id: card for card in self.visible_document.cards}
        changed = dict.fromkeys(edit.card_id for edit in edits)
        created = {edit.card_id for edit in edits if isinstance(edit.target, AddCanvasCardTarget)}
        descriptions = {card.id for card in cards.values() if isinstance(card, TextContentCard)}
        _, capabilities = self.video_inputs
        video_ids = set()
        for video_id in changed:
            video = cards.get(video_id)
            if not isinstance(video, VideoModelCard):
                continue
            video_ids.add(video_id)
            mentioned = {part.binding_id for part in video.prompt.segments if isinstance(part, PromptReference)}
            refs = {binding.source.card_id for binding in video.input_bindings
                    if binding.id in mentioned and binding.input_port == 'text'
                    and binding.source.canvas_id == self.visible_document.id and binding.source.card_id in descriptions}
            candidates = {edge.source_card for edge in self.visible_document.edges if edge.target_card == video_id
                          and edge.target_port == 'text' and edge.source_card in descriptions}
            new_pair = video_id in created and len(descriptions & created) == 1
            linked_this_group = {edit.target.source_card for edit in edits if isinstance(edit.target, ConnectCardsTarget)
                                 and edit.target.target_card == video_id}
            required = (candidates & linked_this_group) | (descriptions & created if new_pair else set())
            if required - refs:
                raise ToolException('请使用 use_video_text 写入真实 @引用。来源连线只提供候选。')
            capability = capabilities.get(video.model_id)
            if capability and any(issue['target']['path'] == ['config', 'seconds']
                                  for issue in parameter_diagnostics(video, capability)):
                raise ToolException(f'所选模型不支持 {video.config.seconds} 秒，请核对模型范围后确认目标时长。')
        storyboard = self.visible_document.storyboard
        if code and storyboard and video_ids:
            shots = [shot for shot in storyboard.shots if video_ids.intersection(shot.model_card_ids)]
            if len(shots) == 1:
                name = getattr(cards.get(shots[0].card_id), 'name', None)
                if name and name not in title:
                    title = f'{title[:code.end()]} · {name}{title[code.end():]}'
        return title

    @staticmethod
    def _repair_identity(change):
        card_id = '' if isinstance(change.target, AddCanvasCardTarget) else change.card_id
        return card_id, change.target.model_dump_json(exclude={'connection_id'}), change.after

    def restrict_repair(self, proposal: CanvasAssistantProposal | None):
        """Reject exact repeats of operations that already passed the original preview."""
        if proposal:
            changes = [change for group in proposal.groups for change in group.edits] if proposal.groups else [proposal]
            self.repair_exclusions = {self._repair_identity(change) for change in changes}

    @staticmethod
    def _batch_issue(group, position, operation, message, candidates=None, *, field=None):
        return CanvasAssistantProposalIssue(
            group=group, operation=position, field=field, message=message, candidate_ids=candidates,
            source_card=operation.source_card if isinstance(operation, ProposedBatchConnection) else None,
            target_card=(operation.change.card_id if isinstance(operation, ProposedBatchField) else
                         operation.target_card if isinstance(operation, ProposedBatchConnection) else None),
        )

    def _batch_operation(self, local, operation, references):
        # Only existing cards require prior detail. New references are resolved within this group.
        if isinstance(operation, (VideoTextUse, VideoCharacterUse, ProposedBatchConnection)):
            required = (operation.source_card, operation.target_card)
        elif isinstance(operation, ProposedBatchField):
            required = (operation.change.card_id,)
        elif isinstance(operation, ProposedBatchRemoval):
            required = (operation.card_id,)
        else:
            required = ()
        if missing := self.unread_card_ids.intersection(required):
            raise _PreviewFieldIssue(None, _missing_detail(missing), missing)
        if isinstance(operation, (VideoTextUse, VideoCharacterUse)):
            use = operation.model_copy(update={k: references.get(v, v) for k, v in (
                ('source_card', operation.source_card), ('target_card', operation.target_card))})
            if operation.target_card in references and use.before_segment_id == operation.target_card:
                use.before_segment_id = use.target_card
            if (use.source_card not in local.cards and use.source_card not in self.readable_card_ids
                    or use.target_card not in local.cards):
                raise ToolException('请选择当前范围内的来源卡和视频卡。')
            change = adopt_video_input(local.visible_document, use, *self.video_inputs)
            if change:
                video = next(card for card in local.visible_document.cards if card.id == use.target_card)
                local.cards[video.id] = video.model_dump(mode='json')
                local.saved_cards[video.id] = video
            else:
                local.reused_cards.update((use.source_card, use.target_card))
            return change
        if isinstance(operation, ProposedBatchField):
            edit = operation.change
            card_id = references.get(edit.card_id, edit.card_id)
            change = local._preview(card_id, edit.target, edit.text)
            if change is None:
                local.reused_cards.add(card_id)
            else:
                card = next(item for item in local.visible_document.cards if item.id == card_id)
                local.saved_cards[card_id] = card
                apply_text(card, editable_text(card, edit.target, local.visible_document), change.target, change.after, local.visible_document, outputs=self.video_inputs[0])
                local.cards[card_id] = card.model_dump(mode='json')
            return change
        if isinstance(operation, ProposedBatchRemoval):
            change = local._preview_removal(operation.card_id, operation.target)
            apply_removal(local.visible_document, change.card_id, change.target)
            if isinstance(change.target, DeleteCardEdit):
                local.saved_cards.pop(change.card_id)
            return change
        if isinstance(operation, ProposedBatchCard):
            if operation.reference in references or operation.reference in self.cards:
                raise ToolException('Each new card reference must be unique within its group')
            basis = None
            try:
                card, text = assistant_card_configuration(operation.card, uuid4().hex)
            except ValueError as exc:
                raise ToolException('当前画布不允许创建此卡，请从目录重新选择') from exc
            if isinstance(card, VideoModelCard):
                card.model_id = self.default_video_model_id
            copy_of = operation.copy_of
            if not copy_of:
                existing = self.existing_creation(operation.card, operation.reference, operation.display_title)
                if existing:
                    if self.copy_requested(existing):
                        copy_of = existing
                    else:
                        if self._repair_identity(self.applied_cards[existing]) in self.repair_exclusions:
                            raise ToolException('此操作已在原提案通过预演，修正请求只处理未完成项。')
                        references[operation.reference] = existing
                        local.reused_cards.add(existing)
                        return None
            if copy_of:
                if not self.copy_requested(copy_of):
                    if copy_of in self.saved_cards:
                        raise ExistingCardChoice([copy_of])
                    raise ToolException('请选择当前范围内的原卡。')
                source = self.saved_cards.get(copy_of)
                if source is None or source.type != card.type:
                    raise ToolException('请选择当前范围内同类型的原卡来新建副本。')
            if copy_of:
                source = type(source).model_validate(self.cards[source.id])
                card, basis = assistant_card_copy(source, card.id)
                text = getattr(source, 'text', '') or ('\n'.join(part.text for part in source.prompt.segments
                                                              if isinstance(part, PromptText)) if isinstance(source, ModelCard) else '')
            references[operation.reference] = card.id
            local.cards[card.id] = card.model_dump(mode='json')
            local.saved_cards[card.id] = card
            local.visible_document.cards.append(card)
            if operation.display_title is not None:
                local.visible_document.display_titles[f'card:{card.id}'] = operation.display_title
            return CanvasAssistantChange(card_id=card.id, origin_reference=operation.reference, copy_of=copy_of,
                                         impact_fingerprint=basis,
                                         card_name=operation.display_title or CARD_TITLES[card.type], before='', after=text,
                                         target=AddCanvasCardTarget(kind='add_canvas_card', card=operation.card,
                                                                    display_title=operation.display_title))
        connection = operation.model_copy(update={
            'source_card': references.get(operation.source_card, operation.source_card),
            'target_card': references.get(operation.target_card, operation.target_card),
        })
        if any(all(getattr(edge, key) == value for key, value in connection.model_dump(exclude={'kind'}).items())
               for edge in local.visible_document.edges if edge.id in self.visible_edges):
            local.reused_cards.update((connection.source_card, connection.target_card))
            return None
        change = preview_assistant_connection(local, connection)
        append_candidate_edge(local.visible_document, GenerationCanvasEdge(
            id=change.target.connection_id, **connection.model_dump(exclude={'kind'}),
        ))
        return change

    def _preview_removal(self, card_id, target):
        if card_id not in self.saved_cards:
            raise ToolException('Choose one existing card in the locked scope')
        if isinstance(target, DisconnectCardsEdit) and not any(
            edge.id == target.edge_id and edge.source_card in self.saved_cards for edge in self.visible_document.edges
        ):
            raise ToolException('Choose one existing connection whose endpoints are within the locked scope')
        fixed = self.visible_document.fixed_source
        if isinstance(target, DeleteCardEdit) and fixed and card_id in fixed.shot_basis:
            raise ToolException('已交付镜卡请回配对方案核对撤下影响，确认制作位置、引用与运行后再撤下。')
        impact = removal_impact(self.visible_document, card_id, target, visible_ids=set(self.saved_cards))
        if impact is None:
            raise ToolException('The removal has no valid target or would remove protected adopted content')
        card = self.saved_cards[card_id]
        titles = {'delete_card': '删除卡片', 'disconnect_cards': '解除连接', 'release_binding': '解除已采用引用'}
        title = titles[target.kind]
        return CanvasAssistantChange(
            card_id=card_id, card_name=getattr(card, 'name', '') or CARD_TITLES[card.type], target=target,
            before=impact[0], after=title, impact_fingerprint=impact[1],
        )

def revision_field(proposal: dict, reference: CanvasAssistantFieldRevision):
    """Resolve a pending field without relying on the model to identify its source."""
    current = CanvasAssistantProposal.model_validate(proposal)
    group = next((item for item in current.groups or [] if item.id == reference.group_id and item.state == 'pending'), None)
    if group is None or reference.change_index >= len(group.edits):
        raise HTTPException(409, 'The requested field revision is no longer pending')
    change = group.edits[reference.change_index]
    if not isinstance(change.target, (AcceptanceRequirementEdit, CardTextEdit, DesignTextFieldEdit, ModelPromptSegmentEdit,
                                      VideoDurationEdit, VideoPromptSegmentEdit)):
        raise HTTPException(422, 'Choose an editable field to revise')
    return current, group, change


def replace_proposed_field(original, reference, proposal):
    """Merge the revised field into the original group for protocol validation."""
    previous, group, selected = revision_field(original, reference)
    changes = [change for entry in proposal.groups for change in entry.edits] if proposal.groups else [proposal]
    if len(changes) != 1 or changes[0].card_id != selected.card_id or changes[0].target != selected.target:
        raise HTTPException(422, 'The revision must change only the selected field')
    edits = list(group.edits)
    replacement = changes[0]
    edits[reference.change_index] = CanvasAssistantChange.model_validate(replacement.model_dump(exclude={'groups', 'state'}))
    reviewed_cards = group.reviewed_cards
    if edits[reference.change_index] != selected:
        reviewed_cards = [card_id for card_id in reviewed_cards if card_id != selected.card_id]
    revised = group.model_copy(update={'edits': edits, 'reviewed_cards': reviewed_cards})
    group.state = 'superseded'
    if all(item.state != 'pending' for item in previous.groups):
        previous.state = 'superseded'
    return CanvasAssistantProposal(**edits[0].model_dump(), groups=[revised]), previous.model_dump(mode='json')


def conflict_revision_scope_matches(original: dict, proposed: CanvasAssistantProposal) -> bool:
    """A conflict revision can change values only for the operations in the displayed retry."""
    before = CanvasAssistantProposal.model_validate(original).groups or []
    after = proposed.groups or []
    if len(before) != 1 or len(after) != 1:
        return False

    def operations(group):
        return sorted((edit.card_id, edit.target.model_dump_json(
            exclude={'connection_id'} if isinstance(edit.target, ConnectCardsTarget) else None,
        )) for edit in group.edits)

    return operations(before[0]) == operations(after[0])


def pending_card_revision(proposal, card_id):
    """Resolve one visible card and the pending groups it contributes to."""
    previous = CanvasAssistantProposal.model_validate(proposal)
    groups = [group for group in previous.groups or () if group.state == 'pending' and card_id in group.review_cards]
    if not groups:
        raise HTTPException(409, '此卡片的建议已变化，请核对最新差异。')
    return previous, groups


def replace_proposed_card(original: dict | CanvasAssistantEditGroup, card_id, proposal):
    """Merge only this card's changes in a pending proposal or a verified conflict group."""
    if isinstance(original, CanvasAssistantEditGroup):
        pending_groups = groups = [original]
    else:
        previous, groups = pending_card_revision(original, card_id)
        pending_groups = [group for group in previous.groups if group.state == 'pending']
    candidates = [edit for group in proposal.groups for edit in group.edits] if proposal.groups else [proposal]
    planned = [(group, edit) for group in groups for edit in group.edits
               if edit.card_id == card_id and isinstance(edit.target, AddCanvasCardTarget)]
    new_cards = [edit for edit in candidates if isinstance(edit.target, AddCanvasCardTarget)]
    remap = {}
    if new_cards:
        if len(planned) != 1 or len(new_cards) != 1:
            raise HTTPException(422, '请选择所见提案中的一张待建卡修订。')
        change = new_cards[0]
        _, old = planned[0]
        if change.target.card.kind != old.target.card.kind or (
            old.origin_reference and change.origin_reference != old.origin_reference
        ):
            raise HTTPException(422, '修订必须保留所选待建卡的原引用和类型。')
        remap[change.card_id] = card_id

    replacements = {}
    affected = {card_id}
    for edit in candidates:
        target = edit.target
        mapped_id = remap.get(edit.card_id, edit.card_id)
        if isinstance(target, ConnectCardsTarget):
            source = remap.get(target.source_card, target.source_card)
            destination = remap.get(target.target_card, target.target_card)
            if card_id not in (source, destination):
                raise HTTPException(422, '修订必须只涉及所选卡片及其连线。')
            incident = [(group, index, old) for group in groups for index, old in enumerate(group.edits)
                        if isinstance(old.target, ConnectCardsTarget)
                        and card_id in (old.target.source_card, old.target.target_card)]
            matches = [item for item in incident
                       if (item[2].target.source_card, item[2].target.target_card) == (source, destination)] or incident
        else:
            if mapped_id != card_id:
                raise HTTPException(422, '修订必须只涉及所选卡片及其连线。')
            matches = [(group, index, old) for group in groups for index, old in enumerate(group.edits)
                       if old.card_id == card_id and (old.target == target or
                           isinstance(target, AddCanvasCardTarget) and isinstance(old.target, AddCanvasCardTarget))]
        if len(matches) != 1:
            raise HTTPException(422, '修订必须对应此卡已展示的改动。')
        group, index, old = matches[0]
        key = (group.id, index)
        if key in replacements:
            raise HTTPException(422, '同一项改动只能修订一次。')
        if isinstance(target, ConnectCardsTarget):
            target = target.model_copy(update={'source_card': source, 'target_card': destination,
                                               'connection_id': old.target.connection_id})
            if target != old.target:
                affected.update((source, destination, old.target.source_card, old.target.target_card))
        replacements[key] = CanvasAssistantChange.model_validate(edit.model_dump(exclude={'groups', 'state'})).model_copy(
            update={'card_id': target.target_card if isinstance(target, ConnectCardsTarget) else old.card_id,
                    'origin_reference': old.origin_reference, 'target': target})

    revised_groups = []
    for group in pending_groups:
        edits = [replacements.get((group.id, index), edit) for index, edit in enumerate(group.edits)]
        changed = edits != group.edits
        reviewed = [value for value in group.reviewed_cards if not changed or value not in affected]
        revised_groups.append(group.model_copy(update={'edits': edits, 'reviewed_cards': reviewed}))
    return CanvasAssistantProposal(**revised_groups[0].edits[0].model_dump(), groups=revised_groups)
