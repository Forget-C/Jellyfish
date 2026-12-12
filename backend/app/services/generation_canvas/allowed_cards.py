"""根据持久归属限制共同编辑器能力，目录、保存与运行共享同一规则。"""
from app.services.generation_canvas.errors import diagnostic

def validate_canvas_cards(canvas, document):
    """自由画布不得携带受限卡片或章节／场次来源；拒绝而不删改正文。"""
    if canvas.kind == 'free' and (document.fixed_source or document.storyboard or document.archived_sources):
        raise diagnostic('SCENE_SOURCE_NOT_ALLOWED', '自由画布不支持场次来源', {'canvas_id': canvas.id})
    for card in document.cards:
        if canvas.kind == 'free' and getattr(card, 'scene_object_source', None):
            raise diagnostic('SCENE_SOURCE_NOT_ALLOWED', '自由画布不支持场次对象来源', {'card_id': card.id})
