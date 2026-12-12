"""验收卡的要求独立于生成目标。"""


def applicable_requirements(document, target, stage):
    """验收卡只读取自身条目。旧生成卡入口继续读取直接关联的标准。"""
    linked = {edge.source_card for edge in document.edges if target.type != 'review.check' and edge.target_card == target.id
              and edge.source_port == 'criterion' and edge.target_port == 'acceptance_basis'}
    sources = [target, *(card for card in document.cards if card.id in linked and card.type == 'direction.criterion')]
    for source in sources:
        for item in source.acceptance_requirements:
            if item.enabled and item.stage in (stage, 'both') and item.content.strip():
                yield source, item
