"""仅供用户主动打开项目事实依据时回查原章，不向工具自动发送引文。"""
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import select

from app.models.story_relations import StoryRelationDecision
from app.models.story_evidence import StoryChapterSource
from app.models.studio_projects import Chapter, ChapterHistory
from app.schemas.studio.story_identities import StoryDetails
from app.schemas.studio.story_evidence import ChapterCitation, SourceWrite
from app.services.chapters import project_counterevidence
from app.services.chapters.explanations import storyboard_explanations
from app.services.chapters.project_relations import matches_decision
from app.services.chapters.revision import ambiguous_deletion, locate_quote, sentence_context
from app.services.studio.story_evidence import change_source, report
from app.services.studio.story_identities import ProjectStoryGraph
from app.services.studio.project_access import allows_chapter, allows_story


async def with_citations(db, evidence):
    """按被引用的正式版本定位原句，失权或原章已删时保留决定但不返回引文。"""
    ids = {str(ref.request_id) for fact in evidence.items for group in fact.groups
           for ref in group.sources if ref not in fact.withdrawn}
    if not ids:
        return evidence
    rows = await db.execute(select(StoryChapterSource, Chapter).join(
        Chapter, Chapter.id == StoryChapterSource.chapter_id).where(
            StoryChapterSource.project_id == evidence.project_id, Chapter.project_id == evidence.project_id,
            StoryChapterSource.request_id.in_(ids)))
    for source, chapter in rows:
        if not await allows_chapter(db, chapter, 'read'):
            continue
        content = await db.scalar(select(ChapterHistory.content).where(
            ChapterHistory.chapter_id == chapter.id, ChapterHistory.id == source.history_id))
        if not content:
            continue
        text = content['raw_text']
        left, right = sentence_context(text, source.start, source.end)
        sentence = left + text[source.start:source.end] + ''.join(right)
        evidence.citations[source.request_id] = ChapterCitation(
            chapter_id=chapter.id, chapter_index=chapter.index, excerpt=text[source.start:source.end],
            start=source.start, sentence=sentence)
    return evidence


def _target(content, owner):
    state = content.get('understanding') or {}
    return next((row['project_identity_id'] for row in state.get('project_matches', [])
                 if row['owner'] == owner and not row.get('needs_review')), None)


def _relation(state, owner, start, end, relation):
    """仅跟踪原关系及两端，不把附近同名实体或邻接关系当作原依据。"""
    for row in state.get('relations', []):
        if (row['source'] == owner and (row['start'], row['end']) == (start, end)
                and not row.get('needs_review') and not row.get('pending_review')
                and matches_decision(row, relation.receipt)):
            other = _target({'understanding': state}, row['target'])
            if other:
                return (other, *(row.get(key) for key in ('target', 'code', 'scope', 'restriction', 'qualifiers', 'period')))
    return None


def _meaning(content, owner, start, end, relation, fact):
    """只核对本句涉及的解释、所指和限定，不把位置或其他称谓变化当成反证。"""
    text = content['raw_text']
    state = content.get('understanding') or {}
    people = [*(state.get('identity_reading') or {}).get('identities', []), *state.get('identities', [])]
    person = next((p for p in people if p['id'] == owner and not p.get('needs_review')), None)
    if not person:
        return None
    anchor = next((a for a in [person, *person.get('aliases', [])]
                   if (a['start'], a['end']) == (start, end) and not a.get('needs_review')), None)
    if relation:
        basis = _relation(state, owner, start, end, relation)
    elif anchor and anchor['excerpt'] == text[start:end]:
        if fact and fact.field not in ('identity', 'aliases'):
            value = person['name'] if fact.field == 'display_name' else (person.get('attributes') or {}).get(fact.field)
            if fact.value not in (value if isinstance(value, list) else [value]):
                return None
            basis = (fact.field, fact.value)
        else:
            basis = ('称谓', anchor.get('conditions'))
    else:
        return None
    if not basis:
        return None
    left, right = sentence_context(text, start, end)
    lo, hi = start - len(left), end + len(''.join(right))

    def intersects(row):
        return 'start' not in row or (row['start'] < hi and row['end'] > lo)

    chapter = Chapter(raw_text=text, source_explanations=content.get('source_explanations'))
    notes = [(row['excerpt'], row['text']) for row in storyboard_explanations(chapter) if intersects(row)]
    refs = [(p['id'], r['excerpt'], r.get('targets'), r.get('excluded'), r.get('certainty'), r.get('needs_review'))
            for p in people for r in p.get('references', []) if intersects(r)]
    return left.strip(), ''.join(right).strip(), basis, notes, refs


async def _withdraw(graph, target, source, relation):
    """复用单项出处变更协议，合读组和独立组沿用同一套可用性判断。"""
    kind = 'relation' if relation else 'identity'
    subject = UUID(relation.relation_id if relation else target)
    current = await report(graph, kind, subject)
    # 章节关系的同一原决定也支持职务、日期等限定。逐项撤回该出处，保留其他独立组。
    for fact in current.items:
        if not relation and fact.id != source.fact_id:
            continue
        ref = next((r for group in fact.groups for r in group.sources if str(r.request_id) == source.request_id), None)
        if not ref:
            if fact.id == source.fact_id:
                raise HTTPException(409, '无法核实原出处，未保存章节')
            continue
        if ref not in fact.withdrawn:
            await change_source(graph, kind, subject, SourceWrite(
                request_id=uuid4(), source=ref, fact_id=fact.id, withdrawn=True, expected_count=len(fact.changes)))


async def relocation(graph, chapter_id, content, source, facts):
    """预览和提交用同一组原句、含义及所指条件判断能否平移。"""
    db, project_id = graph.db, graph.project_id
    text = content['raw_text']
    prior = await db.get(ChapterHistory, source.history_id)
    if not prior or prior.chapter_id != chapter_id or not (target := _target(prior.content, source.owner)):
        raise HTTPException(409, '无法核实原出处，未保存章节')
    before = prior.content['raw_text']
    quote = before[source.start:source.end]
    expected = sentence_context(before, source.start, source.end)
    start = source.start if text == before else locate_quote(text, quote, expected, sentence_context)
    left, right = ambiguous_deletion(before, text)
    if start is not None and left <= start and start + len(quote) <= right:
        start = None
    relation = await db.get(StoryRelationDecision, (project_id, source.request_id))
    if not relation and target not in facts:
        person, = (await graph.details(StoryDetails(ids=(target,)))).items
        facts[target] = {f.id: f for f in person.facts}
    fact = facts.get(target, {}).get(source.fact_id)
    original = _meaning(prior.content, source.owner, source.start, source.end, relation, fact)
    if (start is not None and original and target == _target(content, source.owner)
            and _meaning(content, source.owner, start, start + len(quote), relation, fact) == original):
        return target, relation, start, len(quote)
    return target, relation, None, 0


async def maintain_sources(db, record, project_id):
    """章节锁下同步维护已采用的出处，无法核实时连同新章史一并回滚。"""
    sources = (await db.scalars(select(StoryChapterSource).where(
        StoryChapterSource.project_id == project_id,
        StoryChapterSource.chapter_id == record.chapter_id).with_for_update())).all()
    claims = list(project_counterevidence.candidates(record.content))
    if not sources and not claims:
        return
    graph = ProjectStoryGraph(db, project_id)
    await graph.project(lock=True)
    if not await allows_story(db, project_id, 'read'):
        raise HTTPException(409, '无法核实项目出处，未保存章节')
    counter_ids = await project_counterevidence.reconcile(graph, record, claims)
    facts = {}
    for source in sources:
        if source.request_id in counter_ids:
            continue
        target, relation, start, size = await relocation(graph, record.chapter_id, record.content, source, facts)
        if start is not None:
            source.start, source.end = start, start + size
            source.history_id = record.id
        else:
            await _withdraw(graph, target, source, relation)


async def correction_preview(graph, chapter, old, state, person, options):
    """列出实际会撤回的本章支持。新目标的称谓、角色和关系另由创作者核对。"""
    owner = old['owner']
    origin = old['project_identity_id']
    prior_person, = (await graph.details(StoryDetails(ids=(origin,)))).items
    current = await report(graph, 'identity', UUID(origin))
    sources = []
    rows = await graph.db.scalars(select(StoryChapterSource).where(
        StoryChapterSource.project_id == chapter.project_id, StoryChapterSource.chapter_id == chapter.id
    ).order_by(StoryChapterSource.request_id))
    for source in rows:
        relation = await graph.db.get(StoryRelationDecision, (chapter.project_id, source.request_id))
        if relation:
            if origin not in (relation.source_id, relation.target_id):
                continue
            evidence = await report(graph, 'relation', UUID(relation.relation_id))
        elif source.owner == owner:
            evidence = current
        else:
            continue
        fact = next((item for item in evidence.items if item.id == source.fact_id), None)
        if not fact:
            continue
        groups = [group for group in fact.groups if any(
            str(ref.request_id) == source.request_id and ref not in fact.withdrawn for ref in group.sources)]
        if not groups:
            continue
        prior = await graph.db.get(ChapterHistory, source.history_id)
        if not prior or prior.chapter_id != chapter.id:
            raise HTTPException(409, '原出处已变化，请重新核对')
        sources.append(dict(history=source.history_id, start=source.start,
                            excerpt=prior.content['raw_text'][source.start:source.end],
                            kind='关系' if relation else '身份', value=fact.value,
                            groups=[len(group.sources) for group in groups],
                            request=source.request_id, changes=len(fact.changes)))
    return dict(original=old, revision=prior_person.revision, before=prior_person.attributes,
                sources=sources, aliases=person.get('aliases', []),
                attributes=person.get('attributes', {}),
                roles=[row for row in options if row['kind'] == 'role' and row['owner'] == owner],
                relations=[row for row in state.get('relations', []) if owner in (row['source'], row['target'])])
