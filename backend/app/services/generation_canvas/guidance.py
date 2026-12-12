"""验收要求卡只发布关联身份，正文按条目显式引用。"""
from app.core.contracts.generation_canvas import CriterionReferencePayload, OutputIdentity
from app.schemas.generation_canvas import CanvasResolvedOutput, AcceptanceCriterionCard
from app.services.generation_canvas.errors import diagnostic


def publish_guidance(canvas_id, card):
    """关联不会生成文字或附带素材。"""
    if not card.criterion_id or not card.name.strip():
        return []
    return [CanvasResolvedOutput(
        source=OutputIdentity(canvas_id=canvas_id, card_id=card.id, port_id='criterion', position=0, object_id=card.criterion_id),
        modality='text', payload=CriterionReferencePayload(criterion_id=card.criterion_id, name=card.name.strip()))]


def validate_guidance_relations(document, previous):
    """验收身份稳定，名称唯一。"""
    identities, names = set(), set()
    for card in document.cards:
        if not isinstance(card, AcceptanceCriterionCard):
            continue
        old = next((row.get('criterion_id') for row in previous.get('cards', []) if row['id'] == card.id), None)
        if old and card.criterion_id != old:
            raise diagnostic('IMMUTABLE_CRITERION_IDENTITY', '已建立的验收要求身份不可修改', {'card_id': card.id, 'path': ['criterion_id']})
        if card.criterion_id:
            if card.criterion_id in identities:
                raise diagnostic('DUPLICATE_CRITERION_IDENTITY', '独立验收要求身份必须唯一', {'card_id': card.id, 'path': ['criterion_id']})
            identities.add(card.criterion_id)
        if card.name.strip():
            if card.name.strip() in names:
                raise diagnostic('DUPLICATE_CRITERION_NAME', '独立验收要求名称必须唯一', {'card_id': card.id, 'path': ['name']})
            names.add(card.name.strip())
