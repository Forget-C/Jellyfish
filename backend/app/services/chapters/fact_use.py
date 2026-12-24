"""只投影指定章节、版本和事件的用途依据，不传递分析回包。"""
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import select

from app.models.studio_projects import ChapterHistory
from app.services.chapters.identity_clues import current_clues
from app.services.chapters.legacy_facts import recover_facts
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


async def read_use(db, chapter, use, index, purpose, person):
    """仅选最新正式记录，独立失效后不能回退旧版或借本章自动结果补齐。"""
    revision = None
    state, text = chapter.understanding, chapter.raw_text
    if use == 'saved':
        record = await db.scalar(select(ChapterHistory).where(
            ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
        if not record:
            return FactUse(status='无匹配')
        revision = record.id
        state, text = record.content.get('understanding'), record.content['raw_text']
    recovered, _ = recover_facts(state, text, [])
    state = recovered or {}
    checks = (state.get('identity_reading') or {}).get('project_checks', [])
    if checks and not await current_clues(db, chapter.project_id, checks):
        return FactUse(status='失效')
    return project_event(state, index, purpose, person).model_copy(update={'revision': revision})
