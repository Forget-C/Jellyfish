"""验收要求只按生成卡直接关联读取。"""


def applicable_requirements(document, target, stage):
    """仅按目标自己的要求和直接关联的共享卡取标准，保留各自条目身份。"""
    linked = {edge.source_card for edge in document.edges if edge.target_card == target.id
              and edge.source_port == 'criterion' and edge.target_port == 'acceptance_basis'}
    sources = [target, *(card for card in document.cards if card.id in linked and card.type == 'direction.criterion')]
    for source in sources:
        for item in source.acceptance_requirements:
            if item.enabled and item.stage in (stage, 'both') and item.content.strip():
                yield source, item
