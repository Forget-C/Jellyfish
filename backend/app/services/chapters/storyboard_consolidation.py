"""只依据任务中已确认的故事身份整合，未确认的对象各自独立。"""
from uuid import uuid4

from app.schemas.generation_canvas import (
    CanvasDocument, CanvasStoryboardApplicability, CanvasStoryboardOrigin, TextContentCard,
)


def _rebind(document, cards, identities):
    """只替换身份字段，原文、创作正文、镜头和绑定身份保持不变。"""
    for edge in document.edges:
        edge.source_card = cards.get(edge.source_card, edge.source_card)
    for card in document.cards:
        if getattr(card, 'excluded_subject_card_ids', None):
            card.excluded_subject_card_ids = [cards.get(key, key) for key in card.excluded_subject_card_ids]
        sources = [binding.source for binding in getattr(card, 'input_bindings', [])]
        if getattr(card, 'name_binding', None):
            sources.append(card.name_binding)
        for source in sources:
            source.card_id = cards.get(source.card_id, source.card_id)
            source.object_id = identities.get(source.object_id, source.object_id)
    for shot in document.storyboard.shots:
        for participant in [shot, *shot.segments]:
            participant.object_ids = [identities.get(key, key) for key in participant.object_ids]
        for use in shot.reference_uses:
            use.object_id = identities.get(use.object_id, use.object_id)


def _local_description(document, scene, description, shared_id):
    """保留限定本场的状态及其镜头范围，不新建第二张共享人物卡。"""
    index = document.storyboard
    note = TextContentCard(id=uuid4().hex, text=description.text)
    document.cards.append(note)
    document.display_titles[f'card:{note.id}'] = f'{scene.title} · {description.name}'
    shots = [shot.shot_id for shot in index.shots if shot.shot_id in scene.shot_ids
             and description.object_id in shot.object_ids]
    index.origins[note.id] = CanvasStoryboardOrigin(
        semantic_key=f'scene-object:{scene.scene_id}:{shared_id}', sources=list(index.origins[description.id].sources),
        manual_scene_ids=list(index.origins[description.id].manual_scene_ids),
        applicability=CanvasStoryboardApplicability(fields=['text'], shot_ids=shots, phase='all', occurrence_ids=[]))


def consolidate(document: CanvasDocument, tasks, story_names: dict[str, str]):
    """先确定共享描述，按场次保留不同参考，再一起改写边与引用。"""
    index = document.storyboard
    cards = {card.id: card for card in document.cards}
    confirmed = {(scene.task_id, obj['id']): obj.get('story_id') or obj['id']
                 for scene in index.scenes if scene.task_id
                 for obj in (tasks[scene.task_id].input_snapshot.get('scene_context') or {}).get('objects', [])}
    canonical, identities, redirects = {}, {}, {}
    references, descriptions = {}, {}
    kept = []
    names = set()
    titles = {}
    for item in index.objects:
        key = item.description_card_id
        description = cards[key]
        reference = cards[item.reference_card_id]
        file = reference.image_binding
        origin = index.origins[key]
        if origin.manual_scene_ids:
            scene = next(scene for scene in index.scenes if scene.scene_id == origin.manual_scene_ids[0])
        else:
            scene = next(scene for scene in index.scenes if scene.start <= origin.sources[0].start < scene.end)
        story = confirmed.get((scene.task_id, item.object_id))
        shared = canonical.setdefault((description.type, story), item) if story else item
        descriptions.setdefault(shared.description_card_id, []).append((scene, description))
        purpose = (shared.object_id, reference.type, reference.angle, file.file_id if file else None)
        target = references.setdefault(purpose, reference)
        if shared is item:
            # 先保留本场称呼用于出处说明，统一名称只在最终交付时写入卡片。
            name = story_names.get(story, description.name)
            title, count = name, 1
            while (description.type, title) in names:
                count += 1
                title = f'{name[:244]}（{count}）'
            names.add((description.type, title))
            titles[key] = (name, title)
            reference.name = title
            kept.append(item)
            continue
        reference.name = cards[shared.reference_card_id].name
        identities[item.object_id] = shared.object_id
        redirects[key] = shared.description_card_id
        if reference is not target:
            redirects[reference.id] = target.id
            if file:
                redirects[file.source.card_id] = target.image_binding.source.card_id
        elif reference.id != shared.reference_card_id:
            reference.angle = f'第{index.scenes.index(scene) + 1}场 · {reference.angle}'
        if target.id != shared.reference_card_id:
            for shot in index.shots:
                if shot.shot_id in scene.shot_ids and item.object_id in shot.object_ids:
                    shot.reference_overrides[shared.object_id] = target.id
    # 仅将一致的正文作为共享描述。不同的状态（包括首场）按原文和镜头范围保留。
    for key, entries in descriptions.items():
        shared = cards[key]
        name, title = titles[key]
        if name != shared.name or len({(card.name, card.text) for _, card in entries}) > 1:
            for scene, description in entries:
                _local_description(document, scene, description, shared.object_id)
            shared.text = title
        shared.name = title
    index.objects = kept
    for source, target in redirects.items():
        previous = index.origins.pop(source)
        index.origins[target].sources.extend(previous.sources)
        index.origins[target].manual_scene_ids.extend(previous.manual_scene_ids)
        document.input_order.pop(source, None)
        document.display_titles.pop(f'card:{source}', None)
    document.cards = [card for card in document.cards if card.id not in redirects]
    document.edges = [edge for edge in document.edges if edge.target_card not in redirects]
    for group in document.groups:
        group.card_ids = [key for key in group.card_ids if key not in redirects]
    _rebind(document, redirects, identities)
