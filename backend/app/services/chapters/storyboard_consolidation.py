"""跨场身份核对只读候选。只有首次交付才重建卡片和实际采用关系。"""
from typing import Literal
from uuid import uuid4

from fastapi import HTTPException

from app.core.contracts.directing.common import Contract
from app.schemas.generation_canvas import (
    CanvasDocument, CanvasStoryboardApplicability, CanvasStoryboardOrigin, TextContentCard,
)


class ObjectEvidence(Contract):
    """以候选描述卡作为决定的定位键，避免把同名角色视作同一人。"""

    card_id: str
    scene_id: str
    name: str
    description: str
    excerpt: str
    shot_numbers: list[int]
    file_id: str | None


class ObjectConflict(Contract):
    current: ObjectEvidence
    previous: list[ObjectEvidence]


class ObjectChoice(Contract):
    action: Literal['merge', 'separate', 'local']
    target: str | None = None


def conflicts(tasks) -> list[ObjectConflict]:
    """展示需要创作者决定的对象。"""
    return _match_objects(tasks)[0]


def _match_objects(tasks):
    """名称与素材只是提示。已确认的相同故事身份不因描述或参考不同而再次核对。"""
    previous = []
    automatic = {}
    result = []
    for task in tasks:
        document = task.result['document']
        cards = {card['id']: card for card in document['cards']}
        index = document['storyboard']
        snapshot = task.input_snapshot
        confirmed = {obj['id']: obj for obj in (snapshot.get('scene_context') or {}).get('objects', [])}
        assets = {item['id']: item.get('asset_id') for item in snapshot['run_args']['objects']}
        for item in index['objects']:
            identity = item['object_id']
            description = cards[item['description_card_id']]
            reference = cards[item['reference_card_id']]
            evidence = ObjectEvidence(card_id=description['id'], scene_id=snapshot['scene_id'],
                name=description['name'], excerpt=description['text'],
                description=confirmed.get(identity, {}).get('description', ''),
                file_id=(reference.get('image_binding') or {}).get('file_id'),
                shot_numbers=[i for i, shot in enumerate(index['shots'], 1) if identity in shot['object_ids']])
            asset = assets.get(identity)
            story = confirmed.get(identity, {}).get('story_id') or identity
            related = [(key, other) for category, key, resource, other in previous
                       if category == description['type'] and other.scene_id != evidence.scene_id
                       and (key == story or other.name == evidence.name or (asset and asset == resource)
                           or (evidence.file_id and evidence.file_id == other.file_id))]
            same = [other for key, other in related if key == story]
            matches = same or [other for _, other in related]
            if same and identity in confirmed:
                automatic[evidence.card_id] = ObjectChoice(action='merge', target=same[0].card_id)
            elif matches:
                result.append(ObjectConflict(current=evidence, previous=matches))
            previous.append((description['type'], story, asset, evidence))
    return result, automatic


def resolve_objects(tasks, choices: dict[str, ObjectChoice]):
    """只接受当前场次任务中实际展示的来源与去向。"""
    pending, automatic = _match_objects(tasks)
    if set(choices) != {item.current.card_id for item in pending}:
        raise HTTPException(409, '请核对待整合对象')
    for item in pending:
        choice = choices[item.current.card_id]
        if choice.action != 'separate' and choice.target not in {other.card_id for other in item.previous}:
            raise HTTPException(409, '请核对合并对象的来源')
    return {**automatic, **choices}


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
        applicability=CanvasStoryboardApplicability(fields=['text'], shot_ids=shots, phase='all', occurrence_ids=[]))


def consolidate(document: CanvasDocument, choices: dict[str, ObjectChoice]):
    """先确定共享描述，按场次保留不同参考，再一起改写边与引用。"""
    index = document.storyboard
    cards = {card.id: card for card in document.cards}
    canonical, identities, redirects, by_id = {}, {}, {}, {}
    references, descriptions = {}, {}
    kept = []
    names = set()
    for item in index.objects:
        key = item.description_card_id
        choice = choices.get(key)
        root = canonical.get(choice.target) if choice and choice.action != 'separate' else by_id.get(item.object_id)
        canonical[key] = root or item
        description = cards[key]
        reference = cards[item.reference_card_id]
        file = reference.image_binding
        shared = canonical[key]
        scene = next(scene for scene in index.scenes
                     if scene.start <= index.origins[key].sources[0].start < scene.end)
        descriptions.setdefault(shared.description_card_id, []).append((scene, description))
        purpose = (shared.object_id, reference.type, reference.angle, file.file_id if file else None)
        target = references.setdefault(purpose, reference)
        if not root:
            name, count = description.name, 1
            while (description.type, description.name) in names:
                count += 1
                description.name = f'{name[:244]}（{count}）'
            names.add((description.type, description.name))
            by_id[item.object_id] = item
            kept.append(item)
            continue
        identities[item.object_id] = root.object_id
        redirects[key] = root.description_card_id
        if reference is not target:
            redirects[reference.id] = target.id
            if file:
                redirects[file.source.card_id] = target.image_binding.source.card_id
        elif reference.id != root.reference_card_id:
            reference.angle = f'第{index.scenes.index(scene) + 1}场 · {reference.angle}'
        if target.id != root.reference_card_id:
            for shot in index.shots:
                if shot.shot_id in scene.shot_ids and item.object_id in shot.object_ids:
                    shot.reference_overrides[root.object_id] = target.id
    # 仅将一致的正文作为共享描述。不同的状态（包括首场）按原文和镜头范围保留。
    for key, entries in descriptions.items():
        shared = cards[key]
        if len({(card.name, card.text) for _, card in entries}) > 1:
            for scene, description in entries:
                _local_description(document, scene, description, shared.object_id)
            shared.text = shared.name
    index.objects = kept
    for source, target in redirects.items():
        index.origins[target].sources.extend(index.origins.pop(source).sources)
        document.input_order.pop(source, None)
        document.display_titles.pop(f'card:{source}', None)
    document.cards = [card for card in document.cards if card.id not in redirects]
    document.edges = [edge for edge in document.edges if edge.target_card not in redirects]
    for group in document.groups:
        group.card_ids = [key for key in group.card_ids if key not in redirects]
    _rebind(document, redirects, identities)
