"""经画布助手确认的场次编辑，不调用分镜流程或媒体任务。"""
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from langchain_core.tools import ToolException

from app.core.contracts.generation_canvas import InputBinding, OutputIdentity, ReferenceDesignField
from app.schemas.canvas_assistant_edit import CanvasAssistantChange
from app.schemas.canvas_assistant_structure import ChapterScene, ChapterSceneTarget
from app.schemas.generation_canvas import (
    CanvasDocument, CanvasSourceIndex, CanvasStoryboard, CanvasStoryboardOrigin, CanvasStoryboardScene,
    CanvasStoryboardShot, GenerationCanvasEdge, GenerationCanvasGroup, ObjectDescriptionCard, ShotDesignCard, TextContentCard,
)
from app.services.generation_canvas.graph_edit import append_edge


def preview_scene(draft, change: ChapterScene) -> CanvasAssistantChange:
    """只允许从当前可读的固定正文取值，不使用模型推测的范围。"""
    document = draft.visible_document
    source = document.fixed_source
    if not source or not source.whole_chapter or source.card_id not in draft.readable_card_ids:
        raise ToolException('请先读取本画布的章节原文')
    raw = next(card.text for card in document.cards if card.id == source.card_id)
    start = change.start
    if start is None:
        start = raw.find(change.excerpt)
        if start < 0 or raw.find(change.excerpt, start + 1) >= 0:
            raise ToolException('请提供唯一原文摘录或准确的起始位置')
    index = document.storyboard
    existing = next((item for item in index.scenes if item.card_id == change.card_id), None) if index else None
    if change.card_id and (not existing or change.card_id not in draft.saved_cards):
        raise ToolException('请读取要调整的场次卡')
    if any(key not in draft.readable_card_ids for shot in change.shots for key in shot.participants):
        raise ToolException('请先读取本场采用的对象描述卡')
    card_id = change.card_id or uuid4().hex
    affected = [shot.card_id for shot in index.shots if shot.shot_id in existing.shot_ids] if existing else []
    target = ChapterSceneTarget(**change.model_dump(exclude={'start'}), start=start,
                                scene_id=existing.scene_id if existing else uuid4().hex, affected_shots=affected)
    if not apply_scene(document.model_copy(deep=True), card_id, target):
        raise ToolException('核对章节原文范围，场次应有正文且互不重叠')
    lines = [f'原文 [{start}, {start + len(change.excerpt)}) · {change.excerpt}']
    cards = {card.id: card for card in document.cards}
    for i, item in enumerate(change.shots, len(affected) + 1):
        names = '、'.join(cards[key].name for key in item.participants)
        lines.append(f'镜头 {i:02d} · {item.description}' + (f'（{names}）' if names else ''))
    action = '调整' if existing else '追加'
    return CanvasAssistantChange(card_id=card_id, card_name=f'{action}场次 · {change.title}', target=target,
                                 before=cards[card_id].text if existing else '', after='\n'.join(lines))


def apply_scene(document: CanvasDocument, card_id: str, change: ChapterSceneTarget) -> bool:
    """镜头实体身份由提案确定，卡片和来源随同一改动组保存。"""
    fixed = document.fixed_source
    if not fixed or not fixed.whole_chapter or change.start is None:
        return False
    raw = next((card.text for card in document.cards if card.id == fixed.card_id), '')
    start, end = change.start, change.start + len(change.excerpt)
    if not change.excerpt.strip() or raw[start:end] != change.excerpt:
        return False
    index = document.storyboard or CanvasStoryboard(task_id=None, mode='complete', source_version=fixed.chapter_version,
                                                    origins={}, objects=[], shots=[])
    if any(item.card_id != card_id and item.start < end and start < item.end for item in index.scenes):
        return False
    document.storyboard = index
    source = CanvasSourceIndex(card_id=fixed.card_id, start=start, end=end, excerpt=change.excerpt,
                               source_version=fixed.chapter_version)
    cards = {card.id: card for card in document.cards}
    if change.card_id:
        scene = next((item for item in index.scenes if item.card_id == card_id), None)
        if not scene or scene.scene_id != change.scene_id or not isinstance(cards.get(card_id), TextContentCard):
            return False
        scene.title, scene.start, scene.end = change.title, start, end
        cards[card_id].text = change.excerpt
    else:
        scene = CanvasStoryboardScene(scene_id=change.scene_id, card_id=card_id, title=change.title,
                                      start=start, end=end, task_id=None, shot_ids=[])
        index.scenes.append(scene)
        document.cards.append(TextContentCard(id=card_id, text=change.excerpt))
    index.scenes.sort(key=lambda item: item.start)
    document.display_titles[f'card:{card_id}'] = f'场次 · {scene.title}'
    index.origins[card_id] = CanvasStoryboardOrigin(semantic_key=f'scene:{scene.scene_id}', sources=[source])
    for number, item in enumerate(change.shots, len(scene.shot_ids) + 1):
        shot_id, identity, group_id = (uuid5(NAMESPACE_URL, f'{document.id}:{scene.scene_id}:{number}:{key}').hex for key in ('shot', 'card', 'group'))
        name = f'{scene.title} · 镜头 {number:02d}'
        card = ShotDesignCard(id=identity, shot_id=shot_id, name=name,
                              visible_result=ReferenceDesignField(text=item.description, state='proposal', authorship='model'))
        participants = []
        for key in item.participants:
            actor = cards.get(key)
            if (not isinstance(actor, ObjectDescriptionCard) or actor.category == 'place'
                    or not actor.object_id or not actor.name.strip() or actor.object_id in participants):
                return False
            participants.append(actor.object_id)
            edge_id = uuid5(UUID(identity), key).hex
            append_edge(document, GenerationCanvasEdge(id=edge_id, source_card=key, source_port='object',
                                                       target_card=identity, target_port='participant'))
            output = OutputIdentity(canvas_id=document.id, card_id=key, port_id='object', position=0,
                                    object_id=actor.object_id)
            card.input_bindings.append(InputBinding(id=edge_id, source=output, input_port='participant', prompt_owned=False))
        document.cards.append(card)
        document.groups.append(GenerationCanvasGroup(id=group_id, name=name, card_ids=[identity]))
        scene.shot_ids.append(shot_id)
        index.shots.append(CanvasStoryboardShot(shot_id=shot_id, card_id=identity, group_id=group_id,
                                                object_ids=participants, model_card_ids=[]))
        index.origins[identity] = CanvasStoryboardOrigin(semantic_key=f'shot:{shot_id}', sources=[source])
    order = {key: i for i, key in enumerate(key for entry in index.scenes for key in entry.shot_ids)}
    index.shots.sort(key=lambda shot: order.get(shot.shot_id, len(order)))
    return True
