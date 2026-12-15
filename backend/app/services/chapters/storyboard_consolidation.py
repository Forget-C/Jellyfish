"""按有效任务的故事身份与具体形象整合，沿用草稿中最新的显示名称。"""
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


def _local_description(document, entries, shared_id):
    """正文完全相同的本场说明只保留一张，合并其来源与适用范围。"""
    index = document.storyboard
    first, description = entries[0]
    note = TextContentCard(id=uuid4().hex, text=description.text)
    document.cards.append(note)
    document.display_titles[f'card:{note.id}'] = '、'.join(f'{scene.title} · {card.name}' for scene, card in entries)
    origins = [index.origins[card.id] for _, card in entries]
    shots = [shot.shot_id for scene, card in entries for shot in index.shots
             if shot.shot_id in scene.shot_ids and card.object_id in shot.object_ids]
    index.origins[note.id] = CanvasStoryboardOrigin(
        semantic_key=f'scene-object:{first.scene_id}:{shared_id}', sources=[source for origin in origins for source in origin.sources],
        manual_scene_ids=[key for origin in origins for key in origin.manual_scene_ids],
        applicability=CanvasStoryboardApplicability(fields=['text'], shot_ids=shots, phase='all', occurrence_ids=[]))


def _describe(document, entries, shared, title, appearance):
    """只使用显式共享外观或完全相同的正文，不按词句猜测共性。"""
    local = {}
    for scene, card in entries:
        if card.text != appearance:
            local.setdefault(card.text, []).append((scene, card))
    if not appearance and len(local) == 1 and (len(entries) > 1 or shared.name == title):
        shared.name = title
        return
    for group in local.values():
        _local_description(document, group, shared.object_id)
    shared.name = title
    shared.text = appearance or title


def consolidate(document: CanvasDocument, tasks, draft):
    """先确定共享描述，按场次保留不同参考，再一起改写边与引用。"""
    index = document.storyboard
    cards = {card.id: card for card in document.cards}
    confirmed = {(scene.task_id, obj['id']): obj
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
        member = confirmed[scene.task_id, item.object_id]
        story = member.get('story_id') or member['id']
        appearance = member.get('appearance_id') or 'default'
        shared = canonical.setdefault((description.type, story, appearance), item)
        shared.scene_names[scene.scene_id] = description.name
        descriptions.setdefault(shared.description_card_id, []).append((scene, description))
        purpose = (shared.object_id, reference.type, reference.angle, file.file_id if file else None)
        target = references.setdefault(purpose, reference)
        if shared is item:
            # 先保留本场称呼用于出处说明，统一名称只在最终交付时写入卡片。
            profile = draft.appearances.get(story, {}).get(appearance, {})
            name = draft.story_names.get(story, description.name)
            shared.story_id, shared.story_name = story, name
            shared.appearance_id, shared.appearance_name = appearance, profile.get('name')
            title, count = name, 1
            while (description.type, title) in names:
                count += 1
                title = f'{name[:244]}（{count}）'
            names.add((description.type, title))
            titles[key] = (title, profile.get('description', ''))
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
    for key, entries in descriptions.items():
        _describe(document, entries, cards[key], *titles[key])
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
