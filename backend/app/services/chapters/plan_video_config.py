"""交付的视频配置以服务器记录的卡号定位，按卡整体复核本次变化。"""
from fastapi import HTTPException

from app.schemas.generation_canvas import ShotDesignCard, VideoModelCard
from app.schemas.studio.shooting_plans import VideoConfigChange
from app.services.chapters.plan_video import check_video
from app.services.generation_canvas.model_options import get_video_planning_option

_OUTPUTS = ("seconds", "resolution", "ratio", "audio")


def record_cards(records, shot, videos):
    """只登记本轮实际创建的主片段卡，补交不能把既有尝试卡当成原卡。"""
    new = {card.id for card in videos}
    for link in shot.productions:
        if link.role == "segment" and link.model_card_id in new:
            records[link.model_card_id] = {"shot": shot.id, "position": link.position_id}


def _values(row):
    return {key: getattr(row, key) for key in ("model_id", *_OUTPUTS)}


def _display(values, keys):
    return {key: str(values[key]) if values[key] is not None else "默认" for key in keys}


def _reason(shot, card, original, proposal, current, previous, keys):
    if not isinstance(shot, ShotDesignCard) or not isinstance(card, VideoModelCard):
        return "缺少可靠的生成卡交付依据，请核对"
    if shot.shot_id != str(original.shot_id) or not any(
            link.role == "segment" and link.position_id == original.position.position_id and link.model_card_id == card.id
            for link in shot.productions):
        return "原生成卡的制作归属已变化，请核对"
    if original.mode != proposal.mode or original.image_inputs != proposal.image_inputs or original.references != proposal.references:
        return "模式或规划参考已变化，请核对整组配置"
    if any(current[key] != previous[key] for key in keys):
        return "画布相关配置已手动调整，请核对"
    if card.model_id != previous["model_id"] or card.video_intent != "generate":
        return "画布模型或用途已变化，请核对"
    return None


def changes(document, plan, records):
    """固定位置提供初值。最近自动应用只覆盖实际写入的参数，手动改动不推进依据。"""
    cards = {card.id: card for card in document.cards}
    targets = {(r.shot_id, r.position.position_id): r for r in plan.video_positions if r.approach_id == r.shot_id}
    owners = {(record["shot"], record["position"]): key for key, record in records.items()}
    for shot_id, basis in document.fixed_source.shot_basis.items():
        for original in basis.video_positions:
            position = original.position.position_id
            proposal = targets.get((original.shot_id, position))
            if not proposal or original.approach_id != original.shot_id:
                continue
            key = owners.get((shot_id, position))
            card = cards.get(key)
            previous = {**_values(original), **records.get(key, {}).get("applied", {})}
            proposed = _values(proposal)
            keys = [field for field, value in proposed.items() if value != previous[field]]
            sources_changed = (original.mode, original.references, original.image_inputs) != (
                proposal.mode, proposal.references, proposal.image_inputs)
            if not keys and not sources_changed:
                continue
            actual = {"model_id": card.model_id, **_values_config(card)} if isinstance(card, VideoModelCard) else {}
            if not sources_changed and actual and all(actual[field] == proposed[field] for field in keys):
                continue
            reason = _reason(cards.get(shot_id), card, original, proposal, actual, previous, keys)
            yield VideoConfigChange(
                shot_card_id=shot_id, position_id=position, card_id=key, reason=reason,
                previous=_display(previous, keys), actual=_display(actual, keys) if actual else {},
                proposed=_display(proposed, keys)), proposal, card


def _values_config(card):
    return {key: getattr(card.config, key) for key in _OUTPUTS}


async def apply_change(db, document, plan, records, card_id):
    """在已锁定的当前画布上重算整组变化，复验合并后实际输出能力。"""
    for change, proposal, card in changes(document, plan, records):
        if change.card_id != card_id:
            continue
        if change.reason:
            raise HTTPException(409, change.reason)
        patch = {key: getattr(proposal, key) for key in change.proposed}
        merged = proposal.model_copy(update={**_values_config(card), **patch})
        option = await get_video_planning_option(db, merged.model_id)
        if not option.capability:
            raise HTTPException(409, "视频模型不可用，请核对")
        check_video(option.capability, merged)
        card.model_id = merged.model_id
        card.config = card.config.model_copy(update={key: value for key, value in patch.items() if key in _OUTPUTS})
        old = records[card_id]
        records[card_id] = {**old, "applied": {**old.get("applied", {}), **patch}}
        return change
    raise HTTPException(409, "没有可更新的生成卡配置，请重新核对")
