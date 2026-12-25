"""正式章节只对已关联、范围一致的项目关系提供反证，不发布新的正面设定。"""
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.models.studio_projects import ChapterHistory
from app.models.story_evidence import StoryChapterSource, StoryEvidence
from app.schemas.studio.story_evidence import DecisionRef, EvidenceGroup, ReviewWrite, SourceWrite
from app.schemas.studio.story_relations import DirectQuery
from app.services.chapters.project_relations import _conditions
from app.services.studio.relation_query import matching
from app.services.studio.story_evidence import assess_groups, change_source, index_pending, report, review_fact


def candidates(content):
    """对白、认知、暂态和未确认的关联不是正式关系。只取明确否定或可能互斥的所有权。"""
    state = content.get('understanding') or {}
    links = {m['owner']: m['project_identity_id'] for m in state.get('project_matches', [])
             if not m.get('needs_review')}
    for row in state.get('relations', []):
        period = row.get('period') or {}
        if (row.get('needs_review') or row.get('pending_review') or row.get('basis', 'story') != 'story'
                or row['source'] not in links or row['target'] not in links):
            continue
        if period.get('change') == 'ended' or (period.get('change') != 'denied' and row['code'] != 'owns'):
            continue
        if not row['excerpt'] or content['raw_text'][row['start']:row['end']] != row['excerpt']:
            continue
        yield row, links[row['source']], links[row['target']]


def _opposes(edge, row, first, second):
    if edge['symmetric'] and first > second:
        first, second = second, first
    if edge['target_id'] != second or edge['scope'] != row['scope']:
        return False
    period = row.get('period') or {}
    denied = period.get('change') == 'denied'
    if denied != (edge['source_id'] == first):
        return False
    if not denied:
        exclusive = ('100%', '100％', '全部', '独有', '独占', '十成')
        if edge.get('share') not in exclusive and (row.get('qualifiers') or {}).get('share') not in exclusive:
            return False
    return _same_scope(edge, row, period)


def _same_scope(edge, row, period):
    fields = _conditions(dict(row, period=None))
    start, end = edge.get('start_year'), edge.get('end_year')
    if period:
        if not row.get('on_date') or (start is None and end is None):
            return False
        year = int(row['on_date'][:4])
        if year < (start if start is not None else end) or year > (end if end is not None else start):
            return False
    elif start is not None or end is not None:
        return False
    return all(edge.get(key) == fields.get(key) for key in (
        'condition', 'term', 'kinship_type', 'position', 'name', 'source_role', 'target_role', 'role'))


async def conflicts(graph, row, first, second):
    """包括已暂停项，避免第二章反证丢失。只查反证所指端点的同种关系。"""
    query = DirectQuery(identity=second, semantic=row['code'])
    # 先读取已暂停项，本次写入产生的暂停不重复查入。
    for paused in (True, False):
        for edge in await graph.db.scalars(matching(graph.project_id, query, paused=paused)):
            if _opposes(edge, row, first, second):
                yield edge


async def _reassigned(db, record, source):
    """只对原反证涉及的两端检查改派。单纯改写或撤回原句不产生新的身份判断。"""
    prior = await db.get(ChapterHistory, source.history_id)
    if not prior or prior.chapter_id != record.chapter_id:
        raise HTTPException(409, '原反证出处暂不可读，请稍后核实')
    current = {m['owner']: m['project_identity_id']
               for m in (record.content.get('understanding') or {}).get('project_matches', [])}
    for row, first, second in candidates(prior.content):
        if (row['source'], row['start'], row['end']) == (source.owner, source.start, source.end):
            if current.get(row['source'], first) != first or current.get(row['target'], second) != second:
                return True
    return False


async def reconcile(graph, record, claims):
    """在项目锁内按当前正式原句逐组同步，位置变化不重复计数。"""
    db, project = graph.db, graph.project_id
    prior = list(await db.execute(select(StoryChapterSource, StoryEvidence).join(
        StoryEvidence, (StoryEvidence.project_id == StoryChapterSource.project_id)
        & (StoryEvidence.request_id == StoryChapterSource.request_id)).where(
            StoryChapterSource.project_id == project, StoryChapterSource.chapter_id == record.chapter_id,
            StoryEvidence.kind == 'relation', StoryEvidence.receipt['stance'].as_string() == 'against')))
    counter_ids = {src.request_id for src, _ in prior}
    for row, first, second in claims:
        async for edge in conflicts(graph, row, first, second):
            subject = UUID(edge['id'])
            facts = await report(graph, 'relation', subject)
            fact = next(item for item in facts.items if item.field == 'semantic')
            old = next(((src, group) for src, group in prior
                        if src.fact_id == fact.id and src.owner == row['source']
                        and str(group.subject_id) == edge['id']
                        and not any(str(ref.request_id) == src.request_id for ref in fact.withdrawn)), None)
            if old:
                prior.remove(old)
                source = old[0]
                source.history_id, source.start, source.end = record.id, row['start'], row['end']
                continue
            key = str(uuid4())
            group = EvidenceGroup(stance='against', sources=[DecisionRef(kind='chapter', request_id=key)])
            db.add(StoryChapterSource(project_id=project, request_id=key, fact_id=fact.id,
                                     chapter_id=record.chapter_id, history_id=record.id,
                                     owner=row['source'], start=row['start'], end=row['end']))
            db.add(StoryEvidence(project_id=project, request_id=key, subject_id=edge['id'],
                                 kind='relation', fact_id=fact.id, receipt=group.model_dump(mode='json')))
            fact.groups.append(group)
            assess_groups(fact)
            await index_pending(graph, 'relation', subject, fact)
            await db.flush()
    for source, entry in prior:
        subject = UUID(entry.subject_id)
        facts = await report(graph, 'relation', subject)
        fact = next((item for item in facts.items if item.id == source.fact_id), None)
        ref = DecisionRef(kind='chapter', request_id=source.request_id)
        if fact and ref not in fact.withdrawn:
            if not fact.blocked and await _reassigned(db, record, source):
                await review_fact(graph, 'relation', subject, ReviewWrite(
                    request_id=uuid4(), fact_id=fact.id, expected_count=len(fact.reviews), scope=fact.scope,
                    action='conflict', reason='系统提示：原章反证涉及的身份已改派，请重新核对关系两端'))
            await change_source(graph, 'relation', subject, SourceWrite(
                request_id=uuid4(), source=ref, fact_id=fact.id, withdrawn=True,
                expected_count=len(fact.changes)), chapter_save=True)
    return counter_ids
