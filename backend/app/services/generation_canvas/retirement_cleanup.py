"""停写升级时直接清理存储结构，避免用新版契约加载或重写原始正文。"""
from sqlalchemy import MetaData, Table, select

from app.services.generation_canvas.retirement_upgrade import RETIRED_TYPES, protect_retired_writes


def _filter(record, key, keep):
    if record.get(key):
        record[key] = [item for item in record[key] if keep(item)]


def _references(segment, removed, bindings):
    if segment.get('references'):
        _filter(segment, 'references', lambda ref: ref.get('binding_id') not in bindings)
        if not segment['references']:
            return False
    return (segment.get('binding_id') not in bindings and segment.get('card_id') not in removed
            and (segment.get('source') or {}).get('card_id') not in removed)


def _clean_card(card, removed, designs):
    bindings = set()
    for key in ('input_bindings', 'design_media_uses'):
        for item in card.get(key, []):
            if item['source']['card_id'] in removed:
                bindings.add(item['id'])
        _filter(card, key, lambda item: item['source']['card_id'] not in removed)
    if bindings and card.get('design_media_uses'):
        # 已采纳的镜头或验收标准仍可能引用同一素材。普通用途只按自己的绑定清理。
        carried = [source for item in card.get('input_bindings', [])
                   for source in designs.get(item['source']['card_id'], [])]
        _filter(card, 'design_media_uses', lambda use: use['source'] in carried)
    prompt = card.get('prompt') or {}
    expired = {item['id'] for item in prompt.get('segments', []) if not _references(item, removed, bindings)}
    _filter(prompt, 'segments', lambda item: item['id'] not in expired)
    _filter(card, 'prompt_basis', lambda record: record['card_id'] not in removed)
    for key in ('visible_result', 'narrative_role', 'sound', 'estimated_duration', 'standard'):
        field = card.get(key)
        if isinstance(field, dict):
            _filter(field.get('document') or {}, 'segments', lambda item: _references(item, removed, bindings))
    return bindings, expired


def _storyboard(board, removed, bindings):
    origins = board.get('origins', {})
    conditions = {(origins.pop(key).get('applicability') or {}).get('condition_id') for key in removed if key in origins}
    for origin in origins.values():
        _filter(origin, 'sources', lambda item: item.get('card_id') not in removed)
    for shot in board.get('shots', []):
        for segment in shot.get('segments', []):
            if segment['basis_card_id'] in removed:
                segment['basis_card_id'] = shot['card_id']
            _filter(segment, 'condition_ids', lambda key: key not in conditions)
    for card_id, link in board.get('visual_continuity', {}).items():
        saved = link.get('suspended')
        if not saved:
            continue
        removed_bindings, expired = bindings.get(card_id, (set(), set()))
        for key in ('input_bindings', 'design_media_uses'):
            for index, item in list(saved.get(key, {}).items()):
                if item['source']['card_id'] in removed:
                    removed_bindings.add(item['id'])
                    del saved[key][index]
        for index, item in list(saved.get('prompt_segments', {}).items()):
            if not _references(item, removed, removed_bindings):
                del saved['prompt_segments'][index]
                expired.add(item['id'])
        _filter(saved, 'prompt_order', lambda key: key not in expired)


def _clean_document(doc, removed):
    _filter(doc, 'cards', lambda card: card['id'] not in removed)
    for key in removed:
        doc.get('display_titles', {}).pop('card:' + key, None)
    for group in doc.get('groups', []):
        _filter(group, 'card_ids', lambda key: key not in removed)
    edges = {edge['id'] for edge in doc.get('edges', [])
             if edge['source_card'] in removed or edge['target_card'] in removed}
    _filter(doc, 'edges', lambda edge: edge['id'] not in edges)
    for edge in doc.get('edges', []):
        if (edge.get('order_anchor') or {}).get('edge_id') in edges:
            del edge['order_anchor']
    order = doc.get('input_order', {})
    for key, ports in list(order.items()):
        for port in list(ports):
            _filter(ports, port, lambda edge: edge not in edges)
            if not ports[port]:
                del ports[port]
        if not ports or key in removed:
            del order[key]
    designs = {card['id']: [item['source'] for field in card.values() if isinstance(field, dict)
                            for item in (field.get('document') or {}).get('segments', [])
                            if item.get('kind') == 'reference']
               for card in doc['cards'] if card['type'] in ('direction.shot', 'direction.criterion')}
    bindings = {card['id']: _clean_card(card, removed, designs) for card in doc['cards']}
    _storyboard(doc.get('storyboard') or {}, removed, bindings)
    return edges


def retire_designs(connection):
    """只递增受影响画布的修订号，旧版自动检查设置不迁移到生成卡。"""
    protect_retired_writes(connection)
    canvases = Table('generation_canvases', MetaData(), autoload_with=connection, resolve_fks=False)
    usages = Table('file_usages', MetaData(), autoload_with=connection, resolve_fks=False)
    for row in connection.execute(select(canvases).with_for_update()).mappings():
        doc = row['document']
        types = row['card_types'] or {}
        removed = {key for key, name in types.items() if name in RETIRED_TYPES}
        removed.update(card['id'] for card in doc['cards'] if card['type'] in RETIRED_TYPES)
        changed = False
        for card in doc['cards']:
            obsolete = {'review.check': 'auto_post_check', 'direction.shot': 'examples',
                        'direction.criterion': 'examples', 'model.image': 'frame_targets'}.get(card['type'])
            if obsolete in card:
                del card[obsolete]
                changed = True
            generated = card.get('generated_prompt') or {}
            if 'designs' in generated:
                del generated['designs']
                changed = True
        if not removed and not changed:
            continue
        updates = {}
        if removed:
            refs = [f"{row['id']}:{card['id']}:{example['id']}" for card in doc['cards']
                    if card['id'] in removed for example in card.get('examples', []) if example.get('file_id')]
            if refs:
                connection.execute(usages.delete().where(usages.c.usage_kind == 'canvas_content',
                                   usages.c.project_id == row['project_id'], usages.c.source_ref.in_(refs)))
            edges = _clean_document(doc, removed)
            for field, stale in [('card_types', removed), ('check_edge_revisions', edges),
                                 ('frame_selections', removed), ('detached_proofs', removed)]:
                if row[field]:
                    updates[field] = {key: item for key, item in row[field].items() if key not in stale}
            for proof in updates.get('detached_proofs', {}).values():
                _filter(proof, 'routes', lambda route: route[0] not in removed)
        connection.execute(canvases.update().where(canvases.c.id == row['id']).values(
            revision=row['revision'] + 1, document=doc, **updates))
