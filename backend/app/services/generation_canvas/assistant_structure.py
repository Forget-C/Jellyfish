"""Build and apply typed grouped card and reference proposals."""

import hashlib
import json
from uuid import uuid4

from fastapi import HTTPException
from langchain_core.tools import ToolException, tool

from app.core.contracts.generation_canvas import InputBinding, MovementDesignFields, OutputIdentity, ReferenceDesignField
from app.schemas.canvas_assistant_edit import CanvasAssistantChange, CanvasAssistantEditGroup, CanvasAssistantProposal, CanvasAssistantProposalIssue
from app.schemas.canvas_assistant_structure import (
    AddCanvasCardTarget, AddCatalogCard, AddModelCard, AddMovementCard, AddTextCard, AdoptFirstFrame, AdoptFirstFrameTarget,
    AdjustShotMovement, AdjustShotMovementTarget, ChapterScene, ChapterSceneTarget, ChapterStructurePreview,
    ConnectCards, ConnectCardsTarget, ProposedStructure, ReplaceFirstFrame, StructurePreview,
)
from app.schemas.canvas_edit_intents import CanvasEditIntent
from app.schemas.generation_canvas import (
    CanvasDocument, GenerationCanvasEdge, ImageContentCard, ImageModelCard, MovementCard, PromptDocument,
    PromptInstruction, PromptReference, PromptText, TextContentCard, TextModelCard, VideoModelCard,
)
from app.services.generation_canvas.graph_edit import append_edge
from app.services.generation_canvas.assistant_scene import apply_scene, preview_scene
from app.services.generation_canvas.assistant_media import resolve_assistant_media
from app.services.generation_canvas.assistant_movement import apply_shot_movement, preview_shot_movement
from app.services.generation_canvas.allowed_cards import FREE_CARD_TYPES
from app.services.generation_canvas.model_options import default_video_option
from app.services.generation_canvas.capabilities import model_capability
from app.services.generation_canvas.catalog import CARD_TITLES, canvas_card_models
from app.services.generation_canvas.connection_policy import connection_policy


def assistant_card_configuration(operation, card_id):
    """Build the same initial card for preview and commit."""
    if isinstance(operation, AddCatalogCard):
        card_model = canvas_card_models().get(operation.card_type)
        if card_model:
            if operation.card_type == 'direction.criterion':
                return card_model(id=card_id, criterion_id=card_id), ''
            return card_model(id=card_id, type=operation.card_type), ''
        raise ValueError('Unknown canvas card type')
    if isinstance(operation, AddTextCard):
        return TextContentCard(id=card_id, text=operation.text), operation.text
    if isinstance(operation, AddMovementCard):
        speed = ReferenceDesignField(text=operation.movement_speed, authorship='user' if operation.movement_speed else 'unknown')
        card = MovementCard(id=card_id, fields=MovementDesignFields(movement_speed=speed))
        return card, operation.movement_speed
    if isinstance(operation, AddModelCard):
        card_class = {'text': TextModelCard, 'image': ImageModelCard, 'video': VideoModelCard}[operation.modality]
        segments = [PromptText(id=card_id, kind='text', text=operation.prompt)] if operation.prompt else []
        return card_class(id=card_id, prompt=PromptDocument(segments=segments)), operation.prompt
    raise ValueError('Unsupported assistant card operation')


def assistant_card_copy(source, card_id):
    """Clone a standalone card's saved configuration, excluding output history and provenance."""
    def bound(value):
        if isinstance(value, list):
            return any(bound(item) for item in value)
        return isinstance(value, dict) and (
            ('canvas_id' in value and 'card_id' in value) or value.get('kind') == 'reference'
            or any(bound(item) for key, item in value.items() if key != 'origin')
        )

    data = source.model_dump(mode='json', exclude={'origin', 'frame_origin', 'detached_results'})
    if bound(data):
        raise ToolException('请先解除原卡已采用的输入，再复制卡片。')
    basis = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    data.pop('productions', None)
    data['id'] = card_id
    for field in ('object_id', 'beat_id', 'event_id', 'shot_id', 'anchor_id', 'blocking_id',
                  'dialogue_id', 'criterion_id'):
        if data.get(field):
            data[field] = card_id
    return type(source).model_validate(data), basis


def _has_first_frame(card: VideoModelCard) -> bool:
    return any(_first_frame_parts(card))


def _first_frame_parts(card: VideoModelCard):
    bindings = [item for item in card.input_bindings if item.input_port == 'first_frame']
    commands = [part for part in card.prompt.segments
                if isinstance(part, PromptInstruction) and part.command == '首帧参考']
    design = [item for item in card.design_media_uses if item.input_port == 'first_frame']
    return bindings, commands, design


def _first_frame_basis(card: VideoModelCard) -> str:
    entries = [[item.model_dump(mode='json') for item in group] for group in _first_frame_parts(card)]
    return hashlib.sha256(json.dumps([card.model_id, entries], sort_keys=True).encode()).hexdigest()


def _replaceable_first_frame(card: VideoModelCard):
    bindings, commands, design = _first_frame_parts(card)
    if len(bindings) != 1 or len(commands) > 1 or design:
        return None
    binding, = bindings
    if commands and [item.binding_id for item in commands[0].references] != [binding.id]:
        return None
    for part in card.prompt.segments:
        if part in commands:
            continue
        refs = [part] if isinstance(part, PromptReference) else part.references if isinstance(part, PromptInstruction) else ()
        if any(item.binding_id == binding.id for item in refs):
            return None
    return binding


def structural_preview_tool(draft, kind: str, sources):
    """Expose one read-only preview over the catalog and attached reference files."""
    source = draft.visible_document.fixed_source

    @tool(args_schema=ChapterStructurePreview if source and source.whole_chapter else StructurePreview)
    def preview_canvas_structure(change: ProposedStructure | ChapterScene) -> str:
        """Preview card creation, a candidate connection or first-frame use explicitly requested by the user."""
        if draft.proposal:
            raise ToolException('A preview has already been prepared for this turn')
        if isinstance(change, ChapterScene):
            preview = preview_scene(draft, change)
            title = preview.card_name
        elif isinstance(change, AdjustShotMovement):
            if kind == 'free':
                raise ToolException('当前画布不允许修改设计卡')
            preview = preview_shot_movement(draft, change)
            title = '只修改所选镜头的运镜'
        elif isinstance(change, ConnectCards):
            preview = preview_assistant_connection(draft, change)
            title = '连接卡片'
        elif isinstance(change, AdoptFirstFrame):
            media = sources.get(change.file_id)
            if media is None or media.file_type != 'image':
                raise ToolException('Choose an image attached to this message')
            saved = draft.saved_cards.get(change.card_id)
            if not isinstance(saved, VideoModelCard) or draft.cards[saved.id]['type'] != saved.type:
                raise ToolException('Choose a video model card in the current scope')
            target = VideoModelCard.model_validate(draft.cards[saved.id])
            replaced = _replaceable_first_frame(target) if isinstance(change, ReplaceFirstFrame) else None
            if not target.model_id:
                raise ToolException('Choose a video model before adopting a first frame')
            if isinstance(change, ReplaceFirstFrame) and not replaced:
                raise ToolException('Select a video model with one independent first-frame use to replace')
            if not replaced and _has_first_frame(target):
                raise ToolException('Select a video model with a vacant first frame')
            preview = CanvasAssistantChange(
                card_id=target.id, card_name=CARD_TITLES[target.type], after=media.name,
                before=replaced.source.card_id if replaced else '',
                target=AdoptFirstFrameTarget(kind='adopt_first_frame', file_id=media.file_id, file_name=media.name,
                    reference_card_id=uuid4().hex, edge_id=uuid4().hex, basis=_first_frame_basis(target),
                    replaces_binding_id=replaced.id if replaced else None),
            )
            title = '建卡、连线并更换首帧' if replaced else '建卡、连线并采用首帧'
        else:
            try:
                existing_id = draft.existing_creation(change)
            except ToolException as error:
                candidates = getattr(error, 'card_ids', None)
                if not candidates:
                    raise
                issue = CanvasAssistantProposalIssue(message=str(error), candidate_ids=candidates)
                draft.proposal_issues = [issue]
                return json.dumps({'proposal': None, 'proposal_issues': [issue.model_dump()]}, ensure_ascii=False)
            if existing_id and draft.copy_requested(existing_id):
                copied = draft.preview_batch([{'title': '另建副本', 'changes': [{
                    'kind': 'add_card', 'reference': 'copy', 'copy_of': existing_id,
                    'card': change.model_dump(mode='json'),
                }]}])
                if copied:
                    return copied.model_dump_json()
                return json.dumps({'proposal': None, 'proposal_issues': [
                    issue.model_dump() for issue in draft.proposal_issues]}, ensure_ascii=False)
            if existing_id:
                draft.reused_cards.add(existing_id)
                return json.dumps({'proposal': None, 'proposal_issues': [], 'reused_cards': [existing_id]})
            try:
                card, text = assistant_card_configuration(change, uuid4().hex)
            except ValueError as exc:
                raise ToolException('Choose a catalog card that can be created with its default values') from exc
            if kind == 'free' and card.type not in FREE_CARD_TYPES:
                raise ToolException(f'当前画布不允许创建 {CARD_TITLES[card.type]}')
            preview = CanvasAssistantChange(
                card_id=card.id, card_name=CARD_TITLES[card.type], before='', after=text,
                target=AddCanvasCardTarget(kind='add_canvas_card', card=change),
            )
            title = '新建' + preview.card_name
        draft.proposal = CanvasAssistantProposal(
            **preview.model_dump(), groups=[CanvasAssistantEditGroup(id='1', title=title, edits=[preview])],
        )
        return draft.proposal.model_dump_json()

    preview_canvas_structure.handle_tool_error = True
    preview_canvas_structure.handle_validation_error = True
    return preview_canvas_structure


def append_candidate_edge(document: CanvasDocument, edge: GenerationCanvasEdge) -> None:
    """Keep the candidate and its input order together in previews and saved edits."""
    append_edge(document, edge)


async def apply_structural_change(store, canvas, document: CanvasDocument, edit: CanvasEditIntent) -> bool:
    """Apply a structural edit to a tentative document after checking its current basis."""
    change = edit.target
    if isinstance(change, ChapterSceneTarget):
        return apply_scene(document, edit.card_id, change)
    if isinstance(change, AdjustShotMovementTarget):
        return apply_shot_movement(canvas, document, edit, change)
    existing = {card.id: card for card in document.cards}
    if isinstance(change, ConnectCardsTarget):
        edge = _candidate_edge(change, change.connection_id, document, existing)
        if not edge:
            return False
        append_candidate_edge(document, edge)
        return True
    if isinstance(change, AddCanvasCardTarget):
        card, _ = assistant_card_configuration(change.card, edit.card_id)
        if edit.copy_of and (edit.copy_of not in existing or existing[edit.copy_of].type != card.type):
            return False
        if card.id in existing or card.id in canvas.card_types:
            return False
        if edit.copy_of:
            try:
                card, basis = assistant_card_copy(existing[edit.copy_of], edit.card_id)
            except ToolException:
                return False
            if basis != edit.impact_fingerprint:
                return False
        elif isinstance(card, VideoModelCard):
            default = await default_video_option(store.db)
            card.model_id = default.id if default else None
        document.cards.append(card)
        if change.display_title is not None:
            document.display_titles[f'card:{card.id}'] = change.display_title
        return True
    return await _apply_frame_change(store, canvas, document, existing, edit)


async def _apply_frame_change(store, canvas, document, existing, edit):
    change = edit.target
    video = existing.get(edit.card_id)
    if (not isinstance(change, AdoptFirstFrameTarget) or not isinstance(video, VideoModelCard)
            or change.reference_card_id in existing or change.reference_card_id in canvas.card_types
            or not await _first_frame_matches(store, video, change)):
        return False
    sources = await resolve_assistant_media(store.db, store.project_id, [change.file_id], lock=True)
    media = sources.get(change.file_id)
    if media is None or media.file_type != 'image':
        return False
    _bind_first_frame(document, video, change)
    return True


def preview_assistant_connection(draft, change: ConnectCards) -> CanvasAssistantChange:
    """Resolve and validate a proposed connection against the scoped in-memory document."""
    identity = uuid4().hex
    edge = _candidate_edge(change, identity, draft.visible_document, draft.saved_cards)
    if edge is None:
        raise ToolException('Choose two in-scope cards and compatible candidate ports')
    source, target = (draft.saved_cards[id_] for id_ in (edge.source_card, edge.target_card))
    return CanvasAssistantChange(
        card_id=target.id, card_name=CARD_TITLES[target.type], before='',
        after=f'{CARD_TITLES[source.type]} · {edge.source_port} → {edge.target_port}',
        target=ConnectCardsTarget(**change.model_dump(), connection_id=identity),
    )


def _candidate_edge(change: ConnectCards, identity: str, document: CanvasDocument, cards):
    if change.source_card == change.target_card:
        return None
    edge = GenerationCanvasEdge(id=identity, source_card=change.source_card, source_port=change.source_port,
                                target_card=change.target_card, target_port=change.target_port)
    policy = connection_policy(edge, cards)
    if not policy or policy.connect != 'candidate':
        return None
    if any(current.id == edge.id or (
        current.source_card, current.source_port, current.target_card, current.target_port
    ) == (edge.source_card, edge.source_port, edge.target_card, edge.target_port) for current in document.edges):
        return None
    return edge


async def _first_frame_matches(store, video: VideoModelCard, change: AdoptFirstFrameTarget) -> bool:
    if not video.model_id or _first_frame_basis(video) != change.basis:
        return False
    if change.replaces_binding_id:
        replaced = _replaceable_first_frame(video)
        if not replaced or replaced.id != change.replaces_binding_id:
            return False
    elif _has_first_frame(video):
        return False
    try:
        capability = await model_capability(store.db, video.model_id)
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        return False
    return capability.modality == 'video' and 'first_frame' in capability.input_ports


def _bind_first_frame(document: CanvasDocument, video: VideoModelCard, change: AdoptFirstFrameTarget) -> None:
    document.cards.append(ImageContentCard(id=change.reference_card_id, file_id=change.file_id))
    document.edges.append(GenerationCanvasEdge(id=change.edge_id, source_card=change.reference_card_id,
        source_port='image', target_card=video.id, target_port='first_frame'))
    document.input_order.setdefault(video.id, {}).setdefault('first_frame', []).append(change.edge_id)
    source = OutputIdentity(canvas_id=document.id, card_id=change.reference_card_id, port_id='image', position=0)
    if change.replaces_binding_id:
        video.input_bindings = [binding for binding in video.input_bindings if binding.id != change.replaces_binding_id]
        video.prompt.segments = [part for part in video.prompt.segments
                                 if not isinstance(part, PromptInstruction) or part.command != '首帧参考']
    video.input_bindings.append(InputBinding(id=change.edge_id, source=source, input_port='first_frame'))
    video.prompt.segments.append(PromptInstruction(id=f'{change.edge_id}:frame', kind='instruction', command='首帧参考',
        references=[PromptReference(id=f'{change.edge_id}:source', kind='reference', binding_id=change.edge_id)]))
