"""从已保存且未关联的章内身份建立项目档案。创建、关联和各项出处共同提交。"""
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select

from app.core.story_attributes import attributes
from app.models.story_evidence import StoryChapterSource
from app.models.studio_projects import ChapterHistory
from app.schemas.studio.story_identities import AliasCondition, StoryWrite
from app.services.chapters import history
from app.services.chapters.confirmation_review import digest
from app.services.chapters.identity_clues import current_clues
from app.services.chapters.project_differences import _context
from app.services.chapters.role_changes import assignment_options
from app.services.studio.story_identities import ProjectStoryGraph


class IdentityValue(BaseModel):
    """按原文位置区分条件不同的称谓。"""
    field: str
    value: str
    start: int
    excerpt: str
    conditions: dict[str, str] = {}


class IdentityProposal(BaseModel):
    """姓名、类型及其必填项随身份建立，其他值需逐项选择。"""
    token: str
    owner: str
    name: str
    kind: str | None
    category: str | None
    start: int
    excerpt: str
    options: list[IdentityValue]

    @property
    def id(self):
        """新身份预览时用令牌代替尚未分配的项目编号。"""
        return self.token

    @property
    def attributes(self):
        """关系两端的最低辨认资料。"""
        return dict(kind=self.kind, display_name=self.name)


class CreateIdentity(BaseModel):
    """只提交本次预览中的序号，不能附加未经核对的属性。"""
    model_config = ConfigDict(extra='forbid')
    token: str = Field(pattern='^[0-9a-f]{64}$')
    selected: list[int] = Field(max_length=255, strict=True)


def _options(person, text):
    values = person.get('attributes') or {}
    fields = attributes(values.get('kind'))
    for alias in person.get('aliases', []):
        if not alias.get('needs_review') and text[alias['start']:alias['end']] == alias['excerpt']:
            yield IdentityValue(field='aliases', value=alias['excerpt'], start=alias['start'],
                                excerpt=alias['excerpt'], conditions=_context(alias.get('conditions')))
    for field, entries in values.items():
        if field not in fields or fields[field].required or field == 'aliases':
            continue
        for value in entries if isinstance(entries, list) else [entries]:
            if fields[field].accepts(value):
                yield IdentityValue(field=field, value=value, start=person['start'], excerpt=person['excerpt'])


async def proposals(db, chapter):
    """只从正式章史投影，待核的原关联不得借新建静默改派。"""
    record = await db.scalar(select(ChapterHistory).where(
        ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
    if not record or chapter.understanding_unsaved:
        return []
    state = record.content.get('understanding') or {}
    text = record.content['raw_text']
    used = {row['owner'] for key in ('project_matches', 'pending_project_matches') for row in state.get(key, [])}
    people = {row['id']: row for row in state.get('identities', [])}
    reading = state.get('identity_reading') or {}
    if await current_clues(db, chapter.project_id, reading.get('project_checks', [])):
        people.update({row['id']: row for row in reading.get('identities', [])})
    result = []
    for row in assignment_options(state, text):
        owner = row['owner']
        if row['kind'] != 'identity' or owner in used or owner not in people:
            continue
        person = people[owner]
        values = person.get('attributes') or {}
        result.append(IdentityProposal(
            token=digest([chapter.project_id, chapter.id, row, person]), owner=owner, name=row['name'],
            kind=values.get('kind'), category=values.get('category'), start=row['start'], excerpt=row['excerpt'],
            options=list(_options(person, text))))
    return result


def _write(proposal, selected):
    data = dict(display_name=proposal.name, kind=proposal.kind)
    if proposal.kind == 'other':
        data['category'] = proposal.category
    fields = attributes(proposal.kind)
    conditions = []
    try:
        for item in selected:
            if item.field == 'aliases':
                conditions.append(AliasCondition(**item.conditions))
            if fields[item.field].multiple:
                data.setdefault(item.field, []).append(item.value)
            else:
                data[item.field] = item.value
        return StoryWrite(request_id=uuid4(), expected_revision=0, attributes=data, alias_conditions=conditions)
    except ValidationError as error:
        raise HTTPException(422, '请核对身份类型、称谓和属性') from error


async def create(db, chapter, choice):
    """调用方已锁定项目和章节。关联沿用章内确认协议，登记关联后的正式章史位置。"""
    ids = await create_many(db, chapter, [choice])
    return next(iter(ids.values()))


async def create_many(db, chapter, choices):
    """同组身份使用同一份正式章史，避免恢复时出现只关联一端的中间版本。"""
    available = {row.token: row for row in await proposals(db, chapter)}
    keys = {row['owner']: row['key'] for row in assignment_options(chapter.understanding, chapter.raw_text)
            if row['kind'] == 'identity'}
    graph = ProjectStoryGraph(db, chapter.project_id)
    created = {}
    for choice in choices:
        proposal = available.pop(choice.token, None)
        if not proposal:
            raise HTTPException(409, '正式身份或关联已变更，请重新核对')
        if len(set(choice.selected)) != len(choice.selected) or any(
                i < 0 or i >= len(proposal.options) for i in choice.selected):
            raise HTTPException(422, '请选择不重复的正式属性')
        selected = [proposal.options[i] for i in choice.selected]
        person = await graph.submit(_write(proposal, selected), chapter_creation=True)
        created[proposal.owner] = person, proposal, selected
    matches = {keys[owner]: row[0].id for owner, row in created.items()}
    preview = await history.save(db, chapter, {'role_changes': {'project_matches': matches}},
                                 preview=True, readable_project=chapter.project_id)
    await history.save(db, chapter, {'role_changes': {'project_matches': matches,
                                                     'confirmation': preview['confirmation']}},
                       readable_project=chapter.project_id)
    history_id = await db.scalar(select(ChapterHistory.id).where(
        ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
    for person, proposal, selected in created.values():
        _sources(db, chapter, history_id, person, proposal, selected)
    await db.flush()
    return {owner: row[0].id for owner, row in created.items()}


def _sources(db, chapter, history_id, person, proposal, selected):
    aliases = iter(item for item in selected if item.field == 'aliases')
    for fact in person.facts:
        anchor = next(aliases) if fact.field == 'aliases' else proposal
        db.add(StoryChapterSource(
            project_id=chapter.project_id, request_id=person.request_id if fact.field == 'identity' else fact.id,
            fact_id=fact.id, chapter_id=chapter.id, history_id=history_id, owner=proposal.owner,
            start=anchor.start, end=anchor.start + len(anchor.excerpt)))
