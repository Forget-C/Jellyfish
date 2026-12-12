"""根据持久归属限制共同编辑器能力，目录、保存与运行共享同一规则。"""
from app.services.generation_canvas.errors import diagnostic

ALLOWED_CARD_TYPES = frozenset({
    'direction.criterion',
    'direction.shot',
    'review.check',
    'content.text', 'content.basis', 'content.image', 'content.video', 'content.audio',
    'content.character', 'content.place', 'content.prop', 'content.costume',
    'reference.character', 'reference.place', 'reference.prop', 'reference.costume',
    'processor.pick_frame', 'processor.audio_track', 'processor.first_frame', 'processor.last_frame', 'model.text', 'model.image', 'model.video',
})


def validate_canvas_cards(canvas, document):
    """自由画布不得携带受限卡片或章节／场次来源；拒绝而不删改正文。"""
    if canvas.kind == 'free' and (document.fixed_source or document.storyboard or document.archived_sources):
        raise diagnostic('SCENE_SOURCE_NOT_ALLOWED', '自由画布不支持场次来源', {'canvas_id': canvas.id})
    for card in document.cards:
        if card.type not in ALLOWED_CARD_TYPES:
            raise diagnostic('CARD_TYPE_NOT_ALLOWED', '设计卡已退役，请使用文本、镜头或验收要求卡', {'card_id': card.id})
        if canvas.kind == 'free' and getattr(card, 'scene_object_source', None):
            raise diagnostic('SCENE_SOURCE_NOT_ALLOWED', '自由画布不支持场次对象来源', {'card_id': card.id})
