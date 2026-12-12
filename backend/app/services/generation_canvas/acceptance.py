"""验收卡的要求独立于生成目标。"""


def _covers(document, item, target_id, position):
    """生成前按卡匹配。单份产物只匹配全部引用都指向该份的要求。"""
    if not item.document:
        return True
    sources = [part.source for part in item.document.segments if part.kind == 'reference']
    if not sources:
        return True
    target = next((card for card in document.cards if card.id == target_id), None)
    return bool(target and target.output_ports) and all(
        source.canvas_id == document.id and source.card_id == target_id
        and source.port_id == target.output_ports[0] and not source.object_id
        and (position is None or source.position == position) for source in sources)


def applicable_requirements(document, target, stage, *, target_id=None, position=0):
    """验收卡只读取自身条目。旧生成卡入口继续读取直接关联的标准。"""
    linked = {edge.source_card for edge in document.edges if target.type != 'review.check' and edge.target_card == target.id
              and edge.source_port == 'criterion' and edge.target_port == 'acceptance_basis'}
    sources = [target, *(card for card in document.cards if card.id in linked and card.type == 'direction.criterion')]
    for source in sources:
        for item in source.acceptance_requirements:
            if (item.enabled and item.stage in (stage, 'both') and item.content.strip()
                    and _covers(document, item, target_id, None if stage == 'pre' else position)):
                yield source, item
