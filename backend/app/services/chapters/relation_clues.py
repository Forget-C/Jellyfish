"""从本章问题已命中的候选查询项目设定，不推断新的边。"""
from app.schemas.studio.common_neighbors import NeighborQuery, NeighborSide
from app.schemas.studio.relation_paths import PathQuery
from app.schemas.studio.story_relations import DirectQuery


async def relation_clues(graph, query):
    """沿用项目图谱的有效性、方向及扫描边界，只投影命中的关系。"""
    start, peer = query.candidate_id, query.peer_id
    if not start or query.source_id or query.keyword or (not peer and query.relation != 'direct'):
        return dict(status='查询失败')
    period = dict(simultaneous=query.simultaneous, year_from=query.year_from, year_to=query.year_to)
    if query.relation == 'direct':
        result = await graph.query_relations(DirectQuery(identity=start, peer=peer, limit=5, cursor=query.cursor))
    elif query.relation == 'common':
        result = await graph.common_neighbors(NeighborQuery(
            left=NeighborSide(identity=start), right=NeighborSide(identity=peer), cursor=query.cursor, **period))
    elif query.cursor:
        return dict(status='查询失败')
    else:
        result = await graph.paths(PathQuery(identity=start, peer=peer, **period))
    data = result.model_dump(mode='json', exclude_none=True, exclude={'basis', 'roles'})
    if query.relation == 'direct':
        data['roles'] = {item.semantic: result.roles[item.semantic] for item in result.items}
    data['status'] = {'complete': '完整', 'no_match': '范围内无匹配',
                      'limited': '仍有剩余', 'more': '仍有剩余'}[result.status]
    if query.relation == 'common' and query.simultaneous:
        data['items'] = [item for item in data['items'] if item['time_status'] != 'disjoint']
        keys = {start, peer, *(item['neighbor'] for item in data['items'])}
        data['names'] = {key: value for key, value in data['names'].items() if key in keys}
        if not data['items'] and result.status == 'complete':
            data['status'] = '范围内无匹配'
    return dict(relation=query.relation, clue_only=query.relation != 'direct', **data)
