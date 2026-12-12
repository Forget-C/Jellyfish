"""独立设计输入随连线生效；正文显式引用仍由接收端持有并保护。"""


def expand_source_connections(document, previous):
    """一对来源与接收卡保留全部兼容用途候选；旧边身份和各用途顺序不变。"""
    from uuid import uuid4
    from app.schemas.generation_canvas import GenerationCanvasEdge
    from app.services.generation_canvas.connection_policy import source_connection_policies
    cards = {card.id: card for card in document.cards}
    endpoints = {(edge.source_card, edge.source_port, edge.target_card, edge.target_port) for edge in document.edges}
    scopes = {(edge.source_card, edge.source_port, edge.target_card): edge.result_scope for edge in document.edges}
    old = {(edge.source_card, edge.source_port, edge.target_card, edge.target_port): edge for edge in previous.edges}
    pairs = list(dict.fromkeys((edge.source_card, edge.target_card) for edge in document.edges))
    for source_id, target_id in pairs:
        source, target = cards.get(source_id), cards.get(target_id)
        if not source or not target:
            continue
        for rule in source_connection_policies(source.type, target.type):
            output, input_port = rule.source_port, rule.target_port
            endpoint = (source_id, output, target_id, input_port)
            if endpoint in endpoints:
                continue
            edge = old.get(endpoint) or GenerationCanvasEdge(id=uuid4().hex, source_card=source_id,
                source_port=output, target_card=target_id, target_port=input_port)
            document.edges.append(edge.model_copy(update={'result_scope': scopes.get((source_id, output, target_id))}))
            document.input_order.setdefault(target_id, {}).setdefault(input_port, []).append(edge.id)
            endpoints.add(endpoint)
    return document
