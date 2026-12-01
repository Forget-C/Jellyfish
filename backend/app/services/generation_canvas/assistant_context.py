"""Restrict send-time draft context to the requested cards and adopted inputs."""

import json
import re
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from app.models.generation_canvas import GenerationCanvas
from app.schemas.canvas_assistant import CanvasAssistantDraftContext, CanvasAssistantReadContext
from app.schemas.canvas_assistant_layout import CardId
from app.schemas.generation_canvas import CanvasDocument
from app.services.generation_canvas.allowed_cards import validate_canvas_cards
from app.services.generation_canvas.catalog import CARD_TITLES
from app.services.generation_canvas.assistant_targets import named_shot_cards, references_canvas_selection

_CANVAS_DISCOVERY = re.compile(
    r'整张画布|整个画布|整场|全场|全画布|(?:其他|其余|剩余|同类|所有|全部|每张)[^。？！\n]{0,16}(?:卡|镜头)|'
    r'\b(?:whole canvas|all cards|other cards|remaining cards|all video cards)\b', re.I,
)
_CURRENT_SELECTION = re.compile(r'当前(?:选区|选择|选中)|\bcurrent selection\b', re.I)


def resolve_assistant_context(canvas: GenerationCanvas, request: CanvasAssistantDraftContext,
                              intent: str = '', supplements: tuple[str, ...] = ()) -> CanvasAssistantReadContext:
    """Read the local snapshot without modifying or resolving any other canvas."""
    try:
        draft = CanvasDocument.model_validate(request.draft)
    except ValidationError as exc:
        raise HTTPException(422, 'Invalid canvas assistant draft context') from exc
    if draft.id != canvas.id or (draft.project_id or None) != canvas.project_id or request.revision > canvas.revision:
        raise HTTPException(422, 'Canvas assistant context does not match this canvas')
    validate_canvas_cards(canvas, draft)
    cards = {card.id: card for card in draft.cards}
    selection = list(dict.fromkeys(request.card_ids))
    if len(cards) != len(draft.cards) or any(card_id not in cards for card_id in selection):
        raise HTTPException(422, 'Canvas assistant context contains an invalid target')
    targets = list(cards) if request.scope == 'canvas' else selection
    priority = set()
    scope = 'canvas' if request.scope == 'auto' else request.scope
    if request.scope == 'auto':
        intent, shots, priority, whole_canvas = automatic_targets(draft, intent, supplements)
        creating = bool(re.search(r'新建|新增|创建|添加|构思|先给方案|/plan|\bcreate\b|\badd\b', intent, re.I))
        if shots is None and not creating:
            raise HTTPException(422, 'CANVAS_TARGET_UNRESOLVED')
        if _CURRENT_SELECTION.search(intent):
            targets, priority, scope = selection, set(), 'selection'
        elif whole_canvas or not (priority or selection and references_canvas_selection(intent)):
            targets = list(cards)
            priority.update(selection)
        else:
            targets = [card_id for card_id in cards if card_id in priority] if priority else selection
            scope = 'selection'

    adopted = dict.fromkeys(sorted(targets, key=lambda card_id: card_id not in priority))
    pending = list(targets)
    while pending:
        card = cards[pending.pop()]
        for binding in getattr(card, 'input_bindings', ()):
            source = binding.source
            if source.canvas_id == canvas.id and source.card_id in cards and source.card_id not in adopted:
                adopted[source.card_id] = None
                pending.append(source.card_id)
    return CanvasAssistantReadContext(
        revision=request.revision, scope=scope, target_card_ids=targets,
        cards=[cards[card_id].model_dump(mode='json') for card_id in adopted],
        display_titles={card_id: title for card_id in adopted
                        if (title := draft.display_titles.get(f'card:{card_id}'))},
        edges=[edge.model_dump(mode='json', exclude_none=True) for edge in draft.edges
               if edge.source_card in adopted and edge.target_card in adopted],
        layout_positions={card_id: request.layout_positions[card_id] for card_id in targets
                          if card_id in request.layout_positions} if request.layout_positions is not None else None,
    )


def card_read_details(canvas_id, cards, display_titles):
    """Resolve names from the same draft that supplied the cards."""
    return [{
        'canvas_id': canvas_id, 'card_id': card['id'],
        'name': visible_card_name(card, display_titles.get('card:' + card['id'])),
    } for card in cards]


def visible_card_name(card: dict, display_title: str | None) -> str:
    """Use the visible title first, then the card's name or default label."""
    return display_title or card.get('name') or card.get('title') or CARD_TITLES.get(card['type'], card['id'])


def automatic_targets(draft, intent, supplements):
    """Use the last supplemental directive that actually specifies a target or a wider read."""
    for candidate in (*reversed(supplements), intent):
        shots = named_shot_cards(candidate, draft)
        names = (shots or set()) | {card.id for card in draft.cards
                                   if names_card(candidate, card, draft.display_titles.get(f'card:{card.id}'))}
        whole = bool(_CANVAS_DISCOVERY.search(candidate))
        if names or whole or shots is None and draft.cards:
            return candidate, shots, names, whole
    return intent, named_shot_cards(intent, draft), set(), False


def names_card(intent, card, display_title=None) -> bool:
    """Match existing card labels or an ID delimited from nearby identifier characters."""
    folded = intent.casefold()
    names = [display_title, getattr(card, 'name', None), getattr(card, 'title', None)]
    return (any(isinstance(name, str) and len(name) >= 2 and name.casefold() in folded for name in names)
            or len(card.id) >= 2 and bool(re.search(r'(?<![a-z0-9_-])' + re.escape(card.id.casefold())
                                                   + r'(?![a-z0-9_-])', folded)))


CANVAS_PAGE_SIZE = 20
CANVAS_READ_DESCRIPTION = ('分页读取本轮可见的卡片。可组合类型、ID 和显示名称筛选；翻页时保留筛选和视图。'
                           'summary 用于找卡，修改已有卡片前用 detail 阅读正文。')
_READ_FILTER_FIELDS = {'card_type', 'card_ids', 'query'}


class CanvasReadOptions(BaseModel):
    """Common read parameters for native and text models."""

    model_config = ConfigDict(extra='forbid', frozen=True)
    offset: int = Field(default=0, ge=0, description='从匹配结果中的这个偏移量开始读取。')
    limit: int = Field(default=CANVAS_PAGE_SIZE, ge=1, le=CANVAS_PAGE_SIZE, description='每页最多读取的卡片数。')
    card_type: str | None = Field(default=None, description='精确卡片类型，例如 model.video。')
    card_ids: tuple[CardId, ...] | None = Field(
        default=None, min_length=1, max_length=CANVAS_PAGE_SIZE, description='已知卡片 ID，只匹配本轮可见范围。')
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)] | None = Field(
        default=None, description='按显示名称做不区分大小写的字面子串匹配。')
    view: Literal['summary', 'detail'] = Field(default='detail', description='summary 只返回 ID、类型和名称；detail 包含正文及关系。')

    def filters(self) -> dict:
        """Return only the selectors supplied for this read."""
        return self.model_dump(mode='json', include=_READ_FILTER_FIELDS, exclude_none=True)


def prioritize_context_cards(context: CanvasAssistantReadContext, request: str) -> list[dict]:
    """Read explicitly named targets and their adopted sources before the rest of the canvas."""
    request = request.casefold()
    cards = {card['id']: card for card in context.cards}
    named = [card['id'] for card in context.cards if any(
        isinstance(value, str) and len(value) >= 2 and value.casefold() in request
        for value in (card['id'], context.display_titles.get(card['id']), card.get('name'), card.get('title'))
    )]
    priority = dict.fromkeys([*named, *(context.target_card_ids if context.scope == 'selection' else ())])
    for card_id in named:
        for binding in cards[card_id].get('input_bindings') or ():
            source_id = binding.get('source', {}).get('card_id')
            if source_id in cards:
                priority[source_id] = None
    return [cards[card_id] for card_id in dict.fromkeys([*priority, *cards])]


def filter_context_cards(cards: list[dict], display_titles: dict[str, str], *, card_type=None, card_ids=None,
                         query=None) -> list[dict]:
    """Filter an ordered, authorized snapshot before taking the page."""
    if card_type is None and card_ids is None and query is None:
        return cards
    ids = set(card_ids) if card_ids is not None else None
    query = query.casefold() if query is not None else None
    return [card for card in cards if (card_type is None or card['type'] == card_type)
            and (ids is None or card['id'] in ids)
            and (query is None or query in visible_card_name(card, display_titles.get(card['id'])).casefold())]


def context_page(context: CanvasAssistantReadContext, cards: list[dict], *, offset: int, limit: int,
                 options: CanvasReadOptions | None = None) -> dict:
    """Expose only the indexed page and its actual identifiers to the model."""
    page = cards[offset:offset + limit]
    ids = {card['id'] for card in page}
    payload = {
        'revision': context.revision,
        'scope': context.scope,
        'target_card_ids': [card_id for card_id in context.target_card_ids if card_id in ids],
        'cards': page,
        'available_card_count': len(cards),
        'next_offset': offset + limit if offset + limit < len(cards) else None,
    }
    if options is not None:
        payload.update(options.filters(), view=options.view)
        if options.view == 'summary':
            payload['cards'] = [{'id': card['id'], 'type': card['type'],
                                 'name': visible_card_name(card, context.display_titles.get(card['id']))} for card in page]
            return payload
    if context.layout_positions is not None:
        payload['layout_positions'] = {key: value.model_dump(mode='json')
                                       for key, value in context.layout_positions.items() if key in ids}
    if context.display_titles:
        payload['display_titles'] = {key: value for key, value in context.display_titles.items() if key in ids}
    if context.edges:
        payload['edges'] = [edge for edge in context.edges if edge['target_card'] in ids]
    return payload


def read_text_context_coverage(history):
    """Recover the actual text page from the checkpointed user message."""
    message = next(entry for entry in reversed(history) if entry.type == 'human')
    marker = '\n本轮画布参考数据：\n'
    candidates = [message.content] if isinstance(message.content, str) else [
        part.get('text', '') for part in message.content if isinstance(part, dict) and part.get('type') == 'text'
    ]
    evidence = next((text for text in candidates if text.startswith('当前画布支持的卡片：') and marker in text), '')
    if not evidence:
        return None
    payload, _ = json.JSONDecoder().raw_decode(evidence.split(marker, 1)[1])
    return {card['id'] for card in payload['cards']}


def read_canvas_pages(messages):
    """Recover successful read receipts, including those from older checkpoints."""
    return [json.loads(message.content) for message in messages
            if message.type == 'tool' and message.name == 'read_canvas' and message.status == 'success']


def has_canvas_detail(pages):
    """Recognize a body read or an unfiltered read of an empty scope."""
    return any(page.get('view') != 'summary' and (page['cards'] or
               (page['available_card_count'] == 0 and not _READ_FILTER_FIELDS.intersection(page))) for page in pages)


def read_context_coverage(pages, cards, display_titles):
    """Count only bodies, using the union of the corresponding filters as the coverage scope."""
    detail_pages = [page for page in pages if page.get('view') != 'summary']
    observed = {card['id'] for page in detail_pages for card in page['cards']}
    selectors = {(page.get('card_type'), tuple(page.get('card_ids', ())) or None, page.get('query'))
                 for page in detail_pages}
    if (None, None, None) in selectors:
        return observed, len(cards)
    candidates = {card['id'] for card_type, card_ids, query in selectors for card in filter_context_cards(
        cards, display_titles, card_type=card_type, card_ids=card_ids, query=query)}
    return observed, len(candidates)


async def resolve_external_canvas_cards(store, canvas_id, references):
    """Freeze explicitly pasted card bodies through the ordinary canvas read boundary."""
    snapshots = []
    evidence = []
    for reference in references:
        if reference.canvas_id == canvas_id:
            raise HTTPException(422, 'Select local cards through the current canvas draft')
        source = await store.get(reference.canvas_id)
        document = source.document or {}
        cards = {item['id']: item for item in document.get('cards', [])}
        if any(card_id not in cards for card_id in reference.card_ids):
            raise HTTPException(409, 'A referenced source card is no longer available')
        names = {group['id']: group.get('name', group['id']) for group in document.get('groups', [])}
        groups = [{'id': group.id, 'name': names.get(group.id, group.name), 'card_ids': group.card_ids}
                  for group in reference.groups]
        snapshot = {'canvas_id': source.id, 'name': document.get('name', source.id), 'revision': source.revision,
                    'cards': [cards[card_id] for card_id in dict.fromkeys(reference.card_ids)]}
        if groups:
            snapshot['groups'] = groups
        snapshots.append(snapshot)
        evidence.extend(card_read_details(source.id, snapshot['cards'], document.get('display_titles') or {}))
    payload = json.dumps(snapshots, ensure_ascii=False)
    if len(payload) > 24000:
        raise HTTPException(422, 'Referenced canvas cards exceed the assistant reading limit')
    return (payload if snapshots else None), evidence
