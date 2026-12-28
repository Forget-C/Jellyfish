"""交付的视频配置以服务器记录的卡号定位，按卡整体复核本次变化。"""
from fastapi import HTTPException

from app.core.integrations.video_capabilities import video_reference_mode
from app.schemas.generation_canvas import ImageContentCard, ShotDesignCard, VideoModelCard
from app.schemas.studio.shooting_plans import VideoConfigChange
from app.services.chapters.plan_video import check_video, same_segment
from app.services.generation_canvas.model_options import get_video_planning_option

_OUTPUTS = ("seconds", "resolution", "ratio", "audio")


def record_cards(records, shot, videos):
    """只登记本轮实际创建的片段卡，补交不能把既有尝试卡当成原卡。"""
    new = {card.id for card in videos}
    for link in shot.productions:
        if link.role == "segment" and link.model_card_id in new:
            records[link.model_card_id] = {"shot": shot.id, "position": link.position_id}


_PORTS = {"reference": "reference_image", "subject": "subject_image", "start_frame": "first_frame",
          "end_frame": "last_frame", "key_frame": "key_frame"}


def image_port(image):
    subject = "、".join(sorted({source.participant_id for source in image.sources})) if image.role == "subject" else None
    return _PORTS[image.role], subject


def _values(row):
    refs = [(image_port(image), image.file_id) for image in row.image_inputs]
    return {**{key: getattr(row, key) for key in ("model_id", *_OUTPUTS)}, "mode": row.mode,
            "references": _references(refs) if refs else "、".join(row.references)}


def _references(refs):
    return "\n".join(" · ".join(filter(None, (port, subject, file))) for (port, subject), file in refs)


def _actual(card, cards):
    refs = [((b.input_port, b.subject_name), getattr(cards.get(b.source.card_id), "file_id", None) or b.source.card_id)
            for b in card.input_bindings if b.input_port != "text"]
    ports = {port for (port, _), _ in refs}
    mode = video_reference_mode(first="first_frame" in ports, last="last_frame" in ports,
                                keys="key_frame" in ports, subjects=bool(ports & {"subject_image", "subject_video"}))
    if "base_video" in ports:
        mode = "edit_video"
    elif "reference_video" in ports:
        mode = "reference_videos"
    elif "reference_image" in ports:
        mode = "reference_images"
    return {"model_id": card.model_id, **_values_config(card), "mode": mode, "references": _references(refs)}


def _display(values, keys):
    return {key: str(values[key]) if values[key] is not None else "默认" for key in keys}


def _candidates(shot, original, key, cards):
    if not isinstance(shot, ShotDesignCard) or not isinstance(cards.get(key), VideoModelCard):
        return [], "缺少可靠的生成卡交付依据，请核对"
    candidates = [link.model_card_id for link in shot.productions if link.role == "segment"
                  and link.position_id == original.position.position_id and isinstance(cards.get(link.model_card_id), VideoModelCard)]
    if shot.shot_id != str(original.shot_id) or key not in candidates or not owns_position(shot, original):
        return [], "原生成卡的制作归属已变化，请核对"
    return candidates, None


def _image_swap(original, proposal, record, card, cards):
    """同一批参与位置仅换原件时，未变位置保留画布选图，预览与写入共用决定。"""
    previous = record.get("image_inputs")
    if previous is None:
        if record.get("applied", {}).get("references", _values(original)["references"]) != _values(original)["references"]:
            return None
        previous = [image.model_dump(mode="json") for image in original.image_inputs]
    inputs = [binding for binding in card.input_bindings if binding.input_port != "text"]
    if not inputs or not len(inputs) == len(previous) == len(proposal.image_inputs):
        return None
    retained = set()
    refs = []
    for i, (old, image, binding) in enumerate(zip(previous, proposal.image_inputs, inputs)):
        port = image_port(image)
        if (port != (binding.input_port, binding.subject_name)
                or {**old, "file_id": image.file_id} != image.model_dump(mode="json")):
            return None
        file_id = image.file_id
        if old["file_id"] == file_id:
            source = cards.get(binding.source.card_id)
            if not isinstance(source, ImageContentCard) or not source.file_id or source.uploading:
                return None
            retained.add(i)
            file_id = source.file_id
        refs.append((port, file_id))
    return _references(refs), retained


def video_positions(plan):
    """只读取正式的主拍法和备选，保留各自稳定拍法号。"""
    return [*plan.video_positions, *(row for alt in plan.alternatives for row in alt.positions)]


def owns_position(owner, row):
    """画布转移了拍法的制作位置不能继续接受旧拍法的更新。"""
    positions = owner.production_positions if row.approach_id == row.shot_id else next(
        (a.production_positions for a in owner.alternatives if a.alternative_id == str(row.approach_id)), [])
    return any(p.position_id == row.position.position_id and p.purpose == row.position.purpose for p in positions)


def changes(document, plan, records):
    """按位置列出仍有制作归属的目标。未自动配置过的试验卡只能显式整组采用。"""
    cards = {card.id: card for card in document.cards}
    targets = {(r.shot_id, r.approach_id, r.position.position_id): r for r in video_positions(plan)}
    owners = {(record["shot"], record["position"]): key for key, record in records.items()}
    for shot_id, basis in document.fixed_source.shot_basis.items():
        for original in basis.video_positions:
            position = original.position.position_id
            proposal = targets.get((original.shot_id, original.approach_id, position))
            if not proposal or not same_segment(original, proposal):
                continue
            key = owners.get((shot_id, position))
            record = records.get(key, {})
            previous = {**_values(original), **record.get("applied", {})}
            proposed = _values(proposal)
            undone = record.get("undone", ())
            keys = [field for field, value in proposed.items() if value != previous[field] or field in undone]
            if not keys:
                continue
            candidates, blocked = _candidates(cards.get(shot_id), original, key, cards)
            reviews = []
            for target in candidates or [key]:
                card = cards.get(target)
                actual = _actual(card, cards) if isinstance(card, VideoModelCard) else {}
                full = target != key or "references" in undone or any(proposed[k] != previous[k] or actual.get(k) != previous[k]
                                            for k in ("model_id", "mode", "references"))
                swap = (_image_swap(original, proposal, record, card, cards)
                        if target == key and not blocked and not undone and keys == ["references"]
                        and actual["model_id"] == proposal.model_id and actual["mode"] == proposal.mode else None)
                effective = {**proposed, "references": swap[0]} if swap else proposed
                fields = list(proposed) if full and not swap else keys
                if len(candidates) == 1 and all(actual[k] == effective[k] for k in fields):
                    continue
                manual = any(actual.get(k) != previous[k] for k in fields)
                reason = "画布相关配置已手动调整，请核对" if manual else "模型、模式或规划参考已变化，请核对整组配置" if full else None
                prior = previous if target == key else record.get("prior_cards", {}).get(target)
                change = VideoConfigChange(
                    shot_card_id=shot_id, position_id=position, card_id=target,
                    reason=blocked or reason,
                    selectable=not blocked and (bool(reason) or len(candidates) > 1),
                    decision_revision=record.get("decision_revision", 0),
                    previous=_display(prior, fields) if prior else {k: "未自动应用" for k in fields},
                    actual=_display(actual, fields) if actual else {}, proposed=_display(effective, fields))
                change.kept = change.selectable and record.get("kept") == change.model_dump(exclude={"kept", "decision_revision"})
                reviews.append((change, proposal, card, swap[1] if swap else set()))
            yield from reviews


def _values_config(card):
    return {key: getattr(card.config, key) for key in _OUTPUTS}


async def apply_change(db, document, plan, records, body):
    """在已锁定的当前画布上重算整组变化，复验合并后实际输出能力。"""
    for change, proposal, card, retained in changes(document, plan, records):
        if change.card_id != body.card_id:
            continue
        allowed = {"keep", "adopt"} if change.selectable else {"update"} if not change.reason else set()
        if body.decision_revision != change.decision_revision or body.action not in allowed:
            raise HTTPException(409, change.reason or "取舍已变化，请重新核对")
        owner = next(key for key, value in records.items()
                     if value["shot"] == change.shot_card_id and value["position"] == change.position_id)
        old = records[owner]
        if body.action == "keep":
            records[owner] = {**old, "kept": change.model_dump(exclude={"kept", "decision_revision"}),
                              "decision_revision": change.decision_revision + 1}
            change.kept = True
            return change, proposal, retained
        change.kept = False
        patch = {key: value for key, value in _values(proposal).items() if key in change.proposed}
        merged = proposal.model_copy(update={**_values_config(card), **{k: v for k, v in patch.items() if k in _OUTPUTS}})
        option = await get_video_planning_option(db, merged.model_id)
        if not option.capability:
            raise HTTPException(409, "视频模型不可用，请核对")
        check_video(option.capability, merged)
        card.model_id = merged.model_id
        card.config = card.config.model_copy(update={key: value for key, value in patch.items() if key in _OUTPUTS})
        prior = dict(old.get("prior_cards", {}))
        if owner != card.id:
            basis = document.fixed_source.shot_basis[change.shot_card_id]
            original = next(row for row in basis.video_positions if row.position.position_id == change.position_id)
            prior[owner] = {**_values(original), **old.get("applied", {})}
            prior.pop(card.id, None)
        records.pop(owner)
        records[card.id] = {"shot": old["shot"], "position": old["position"], "prior_cards": prior,
                            "applied": {**old.get("applied", {}), **patch}}
        if "references" in patch:
            records[card.id]["image_inputs"] = [image.model_dump(mode="json") for image in proposal.image_inputs]
        elif "image_inputs" in old:
            records[card.id]["image_inputs"] = old["image_inputs"]
        return change, proposal, retained
    raise HTTPException(409, "没有可更新的生成卡配置，请重新核对")
