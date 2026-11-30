"""Resolve saved confirmation evidence and validate read-only interpretations."""

import json
import re

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select

from app.models.canvas_assistant import CanvasAssistantTurn
from app.schemas.canvas_assistant import CanvasAssistantConfirmationFeedbackIntent, CanvasAssistantConflictRetry
from app.schemas.canvas_assistant_edit import CanvasAssistantEditGroup, CanvasAssistantProposal
from app.schemas.canvas_edit_intents import MovementFieldEdit
from app.schemas.generation_canvas import CanvasDocument
from app.services.generation_canvas.catalog import CARD_TITLES
from app.services.generation_canvas.assistant_versioned_approval import conflict_retry_basis
from app.services.generation_canvas.editable_fields import editable_text


class ConfirmationFeedbackResult(BaseModel):
    """Interpret the text without replacing it or granting write authority."""

    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    intent: CanvasAssistantConfirmationFeedbackIntent
    reply: str = Field(max_length=16000)

    @model_validator(mode='after')
    def check_reply(self):
        if bool(self.reply) == (self.intent == 'revise'):
            raise ValueError('Only an answer or clarification should contain a reply')
        return self


def interpret_confirmation_feedback(raw_reply: str) -> ConfirmationFeedbackResult:
    """Keep the card pending when the model's protocol response is unusable."""
    payload = raw_reply.strip()
    fence = re.fullmatch(r'(?P<fence>```|~~~)(?:json)?[ \t]*\n(?P<body>.*)\n(?P=fence)', payload, re.IGNORECASE | re.DOTALL)
    try:
        result = json.loads(fence['body'] if fence else payload, object_pairs_hook=_unique_feedback_fields)
        return ConfirmationFeedbackResult.model_validate(result)
    except ValueError:
        return ConfirmationFeedbackResult(intent='clarify', reply='请说明你想了解哪些细节，或希望这张卡怎么修改。')


def _unique_feedback_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError('Duplicate confirmation feedback field')
    return fields


async def recent_confirmation_followups(db, canvas_id, scope):
    """Supply recent answers only for the exact same set of visible proposal versions."""
    recent = await db.scalars(select(CanvasAssistantTurn).where(CanvasAssistantTurn.canvas_id == canvas_id)
        .order_by(CanvasAssistantTurn.sequence.desc()).limit(12))
    wanted = scope.model_dump(mode='json')
    relevant = [turn for turn in recent if turn.confirmation_feedback_intent in ('answer', 'clarify')
                and (turn.proposal_receipt or {}).get('_confirmation_feedback') == wanted and not turn.stopped]
    return reversed(relevant[:3])


async def confirmation_evidence(store, canvas_id, question) -> str:
    """Limit the model's evidence to the confirmed screen's card and proposal versions."""
    canvas = await store.get(canvas_id)
    document = CanvasDocument.model_validate(canvas.document)
    cards = {card.id: card for card in document.cards}
    live_edges = {edge.id: edge.model_dump(mode='json') for edge in document.edges}
    shown = []
    for reference in question.groups:
        if reference.decision_id:
            source, group, receipt = await conflict_retry_basis(store.db, canvas_id, CanvasAssistantConflictRetry(
                source_id=reference.source_id, group_id=reference.group_id, decision_id=reference.decision_id,
            ))
            conflicts = _displayed_conflicts(source, group.id, reference.decision_id)
            differences = receipt.result.conflicts if receipt.result else ()
        else:
            source, group = await _pending_proposal_group(store.db, canvas_id, reference)
            conflicts = []
            differences = ()
        if question.card_id not in {*group.review_cards, *(item['card_id'] for item in conflicts)}:
            raise HTTPException(422, '请选择所见确认卡内的改动组。')
        snapshot = source.context or {}
        edges = {**{edge['id']: edge for edge in snapshot.get('edges', [])}, **live_edges}
        scope, scoped_edges, released_bindings = _confirmation_scope(group, conflicts, differences, edges, cards, canvas_id)
        proposal_names = {edit.card_id: edit.card_name for edit in group.edits}
        titles = snapshot.get('display_titles', {})
        names = {card_id: document.display_titles.get(f'card:{card_id}') or titles.get(f'card:{card_id}')
                 or getattr(cards.get(card_id), 'name', None) or proposal_names.get(card_id)
                 or CARD_TITLES.get(getattr(cards.get(card_id), 'type', '')) for card_id in sorted(scope)}
        shown.append({
            'source_id': reference.source_id, 'proposal_revision': snapshot.get('revision'),
            'group': group.model_dump(mode='json'), 'conflict_at_write': conflicts,
            'recorded_differences': [value.model_dump(mode='json') for value in differences],
            'affected_cards': names,
            'related_edges': list(scoped_edges.values()),
            'released_bindings': released_bindings,
            'latest_saved_fields': _saved_fields(group, cards, document),
        })
    return json.dumps({'card_id': question.card_id, 'saved_canvas_revision': canvas.revision, 'confirmed_groups': shown},
                      ensure_ascii=False)


def _confirmation_scope(group, conflicts, differences, edges, cards, canvas_id):
    scope = {*group.review_cards, *(item['card_id'] for item in conflicts)}
    scoped_edges = {}
    released_bindings = []
    for edit in group.edits:
        target = edit.target
        scope.add(edit.card_id)
        for attr in ('source_card', 'target_card', 'movement_card_id'):
            if card_id := getattr(target, attr, None):
                scope.add(card_id)
        if use := getattr(target, 'use', None):
            scope.update((use.source_card, use.target_card))
        edge_id = getattr(target, 'edge_id', None) or getattr(target, 'connection_id', None)
        if edge_id in edges:
            scoped_edges[edge_id] = edges[edge_id]
        if target.kind == 'delete_card':
            scoped_edges.update((key, edge) for key, edge in edges.items()
                                if edit.card_id in (edge['source_card'], edge['target_card']))
        if target.kind == 'release_binding':
            binding = next((item for item in getattr(cards.get(edit.card_id), 'input_bindings', ())
                            if item.id == target.binding_id), None)
            if binding:
                released_bindings.append({'card_id': edit.card_id, 'binding': binding.model_dump(mode='json')})
                if binding.source.canvas_id in (None, canvas_id):
                    scope.add(binding.source.card_id)
    # A structured receipt can identify adjacent input links by edge ID.
    recorded_ids = {token for item in differences if item.difference.path[0] in ('edges', 'input_order')
                    for value in (item.difference.before, item.difference.after, item.current)
                    for token in re.findall(r'[\w-]+', value.model_dump_json())}
    scoped_edges.update((key, edges[key]) for key in recorded_ids & edges.keys()
                        if scope.intersection((edges[key]['source_card'], edges[key]['target_card'])))
    for edge in scoped_edges.values():
        scope.update((edge['source_card'], edge['target_card']))
    return scope, scoped_edges, released_bindings


def _saved_fields(group, cards, document):
    values = []
    for edit in group.edits:
        target = edit.target
        card = cards.get(edit.card_id)
        if target.kind == 'adjust_shot_movement':
            card = cards.get(target.movement_card_id)
            target = MovementFieldEdit(kind='movement_field', field=target.movement_field)
        field = editable_text(card, target, document)
        if field is not None:
            values.append({'card_id': card.id, 'field': target.model_dump(mode='json'), 'value': field.text})
    return values


def _displayed_conflicts(source, group_id, decision_id):
    return [field for entry in source.approval_audit or () if entry.get('outcome') == 'conflict'
            and entry.get('decision_id') == decision_id and group_id in (entry.get('group_ids') or ())
            for field in entry.get('conflicts') or () if field['group_id'] == group_id]


async def _pending_proposal_group(db, canvas_id, reference):
    source = await db.get(CanvasAssistantTurn, (canvas_id, reference.source_id), populate_existing=True)
    if not source or not source.proposal or source.stopped:
        raise HTTPException(409, '这张确认卡已更新，请从当前卡片重新询问。')
    proposal = CanvasAssistantProposal.model_validate(source.proposal)
    group = next((item for item in proposal.groups or () if item.id == reference.group_id), None)
    if not proposal.groups and reference.group_id is None:
        group = CanvasAssistantEditGroup(id='', title=proposal.card_name, edits=[proposal], state=proposal.state)
    if group and group.state == 'pending' and not any(item.get('outcome') == 'approved' and
            (not group.id or group.id in (item.get('group_ids') or ())) for item in source.approval_audit or ()):
        return source, group
    raise HTTPException(409, '这张确认卡已更新，请从当前卡片重新询问。')
