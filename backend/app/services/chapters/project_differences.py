"""按最新正式章内判断核对同项目资料，只按明确选择写入。"""
from hashlib import sha256
from json import dumps
from typing import Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select

from app.core.story_attributes import attributes
from app.core.story_relations import relations
from app.models import StoryDecision
from app.models.story_evidence import StoryChapterSource, StoryEvidence, SuggestionDecision
from app.models.studio_projects import Chapter, ChapterHistory
from app.schemas.studio.projects import ChapterRead
from app.schemas.studio.story_evidence import DecisionRef, EvidenceGroup
from app.schemas.studio.story_identities import AliasCondition, StoryDetails, StoryWrite
from app.schemas.studio.story_relations import DirectQuery
from app.services.chapters import project_counterevidence, project_relations, project_roles
from app.services.chapters.legacy_facts import recover_facts
from app.services.chapters.identity_clues import current_clues
from app.services.chapters.project_recommendations import review_match
from app.services.chapters.revision import sentence_context
from app.services.chapters.role_changes import assignment_options
from app.services.chapters.story_citations import with_citations
from app.services.studio.story_evidence import active_exclusion, report
from app.services.studio.project_access import allows_chapter, require_chapter
from app.services.studio.story_identities import ProjectStoryGraph, alias_conditions


class AdditionalSource(BaseModel):
    """只能选择其他章已展示的正式建议。"""
    model_config = ConfigDict(extra='forbid')
    chapter_id: str = Field(min_length=1, max_length=64)
    token: str = Field(pattern='^[0-9a-f]{64}$')


class SuggestionChoice(BaseModel):
    """只能处理刚核对过的具体建议。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    token: str = Field(pattern='^[0-9a-f]{64}$')
    expected_basis_version: str | None = Field(None, pattern='^[0-9a-f]{64}$')
    action: Literal['追加出处', '采用属性', '新建故事角色', '更新故事角色', '采用关系', '采用称谓', '仅保留本章', '暂缓', '拒绝本次', '明确排除', '修订决定']
    reason: str = Field(min_length=1, max_length=255)
    additional: list[AdditionalSource] = Field(default_factory=list, max_length=31)
    grouping: Literal['各章独立支持', '各章须合读'] | None = None


class ProjectDifference(BaseModel):
    """一项核对只针对一个具体值及其出处和使用范围。"""
    token: str = ''
    decision: str = ''
    decision_reason: str = ''
    project_id: str = ""
    chapter_id: str = ""
    chapter_index: int = 0
    kind: Literal['新增', '补充', '修正', '关联', '追加出处', '冲突', '一致']
    owner: str
    target: str
    role: project_roles.ChapterRolePreview | None = None
    fact_id: str = ''
    relation_id: str = ''
    relation_decision: str = ''
    peer_id: str = ''
    semantic: str = ''
    name: str
    field: str
    before: list[str]
    value: str
    start: int
    excerpt: str
    conditions: dict[str, str] = {}
    sentence: str = ''
    support: list[str] = []
    against: list[str] = []
    reason: str
    impact: str


def _context(value):
    if isinstance(value, str):
        return {'note': value} if value else {}
    context = {key: text for key, text in (value or {}).items() if text}
    if 'time' in context:
        context['occasion'] = context.pop('time')
    if 'relationship' in context:
        context['note'] = '关系：' + context.pop('relationship')
    return context


def _basis(fact):
    conditions = fact.condition.model_dump(exclude_none=True) if fact.condition else {}
    return ' · '.join([fact.value or '待定', *conditions.values(), fact.decision_id, *fact.sources])


def _compare(person, local, field, value, anchor):
    """按项目原子事实分别保留肯定、否定与有条件称谓，不把本章主称当作项目更名。"""
    conditions = _context(anchor.get('conditions'))
    fields = ('aliases', 'display_name') if field == 'aliases' else (field,)
    facts = [f for f in person.facts if f.field in fields and f.value]
    positive = [f for f in facts if f.statement == 'affirmed']
    negative = [f for f in facts if f.statement != 'affirmed']
    same = [f for f in positive if f.value == value and
            (f.condition.model_dump(exclude_none=True) if f.condition else {}) == conditions]
    if any(f.value == value for f in negative):
        kind, reason, impact = '冲突', '项目中有否定或争议记录', '先核对反证，保留已有设定'
    elif same:
        explicit_alias = field == 'aliases' and anchor is not local and value == anchor['excerpt']
        if explicit_alias and len(same) == 1 and same[0].field == field and same[0].validity == 'valid':
            kind, reason, impact = '追加出处', '原文与项目具体值一致', '仅核对新增依据，不更改原值'
        else:
            kind, reason, impact = '一致', '已有相同值和条件', '保留已有设定'
    elif field == 'aliases':
        kind, reason, impact = '补充', '本章称呼或使用条件不同', '仅建议补充称谓，不更改项目原名'
    elif not positive:
        kind, reason, impact = '新增', '项目缺少该值', '仅建议新增此项'
    elif field == 'kind':
        kind, reason, impact = '冲突', '主类型不同', '请先核对项目关联'
    elif attributes(local.get('attributes', {}).get('kind'))[field].multiple:
        kind, reason, impact = '补充', '本章另有具体值', '保留其他已有值'
    else:
        kind, reason, impact = '修正', '同一属性的值不同', '采用将替换该属性的原值'
    return ProjectDifference(
        kind=kind, fact_id=same[0].id if kind == '追加出处' else '',
        owner=local['id'], target=person.id, name=person.attributes['display_name'],
        field=field, before=[f.value for f in facts], value=value,
        start=anchor['start'], excerpt=anchor['excerpt'], conditions=conditions,
        reason=reason, impact=impact, support=[_basis(f) for f in positive], against=[_basis(f) for f in negative])


def _identity(person, local, text):
    yield _compare(person, local, 'aliases', local['name'], local)
    for alias in local.get('aliases', []):
        if not alias.get('needs_review') and text[alias['start']:alias['end']] == alias['excerpt']:
            yield _compare(person, local, 'aliases', alias['excerpt'], alias)
    for field, values in local.get('attributes', {}).items():
        for value in values if isinstance(values, list) else [values]:
            if value:
                yield _compare(person, local, field, value, local)


async def _kinship(graph, row, linked):
    """同一对身份的笼统亲属说法不能降低已有精度，也不能给具体关系增加支持。"""
    left, right = linked.get(row['source']), linked.get(row['target'])
    if not left or not right or row.get('period') or row.get('restriction') or row.get('qualifiers'):
        return None
    result = await graph.query_relations(DirectQuery(identity=left.id, peer=right.id, category='kinship'))
    precise = [edge for edge in result.items if edge.semantic != 'unspecified_kin' and edge.scope == row['scope']
               and not edge.condition and edge.start_year is None and edge.end_year is None]
    if not precise:
        return None
    catalog = relations()
    return ProjectDifference(
        kind='一致', field='relation', owner=row['source'], target=left.id,
        name=left.attributes['display_name'] + ' · ' + right.attributes['display_name'],
        before=[edge.term or catalog[edge.semantic].forward for edge in precise], value=row['forward'],
        start=row['start'], excerpt=row['excerpt'], conditions={'scope': row['scope']},
        reason='项目已有更具体的亲属关系', impact='保留具体关系，不追加笼统出处',
        support=[edge.evidence for edge in precise])


async def differences(db, chapter, *, role_links=None):
    """按正式关联编号读目标。无效关联只提示重核，不猜测同名替代者。"""
    record = await db.scalar(select(ChapterHistory).where(
        ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
    if not record:
        return []
    text = record.content['raw_text']
    state, _ = recover_facts(record.content.get('understanding'), text, [])
    if not state or not (state.get('project_matches') or state.get('pending_project_matches')):
        return []
    reading = state.get('identity_reading') or {}
    people = {p['id']: p for p in state.get('identities', [])}
    if await current_clues(db, chapter.project_id, reading.get('project_checks', [])):
        people.update({p['id']: p for p in reading.get('identities', [])})
    all_options = assignment_options(state, text)
    options = {o['owner']: o for o in all_options
               if o['kind'] == 'identity'}
    graph = ProjectStoryGraph(db, chapter.project_id)
    rows, linked = [], {}
    for match in [*state.get('project_matches', []), *state.get('pending_project_matches', [])]:
        option = options.get(match['owner'])
        if not option or match['owner'] not in people:
            continue
        target = match['project_identity_id']
        person = None
        if not match.get('needs_review') and match not in state.get('pending_project_matches', []):
            try:
                person = (await graph.details(StoryDetails(ids=(target,)))).items[0]
            except HTTPException as error:
                if error.status_code != 404:
                    raise
        if person and await review_match(graph, people[match["owner"]], person, match):
            person = None
        if person:
            linked[match['owner']] = person
            rows.extend(_identity(person, people[match['owner']], text))
        else:
            rows.append(ProjectDifference(
                kind='关联', owner=option['owner'], target=target, name=option['name'],
                field='identity', before=[], value=option['name'], start=option['start'],
                excerpt=option['excerpt'], reason='关联目标需重新核实', impact='请先核对项目关联'))
    for local in all_options:
        if local['kind'] != 'role' or local['owner'] not in linked:
            continue
        if role_links is None:
            role_links = {}
        if 'by_identity' not in role_links:
            role_links['by_identity'] = await project_roles.visible_links(db, chapter.project_id)
        match = next(m for m in state['project_matches'] if m['owner'] == local['owner'])
        values = project_roles.compare(linked[local['owner']], match, local, role_links['by_identity'])
        rows.append(ProjectDifference(**values))
    seen = set()
    disputed = []
    for row, first, second in project_counterevidence.candidates(record.content):
        if row['source'] not in linked or row['target'] not in linked:
            continue
        async for edge in project_counterevidence.conflicts(graph, row, first, second):
            disputed.append(row)
            rows.append(ProjectDifference(
                field='relation', kind='冲突', owner=row['source'], target=first, peer_id=second,
                semantic=row['code'], name=linked[row['target']].attributes['display_name'],
                value=row['excerpt'], start=row['start'], excerpt=row['excerpt'],
                before=[edge['scope'], edge.get('share') or row['forward']],
                conditions={'scope': row['scope'], 'relation': edge['id']},
                support=[edge['evidence']], against=[row['excerpt']],
                reason='同范围实质反证', impact='暂停该关系自动采用和遍历，独立行动及其他时期不变'))
    for row in state.get('relations', []):
        if row in disputed or text[row['start']:row['end']] != row['excerpt']:
            continue
        if row['code'] == 'unspecified_kin' and not row.get('needs_review') and not row.get('pending_review'):
            if kept := await _kinship(graph, row, linked):
                rows.append(kept)
                continue
        if values := await project_relations.compare(graph, row, linked):
            proposal = ProjectDifference(**values)
            key = _scope(proposal)
            if key not in seen:
                rows.append(proposal)
                seen.add(key)
    for row in rows:
        if row.kind == '追加出处' or row.field == 'aliases' and row.value == row.excerpt:
            left, right = sentence_context(text, row.start, row.start + len(row.excerpt))
            row.sentence = left + row.excerpt + ''.join(right)
        row.project_id = chapter.project_id
        row.chapter_id = chapter.id
        row.chapter_index = chapter.index
    await _decisions(db, chapter.project_id, rows)
    return rows


async def project_suggestions(db, project_id):
    """只集中显示可读章节的正式建议，一致项留在章内。"""
    chapters = await db.scalars(select(Chapter).where(Chapter.project_id == project_id).order_by(Chapter.index))
    items = []
    role_links = {}
    for chapter in chapters:
        if await allows_chapter(db, chapter, "read"):
            items.extend(row for row in await differences(db, chapter, role_links=role_links) if row.kind != '一致' or row.decision in ('追加出处', '采用称谓', '采用关系', '采用属性', '新建故事角色', '更新故事角色'))
    return items


def _key(*parts):
    return sha256(dumps(parts, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def _scope(item):
    if item.semantic:
        return _key(item.target, item.peer_id, item.semantic, item.conditions)
    return _key(item.target, item.field, item.value, item.conditions)


def _suggestion_basis(item):
    if item.role:
        return _key(_scope(item), item.chapter_id, item.owner, item.excerpt, item.role.local_id, item.role.traits)
    return _key(_scope(item), item.chapter_id, item.owner, item.excerpt)


def _chapter_scope(item):
    """保护章内所指和原出处，改述主称或改派项目目标不产生独立依据。"""
    if item.semantic:
        return _key('仅保留本章', item.chapter_id, item.owner, item.excerpt, _scope(item))
    return _key('仅保留本章', item.chapter_id, item.owner, item.field, item.excerpt,
                None if item.field == 'aliases' else item.value)


async def _decisions(db, project_id, items):
    if not items:
        return
    # 历次合入记录已被重定向到现主体。按两端旧编号核对排除和仅限本章的原决定。
    targets = {key for item in items for key in (item.target, item.peer_id) if key}
    origins = {key: [key] for key in [*targets, '']}
    previous = ProjectStoryGraph(db, project_id).current_receipts(include_merged=True).where(
        StoryDecision.receipt["merged_into"].as_string().in_(targets))
    for row in await db.scalars(previous):
        origins[row['merged_into']].append(row['id'])
    variants = [[item.model_copy(update=dict(target=target, peer_id=peer))
                 for target in origins[item.target] for peer in origins[item.peer_id]] for item in items]
    scopes = {key for group in variants for item in group for key in (_scope(item), _chapter_scope(item))}
    records = await db.scalars(select(SuggestionDecision).where(
        SuggestionDecision.project_id == project_id, SuggestionDecision.scope.in_(scopes)
    ).order_by(SuggestionDecision.id))
    # 项目排除跨章生效，撤销后仍尊重各章原有的暂缓或拒绝。
    local, shared, kept = {}, {}, {}
    for record in records:
        if record.action in ('明确排除', '修订决定'):
            shared[record.scope] = record
        elif record.action == '仅保留本章':
            kept[record.scope] = record
        else:
            local[record.basis] = record
    for item, group in zip(items, variants):
        prior = next((kept[_chapter_scope(row)] for row in group if _chapter_scope(row) in kept),
                     local.get(_suggestion_basis(item)))
        guard = max((shared[_scope(row)] for row in group if _scope(row) in shared),
                    key=lambda value: value.id, default=None)
        item.token = _key(item.model_dump(exclude_none=True), prior.id if prior else None, guard.id if guard else None)
        if guard and guard.action == '明确排除':
            prior = guard
        if prior:
            item.decision = prior.action
            item.decision_reason = prior.reason


async def decide(db, chapter, choice):
    """在项目锁下重读正式建议，防止旧核对页替换他人决定。"""
    if choice.expected_basis_version and choice.expected_basis_version != ChapterRead.model_validate(chapter).basis_version:
        raise HTTPException(409, '正式章稿已变，请重新核对')
    items = await differences(db, chapter)
    item = next((row for row in items if row.token == choice.token and row.kind != '一致'), None)
    if not item:
        raise HTTPException(409, '建议已变化，请重新核对')
    if (choice.action == '修订决定') != (item.decision == '明确排除') or item.decision in ('拒绝本次', '仅保留本章', '追加出处', '采用称谓', '采用关系', '采用属性', '新建故事角色', '更新故事角色'):
        raise HTTPException(409, '此项已处理，请先核对已有决定')
    if bool(choice.grouping) != bool(choice.additional) or choice.additional and choice.action != '采用称谓':
        raise HTTPException(422, '请选择要一并采用的称谓和依据组')
    if choice.action in ('新建故事角色', '更新故事角色'):
        await project_roles.adopt(db, chapter, item, choice.action, await _source_position(db, chapter, item))
    if choice.action == '追加出处':
        await _append_source(db, chapter, item)
    if choice.action == '采用属性':
        await _adopt_attribute(db, chapter, item)
    if choice.action == '采用关系':
        await project_relations.adopt(db, item, await _source_position(db, chapter, item))
    if choice.action == '采用称谓':
        await _adopt_alias(db, chapter, item, choice)
    _record(db, item, choice)
    await db.flush()


def _record(db, item, choice):
    scope = _chapter_scope(item) if choice.action == '仅保留本章' else _scope(item)
    db.add(SuggestionDecision(project_id=item.project_id, scope=scope, basis=_suggestion_basis(item),
                              action=choice.action, reason=choice.reason))


async def chapter_source(db, chapter, item):
    """只接受正式关联下有原文位置的新增称谓，条件和其他设定均从服务端重建。"""
    if item.field != 'aliases' or item.kind != '补充' or item.value != item.excerpt:
        raise HTTPException(409, '请核对可独立采用的原文称谓')
    return await _source_position(db, chapter, item)


async def _source_position(db, chapter, item):
    record = await db.scalar(select(ChapterHistory).where(
        ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
    end = item.start + len(item.excerpt)
    if not record or record.content['raw_text'][item.start:end] != item.excerpt:
        raise HTTPException(409, '正式出处已变化')
    return StoryChapterSource(project_id=chapter.project_id, request_id=str(uuid4()),
                              chapter_id=chapter.id, history_id=record.id, owner=item.owner,
                              start=item.start, end=end)


async def _append_source(db, chapter, item):
    """只给刚核对的有效事实增加一个独立组，不改原决定，不恢复已撤回的出处。"""
    if item.kind != '追加出处' or not item.sentence:
        raise HTTPException(409, '请核对已有事实与独立出处')
    graph = ProjectStoryGraph(db, chapter.project_id)
    existing = None
    if item.relation_id:
        current = await report(graph, 'relation', UUID(item.relation_id))
        existing = next((r for r in current.decisions if str(r.request_id) == item.relation_decision), None)
        if not existing:
            raise HTTPException(409, '关系已变化，请重新核对')
        facts = current.items
    else:
        current = await report(graph, 'identity', UUID(item.target))
        facts = [f for f in current.items if f.id == item.fact_id]
    if not facts or any(f.pending or f.blocked or active_exclusion(f) for f in facts):
        raise HTTPException(409, '原事实需重新核对')
    await with_citations(db, current)
    refs = [ref for fact in facts for group in fact.groups for ref in group.sources if ref not in fact.withdrawn]
    keys = await db.scalars(select(StoryChapterSource.request_id).where(
        StoryChapterSource.project_id == item.project_id,
        StoryChapterSource.request_id.in_([str(ref.request_id) for ref in refs])))
    for key in keys:
        citation = current.citations.get(key)
        if not citation or citation.sentence.strip() == item.sentence.strip():
            raise HTTPException(409, '请核对原句，不能重复引用或使用无法核实的出处')
    source = await _source_position(db, chapter, item)
    if existing:
        source.fact_id = next(f.id for f in facts if f.field == 'semantic')
        await project_relations.adopt(db, item, source, existing=existing)
    else:
        await add_chapter_groups(db, item, item.fact_id, [source])


async def _companions(db, item, choice):
    """逐章重查原句、范围和排除。相同原句的复述不重复计证。"""
    if choice.additional and item.decision:
        raise HTTPException(409, '请单独处理已暂缓的建议')
    chapters, sentences = {item.chapter_id}, {item.sentence.strip()}
    sources = []
    for ref in choice.additional:
        chapter = await require_chapter(db, ref.chapter_id, 'read', lock=True)
        if chapter.project_id != item.project_id or chapter.id in chapters:
            raise HTTPException(409, '请核对同项目的其他章节')
        rows = await differences(db, chapter)
        other = next((row for row in rows if row.token == ref.token), None)
        if (not other or _scope(other) != _scope(item) or other.decision
                or not other.sentence or other.sentence.strip() in sentences):
            raise HTTPException(409, '请核对同范围且不重复的正式出处')
        sources.append(await chapter_source(db, chapter, other))
        chapters.add(chapter.id)
        sentences.add(other.sentence.strip())
        _record(db, other, choice)
    return sources


async def _adopt_alias(db, chapter, item, choice):
    """一次写入一个称谓，按用户选择登记整组或各自独立的章源。"""
    source = await chapter_source(db, chapter, item)
    others = await _companions(db, item, choice)
    graph = ProjectStoryGraph(db, chapter.project_id)
    person, = (await graph.details(StoryDetails(ids=(item.target,)))).items
    values = [*(person.attributes.get('aliases') or []), item.value]
    request_id = source.request_id
    try:
        change = StoryWrite(
            request_id=request_id, identity_id=person.id, expected_revision=person.revision,
            attributes={**person.attributes, 'aliases': values}, statements=person.statements,
            alias_conditions=[*alias_conditions(person), AliasCondition(**item.conditions)])
    except ValidationError as error:
        raise HTTPException(422, '请核对项目称谓与适用条件') from error
    await graph.submit(change, chapter_source=source)
    if others:
        await add_chapter_groups(db, item, source.fact_id, others,
                                 source.request_id if choice.grouping == '各章须合读' else None)


async def add_chapter_groups(db, item, fact_id, sources, joint_decision=None):
    """附加章源只引用正式位置，不伪造新的身份修改决定。"""
    refs = []
    for source in sources:
        source.fact_id = fact_id
        db.add(source)
        refs.append(DecisionRef(kind='chapter', request_id=source.request_id))
    groups = [[ref] for ref in refs]
    if joint_decision:
        groups = [[DecisionRef(kind='identity', request_id=joint_decision), *refs]]
    for group in groups:
        evidence = EvidenceGroup(stance='support', sources=group)
        db.add(StoryEvidence(project_id=item.project_id, subject_id=item.target, kind='identity',
                             request_id=str(uuid4()), fact_id=fact_id, receipt=evidence.model_dump(mode='json')))
    await db.flush()


async def _adopt_attribute(db, chapter, item):
    """只填空或按声明追加一个独立值。单值分歧和否定记录必须先核对。"""
    graph = ProjectStoryGraph(db, chapter.project_id)
    if item.kind not in ('新增', '补充') or item.field in ('relation', 'aliases', 'identity'):
        raise HTTPException(409, '仅可补充没有冲突的具体属性')
    person, = (await graph.details(StoryDetails(ids=(item.target,)))).items
    field = attributes(person.attributes['kind']).get(item.field)
    previous = person.attributes.get(item.field)
    if not field or field.required or not field.accepts(item.value):
        raise HTTPException(409, '属性不适用，请核对项目资料')
    if previous and (not field.multiple or item.value in previous):
        raise HTTPException(409, '属性已有值或不适用，请核对项目资料')
    value = [*(previous or []), item.value] if field.multiple else item.value
    statements = dict(person.statements)
    if item.field in statements:
        statements[item.field] = [*statements[item.field], 'affirmed']
    source = await _source_position(db, chapter, item)
    change = StoryWrite(request_id=source.request_id, identity_id=person.id, expected_revision=person.revision,
                        attributes={**person.attributes, item.field: value}, statements=statements,
                        alias_conditions=alias_conditions(person))
    await graph.submit(change, chapter_source=source)
