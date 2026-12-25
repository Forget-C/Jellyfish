"""把已确认章内关系投到项目规范方向。只给出可核对的设定，不从事件推断关系。"""
from uuid import UUID, uuid5

from fastapi import HTTPException
from pydantic import ValidationError

from app.core.story_relations import relations
from app.schemas.studio.story_relations import DirectQuery, RelationWrite, StoryRelation
from app.services.studio.story_identities import ProjectStoryGraph


def _conditions(row):
    """保留时间原词与叙事限制，只有明确的日期才能参与按年查询。"""
    period = row.get('period') or {}
    fields = dict(row.get('qualifiers') or {})
    notes = [fields.pop('condition', ''), fields.pop('note', ''), row.get('restriction')]
    if period:
        label = {'started': '开始', 'continued': '持续', 'changed': '改变', 'observed': '见于'}
        notes.append(label[period['change']] + '：' + period['when'])
        if period.get('until'):
            notes.append('截至：' + period['until'])
        if row.get('on_date'):
            fields['start_year'] = row['on_date'][:4]
        if row.get('until_date'):
            fields['end_year'] = row['until_date'][:4]
    if condition := ' · '.join(filter(None, notes)):
        fields['condition'] = condition
    fields.pop('evidence', None)
    return dict(scope=row['scope'], **fields)


def setting(row, linked):
    """缺少任一端、类型不符或章内暂态均不形成可提交项。"""
    left, right = linked.get(row['source']), linked.get(row['target'])
    definition = relations().get(row['code'])
    if not left or not right or left.id == right.id or not definition or definition.chapter_only:
        return None
    if (row.get('needs_review') or row.get('pending_review') or row.get('basis', 'story') != 'story'
            or (row.get('period') or {}).get('change') in ('denied', 'ended')):
        return None
    if (left.attributes.get('kind') not in definition.sources
            or right.attributes.get('kind') not in definition.targets):
        return None
    first, second = definition.normalize(left.id, right.id)
    return dict(source_id=first, target_id=second, semantic=row['code'], **_conditions(row))


async def compare(graph, row, linked):
    """核对同一对端点和具体关系，不用名称、项目身份的排列或阅读方向做键。"""
    values = setting(row, linked)
    if not values:
        return None
    first, second = values.pop('source_id'), values.pop('target_id')
    semantic = values.pop('semantic')
    names = {person.id: person.attributes['display_name'] for person in linked.values()}
    value = ' · '.join([names[first], row['forward'], names[second]])
    query = DirectQuery(identity=first, peer=second, semantic=semantic)
    while True:
        page = await graph.query_relations(query)
        same = [edge for edge in page.items if str(edge.source_id) == first
                and str(edge.target_id) == second and _matches(edge, values)]
        if same or page.status == 'limited' or not page.next_cursor:
            break
        query = query.model_copy(update={'cursor': page.next_cursor})
    if not same and page.status == 'limited':
        return None
    edge = same[0] if len(same) == 1 and same[0].confirmed_setting else None
    return dict(field='relation', relation_id=str(edge.id) if edge else '',
                relation_decision=str(edge.request_id) if edge else '',
                owner=row['source'], target=first, peer_id=second, semantic=semantic,
                name=names[first] + ' · ' + names[second], value=value, conditions=values,
                start=row['start'], excerpt=row['excerpt'], before=[value] if same else [],
                support=[edge.evidence for edge in same], kind='追加出处' if edge else '一致' if same else '新增',
                reason='已有同范围关系' if same else '本章两端已关联，需确认是否长期或跨章适用',
                impact='保留原关系' if same else '只新增该范围内的一条关系，保留其他联系')


def _matches(edge, values):
    fields = ('scope', 'start_year', 'end_year', 'condition', 'term', 'kinship_type', 'position',
              'share', 'name', 'source_role', 'target_role', 'role')
    return all((str(v) if (v := getattr(edge, key)) is not None else None) == values.get(key) for key in fields)


def matches_decision(row, receipt):
    """同一句可同时记载在任和完整任期，分别跟踪原决定中的限定。"""
    if row['code'] != receipt['semantic'] or (row.get('period') or {}).get('change') in ('denied', 'ended'):
        return False
    return _matches(StoryRelation.model_validate(receipt), _conditions(row))


async def adopt(db, item, source, *, existing=None):
    """依据只存章史位置，项目读者不能借关系描述绕过章源权限。"""
    if item.field != 'relation' or item.kind != ('追加出处' if existing else '新增'):
        raise HTTPException(409, '请核对可独立采用的关系')
    fields = dict(item.conditions)
    for key in ('start_year', 'end_year'):
        if key in fields:
            fields[key] = int(fields[key])
    try:
        change = RelationWrite(source_id=item.target, target_id=item.peer_id, semantic=item.semantic,
                               expected_revision=0, request_id=source.request_id, confirmed_setting=True,
                               reusable=existing.reusable if existing else True, evidence='已核对正式章节关系', **fields)
    except ValidationError as exc:
        raise HTTPException(422, '请核对关系限定与适用范围') from exc
    edge = await ProjectStoryGraph(db, item.project_id).save_relation(change)
    if existing:
        if existing.id != edge.id or edge.revision != existing.revision + 1:
            raise HTTPException(409, '关系已变化，无法追加出处')
    elif edge.revision == 1:
        source.fact_id = str(uuid5(UUID(source.request_id), 'semantic'))
    else:
        raise HTTPException(409, '关系已存在，请重新核对')
    db.add(source)
