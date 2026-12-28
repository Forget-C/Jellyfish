"""按受理位置核实选片，不要求来源卡仍在当前画布。"""
from sqlalchemy import select
from app.models.generation_canvas import CanvasRunNode
from app.services.generation_canvas.errors import diagnostic


def production_positions(document):
    """位置顺序仅用于展示，主拍法与备选分别记录。"""
    for shot in document.cards:
        if shot.type == 'direction.shot':
            for plan in [shot, *shot.alternatives]:
                for item in plan.production_positions:
                    yield (shot.id, shot.shot_id, getattr(plan, 'alternative_id', None),
                           item.position_id, item.purpose), item


def selected_positions(document):
    return ((key, item) for key, item in production_positions(document) if item.selection)


def _matches(node, key, pick):
    from app.services.generation_canvas.runtime import accepted_production
    if not node or node.card_id != pick.card_id:
        return False
    # 失败或取消时仅已完成登记的图片可独立选用。文件权限由保存流程另行核实。
    partial = node.status in ('failed', 'cancelled') and pick.modality == 'image'
    if not partial and (node.status != 'succeeded' or not node.result_set_id):
        return False
    place = accepted_production(node)
    if not place or (place.shot_card_id, place.shot_id or place.shot_card_id, place.alternative_id,
                     place.position_id, place.purpose) != key:
        return False
    return any(output.get('file_id') == pick.file_id and output.get('modality') == pick.modality
               and output['source']['position'] == pick.position for output in node.outputs)


def _archived_position(document, previous, key, item):
    """仅服务端固定依据同步改为备选、原位置含选片完全未改时保留原受理记录。"""
    card, shot, alternative, position, purpose = key
    if not alternative or not document.fixed_source or not previous.fixed_source:
        return False
    before = previous.fixed_source.shot_basis.get(card)
    after = document.fixed_source.shot_basis.get(card)
    if not before or not after:
        return False
    original = next((r for r in before.video_positions if r.position.position_id == position and str(r.approach_id) == shot), None)
    if not original or dict(production_positions(previous)).get((card, shot, None, position, purpose)) != item:
        return False
    return any(str(r.approach_id) == alternative and r.model_copy(update={"approach_id": original.approach_id}) == original
               for r in after.video_positions)


async def validate_selections(db, document, previous):
    """保留原位置已固定的文件。新增、替换必须匹配该位置的外部来源或原运行结果。"""
    prior = {key: item.selection for key, item in selected_positions(previous)}
    changes = [(key, item) for key, item in selected_positions(document) if item.selection != prior.get(key)
               and not _archived_position(document, previous, key, item)]
    run_ids = {item.selection.run_id for _, item in changes if item.selection.run_id}
    nodes = {}
    if run_ids:
        nodes = {node.run_id: node for node in await db.scalars(select(CanvasRunNode).where(
            CanvasRunNode.canvas_id == document.id, CanvasRunNode.run_id.in_(run_ids)))}
    for key, item in changes:
        pick = item.selection
        if pick.run_id:
            valid = _matches(nodes.get(pick.run_id), key, pick)
        else:
            valid = any(source.card_id == pick.card_id and source.file_id == pick.file_id
                        for source in item.external_sources)
        if not valid:
            raise diagnostic('INVALID_SHOT_SELECTION', '选片与原制作位置或成果不符，请重新选择',
                             {'card_id': key[0], 'path': ['production_positions', item.position_id, 'selection']})
