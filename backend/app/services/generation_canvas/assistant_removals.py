"""Snapshot and apply the impact of narrowly typed assistant removals."""

from hashlib import sha256
import json

from app.schemas.canvas_edit_intents import (
    CanvasRemovalTarget, DeleteCardEdit, DisconnectCardsEdit, ReleaseBindingEdit,
)
from app.schemas.generation_canvas import CanvasDocument, ModelCard, PromptInstruction, PromptReference, ShotDesignCard
from app.services.generation_canvas.graph_edit import remove_card, remove_edges


def removal_impact(document: CanvasDocument, card_id: str, target: CanvasRemovalTarget,
                   *, visible_ids: set[str] | frozenset[str] = frozenset()) -> tuple[str, str] | None:
    """Return the preview label and a digest of affected saved content."""
    card = next((item for item in document.cards if item.id == card_id), None)
    if card is None:
        return None
    if isinstance(target, DisconnectCardsEdit):
        edge = next((item for item in document.edges if item.id == target.edge_id and item.target_card == card_id), None)
        if edge is None or any(
            binding.source.card_id == edge.source_card and binding.source.port_id == edge.source_port
            and binding.input_port == edge.target_port and binding.source.canvas_id in (None, document.id)
            for binding in getattr(card, 'input_bindings', [])
        ):
            return None
        anchored = [item.model_dump(mode='json') for item in document.edges
                    if item.order_anchor and item.order_anchor.edge_id == edge.id]
        impact = [edge.model_dump(mode='json'), anchored, document.input_order.get(card_id, {}).get(edge.target_port)]
        label = f'{edge.source_card} · {edge.source_port} → {edge.target_port}'
    elif isinstance(target, ReleaseBindingEdit):
        binding = next((item for item in getattr(card, 'input_bindings', []) if item.id == target.binding_id), None)
        if binding is None:
            return None
        linked_edges = [edge.model_dump(mode='json') for edge in document.edges
                        if edge.target_card == card_id and edge.source_card == binding.source.card_id]
        shared = [(other.id, item.id) for other in document.cards
                  for item in getattr(other, 'input_bindings', [])
                  if item.source == binding.source and (other.id, item.id) != (card_id, binding.id)]
        impact = [card.model_dump(mode='json'), linked_edges, shared]
        label = f'{binding.input_port} · {binding.source.card_id} · {binding.id}'
        if shared:
            label += ' · 其他采用保留：' + '、'.join(
                f'{owner}/{key}' if owner in visible_ids else '范围外采用'
                for owner, key in shared)
    else:
        if (document.fixed_source and (document.fixed_source.card_id == card_id or card_id in document.fixed_source.shot_basis)
                or any(source.card_id == card_id for source in document.archived_sources)):
            return None
        if any(binding.source.card_id == card_id for other in document.cards if other.id != card_id
               for binding in getattr(other, 'input_bindings', [])):
            return None
        edges = [edge.model_dump(mode='json') for edge in document.edges
                 if card_id in (edge.source_card, edge.target_card)]
        groups = [group.model_dump(mode='json') for group in document.groups if card_id in group.card_ids]
        productions = [(shot.id, item.model_dump(mode='json')) for shot in document.cards
                       if isinstance(shot, ShotDesignCard) for item in shot.productions if item.model_card_id == card_id]
        impact = [card.model_dump(mode='json'), edges, groups, productions]
        label = f'{len(edges)} 条相邻连接 · {len(groups)} 个编组'
        for owner, item in productions:
            if owner in visible_ids:
                label += f" · 解除制作归属 {owner}/{item.get('position_id') or item['role']}"
            else:
                label += ' · 解除范围外制作归属'
    label = f'{card_id} · {label}。仅编辑画布，不取消任务，不移除项目归属，不删除原件。撤销无法恢复已永久删除的原件。'
    return label, sha256(json.dumps(impact, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def apply_removal(document: CanvasDocument, card_id: str, target: CanvasRemovalTarget) -> None:
    """Update references for the approved change and leave canonical save validation in charge."""
    if isinstance(target, DeleteCardEdit):
        remove_card(document, card_id)
        return

    if isinstance(target, DisconnectCardsEdit):
        remove_edges(document, {target.edge_id})
        return

    card = next(item for item in document.cards if item.id == card_id)
    if isinstance(card, ModelCard):
        for segment in card.prompt.segments:
            if isinstance(segment, PromptInstruction):
                segment.references = [ref for ref in segment.references if ref.binding_id != target.binding_id]
        card.prompt.segments = [segment for segment in card.prompt.segments
                                if not isinstance(segment, PromptReference) or segment.binding_id != target.binding_id]
    card.input_bindings = [item for item in card.input_bindings if item.id != target.binding_id]
