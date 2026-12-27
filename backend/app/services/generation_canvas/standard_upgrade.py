"""在停写升级中一次性转换整卡标准，保留逐条要求和实际输入。"""
from uuid import uuid4

from sqlalchemy import MetaData, Table, select

from app.services.generation_canvas.retirement_upgrade import protect_retired_writes


def _convert(card):
    standard = card.pop('standard', None) or {}
    if standard.get('state') == 'not_applicable':
        return None
    segments = (standard.get('document') or {}).get('segments', [])
    if any(part['kind'] != 'text' for part in segments):
        return None
    text = ''.join(part.get('text', '') for part in segments) if segments else standard.get('text', '')
    if not text.strip() or len(text) > 16000:
        return None
    items = card.setdefault('acceptance_requirements', [])
    for item in items:
        if item['content'].strip() == text.strip():
            return item['id']
    identity = uuid4().hex
    items.append({'id': identity, 'content': text, 'enabled': False, 'stage': 'both'})
    return identity


def _rewrite(card, requirements):
    bindings = {item['id']: item['source']['card_id'] for item in card.get('input_bindings', [])
                if item['source']['card_id'] in requirements}
    if not bindings:
        return
    card['input_bindings'] = [item for item in card['input_bindings'] if item['id'] not in bindings]
    prompt = card.get('prompt') or {}
    result = []
    for part in prompt.get('segments', []):
        source = bindings.get(part.get('binding_id'))
        if source is not None:
            if requirements[source]:
                result.append({'kind': 'requirement', 'id': part['id'], 'card_id': source,
                               'requirement_id': requirements[source]})
            continue
        if part.get('references'):
            part['references'] = [ref for ref in part['references'] if ref['binding_id'] not in bindings]
            if not part['references']:
                continue
        result.append(part)
    if prompt:
        prompt['segments'] = result


def _media(card):
    return [part['source'] for field in ('standard', 'visible_result', 'narrative_role', 'sound', 'estimated_duration')
            for part in ((card.get(field) or {}).get('document') or {}).get('segments', [])
            if part.get('kind') == 'reference']


def _convert_document(doc, affected):
    cards = {card['id']: card for card in doc['cards']}
    criteria = {key: card for key, card in cards.items() if card['type'] == 'direction.criterion'}
    expired = [source for card in criteria.values() for source in _media(card)]
    requirements = dict.fromkeys(affected)
    requirements.update({key: _convert(card) for key, card in criteria.items()})
    for card in criteria.values():
        card.pop('input_bindings', None)
    for card in cards.values():
        _rewrite(card, requirements)
        if expired and card.get('design_media_uses'):
            # 同一素材仍可经镜头采用；直接采用的用途由独立绑定维护。
            retained = [source for binding in card.get('input_bindings', [])
                        for source in _media(cards.get(binding['source']['card_id'], {}))]
            card['design_media_uses'] = [use for use in card['design_media_uses']
                                         if use['source'] not in expired or use['source'] in retained]
    # 生成卡上的直接验收关联不属于正文采用，仍按原目标保存。
    stale = {edge['id'] for edge in doc.get('edges', [])
             if edge['target_card'] in requirements or edge['source_card'] in requirements and not (
                 edge['source_card'] in criteria and
                 edge['source_port'] == 'criterion' and edge['target_port'] == 'acceptance_basis'
                 and cards.get(edge['target_card'], {}).get('type', '').startswith('model.'))}
    if stale:
        doc['edges'] = [edge for edge in doc['edges'] if edge['id'] not in stale]
        for edge in doc['edges']:
            if (edge.get('order_anchor') or {}).get('edge_id') in stale:
                del edge['order_anchor']
        for target, ports in list(doc.get('input_order', {}).items()):
            for port in list(ports):
                ports[port] = [key for key in ports[port] if key not in stale]
                if not ports[port]:
                    del ports[port]
            if not ports:
                del doc['input_order'][target]
    return stale


def convert_standards(connection):
    """只处理仍有旧标准的文档，升级不会重写已受理的执行与报告。"""
    canvases = Table('generation_canvases', MetaData(), autoload_with=connection, resolve_fks=False)
    affected = {}
    for key, doc, types in connection.execute(select(canvases.c.id, canvases.c.document, canvases.c.card_types).with_for_update()):
        # 累积身份能识别已删除的旧标准，不能把所有失效素材引用一并移除。
        known = {key for key, kind in (types or {}).items() if kind == 'direction.criterion'}
        ids = {card['id'] for card in doc['cards'] if card['type'] == 'direction.criterion' and 'standard' in card}
        ids.update(item['source']['card_id'] for card in doc['cards'] for item in card.get('input_bindings', [])
                   if item['source']['card_id'] in known)
        ids.update(edge['source_card'] for edge in doc.get('edges', []) if edge['source_card'] in known
                   and (edge['source_port'] != 'criterion' or edge['target_port'] != 'acceptance_basis'))
        if ids:
            affected[key] = ids
    protect_retired_writes(connection, affected=affected)
    for row in connection.execute(select(canvases).where(canvases.c.id.in_(affected))).mappings():
        doc = row['document']
        stale = _convert_document(doc, affected[row['id']])
        updates = {}
        if row['check_edge_revisions']:
            updates['check_edge_revisions'] = {k: v for k, v in row['check_edge_revisions'].items() if k not in stale}
        connection.execute(canvases.update().where(canvases.c.id == row['id']).values(
            document=doc, revision=row['revision'] + 1, **updates))
