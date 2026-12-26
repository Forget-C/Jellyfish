"""只投影指定章节、版本和事件的用途依据，不传递分析回包。"""
from contextvars import ContextVar
from itertools import islice
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import select

from app.models.studio_projects import Chapter, ChapterHistory
from app.services.studio.project_access import allows_chapter
from app.services.chapters.identity_clues import current_clues
from app.services.studio.story_search import cursor
from app.services.chapters.legacy_facts import recover_facts
from app.services.chapters.revision import check_outline
from app.services.chapters.independent_relations import date_in_quote


class FactSource(BaseModel):
    """只带原文出处，不透传候选或工具记录。"""
    start: int
    excerpt: str


class FactParticipant(FactSource):
    """身份仅在当前章节及版本内有意义。"""
    identity_id: str
    name: str
    role: str
    role_id: str | None = None
    additional_roles: list[str] = []


class FactUse(BaseModel):
    """可用仅指所问的这一项，明示限制始终随依据传递。"""
    status: Literal['可用', '待核对', '失效', '无匹配']
    revision: int | None = None
    action: str | None = None
    story_time: str | None = None
    layer: str | None = None
    audience: str | None = None
    participants: list[FactParticipant] = []
    sources: list[FactSource] = []
    restrictions: list[str] = []
    questions: list[str] = []
    owner: str | None = None
    item: str | None = None
    stance: str | None = None
    scope: str | None = None


def _owner(event, rows):
    """交接完成只确定接收方。物主必须另有同层同日或涵盖当日的有效依据。"""
    transfer = event.get('transfer')
    if not transfer or event.get('judgments', {}).get('transfer', {}).get('pending_review'):
        return None
    for field, role in [('ended', '递交者'), ('started', '接收方'), ('item', '被递交物')]:
        if not any(p['identity_id'] == transfer[field] and role in (p['role'], *p.get('additional_roles', []))
                   for p in event['participants']):
            return None
    try:
        day = date_in_quote(event['story_time'], event['excerpt'])
    except ValueError:
        return None
    if not day:
        return None
    matches = []
    for row in rows:
        if (row['code'] != 'owns' or row['target'] != transfer['item'] or row['scope'] != event['layer']
                or row.get('needs_review') or not row.get('on_date')):
            continue
        if row['on_date'] == day.isoformat() or row['on_date'] < day.isoformat() < (row.get('until_date') or ''):
            matches.append(row)
    if not matches or any(row['source'] != transfer['started'] or row.get('pending_review')
                          or row.get('qualifiers') or row['period']['change'] in ('ended', 'denied')
                          for row in matches):
        return None
    return matches


def _return(result, event, rows):
    owners = _owner(event, rows)
    if not owners:
        result.status = '待核对'
        result.questions.append('需核对交接及接收方当时的拥有依据')
        return result
    result.owner = owners[0]['source']
    result.item = owners[0]['target']
    for owner in owners:
        for item in [owner, *(owner.get('joint_sources') or [])]:
            source = FactSource(**item)
            if source not in result.sources:
                result.sources.append(source)
        if owner.get('restriction'):
            result.restrictions.append(owner['restriction'])
        decision = owner.get('decision') or {}
        if decision.get('action') == '补充适用限制':
            result.restrictions.append(decision['reason'])
    result.restrictions = list(dict.fromkeys(result.restrictions))
    return result


def _knowledge(result, event, person):
    """只读指定人物当时的认知。接收与理解可供核查，不能代替知情。"""
    missing = FactUse(status='无匹配')
    for subject, role in [('cognition', '认知者'), ('reception', '听者')]:
        record = event.get(subject)
        if not record:
            continue
        if not any(p.identity_id == person and role in (p.role, *p.additional_roles) for p in result.participants):
            continue
        if event.get('judgments', {}).get(subject, {}).get('pending_review'):
            missing = FactUse(status='待核对', questions=['需核对本人的认知或接收依据'])
            continue
        result.participants = [p for p in result.participants if p.identity_id == person]
        result.sources = [FactSource(**item) for item in (record, record['basis'])]
        if subject == 'cognition':
            result.stance = record['stance']
            result.scope = record['scope']
            if result.stance == '已知':
                return result
        elif proof := record.get('understanding'):
            result.sources.append(FactSource(**proof))
        result.status = '待核对'
        result.questions.append('缺少本人已知的依据')
        return result
    return missing


def project_event(state, index, purpose, person=None):
    """取一次明确发生的事件。未决的子判断不影响独立行动。"""
    events = state.get('events', [])
    if not 0 <= index < len(events):
        return FactUse(status='无匹配')
    event = events[index]
    if event.get('needs_review') or any(p.get('needs_review') or not p.get('identity_id')
                                        for p in event['participants']):
        return FactUse(status='失效')
    if event.get('judgments', {}).get('event', {}).get('pending_review') or event['nature'] != '实际发生':
        return FactUse(status='待核对', questions=['事件尚未证实'])
    if purpose == 'action' and any(event.get('judgments', {}).get(key, {}).get('pending_review')
                                   for key in ('statement', 'cognition', 'reception') if key in event):
        return FactUse(status='待核对', questions=['行动所述判断尚待核对'])
    result = FactUse(status='可用', action=event['action'], story_time=event['story_time'],
                     audience=event['audience'], layer=event['layer'], participants=event['participants'],
                     sources=[event], restrictions=[event['restriction']] if event.get('restriction') else [])
    if purpose == 'knowledge':
        return _knowledge(result, event, person)
    if purpose == 'return':
        result = _return(result, event, state.get('relations', []))
    return result


_path = ContextVar('chapter_source_path', default=())


async def _current_state(db, chapter, state, text):
    recovered, _ = recover_facts(state, text, [])
    state = recovered or {}
    checks = (state.get('identity_reading') or {}).get('project_checks', [])
    if not checks:
        return state
    # 章间相互引用或过深的引用链不能自行证明有效。
    path = _path.get()
    if chapter.id in path or len(path) >= 5:
        return None
    token = _path.set((*path, chapter.id))
    try:
        return state if await current_clues(db, chapter.project_id, checks) else None
    finally:
        _path.reset(token)


async def _saved(db, chapter, lock=False):
    stmt = select(ChapterHistory).where(
        ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1)
    record = await db.scalar(stmt.with_for_update() if lock else stmt)
    if not record:
        return None, {}
    state = await _current_state(db, chapter, record.content.get('understanding'), record.content['raw_text'])
    return record.id, state


async def outline_changes(db, chapter):
    """逐项核对正式大纲所引的原判断。失效位置留空，概述和待采用建议均不作为依据。"""
    revision, state = await _saved(db, chapter)
    return project_outline_changes(revision, state)


def project_outline_changes(revision, state):
    """按正式引用核对大纲变化，供单章展开与项目身份筛选共用。"""
    outline = (state or {}).get('outline')
    if not outline:
        return None

    identities = [*state.get('identities', []), *(state.get('identity_reading') or {}).get('identities', [])]
    names = {person['id']: person['name'] for person in identities if not person.get('needs_review')}

    def source(key, row):
        checked = check_outline(dict(state, outline={key: [row]}))
        if checked.get('needs_review'):
            return None
        if key == 'relations':
            if row['source'] not in names or row['target'] not in names:
                return None
            return dict(row, source_name=names[row['source']], target_name=names[row['target']])
        return row

    def section(row):
        return {key: [source(key, item) for item in row.get(key, [])]
                for key in ('events', 'relations')}

    items = [dict(section(item), kind=item['kind'], text=None if item.get('needs_review') else item['text'])
             for item in outline.get('items', [])]
    return dict(section(outline), revision=revision, items=items)


async def read_use(db, chapter, use, index, purpose, person):
    """仅选最新正式记录，独立失效后不能回退旧版或借本章自动结果补齐。"""
    revision = None
    if use == 'saved':
        revision, state = await _saved(db, chapter)
    else:
        state = await _current_state(db, chapter, chapter.understanding, chapter.raw_text)
    if state is None:
        return FactUse(status='失效')
    return project_event(state, index, purpose, person).model_copy(update={'revision': revision})


def _event_source(fact, event):
    """按原处分别返回叙述及发言。事件发生不能证明讲述内容属实。"""
    source = fact.model_dump(exclude_none=True)

    def quote(row, *fields):
        values = FactSource(**row).model_dump()
        values.update({key: row[key] for key in fields if row.get(key) is not None})
        return values

    accounts = [quote(row, 'viewpoint', 'told_at') for row in event.get('accounts', [])
                if not row.get('needs_review')]
    if accounts:
        source['accounts'] = accounts
    for subject, fields in (
            ('statement', ('scope', 'channel', 'stance', 'intent')),
            ('reception', ('channel',)),
            ('cognition', ('scope', 'stance', 'truth', 'when'))):
        row = event.get(subject)
        if not row or row.get('needs_review'):
            continue
        source[subject] = quote(row, *fields)
        for key in ('basis', 'understanding', 'intent_basis'):
            if row.get(key):
                source[subject][key] = quote(row[key])
    return source


def _item_evidence(state, name):
    """按物件逐项取证。持有变化和拥有各自取自正式判断，不从人物认知反推。"""
    people = {p['id']: p for p in [*(state.get('identity_reading') or {}).get('identities', []),
                                   *state.get('identities', [])]}
    targets = {key for key, person in people.items() if name == person['name']
               or any(alias['excerpt'] == name for alias in person.get('aliases', []))}
    for index, event in enumerate(state.get('events', [])):
        transfer = event.get('transfer')
        fact = project_event(state, index, 'action')
        if fact.status != '可用' or not any(
                p.identity_id in targets and {'被递交物', '保管物', '持有物'}.intersection([p.role, *p.additional_roles])
                for p in fact.participants):
            continue
        evidence = dict(event=index + 1, source=fact.model_dump(exclude_none=True))
        judgments = event.get('judgments', {})
        if transfer and transfer['item'] in targets and not judgments.get('transfer', {}).get('pending_review'):
            evidence['transfer'] = transfer
        if event.get('outcome') and not judgments.get('outcome', {}).get('pending_review'):
            evidence['outcome'] = FactSource(**event['outcome']).model_dump()
        yield evidence
    for row in state.get('relations', []):
        if (row['target'] not in targets or row['code'] not in ('owns', 'keeps', 'holds')
                or row.get('needs_review') or row.get('pending_review')):
            continue
        fields = ('source', 'target', 'code', 'start', 'excerpt', 'joint_sources',
                  'scope', 'period', 'restriction', 'qualifiers', 'decision')
        yield dict(name=people[row['source']]['name'], **{k: row[k] for k in fields if k in row})


def _outline_hit(state, name):
    """大纲只提供线索，按当前事件序号追查。不得从未采用的提议中摘取内容。"""
    outline = check_outline(state)
    if outline.get('needs_review') or name not in outline['summary']:
        return None
    events = []
    for index, row in enumerate(state.get('events', [])):
        if row not in outline.get('events', []):
            continue
        fact = project_event(state, index, 'action')
        if fact.status == '可用' and (name in row['excerpt'] or any(name in p.name for p in fact.participants)):
            events.append(index + 1)
    return dict(summary=outline['summary'], events=events)


async def search_saved(db, project_id, query, *, lock=False):
    """限定章序及本章可读原词，按需查物件依据或候选位置。直达时也须匹配同一线索。"""
    if query.full_text:
        return dict(status='读取受限', reason='超出正式出处的正文需另获授权')
    single_target = bool(query.chapter_indices and len(query.chapter_indices) == 1)
    if not query.chapter_indices or (query.event and not single_target) or sum((
            query.outline, query.item_evidence, bool(query.event))) > 1:
        return dict(status='查询失败')
    stmt = select(Chapter).where(
        Chapter.project_id == project_id, Chapter.index.in_(query.chapter_indices)).order_by(Chapter.index)
    chapters = (await db.scalars(stmt.with_for_update() if lock else stmt)).all()
    # 续页重新检查每一章，绑定整个已授权范围，避免换章或版本变化后发生错位。
    basis = []
    for chapter in chapters:
        if chapter.project_id != project_id or not await allows_chapter(db, chapter, "read"):
            return dict(status='读取受限')
        revision, state = await _saved(db, chapter, lock)
        basis.append((chapter.id, chapter.index, revision, state))
    return _saved_page(project_id, query, basis)


def _saved_page(project_id, query, basis):
    """先核对续页条件，再在完整判断之间划页。"""
    scope = [project_id, query.model_dump(exclude={'cursor'}), basis]
    offset = 0
    if query.cursor:
        prefix = query.cursor.partition('-')[0]
        if not prefix.isascii() or not prefix.isdigit() or query.cursor != cursor(scope, int(prefix)):
            return dict(status='引用失效')
        offset = int(prefix)
    limit = offset + (query.page_size or 10)
    items = []
    available = False
    for chapter_id, chapter_index, revision, state in basis:
        if len(items) > limit:
            break
        if state is None:
            continue
        if query.outline:
            if state.get('outline'):
                available = True
                if hit := _outline_hit(state, query.name):
                    items.append(dict(chapter_id=chapter_id, chapter_index=chapter_index, revision=revision, **hit))
            continue
        if query.item_evidence:
            available |= bool(state.get('events') or state.get('relations'))
            remaining = limit - len(items)
            evidence = islice(_item_evidence(state, query.name), remaining + 1)
            items.extend(dict(chapter_id=chapter_id, chapter_index=chapter_index, revision=revision, **item)
                         for item in evidence)
            continue
        for index in range(len(state.get('events', []))):
            fact = project_event(state, index, 'action')
            if fact.status != '可用':
                continue
            available = True
            if query.event and index + 1 != query.event:
                continue
            if query.name not in fact.sources[0].excerpt and not any(query.name in p.name for p in fact.participants):
                continue
            row = dict(chapter_id=chapter_id, chapter_index=chapter_index, event=index + 1,
                       revision=revision, action=fact.action)
            if query.event:
                return dict(status='完整', **row, source=_event_source(fact, state['events'][index]))
            items.append(row)
            if len(items) > limit:
                break
    if len(items) > limit:
        return dict(status='仍有剩余', items=items[offset:limit], next_cursor=cursor(scope, limit))
    return dict(status='完整' if items else '范围内无匹配' if available else '资料未建立', items=items[offset:])
