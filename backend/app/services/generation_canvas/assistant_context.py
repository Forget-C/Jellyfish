"""Restrict send-time draft context to the requested cards and adopted inputs."""

from collections import Counter
import json
import re
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from app.models.generation_canvas import GenerationCanvas
from app.schemas.canvas_assistant import CanvasAssistantDraftContext, CanvasAssistantReadContext
from app.schemas.canvas_assistant_layout import CanvasAssistantLayout, CardId
from app.schemas.canvas_assistant_subtasks import CanvasAssistantSubtask
from app.schemas.generation_canvas import CanvasDocument, ModelCard
from app.services.generation_canvas.allowed_cards import validate_canvas_cards
from app.services.generation_canvas.catalog import CARD_TITLES
from app.services.generation_canvas.prompt_basis import production_scope, requests_prompt, scoped_original
from app.services.generation_canvas.assistant_targets import explicit_generation_quantity, named_shot_cards

_CANVAS_DISCOVERY = re.compile(
    r'整张画布|整个画布|整场|全场|全画布|(?:其他|其余|剩余|同类|所有|全部|每张)[^。？！\n]{0,16}(?:卡|镜头)|'
    r'\b(?:whole canvas|all cards|other cards|remaining cards|all video cards)\b', re.I,
)
_SINGLE_CARD = re.compile(r'(?:这|那)张(?:模型|视频|图片|文本)?卡|\b(?:this|that) card\b', re.I)
_CURRENT_SELECTION = re.compile(r'当前(?:选区|选择|选中)|只(?:改|修改|处理)选中的?卡|\bcurrent selection\b', re.I)


def resolve_assistant_context(canvas: GenerationCanvas, request: CanvasAssistantDraftContext,
                              intent: str = '', supplements: tuple[str, ...] = (), *,
                              chosen: str | None = None) -> CanvasAssistantReadContext:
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
    ambiguous = set()
    scope = 'canvas' if request.scope == 'auto' else request.scope
    if request.scope == 'auto':
        intent, shots, priority, whole_canvas = automatic_targets(draft, intent, supplements)
        generation = explicit_generation_quantity(intent)
        # 编号分组可以定位普通编辑，但不能代替镜头卡授予初稿写入范围。
        if requests_prompt(intent) and (shots is None or shots and not any(
            cards[key].type == 'direction.shot' for key in shots if key in cards
        )):
            raise HTTPException(422, 'CANVAS_TARGET_UNRESOLVED')
        if priority and not whole_canvas:
            labels = {key: visible_card_name(cards[key].model_dump(), draft.display_titles.get(f'card:{key}')).casefold()
                      for key in priority}
            counts = Counter(labels.values())
            ambiguous = {key for key, label in labels.items() if counts[label] > 1 and label in intent.casefold()}
        elif not whole_canvas and _SINGLE_CARD.search(intent):
            priority = set(selection or cards)
            if len(selection) != 1:
                ambiguous = priority.copy()
        # 明确指定选中的验收卡时，已关联的核对材料只提供依据，不能代替写入目标。
        selected_review = (len(selection) == 1 and cards[selection[0]].type == 'review.check'
                           and not whole_canvas and not ambiguous
                           and priority.issubset({edge.source_card for edge in draft.edges
                                                 if edge.target_card == selection[0] and edge.target_port == 'check_basis'}))
        if _CURRENT_SELECTION.search(intent) and (not priority or selected_review):
            targets, priority, scope = selection, set(), 'selection'
        elif generation and not whole_canvas:
            if shots is None:
                raise HTTPException(422, 'CANVAS_TARGET_UNRESOLVED')
            targets = [card_id for card_id in cards if card_id in priority] if priority else selection
            scope = 'selection'
        elif (not whole_canvas and len(selection) == 1
              and isinstance(cards[selection[0]], ModelCard) and priority.issubset(selection)):
            # 单卡编写只展开实际采用的依据，不能因没有镜头而回退到整张画布。
            targets, scope = selection, 'selection'
        elif not whole_canvas and requests_prompt(intent) and any(
            cards[key].type == 'direction.shot' for key in (priority or selection) if key in cards
        ):
            # 自动范围下也先定位镜头，再按当前制作展开，避免把整张画布都授权给初稿。
            targets = [key for key in cards if key in priority and cards[key].type == 'direction.shot'] if priority else selection
            scope = 'selection'
        elif priority and not whole_canvas:
            # 点名范围只展开实际采用的依据，不能将临时选区作为额外授权。
            targets = [key for key in cards if key in priority]
            scope = 'selection'
        else:
            priority.update(selection)
            targets = sorted(cards, key=lambda card_id: card_id not in priority)

    # 同名项可以读来区分，但只有用户明确选定后才允许变更。保留其他独立目标。
    targets = [key for key in targets if key not in ambiguous or key == chosen]
    production = production_scope(draft, targets, intent)
    if scope == 'selection' and any(word in intent for word in ('拍法', '摄影', '机位', '原方案')):
        _include_delivered_camera(canvas, cards, targets, production)
    adopted = dict.fromkeys(sorted(targets, key=lambda card_id: card_id not in priority))
    adopted.update(dict.fromkeys(key for key in cards if key in ambiguous))
    adopted.update(dict.fromkeys(production))
    adopted.update(dict.fromkeys(edge.source_card for edge in draft.edges
                                  if edge.target_card in targets and edge.target_port == 'check_basis' and edge.source_card in cards))
    pending = list(adopted)
    while pending:
        card = cards[pending.pop()]
        for binding in getattr(card, 'input_bindings', ()):
            source = binding.source
            if source.canvas_id == canvas.id and source.card_id in cards and source.card_id not in adopted:
                adopted[source.card_id] = None
                pending.append(source.card_id)
    appearances, excluded = _appearance_scope(draft, cards, adopted, selection, intent)
    targets = [key for key in targets if key not in excluded]
    visible = [cards[card_id].model_dump(mode='json') for card_id in adopted]
    for item in visible:
        item.pop('legacy_criterion', None)
        info = production.get(item['id'], {})
        if (info.get('kind') == 'shot_intent' and scope == 'selection'
                and (len(targets) == 1 or intent.startswith('/plan /prompt-review '))
                and item['id'] not in targets and requests_prompt(intent)):
            _scope_shot_positions(item, targets)
        if info.get('ranges') and item['id'] not in targets and 'text' in item:
            item['text'] = scoped_original(item['text'], info)
    return CanvasAssistantReadContext(
        revision=request.revision, scope=scope, target_card_ids=targets, production_context=production,
        cards=visible, appearances=appearances,
        display_titles={card_id: title for card_id in adopted
                        if (title := draft.display_titles.get(f'card:{card_id}'))},
        edges=[edge.model_dump(mode='json', exclude_none=True) for edge in draft.edges
               if edge.source_card in adopted and edge.target_card in adopted],
        layout_positions={card_id: request.layout_positions[card_id] for card_id in targets
                          if card_id in request.layout_positions} if request.layout_positions is not None else None,
    )


def _include_delivered_camera(canvas, cards, targets, production):
    """只对照选定镜卡的交付拍法。原依据取自持久记录，不接受草稿替换或展开整份方案。"""
    fixed = (canvas.document or {}).get('fixed_source') or {}
    for key in targets:
        info = production.get(key)
        basis = fixed.get('shot_basis', {}).get(key)
        if not basis or not info or info['kind'] != 'shot_intent' or basis['shot']['id'] != cards[key].shot_id:
            continue
        camera = next((row for row in basis['designs'] if row['part'] == 'camera'
                       and row['target'] == basis['scene']['id'] and row.get('status') in (None, 'here')), None)
        direction = camera and camera['content'].get('text')
        info['delivered_cinematography'] = '\n'.join(filter(None, (direction, basis['shot']['technique'])))


def _scope_shot_positions(shot, targets):
    """提示词编写与相邻段审查只开放实际位置。保留备选身份和替代范围，不把原版动作混入备选。"""
    links = [link for link in shot['productions'] if link['model_card_id'] in targets]
    positions = {link.get('position_id') for link in links}
    shot['productions'] = links
    for group in [shot, *shot.get('alternatives', [])]:
        group['production_positions'] = [position for position in group.get('production_positions', [])
                                         if position['position_id'] in positions]
        for position in group['production_positions']:
            if position['purpose'] in ('start_frame', 'key_frame'):
                position.pop('end', None)
            if position['purpose'] in ('end_frame', 'key_frame'):
                position.pop('start', None)
    shot['alternatives'] = [group for group in shot.get('alternatives', []) if group['production_positions']]


def _appearance_scope(draft, cards, adopted, selection, intent):
    """按稳定身份提供关系。可读其他形象的正文，不表示可一起改写。"""
    if not draft.storyboard:
        return {}, set()
    profiles = {item.description_card_id: item for item in draft.storyboard.objects if item.story_id and item.appearance_id}
    siblings = {}
    for item in profiles.values():
        siblings.setdefault(item.story_id, set()).add(item.appearance_id)
    # 只对正向指定的形象开放编辑，例如「只改少年，不要改老年」。
    positive = re.sub(r"(?:参考|不要|别改|不改|不动|保持|don't|\bnot\b|except|based on)[^，,。；;\n]*", '', intent, flags=re.I).casefold()
    all_shapes = re.search(r'(?:全部|所有|各个|每个|两种|两个)的?(?:形象|造型)|(?:all|both) appearances', positive)
    stories = {item.story_id for item in profiles.values() if item.story_name and item.story_name.casefold() in positive}
    visible, named, selected = {}, set(), set()
    for key in adopted:
        source = getattr(cards[key], 'name_binding', None)
        item = profiles.get(source.card_id if source else key)
        if not item:
            continue
        visible[key] = item
        if key in selection:
            selected.add(item.description_card_id)
        label = (item.appearance_name or '默认形象').casefold()
        title = draft.display_titles.get(f'card:{key}') or cards[key].name
        by_title = title and title != item.story_name and title.casefold() in positive
        by_label = label in positive and (not stories or item.story_id in stories)
        if key.casefold() in positive or by_title or by_label or item.story_id in stories and all_shapes:
            named.add(item.description_card_id)
    # 仅提及多个形象（对照、举例或同名）不授予跨形象写入范围。
    if not all_shapes and not re.search(r'和|与|、|以及|同时|一起|\band\b', positive):
        counts = Counter(profiles[key].story_id for key in named)
        named = {key for key in named if counts[profiles[key].story_id] == 1}
    chosen = named or selected
    excluded = {key for key, item in visible.items()
                if len(siblings[item.story_id]) > 1 and item.description_card_id not in chosen}
    return {key: item.model_dump(include={'story_id', 'story_name', 'appearance_id', 'appearance_name'})
            for key, item in visible.items()}, excluded


def card_read_details(canvas_id, cards, display_titles):
    """Resolve names from the same draft that supplied the cards."""
    return [{
        'canvas_id': canvas_id, 'card_id': card['id'],
        **({'file_id': card['file_id']} if card.get('file_id') and card['type'].startswith('content.') else {}),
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
    if display_title and '｜' in display_title:
        label = display_title.partition('｜')[0].strip()
        if re.fullmatch(r'[a-zA-Z]+[0-9]+', label) and re.search(
                r'(?<![a-z0-9_-])' + label.casefold() + r'(?![a-z0-9_-])', folded):
            return True
    names = [display_title, getattr(card, 'name', None), getattr(card, 'title', None)]
    return (any(isinstance(name, str) and len(name) >= 2 and name.casefold() in folded for name in names)
            or len(card.id) >= 2 and bool(re.search(r'(?<![a-z0-9_-])' + re.escape(card.id.casefold())
                                                   + r'(?![a-z0-9_-])', folded)))


CANVAS_PAGE_SIZE = 20
CANVAS_READ_DESCRIPTION = ('分页读取本轮可见的卡片。可组合类型、ID 和显示名称筛选；翻页时保留筛选和视图。'
                           'summary 用于找卡，修改已有卡片前用 detail 阅读正文。'
                           'appearances 按卡片 ID 标记故事身份和形象。同身份的不同形象独立，只能改 target_card_ids 内的卡。'
                           '跨形象修改需要用户明确指定范围，否则请询问。')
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
    check_model_id: str | None = Field(default=None, min_length=1, max_length=64, description='读取仅按已保存的验收模型准备计划，传入候选不会改变配置或计划。')
    include_history: bool = Field(default=False, description='按需查看当前制作目标的近期历史产物和验收报告。')
    view: Literal['summary', 'detail'] = Field(default='detail', description='summary 只返回 ID、类型和名称；detail 包含正文及关系。')

    def outside_selection(self, context: CanvasAssistantReadContext) -> bool:
        """仅按已授权快照判断，避免透露其他卡片是否存在。混合查询仍只返回可见交集。"""
        return bool(context.scope == 'selection' and self.card_ids
                    and set(self.card_ids).isdisjoint(card['id'] for card in context.cards))

    def filters(self) -> dict:
        """Return only the selectors supplied for this read."""
        return self.model_dump(mode='json', include=_READ_FILTER_FIELDS, exclude_none=True)


class CanvasReadReference(BaseModel):
    """The original page receipt or the latest matching read of a historical card."""

    turn_id: str | None = None
    tool_call_id: str | None = None
    card_id: str | None = None
    char_limit: int | None = Field(default=None, ge=1, description='仅补读自 offset 起所需的字符数。')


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
    if context.appearances:
        payload['appearances'] = {key: value for key, value in context.appearances.items() if key in ids}
    if context.production_context:
        payload['production_context'] = {key: value for key, value in context.production_context.items() if key in ids}
    if context.layout_positions is not None:
        payload['layout_positions'] = {key: value.model_dump(mode='json')
                                       for key, value in context.layout_positions.items() if key in ids}
    if context.display_titles:
        payload['display_titles'] = {key: value for key, value in context.display_titles.items() if key in ids}
    if context.edges:
        payload['edges'] = [edge for edge in context.edges if edge['target_card'] in ids]
    return payload


def summarize_canvas_page(page: dict, reference: dict, *, preview: bool = True) -> dict:
    """Keep the page's exact coverage and provide short, non-authoritative card previews."""
    cards = []
    for card in page['cards']:
        item = {key: card[key] for key in ('id', 'type')}
        if preview:
            for key in ('title', 'name', 'text'):
                if isinstance(value := card.get(key), str) and value:
                    item[f'{key}_preview'] = value[:120]
        cards.append(item)
    fields = {'revision', 'scope', 'target_card_ids', 'available_card_count', 'next_offset', 'view'} | _READ_FILTER_FIELDS
    summary = {key: value for key, value in page.items() if key in fields}
    return {**summary, 'cards': cards, 'summarized': True, 'read_reference': reference,
            **({'details_unavailable': True} if not preview else {})}


def captured_canvas_read(history, reference: CanvasReadReference, *, current_turn: str | None):
    """Resolve only previously returned evidence from this conversation."""
    for turn_id, (context, results, subtasks, layout) in reversed(history.items()):
        if reference.turn_id and turn_id != reference.turn_id:
            continue
        if turn_id == current_turn and not (reference.turn_id or reference.tool_call_id):
            continue
        for call_id, content in reversed(results.items()):
            if reference.tool_call_id and call_id != reference.tool_call_id:
                continue
            identity = {'turn_id': turn_id, 'tool_call_id': call_id, 'card_id': reference.card_id}
            if isinstance(content, dict):
                if not (reference.turn_id and reference.tool_call_id) or reference.card_id:
                    continue
                if content.get('layout_preview'):
                    if layout:
                        return identity, CanvasAssistantLayout.model_validate(layout).preview_json()
                    continue
                if 'subtask_ids' not in content:
                    return identity, content.get('original', content['content'])
                ids = content['subtask_ids']
                if all(task_id in subtasks for task_id in ids):
                    tasks = [CanvasAssistantSubtask.model_validate(subtasks[task_id]).model_dump(mode='json') for task_id in ids]
                    return identity, json.dumps(tasks, ensure_ascii=False)
                continue
            page = _canvas_read_payload(content) if context is not None else None
            if page and (not reference.card_id or any(card['id'] == reference.card_id for card in page['cards'])):
                frozen = _frozen_canvas_page(context, page)
                if reference.card_id:
                    frozen = next(card for card in frozen['cards'] if card['id'] == reference.card_id)
                return identity, frozen
    return None


def _frozen_canvas_page(context, page):
    if not page.get('summarized'):
        return page
    frozen = CanvasAssistantReadContext.model_validate(context)
    cards = {card['id']: card for card in frozen.cards}
    returned = [cards[card['id']] for card in page['cards']]
    options = None
    if 'view' in page:
        options = CanvasReadOptions(**{key: page[key] for key in _READ_FILTER_FIELDS | {'view'} if key in page})
    original = context_page(frozen, returned, offset=0, limit=len(returned), options=options)
    return {**original, 'available_card_count': page['available_card_count'], 'next_offset': page['next_offset']}


def _canvas_read_payload(content):
    try:
        payload = json.loads(content)
    except (TypeError, ValueError):
        return None
    return payload if isinstance(payload, dict) and 'cards' in payload else None


def canvas_read_page(message):
    """Recognize a successful scoped page and leave historical fragments out of coverage."""
    if message.type == 'tool' and message.name == 'read_canvas' and message.status == 'success':
        page = _canvas_read_payload(message.content)
        # The requested view is retained in the receipt for reconstruction only.
        return {**page, 'view': 'summary'} if page and page.get('summarized') else page
    return None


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
    return [page for message in messages if (page := canvas_read_page(message)) is not None]


def has_canvas_detail(pages):
    """Recognize a body read or an unfiltered read of an empty scope."""
    return any(page.get('view') != 'summary' and (page['cards'] or
               (page['available_card_count'] == 0 and not _READ_FILTER_FIELDS.intersection(page))) for page in pages)


def read_context_coverage(pages, cards, display_titles):
    """Count only bodies, using the union of the corresponding filters as the coverage scope."""
    detail_pages = [page for page in pages if page.get('view') != 'summary' or page.get('summarized')]
    observed = {card['id'] for page in detail_pages if not page.get('summarized') for card in page['cards']}
    selectors = {(page.get('card_type'), tuple(page.get('card_ids', ())) or None, page.get('query'))
                 for page in detail_pages}
    if (None, None, None) in selectors:
        return observed, len(cards)
    candidates = {card['id'] for card_type, card_ids, query in selectors for card in filter_context_cards(
        cards, display_titles, card_type=card_type, card_ids=card_ids, query=query)}
    return observed, len(candidates)


def compact_reference_groups(groups: list[dict]) -> list[dict]:
    """Retain only the pasted group identity, display name, and selected membership."""
    return [{'id': group['id'], 'name': group['name'][:120], 'card_ids': group['card_ids'][:20]}
            for group in groups[:20]]


async def resolve_external_canvas_cards(store, canvas_id, references):
    """Freeze explicitly pasted card bodies through the ordinary canvas read boundary."""
    snapshots = []
    evidence = []
    saved_references = []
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
        observed = card_read_details(source.id, snapshot['cards'], document.get('display_titles') or {})
        evidence.extend(observed)
        source_evidence = {'canvas_id': source.id, 'revision': source.revision, 'name': snapshot['name'][:120],
                           'cards': [{'card_id': card['card_id'], 'name': card['name'][:120]} for card in observed]}
        if groups:
            source_evidence['groups'] = compact_reference_groups(groups)
        saved_references.append(source_evidence)
    payload = json.dumps(snapshots, ensure_ascii=False)
    if len(payload) > 24000:
        raise HTTPException(422, 'Referenced canvas cards exceed the assistant reading limit')
    return (payload if snapshots else None), evidence, saved_references
