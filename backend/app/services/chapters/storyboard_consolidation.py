"""按有效任务的制作分组与具体形象整合，沿用草稿中最新的显示名称。"""
from uuid import uuid4

from app.core.contracts.directing.scene_objects import ProductionMapping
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


def _display_name(names, kind, story, appearance):
    suffix = f'-{appearance}' if appearance else ''
    number = ''
    count = 1
    while True:
        title = story[:255 - len(suffix) - len(number)] + suffix + number
        if (kind, title) not in names:
            names.add((kind, title))
            return title
        count += 1
        number = f'（{count}）'


def delivery_members(draft, scene_id, task):
    """仅确认的补漏也交付对象卡，不把确认倒写进生成时的任务输入。"""
    members = {obj['id']: obj for obj in (task.input_snapshot.get('scene_context') or {}).get('objects', [])}
    additions = {item['member_id'] for item in task.result.get('backfill_decisions', []) if item.get('choice') == 'confirm'}
    if additions:
        for obj in draft.contexts[scene_id].objects:
            if obj.id in additions:
                members.setdefault(obj.id, obj.model_dump())
    return members


def consolidate(document: CanvasDocument, tasks, draft):
    """先确定共享描述，按场次保留不同参考，再一起改写边与引用。"""
    index = document.storyboard
    cards = {card.id: card for card in document.cards}
    confirmed = {scene.task_id: delivery_members(draft, scene.scene_id, tasks[scene.task_id])
                 for scene in index.scenes if scene.task_id}
    canonical, identities, redirects = {}, {}, {}
    references, descriptions = {}, {}
    kept = []
    siblings = {}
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
        member = confirmed[scene.task_id][item.object_id]
        story = member.get('story_id') or member['id']
        appearance = member.get('appearance_id') or 'default'
        shared = canonical.setdefault((description.type, story, appearance), item)
        # 单场组装为避免重名添加的序号不属于创作者填写的本场称呼。
        description.name = member['name']
        shared.scene_names[scene.scene_id] = description.name
        if identity := member.get('source_identity_id'):
            shared.scene_source_identities[scene.scene_id] = identity
        if mapping := member.get('production_mapping'):
            shared.scene_production_mappings[scene.scene_id] = ProductionMapping.model_validate(mapping)
        descriptions.setdefault(shared.description_card_id, []).append((scene, description))
        purpose = (shared.object_id, reference.type, reference.angle, file.file_id if file else None)
        target = references.setdefault(purpose, reference)
        if shared is item:
            # 先保留本场称呼用于出处说明，统一名称只在最终交付时写入卡片。
            profile = draft.appearances.get(story, {}).get(appearance, {})
            name = draft.story_names.get(story, description.name)
            shared.story_id, shared.story_name = story, name
            shared.appearance_id, shared.appearance_name = appearance, profile.get('name')
            siblings.setdefault((description.type, story), []).append(key)
            kept.append(item)
            continue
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
    names = set()
    for item in kept:
        key = item.description_card_id
        card = cards[key]
        suffix = item.appearance_name if len(siblings[card.type, item.story_id]) > 1 else None
        title = _display_name(names, card.type, item.story_name, suffix)
        profile = draft.appearances.get(item.story_id, {}).get(item.appearance_id, {})
        _describe(document, descriptions[key], card, title, profile.get('description', ''))
    index.objects = kept
    for source, target in redirects.items():
        previous = index.origins.pop(source)
        index.origins[target].sources.extend(previous.sources)
        index.origins[target].manual_scene_ids.extend(previous.manual_scene_ids)
        document.input_order.pop(source, None)
        document.display_titles.pop(f'card:{source}', None)
    document.cards = [card for card in document.cards if card.id not in redirects]
    document.edges = [edge for edge in document.edges if edge.target_card not in redirects]
    # 画布按编组成员顺序展开。只把同身份的描述卡移到第一张旁边，其他成员保持原序。
    neighbors = {key: keys if key == keys[0] else [] for keys in siblings.values() for key in keys}
    for group in document.groups:
        group.card_ids = [member for key in group.card_ids if key not in redirects for member in neighbors.get(key, [key])]
    _rebind(document, redirects, identities)
    for reference in references.values():
        reference.name = cards[reference.name_binding.card_id].name
