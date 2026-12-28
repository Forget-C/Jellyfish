"""章节正式保存与只读历史。"""
from copy import deepcopy
from datetime import datetime
from hashlib import sha256
from typing import Callable
from uuid import uuid4
import json

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app.services.studio.project_access import require_project

from app.services.studio.project_access import require_chapter
from app.services.chapters.legacy_facts import recover_facts
from app.services.chapters.fact_migration import migrate_facts
from app.services.chapters.reference_support import retain_support
from app.core.contracts.task import TERMINAL_TASK_STATUSES
from app.core.tenant_access import flush_request, request_initiator
from app.models.task import Task
from app.services.chapters.analysis_scope import automatic_classification, gaps, withdrawal_conflict
from app.models.studio_projects import Chapter, ChapterHistory, ChapterSaveReceipt, PlanDeliveryReceipt, Project, ShootingPlan
from app.schemas.studio.projects import ChapterRead, ChapterUpdate
from app.schemas.structured_script import ScriptGuidance, AdoptedScript
from app.services.common import (create_and_refresh, ensure_not_exists, entity_already_exists, entity_not_found,
                                 flush_and_refresh, get_or_404, patch_model)
from app.schemas.source_explanations import PRONOUNS, SourceExplanation
from app.services.chapters.identity_changes import apply_changes
from app.services.chapters.relation_decisions import apply_relation_decisions, review_support
from app.services.chapters.explanations import storyboard_explanations, validate_explanations
from app.services.chapters.revision import relocate
from app.services.chapters.project_recommendations import recommend
from app.services.chapters.role_changes import apply_roles, assignment_options, match_project, plan_choices, recheck_restored_matches
from app.services.chapters.source_lookup import summarize

trace_script_save: Callable[[str], None] | None = None
trace_outline_save: Callable[..., None] | None = None


class ChapterContent(BaseModel):
    """可恢复的完整内容，不包含排序、状态与画布信息。"""
    title: str
    raw_text: str
    condensed_text: str
    source_explanations: list[SourceExplanation]
    understanding: dict | None
    manual_decisions: list[dict]
    script_guidance: list[ScriptGuidance] | None = None
    structured_script: AdoptedScript | None = None


class ChapterRecord(ChapterContent):
    """一次正式保存的只读记录。"""
    id: int
    saved_at: datetime
    saved_by: str | None = None
    restored_from: int | None = None
    decided_by: str | None = None
    initiated_by: list[str] = []


def content(chapter: Chapter) -> ChapterContent:
    """缺少分析的章节仅保留已有内容。"""
    return ChapterContent(title=chapter.title, raw_text=chapter.raw_text, condensed_text=chapter.condensed_text,
                          source_explanations=chapter.source_explanations or [], understanding=chapter.understanding,
                          script_guidance=chapter.script_guidance,
                          manual_decisions=chapter.manual_decisions or [], structured_script=chapter.structured_script)


async def archive(db, chapter: Chapter, previous: ChapterContent | None = None, *,
                  restored_from=None, decision=False, initiators=()):
    """与正式章节写入同一事务。"""
    current = content(chapter)
    if previous == current:
        return
    if previous is not None and await db.scalar(select(ChapterHistory.id).where(
            ChapterHistory.chapter_id == chapter.id).limit(1).with_for_update()) is None:
        db.add(ChapterHistory(chapter_id=chapter.id, content=previous.model_dump(mode='json')))
    # 署名只写入历史快照，不属于可恢复的 ChapterContent，也不参与实质内容比较。
    saver = request_initiator(db)
    snapshot = current.model_dump(mode='json')
    snapshot.update(saved_by=saver, restored_from=restored_from, decided_by=saver if decision else None,
                    initiated_by=list(dict.fromkeys(user for user in initiators if user)))
    record = ChapterHistory(chapter_id=chapter.id, content=snapshot)
    db.add(record)
    await db.flush()
    if previous is not None:
        from app.services.chapters.story_citations import maintain_sources
        await maintain_sources(db, record, chapter.project_id)


def _recover_record(row):
    data = ChapterRecord(id=row.id, saved_at=row.created_at, **row.content)
    data.understanding, data.manual_decisions = recover_facts(
        data.understanding, data.raw_text, data.manual_decisions)
    return data


async def records(db, chapter_id: str) -> list[ChapterRecord]:
    """最新的保存记录排在前面。"""
    rows = await db.scalars(select(ChapterHistory).where(
        ChapterHistory.chapter_id == chapter_id).order_by(ChapterHistory.id.desc()))
    return [_recover_record(row) for row in rows]


async def last_restoration(db, chapter_id):
    """同秒恢复、正文相同也须区分恢复前后受理的分析。"""
    return await db.scalar(select(ChapterHistory.id).where(
        ChapterHistory.chapter_id == chapter_id,
        ChapterHistory.content['restored_from'].as_integer() > 0,
    ).order_by(ChapterHistory.id.desc()).limit(1))


async def draft_record(db, chapter_id: str, record_id: int) -> ChapterRecord:
    """历史记录与本章必须同时匹配，恢复到本机不创建新记录。"""
    row = await db.scalar(select(ChapterHistory).where(
        ChapterHistory.chapter_id == chapter_id, ChapterHistory.id == record_id))
    if row is None:
        raise HTTPException(404, '章节保存记录不存在')
    return _recover_record(row)


def apply_classifications(update: dict, chapter: Chapter | None = None):
    """仅替换本次提交的分类，保留理解的其他内容。"""
    items = update.pop('source_classifications', None)
    current = chapter.source_classifications if chapter else []
    if items is None or items == current:
        return
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    previous = {item['id']: item for item in current}
    if len({item['id'] for item in items}) != len(items):
        raise HTTPException(422, '分类编号不能重复')
    for item in items:
        uses = item['keep'] + item['exclude']
        if len(uses) != len(set(uses)):
            raise HTTPException(422, '分类用途重复或冲突')
        old = previous.get(item['id'])
        if item == old or (old and item == dict(old, needs_review=True)):
            continue  # 改稿后保留旧引文供核对，禁止新增错位引文。
        # 自动分类经人工更改用途或判断后，后续重分析按人工分类保护。单纯改稿平移不改变来源。
        if old and automatic_classification(item) and any(
                old.get(key) != item.get(key) for key in ('category', 'marker', 'scope', 'question', 'keep', 'exclude')):
            item['id'] = 'manual-' + item['id']
        start, end = item['start'], item['end']
        if not 0 <= start < end <= len(text) or text[start:end] != item['excerpt'] or not item['excerpt'].strip():
            raise HTTPException(422, '分类范围与原文摘录不匹配')
    understanding = dict(update.get('understanding', chapter.understanding if chapter else None) or {})
    if items:
        understanding['classifications'] = items
    else:
        understanding.pop('classifications', None)
    if understanding.get('analyzed') and any(gaps(text, items, [[0, len(text)]])):
        understanding['needs_update'] = True
    update['understanding'] = understanding or None


def validate_mention(item, text, previous):
    """改稿后原有出处留待核对，新位置必须与原文一致。"""
    start, end, excerpt = item['start'], item['end'], item['excerpt']
    if (start, end, excerpt) in previous:
        return
    if not 0 <= start < end <= len(text) or text[start:end] != excerpt:
        raise HTTPException(422, '提及范围与原文摘录不匹配')
    if not excerpt.strip() or excerpt.strip() in PRONOUNS:
        raise HTTPException(422, '请选择姓名、称谓或可辨认的描述')


def validate_targets(ref, owner, identities):
    """指向和排除只能引用本章身份，不能用确定集合表示备选。"""
    targets = ref.get('targets', [owner])
    combined = targets + ref.get('excluded', [])
    if len(set(combined)) != len(combined) or not set(combined) <= identities:
        raise HTTPException(422, '指向或排除身份重复、冲突或不存在')
    certainty = ref.get('certainty', '已确定')
    if (certainty in ('未知', '有意留白')) != (not targets):
        raise HTTPException(422, '指代目标与确定程度不符')
    if certainty == '多候选' and len(targets) < 2:
        raise HTTPException(422, '多候选需至少两个身份')
    if ref.get('scope') == '群体本身' and len(targets) != 1:
        raise HTTPException(422, '请选择一个群体身份')
    if ref.get('scope') == '部分成员未知' and (not targets or certainty == '多候选'):
        raise HTTPException(422, '请指定已知成员')
    if ref.get('concealed') and certainty not in ('已确定', '有倾向'):
        raise HTTPException(422, '暂不揭示需指定身份')


def validate_references(item, old, text, identities):
    """旧注解随改稿留存，新注解及新增证据必须逐处匹配。"""
    def key(row):
        return row['start'], row['end'], row['excerpt']

    previous = {key(row): row for row in (old or {}).get('references', [])}
    # 重新绑定指代后，旧证据仍须能追溯到同一身份，且只能作为待复核摘录保留。
    citations = {key(row) for ref in previous.values() for row in ref.get('evidence', [])}
    seen = set()
    for ref in item.get('references', []):
        validate_targets(ref, item["id"], identities)
        anchor = key(ref)
        if anchor in seen:
            raise HTTPException(422, '同一身份的指代注解重复')
        seen.add(anchor)
        saved = previous.get(anchor, {})
        known = {key(row) for row in saved.get('evidence', [])}
        for row in ([ref] if not saved else []) + ref.get('evidence', []):
            start, end, excerpt = key(row)
            if row is not ref and (key(row) in known or (row.get('needs_review') and key(row) in citations)):
                continue
            if end > len(text) or not excerpt.strip() or text[start:end] != excerpt:
                raise HTTPException(422, '指代或依据与原文不匹配')


def propagate_uncertainty(items):
    """引用另一处注解的精确选段时，逐层传递尚未解决的歧义。"""
    def anchor(ref):
        return ref['start'], ref['end'], ref['excerpt']

    pending = []
    dependents = {}
    for item in items:
        for ref in item.get('references', []):
            if ref.get('certainty', '已确定') != '已确定' or ref.get('scope') == '部分成员未知':
                pending.append(anchor(ref))
            for citation in ref.get('evidence', []):
                dependents.setdefault(anchor(citation), []).append(ref)
    unresolved = set(pending)
    while pending:
        for ref in dependents.pop(pending.pop(), []):
            if retain_support(ref, lambda item: anchor(item) in unresolved):
                continue
            if ref.get('certainty', '已确定') == '已确定':
                ref['certainty'] = '有倾向'
                pending.append(anchor(ref))
                unresolved.add(anchor(ref))


def apply_identities(update: dict, chapter: Chapter | None = None):
    """只改人工身份，沿用本次提交中已经处理的选段分类。"""
    items = update.pop('source_identities', None)
    current = chapter.source_identities if chapter else []
    if items is None or items == current:
        return
    identities = {item['id'] for item in items}
    if len(identities) != len(items):
        raise HTTPException(422, '故事身份编号不能重复')
    text = update.get('raw_text', chapter.raw_text if chapter else '')
    previous = {row['id']: row for row in current}
    for item in items:
        if not item['name'].strip() or not item['id'].strip():
            raise HTTPException(422, '故事身份名称和编号不能为空')
        old = previous.get(item['id'])
        if old and old.get('attributes') and 'attributes' not in item:
            raise HTTPException(422, f"故事身份 {item['id']} 缺少已有属性，请保留主类型或明确设为待定")
        validate_references(item, old, text, identities)
        validate_mention(item, text, {(old['start'], old['end'], old['excerpt'])} if old else set())
        previous_mentions = {(row['start'], row['end'], row['excerpt'])
                             for row in old.get('aliases', [])} if old else set()
        for alias in item.get('aliases', []):
            validate_mention(alias, text, previous_mentions)
    understanding = dict(update.get('understanding', chapter.understanding if chapter else None) or {})
    if items:
        propagate_uncertainty(items)
        understanding['identities'] = items
    else:
        understanding.pop('identities', None)
    update['understanding'] = understanding or None


def _reference_additions(original, submitted, result):
    """只允许在逐处分析的完整输入之上追加人工身份和指代，不能借同编号替换自动身份。"""
    current = {row['id']: row for row in submitted}
    for row in original:
        item = current.pop(row['id'], None)
        if not item or {**item, 'references': []} != {**row, 'references': []}:
            return False
        if any(ref not in item.get('references', ()) for ref in row.get('references', ())):
            return False
    for row in (result.get('identity_reading') or {}).get('identities', []):
        item = current.get(row['id'])
        if item and any(item.get(key) != row.get(key) for key in ('name', 'excerpt', 'start', 'end', 'attributes')):
            return False
    return True


async def verify_reading(db, project_id, readable_project, reading):
    """预览不能替代正式采用时在同一事务内重读引用。"""
    from app.services.chapters.identity_clues import current_clues

    if checks := reading.get('project_checks'):
        if project_id != readable_project or not await current_clues(db, project_id, checks, lock=True):
            raise HTTPException(409, '身份查证依据已变化，请核对后重新提交')


def _uses_fact_identity(state, previous, update, reading):
    """只复核新增或本次人工处理的事实所引用的自动身份，不阻塞独立手改。"""
    automatic = {person['id'] for person in reading.get('identities', [])}
    decisions = [row for item in update.get('relation_decisions') or [] for row in item['evidence']]
    for group in ('events', 'relations'):
        for row in state.get(group, []):
            if row not in decisions and row in previous.get(group, []):
                continue
            if (row.get('source') in automatic or row.get('target') in automatic
                    or any(person.get('identity_id') in automatic for person in row.get('participants', []))):
                return True
    return False


def uses_reading(update, state, text, reading):
    """自动清单共用一次查证。独立的人工归属不因其他候选失效而阻塞。"""
    automatic = {person['id'] for person in reading.get('identities', [])}
    previous = {item['id']: item for item in state.get('identities', [])}
    for item in update.get('source_identities') or []:
        old = previous.get(item['id'], {})
        if item['id'] in automatic and not old:
            return True
        if any(automatic.intersection(ref.get('targets', [])) and ref not in old.get('references', [])
               for ref in item.get('references', [])):
            return True
    if any(item['source'] in automatic for item in update.get('identity_changes') or []):
        return True
    roles = update.get('role_changes') or {}
    if (roles.get('reviews') or roles.get('review') or roles.get('reassignment')
            or automatic.intersection(roles.get('edits', {}))):
        return True
    keys = set(roles.get('selections') or ()) | set(roles.get('project_matches') or {})
    return bool(keys) and any(
        row['owner'] in automatic and row['key'] in keys
        for option in assignment_options(state, text) for row in [option, *option.get('fields', [])]
    )


async def adopt_draft_analysis(db, values, chapter=None, readable_project=None):
    """核对归属和全部依据，拒绝把其他稿件或过期任务的结果标记为当前理解。"""
    from app.services.chapters.analysis import basis, merge_reading
    from app.services.task_service import require_task_initiator

    receipt = values.pop('draft_analysis', None)
    if not receipt:
        return
    task = await db.get(Task, receipt['task_id'])
    if not task or task.target_removed or task.target_type != 'chapter_draft_analysis' or task.status != 'succeeded':
        raise HTTPException(409, '草稿分析不可用')
    # 升级前任务不能凭历史成功状态取得当前使用资格。
    if task.is_legacy or not task.result or not task.input_snapshot.get('agent_input') or task.input_snapshot['agent_input'].get('script_basis'):
        raise HTTPException(409, '草稿分析不可用')
    draft_id = str(receipt['draft_id'])
    project_id = values.get('project_id', chapter.project_id if chapter else None)
    require_task_initiator(db, task)
    if (task.project_id != project_id or task.result['draft_id'] != draft_id
            or task.result['chapter_id'] != (chapter.id if chapter else None)
            or (not chapter and values['id'] != draft_id)):
        raise HTTPException(409, '草稿分析归属不符')
    if task.input_snapshot.get('chapter_batch'):
        from app.services.chapters.batch_review import adopt
        if not chapter or values.keys() - {'understanding'}:
            raise HTTPException(409, '批次核对请单独保存')
        values['understanding'] = await adopt(db, chapter, task)
        return
    if chapter and task.input_snapshot.get('last_restoration') != await last_restoration(db, chapter.id):
        raise HTTPException(409, '本章已恢复历史，请重新核对分析')
    inputs = task.input_snapshot['agent_input']
    reading = task.result.get('identity_reading') or {}
    uses_facts = inputs.get('facts_only') or inputs.get('outline_only')
    if uses_facts:
        reading = inputs.get('prior', {})
    await verify_reading(db, project_id, readable_project, reading)
    candidate = Chapter(raw_text=values.get('raw_text', chapter.raw_text if chapter else ''),
                        source_explanations=values.get('source_explanations', chapter.source_explanations if chapter else []),
                        manual_decisions=chapter.manual_decisions if chapter else [],
                        understanding={'classifications': inputs['classifications'],
                                       'identities': values.get('source_identities', chapter.source_identities if chapter else []) or []})
    additions = inputs.get('references_only') and candidate.source_identities != inputs['identities']
    if additions:
        if not _reference_additions(inputs['identities'], candidate.source_identities, task.result):
            raise HTTPException(409, '草稿分析与当前章节内容不符')
        candidate.understanding['identities'] = inputs['identities']
    # 建议和授权范围只约束本次执行，不进入章节事实。
    expected = basis(candidate, chapter)
    if uses_facts:
        from app.services.chapters.story_analysis import draft_fact_basis, fact_basis
        previous_id = task.input_snapshot.get('agent_request', {}).get('previous_task_id')
        if previous_id:
            previous = await db.get(Task, previous_id)
            expected.prior = draft_fact_basis(previous.result, chapter, candidate.raw_text,
                                              outline=inputs.get('outline_only'))
        elif chapter and chapter.raw_text == candidate.raw_text:
            expected.prior = fact_basis(chapter.understanding or {}, outline=inputs.get('outline_only'))
        else:
            expected.prior = {}
    if inputs.get('references_only'):
        if chapter and chapter.raw_text == candidate.raw_text:
            from app.services.chapters.reference_reading import previous_references
            if roles := previous_references(chapter.understanding or {}).get('story_roles'):
                expected.prior['story_roles'] = roles
        for key in ('identity_reading', 'references', 'counterevidence', 'participants', 'source_mentions'):
            if key in inputs.get('prior', {}):
                expected.prior[key] = inputs['prior'][key]
    if (inputs.get('identity_only') or uses_facts) and inputs.get('clue_project'):
        expected.clue_project = project_id
    if inputs.get('identity_only') and 'identity_reading' in inputs.get('prior', {}):
        expected.prior['identity_reading'] = inputs['prior']['identity_reading']
        if confirmed := (values.get('understanding', chapter.understanding if chapter else None) or {}).get('confirmations'):
            expected.prior['confirmations'] = confirmed
    if (expected.model_dump(mode='json') != {
            key: value for key, value in inputs.items() if key not in ('suggestion', 'authorized', 'fact_target', 'classification_only', 'identity_only', 'references_only', 'facts_only', 'outline_only')}
            or task.result['classifications'] != values.get('source_classifications')):
        raise HTTPException(409, '草稿分析与当前章节内容不符')
    current = values.get('understanding', chapter.understanding if chapter else None)
    if withdrawal_conflict(current or {}, task.result.get('identity_reading') or {}):
        raise HTTPException(409, '旧身份存在人工确认或关联，请先核对')
    if uses_facts:
        values['understanding'] = {**(current or {}), **{key: task.result[key] for key in
            ('identity_reading', 'source_mentions', 'references', 'mention_issues', 'reference_progress',
             'events', 'relations', 'fact_waits', 'features', 'mentions', 'outline') if key in task.result}}
        if task.result.get('classification_progress'):
            values['understanding']['analyzed'] = True
        return
    if task.result.get('outline'):
        current = {**(current or {}), **{key: task.result[key] for key in
                   ('outline', 'events', 'relations', 'fact_waits') if key in task.result}}
    if inputs.get('references_only'):
        current = {**(current or {}), 'references': task.result['references'],
                   'source_mentions': task.result.get('source_mentions', []),
                   'reference_progress': task.result.get('reference_progress'),
                   'mention_issues': task.result.get('mention_issues', [])}
        if additions:
            # 保留原始判断备查，所改位置和引用它的判断均重新核对。
            original = {row['id']: row.get('references', []) for row in inputs['identities']}
            affected = {(ref['start'], ref['end']) for row in values.get('source_identities') or []
                        for ref in row.get('references', []) if ref not in original.get(row['id'], [])}
            current['references'] = review_passages(current['references'], candidate.raw_text, affected)
        if not task.result.get('classification_progress'):
            if reading := task.result.get('identity_reading'):
                current['identity_reading'] = reading
            values['understanding'] = current
            return
    if reading := task.result.get('identity_reading'):
        current = {**(current or {}), 'identity_reading': reading}
        if inputs.get('identity_only') and not task.result.get('classification_progress'):
            values['understanding'] = current
            return
    values['understanding'] = {**(current or {}), 'analyzed': True}
    if any(gaps(inputs['raw_text'], task.result['classifications'], [[0, len(inputs['raw_text'])]])):
        values['understanding']['needs_update'] = True
    else:
        values['understanding'].pop('needs_update', None)
    if inputs.get('classification_only') and not task.input_snapshot.get('agent_request', {}).get('previous_task_id'):
        return
    spans = inputs.get('authorized', [])
    if task.input_snapshot.get('agent_request', {}).get('previous_task_id'):
        spans = []  # 任务已合并同一份草稿的旧结果。
    result = deepcopy(task.result)
    if additions:
        result['references'] = current['references']
    merge_reading(values['understanding'], result, spans,
                  inputs['identities'], inputs['raw_text'], False)


def review_references(chapter, update, understanding):
    """只调整逐处指代时保留独立的自动判断，已采用的位置不再重复显示。"""
    old = {row['id']: row for row in chapter.source_identities or []}
    current = {row['id']: row for row in update.get('source_identities', chapter.source_identities) or []}

    def meaning(row):
        return {key: value for key, value in row.items()
                if key not in ('references', 'start', 'end', 'source_version') and value}

    def reference_basis(row):
        # 单独调整剧情事实的读写用途，不改变同处代词的身份依据。
        return meaning({key: [use for use in value if use != '剧情事实'] if key in ('keep', 'exclude') else value
                        for key, value in row.items()})

    renamed = {key for key, row in old.items() if key in current and current[key]['name'] != row['name']}
    changed = {key for key, row in old.items() if key not in current
               or meaning(dict(current[key], name=row['name'])) != meaning(row)}
    # 有明确依赖清单时按解释身份核对；旧判断仍按原文覆盖范围保守复核。
    notes = {}
    spans = []
    for key in ('source_explanations', 'source_classifications'):
        if key not in update:
            continue
        previous = {row['id']: row for row in getattr(chapter, key) or []}
        submitted = {row['id']: row for row in update[key] or []}
        for name in previous.keys() | submitted.keys():
            compare = reference_basis if key == 'source_classifications' else meaning
            if compare(previous.get(name, {})) != compare(submitted.get(name, {})):
                if key == 'source_explanations':
                    notes[name] = submitted.get(name) or previous[name]
                else:
                    spans.append(submitted.get(name) or previous[name])

    def impacted(ref):
        dependencies = ref.get('explanation_ids')
        if dependencies and notes.keys() & set(dependencies):
            return True
        ranges = spans if dependencies is not None else [*spans, *notes.values()]
        # 纯改名仅沿用已确定的单一成员指代。群体范围和不确定指代仍须复核。
        targets = ref.get('targets', [])
        if renamed.intersection(targets) and not (
                len(targets) == 1 and ref.get('scope', '成员') == '成员' and ref.get('certainty') == '已确定'):
            return True
        return changed.intersection(targets) or any(
            span.get('start') is None or (span['start'] < row['end'] and row['start'] < span['end'])
            for span in ranges for row in (ref, *ref.get('evidence', [])))

    def positions(items):
        return {(ref['start'], ref['end']): ref for item in items.values() for ref in item.get('references', [])}

    before, after = positions(old), positions(current)
    affected = {key for key in before.keys() | after.keys() if before.get(key) != after.get(key)}
    remaining = [ref for ref in understanding['references'] if (ref['start'], ref['end']) not in after]
    affected.update((ref['start'], ref['end']) for ref in remaining if impacted(ref))
    return review_passages(remaining, update.get('raw_text', chapter.raw_text), affected)


def review_passages(rows, text, affected=None):
    """按原段落核对事件、特征和逐层引用。任何失效原句只影响引用它的判断。"""
    def stale(row):
        start = row.get('passage_start', row['start'])
        return row.get('needs_review') or not text.startswith(row['excerpt'], start)

    direct = set(affected or ())
    affected = direct.copy()
    result = [dict(row) for row in rows]
    while True:
        changed = False
        for row in result:
            if stale(row) or (row['start'], row['end']) in direct or not retain_support(
                    row, lambda c: stale(c) or (c['start'], c['end']) in affected):
                row['needs_review'] = True
                key = row['start'], row['end']
                if key not in affected:
                    affected.add(key)
                    changed = True
        if not changed:
            return result


def recheck_mentions(rows, text, identities, previous):
    """失去一条依据先找原位的独立支持。只有归属改变才沿唯一提及继续回溯。"""
    protected = {(ref['start'], ref['end']): (ref, person['id'])
                 for person in identities for ref in person.get('references', [])}
    people = {person['id']: person for person in identities}
    removed = {person['id'] for person in previous} - people.keys()
    changed = []
    result = []
    dependents = {}
    for original in rows:
        row = dict(original)
        result.append(row)
        if row.get('needs_review'):
            changed.append(row['excerpt'])
            continue
        start, end = row['start'], row['end']
        if text[start:end] != row['excerpt']:
            row['needs_review'] = True
            changed.append(row['excerpt'])
            continue
        if not row.get('evidence'):
            if any(c.get('needs_review') for c in row.get('clues', [])):
                row['needs_review'] = True
            continue
        if row.get('target') not in people:
            dependents.setdefault(row.get('target'), []).append(row)
        clues = row.get('clues', [])
        support = row['evidence'] if row['evidence'] in text else None
        if clues:
            valid = [c for c in clues if not c.get('needs_review') and text[c['start']:c['end']] == c['quote']]
            support = next((c['quote'] for c in valid if c['kind'] in ('直接', '间接')), None)
            row['clues'] = valid
        person = people.get(row['identity_id'])
        ref, owner = protected.get((start, end), ({}, None))
        redirected = owner and row['identity_id'] not in ref.get('targets', [owner])
        excluded = row['identity_id'] in ref.get('excluded', [])
        stale = person and (person.get('needs_review') or text[person['start']:person['end']] != person['excerpt'])
        if redirected or excluded or row['identity_id'] in removed or stale:
            support = None
        if support != row['evidence']:
            if support:
                row.update(evidence=support, question='原依据失效，其他独立依据仍成立，停止回溯')
            else:
                reason = '人工指向改变，停止自动关联' if redirected else '原依据失效，身份待定'
                row.update(identity_id=f'auto-{start}-{end}', name=row['excerpt'], evidence=None,
                           question='人工排除原归属，停止关联' if excluded else reason)
                changed.append(row['excerpt'])
    while changed:
        for row in dependents.pop(changed.pop(), []):
            if row.get('evidence'):
                row.update(identity_id=f"auto-{row['start']}-{row['end']}", name=row['excerpt'],
                           evidence=None, question=f"所依赖的{row['target']}归属失效，身份待定")
                changed.append(row['excerpt'])
    return result


def formal_summary(outline):
    """检索只看概述自身的依据，附属线索单独待核对。"""
    return '' if outline.get('needs_review') else outline['summary']


def apply_outline_edit(values, chapter=None):
    """按正式章、历史恢复稿或已核验草稿中的原顺序编辑，禁止替换出处。"""
    edit = values.pop('outline_edit', None)
    if not edit:
        return
    state = values.get('understanding', chapter.understanding if chapter else None) or {}
    outline = state.get('outline')
    if not outline or outline != edit['original']:
        raise HTTPException(409, '大纲依据已变化，请重新核对')
    if any(not text.strip() for text in edit['items']):
        raise HTTPException(422, '大纲内容不能为空')
    result = deepcopy(outline)
    positions = edit.get('adopt', [])
    selected = set(positions)
    rows = [result, *result.get('items', [])]
    if len(selected) != len(positions) or not selected.issubset(range(len(rows))):
        raise HTTPException(422, '请选择有效的大纲范围')
    for index in selected:
        row = rows[index]
        proposal = row.get('proposal')
        if not proposal or proposal.get('needs_review'):
            raise HTTPException(422, '请选择有效的大纲建议')
        if not selected.issuperset(row.get('proposal_group', [])):
            raise HTTPException(422, '请一并核对关联的大纲建议')
        items = row.get('items')
        row.clear()
        row.update(proposal)
        if items is not None and 'items' not in proposal:
            row['items'] = items
    if len(result.get('items', [])) != len(edit['items']):
        raise HTTPException(409, '大纲依据已变化，请重新核对')
    if result['summary'] != edit['summary']:
        result.update(summary=edit['summary'], manual=True)
    for row, text in zip(result.get('items', []), edit['items'], strict=True):
        if row['text'] != text:
            row.update(text=text, manual=True)
    values['understanding'] = dict(state, outline=result)


def check_script_participants(script: dict, understanding: dict):
    """正式采用前核实本章身份与角色归属，优先使用已调整的阶段。"""
    reading = understanding.get('identity_reading') or {}
    people = [*understanding.get('identities', []), *reading.get('identities', [])]
    groups = understanding.get('story_roles') or {}
    roles = {
        person['id']: {role['id'] for role in groups.get(person['id'], person).get('roles', [])
                       if not role.get('needs_review')}
        for person in people if not person.get('needs_review')
    }
    for index, scene in enumerate(script['scenes'], 1):
        for member in scene.get('participants', []):
            if member.get('object_id') is not None:
                continue
            options = roles.get(member['identity_id'])
            role = member.get('role_id')
            if options is None or (role is not None and role not in options):
                raise HTTPException(422, f'第 {index} 场 · {member["name"]} · 参与者身份或适用角色已变化，请重新核对。')


def _check_pending_participants(script, original):
    """仅可保留完整原项与已有明确指向，不能把候选身份当作已确定的人选。"""
    pending = {row['target'] for row in script['conversion'].get('pending_participants', [])}
    if not pending:
        return

    def entries(draft):
        for index, scene in enumerate(draft['scenes'], 1):
            people = {p['id']: (p.get('identity_id'), p.get('role_id')) for p in scene['participants']}
            for item in scene['items']:
                if item['id'] in pending:
                    yield item['id'], (index, item['kind'], item['text'], item['attributes'],
                                       [people[key] for key in item['participant_ids']])

    prior = dict(entries(original))
    removed = {item['id'] for row in script['removals'] for item in row['scene']['items']}
    for key, (index, *content) in entries(script):
        if key not in prior or tuple(content) != prior[key][1:]:
            raise HTTPException(422, f'第 {index} 场 · 未决项须保留原句和已确定的参与者，请核对指代。')
        pending.remove(key)
    if pending - removed:
        raise HTTPException(422, '请核对未决项缺口及删减决定。')


def retain_script_identities(script, state, previous=None):
    """以采用时可核实的全文清单为准，旧转换回执不得套用另一稿的身份。"""
    text = script['source_text']
    if previous and script.get('conversion') and previous.get('conversion') == script['conversion']:
        script['identity_basis'] = previous.get('identity_basis')
        return
    reading = state.get('identity_reading') or {}
    people = [*state.get('identities', []), *reading.get('identities', [])]
    rows = [row for row in assignment_options(state, text) if row['kind'] == 'identity']
    groups = state.get('story_roles') or {}
    people_by_id = {person['id']: person for person in people}
    for row in rows:
        row.pop('fields', None)
        group = groups.get(row['owner'], people_by_id[row['owner']])
        row['roles'] = [role for role in group.get('roles', []) if not role.get('needs_review')]
    complete = (reading.get('complete') and len(rows) == len(people)
                and (people or not reading.get('questions')))
    status = 'confirmed' if all(row['confirmed'] for row in rows) else 'pending'
    prior = (previous or {}).get('identity_basis') or {}
    if complete and previous and previous['source_text'] == text and prior.get('status') == 'confirmed':
        if [r['key'] for r in prior['assignments']] == [r['key'] for r in rows]:
            status = 'confirmed'
    script['identity_basis'] = dict(status=status if complete else 'missing', assignments=rows)


async def _confirm_script_identities(db, chapter, keys, update):
    """单独确认留存清单，不采纳未提交理解，不重写已有记录。"""
    script = chapter.structured_script or {}
    basis = script.get('identity_basis') or {}
    if update or chapter.understanding_unsaved:
        raise HTTPException(422, '请先单独保存原文与理解，再确认剧本身份。')
    if basis.get('status') != 'pending' or keys != [row['key'] for row in basis['assignments']]:
        raise HTTPException(409, '剧本身份依据不足或已经变化，请重新核对。')
    previous = content(chapter)
    chapter.structured_script = dict(script, identity_basis=dict(basis, status='confirmed'))
    await flush_and_refresh(db, chapter)
    await archive(db, chapter, previous, decision=True)


async def _adopt_script(db, chapter, script, update, *, creation=None):
    """转换依据只允许沿用已采用记录，或使用本章当前版本的真实任务交付。"""
    from app.services.task_service import require_task_initiator

    from app.services.structured_script.rewrite import verify_revisions

    confirmed = update.pop('confirm_script_basis', False)
    source = update.get('raw_text', chapter.raw_text)
    if not source or not source.strip():
        raise HTTPException(422, '请先正式保存章节原文或故事设定，再保存剧本。')
    if update.get('restore_record_id'):
        raise HTTPException(422, '请先恢复章节，再确认剧本依据。')
    combined = chapter.understanding_unsaved or any(key in update for key in (
        'raw_text', 'source_identities', 'source_explanations', 'source_classifications',
        'draft_analysis', 'role_changes', 'identity_changes', 'relation_decisions', 'outline_edit'))
    if combined and not confirmed:
        raise HTTPException(422, '请确认将原文与理解一并保存，或仅保存剧本。')
    proof = script.get('conversion')
    adopted = chapter.structured_script or {}
    if not proof:
        if adopted.get('conversion'):
            raise HTTPException(409, '请保留原剧本的转换依据与删减决定')
        await verify_revisions(db, chapter, script, source)
        return dict(script, origin='manual', source_text=source)
    if adopted.get('conversion') == proof:
        original = adopted
        source = adopted['source_text']
    else:
        task = await db.get(Task, proof['task_id'])
        if (not task or task.target_removed or task.status != 'succeeded'
                or task.target_type != ('chapter_draft_analysis' if creation else 'chapter_analysis')):
            raise HTTPException(409, '剧本候选不可用')
        key = 'script_deferred' if proof.get('pending_participants') else 'script_candidate'
        original = (task.result or {}).get(key) or {}
        if creation:
            owner = task.input_snapshot['task_public_metadata']
            matches = (creation.draft_analysis and not owner.get('chapter_id')
                       and owner['draft_id'] == chapter.id and proof['basis_version'] == creation.draft_analysis.task_id)
        else:
            matches = (task.target_id == chapter.id and not combined
                       and proof['basis_version'] == ChapterRead.model_validate(chapter).basis_version)
        if not matches or task.project_id != chapter.project_id or original.get('conversion') != proof:
            raise HTTPException(409, '剧本候选或正式依据已变化，请重新核对')
        require_task_initiator(db, task)
        if trace_script_save and not creation:
            trace_script_save(task.id)
        if key == 'script_candidate' and task.result.get('script_waits'):
            raise HTTPException(409, '请先核对剧本候选中标出的原稿格式、场界或指代，再正式采用')
    await verify_revisions(db, chapter, script, source)
    _check_pending_participants(script, original)
    return dict(script, origin='converted', source_text=source)


async def save(db, chapter: Chapter, update: dict, *, preview=False, readable_project=None, simulate=False, source_choice=None):
    """持有章节锁时保存，首次实质变化同时保留修改前内容。"""
    if update.pop('project_id', chapter.project_id) != chapter.project_id:
        raise HTTPException(422, '章节不能更换项目')
    if update.get('source_classifications') is None:
        update.pop('source_classifications', None)
    if script := update.pop('structured_script', None):
        update['structured_script'] = await _adopt_script(db, chapter, script, update)
    elif update.pop('confirm_script_basis', False):
        raise HTTPException(422, '请提供一并保存的剧本。')
    previous = content(chapter)
    pending_reading = False
    initiators = []
    if chapter.understanding_unsaved:
        pending = chapter.understanding['_pending']
        if isinstance(pending, dict):
            initiators = list(pending.get('initiators', []))
        chapter.understanding = {k: v for k, v in chapter.understanding.items() if k != '_pending'}
        # 分析前的最后一次正式保存才是判断是否有实质变化的基线。
        latest = await db.scalar(select(ChapterHistory.content).where(
            ChapterHistory.chapter_id == chapter.id).order_by(ChapterHistory.id.desc()).limit(1))
        if latest:
            previous = ChapterContent.model_validate(latest)
        else:
            previous.understanding = pending.get('original') if isinstance(pending, dict) else None
        pending_reading = (chapter.understanding.get('identity_reading') !=
                           (previous.understanding or {}).get('identity_reading'))
        # 分析期间修改了依据，草稿提交原有人工分类时，不继承未采用的分析标记。
        if ('source_classifications' in update and any(map(automatic_classification, chapter.source_classifications))
                and not any(map(automatic_classification, update['source_classifications']))):
            # 撤回本次自动结果时，恢复此前已保存的独立注解，后续再按原文和人工决定复核。
            original = (pending.get('original') if isinstance(pending, dict) else None) or {}
            restored = dict(chapter.understanding)
            for key in ('analyzed', 'events', 'relations', 'fact_waits', 'mentions', 'features', 'references'):
                if key in original:
                    restored[key] = original[key]
                else:
                    restored.pop(key, None)
            chapter.understanding = restored or None
    # 只接受本章记录作为判断来源，用户在恢复之后的编辑相对该记录校验。
    if (record_id := update.pop('restore_record_id', None)) is not None:
        record = await db.scalar(select(ChapterHistory).where(
            ChapterHistory.chapter_id == chapter.id, ChapterHistory.id == record_id))
        if record is None:
            raise HTTPException(404, '章节保存记录不存在')
        patch_model(chapter, _recover_record(record).model_dump(include=set(ChapterContent.model_fields)))
        initiators = []
    validate_explanations(update.get('source_explanations', chapter.source_explanations) or [],
                          update.get('raw_text', chapter.raw_text))
    text = update.get('raw_text', chapter.raw_text)
    # 同次改稿先对原坐标核验编辑基线，再将采用后的引用随正文一起迁移。
    edited = bool(update.get('outline_edit') and text != chapter.raw_text and not update.get('draft_analysis'))
    if edited and not preview:
        apply_outline_edit(update, chapter)
    understanding = update.get('understanding', chapter.understanding) or {}
    if text != chapter.raw_text and understanding:
        understanding = relocate(understanding, chapter.raw_text, text)
        update['understanding'] = understanding
    candidate = Chapter(raw_text=text, source_explanations=update.get('source_explanations', chapter.source_explanations))
    if understanding.get('relations'):
        uses = update.get('source_classifications', understanding.get('classifications', []))
        understanding = review_support(understanding, chapter, candidate, uses)
        update['understanding'] = understanding
    if reading := understanding.get('identity_reading'):
        if (storyboard_explanations(candidate) != storyboard_explanations(chapter)
                or update.get('source_identities', chapter.source_identities) != chapter.source_identities):
            understanding = dict(understanding, identity_reading=dict(reading, complete=False))
            update['understanding'] = understanding
    if understanding.get('references') and any(
            key in update and (update[key] or []) != (getattr(chapter, key) or [])
            for key in ('source_identities', 'source_explanations', 'source_classifications')):
        # 身份、解释或用途变更后，既有指代可能失去依据。新草稿分析在下方另行核验采用。
        understanding = {**understanding, 'references': review_references(chapter, update, understanding)}
        update['understanding'] = understanding
    if understanding.get('mentions') and (text != chapter.raw_text or 'source_identities' in update):
        rows = understanding['mentions']
        rows = recheck_mentions(rows, text, update.get('source_identities', understanding.get('identities')) or [],
                                chapter.source_identities)
        understanding = {**understanding, 'mentions': rows}
        update['understanding'] = understanding
    if text != chapter.raw_text:
        for key in ('events', 'features', 'references'):
            if understanding.get(key):
                understanding = {**understanding, key: review_passages(understanding[key], text)}
                update['understanding'] = understanding
    if (reading := understanding.get('identity_reading')) and reading.get('project_checks'):
        if (pending_reading or record_id is not None or uses_reading(update, understanding, text, reading)
                or _uses_fact_identity(understanding, previous.understanding or {}, update, reading)):
            await verify_reading(db, chapter.project_id, readable_project, reading)
    if update.get('draft_analysis'):
        initiators.append(request_initiator(db))
    decision = edited or any(update.get(key) for key in ('identity_changes', 'role_changes', 'draft_analysis', 'relation_decisions', 'outline_edit'))
    await adopt_draft_analysis(db, update, chapter, readable_project)
    apply_classifications(update, chapter)
    apply_identities(update, chapter)
    current = update.get('understanding') or {}
    prior = chapter.understanding or {}
    if (text == chapter.raw_text and current and prior and any(
            current.get(key) != prior.get(key) for key in ('identities', 'references', 'source_mentions'))):
        migrate_facts(prior, current, text)
    if record_id is not None:
        await recheck_restored_matches(db, chapter, update, readable_project, previous.understanding or {})
    correction = None
    if (update.get('role_changes') or {}).get('project_matches'):
        correction = update['role_changes'].get('correct_from')
        if impact := await match_project(db, update, chapter, preview, readable_project):
            return impact
    choices = ()
    if (update.get('role_changes') or {}).get('reassignment'):
        choices = await plan_choices(db, chapter, readable_project)
    if impact := apply_roles(update, chapter, preview, choices):
        if readable_project == chapter.project_id and impact.get("reason") == "确认本章":
            await recommend(db, chapter, impact)
        return impact
    if preview and not update.get('identity_changes'):
        return dict(reason='改稿影响', evidence=[], conflicts=[], confirmation=None,
                    understanding=summarize(update.get('understanding', understanding), text) or {})
    impact = apply_changes(update, chapter, preview)
    if preview:
        return impact
    apply_relation_decisions(update, chapter)
    apply_outline_edit(update, chapter)
    if script:
        from app.services.structured_script.recipients import validate_recipients
        validate_recipients(script)
        state = update.get('understanding', chapter.understanding) or {}
        adopted = update['structured_script']
        retain_script_identities(adopted, state, chapter.structured_script)
        if adopted.get('conversion') and (basis := adopted.get('identity_basis')):
            state = dict(identities=[dict(id=row['owner'], roles=row['roles']) for row in basis['assignments']])
        check_script_participants(script, state)
    if 'script_guidance' in update or (chapter.script_guidance and text != chapter.raw_text):
        from app.services.structured_script.guidance import validate_guidance
        validate_guidance(chapter, update)
    patch_model(chapter, update)
    # 旧章可能尚无查证摘要。仅重建派生信息不能构成首次改稿。
    if chapter.raw_text != previous.raw_text or chapter.understanding != previous.understanding:
        chapter.understanding = summarize(chapter.understanding, chapter.raw_text)
    # 列表与检索共用原摘要列。正式大纲移除后不沿用其概述。
    if outline := (chapter.understanding or {}).get('outline'):
        chapter.summary = formal_summary(outline)
    elif (previous.understanding or {}).get('outline'):
        chapter.summary = ''
    current_content = content(chapter)
    if simulate:
        return current_content.model_dump(mode='json')
    if previous != current_content or source_choice:
        from app.services.chapters.chapter_deletion import save_sources
        await save_sources(db, chapter, current_content.model_dump(mode='json'), confirm=True, choice=source_choice)
    await flush_and_refresh(db, chapter)
    await archive(db, chapter, previous, restored_from=record_id, decision=decision, initiators=initiators)
    if correction:
        from app.services.studio.story_link_undo import record_correction
        await record_correction(db, chapter)
    from app.services.task_service import TaskService
    await TaskService(db).invalidate_source(chapter)


async def remove_chapter(db, chapter):
    """在父行仍能核定归属时清除从属记录，避免未启用外键级联的库留下孤儿。"""
    from app.services.chapters.canvases import delete_delivered_canvases
    from app.services.studio.task_retirement import retire_chapter_tasks
    await delete_delivered_canvases(db, chapter)
    await retire_chapter_tasks(db, chapter)
    for child in (PlanDeliveryReceipt, ShootingPlan, ChapterSaveReceipt, ChapterHistory):
        await db.execute(delete(child).where(child.chapter_id == chapter.id)
                         .execution_options(synchronize_session=False))
    await db.delete(chapter)
    await db.flush()


def fingerprint(body) -> str:
    """区分创建与修改，保留 PATCH 字段是否提供的差别。"""
    payload = body.model_dump(mode='json', exclude_unset=True)
    # 正式保存改用必填基线的子类后，沿用旧回执的操作名称。
    operation = ChapterUpdate.__name__ if isinstance(body, ChapterUpdate) else type(body).__name__
    return sha256(json.dumps([operation, payload], sort_keys=True).encode()).hexdigest()


async def receipt(db, chapter_id: str, request_id: str, body=None) -> ChapterRead | None:
    """写入方先锁定项目（新建）或章节（修改），再核实原请求。"""
    query = select(ChapterSaveReceipt).where(ChapterSaveReceipt.request_id == request_id)
    row = await db.scalar(query.with_for_update() if body is not None else query)
    if row is None:
        return None
    if (row.initiator_user_id != request_initiator(db) or row.chapter_id != chapter_id
            or (body and row.fingerprint != fingerprint(body))):
        raise HTTPException(409 if body else 404, '保存请求与原提交不符')
    return ChapterRead.model_validate(row.result)


async def prepare_creation(db, body) -> ChapterRead | None:
    """按项目串行核对回执和序号，避免异端抢先创建后触发唯一键错误。"""
    await db.get(Project, body.project_id, with_for_update=True)
    if prior := await receipt(db, body.id, body.request_id, body):
        return prior
    existing = await db.scalar(select(Chapter.id).where(
        Chapter.project_id == body.project_id, Chapter.index == body.index).with_for_update())
    if existing is not None:
        raise HTTPException(409, '章节序号已被使用，请重新提交以获取最新序号')
    return None


async def prepare_update(db, chapter_id, body):
    """先核实原回执，再以行锁保护完整基线核对与保存。"""
    chapter = await db.get(Chapter, chapter_id, with_for_update=True)
    if chapter is None:
        raise HTTPException(404, '章节不存在')
    if body.request_id and (prior := await receipt(db, chapter_id, body.request_id, body)):
        return chapter, prior
    if ChapterRead.model_validate(chapter).basis_version != body.expected_basis_version:
        raise HTTPException(409, '正式章节已更新，请核对差异后保存')
    return chapter, None


async def record_result(db, chapter, body) -> ChapterRead:
    """同值保存也有回执，无需为此创建历史。"""
    result = ChapterRead.model_validate(chapter)
    if body.request_id:
        row = ChapterSaveReceipt(request_id=body.request_id, chapter_id=chapter.id,
                                 initiator_user_id=request_initiator(db),
                                 fingerprint=fingerprint(body), result=result.model_dump(mode='json'))
        await flush_request(db, row, HTTPException(409, '保存请求与原提交不符'))
    return result


async def chapter_creation_values(db, body, readable_project):
    """共用新章节草稿的原文与分析依据校验。"""
    validate_explanations([item.model_dump() for item in body.source_explanations or []], body.raw_text)
    values = body.model_dump(exclude={"request_id", "project_instance_id"})
    await adopt_draft_analysis(db, values, readable_project=readable_project)
    apply_classifications(values)
    apply_identities(values)
    return values


async def _creation_project(db, body, *, lock=False):
    request_initiator(db)  # 在查询项目和加锁前拒绝未绑定主体的会话。
    project = await require_project(db, body.project_id, "create", lock=lock)
    if "project_instance_id" in body.model_fields_set and project.draft_instance_id != body.project_instance_id:
        raise HTTPException(409, "原项目已删除，请重新打开新建稿")


async def preview_creation(db, body, readable_project=None):
    """预演新章节身份调整。"""
    await _creation_project(db, body)
    values = await chapter_creation_values(db, body, readable_project)
    return apply_roles(values, preview=True) or apply_changes(values, preview=True)


async def create(db, body, readable_project=None):
    """同一事务内创建章节、归档并持久化回执。"""
    await _creation_project(db, body, lock=True)
    if body.request_id and (prior := await prepare_creation(db, body)):
        return prior
    await ensure_not_exists(
        db,
        Chapter,
        body.id,
        detail=entity_already_exists("Chapter"),
    )
    operations = {'text_consistency_check': '原文一致性检查', 'text_optimization': '修复建议生成',
                  'chapter_draft_analysis': '原文分析'}
    owner = Task.input_snapshot['task_public_metadata']
    active = await db.scalar(select(Task.target_type).where(
        Task.project_id == body.project_id, Task.target_type.in_(operations), Task.target_removed.is_(False),
        Task.status.not_in(TERMINAL_TASK_STATUSES),
        owner['draft_id'].as_string() == body.id, owner['chapter_id'].as_string().is_(None),
    ).limit(1).with_for_update())
    if active:
        raise HTTPException(409, f'请等待{operations[active]}结束或取消生效后再创建')
    values = await chapter_creation_values(db, body, readable_project)
    apply_roles(values)
    apply_changes(values)
    apply_relation_decisions(values)
    apply_outline_edit(values)
    values['understanding'] = summarize(values.get('understanding'), values.get('raw_text', ''))
    if outline := (values["understanding"] or {}).get("outline"):
        values["summary"] = formal_summary(outline)
    if script := values.pop('structured_script', None):
        from app.services.structured_script.recipients import validate_recipients

        validate_recipients(script)
        check_script_participants(script, values['understanding'] or {})
        values['structured_script'] = await _adopt_script(db, Chapter(**values), script, {}, creation=body)
        retain_script_identities(values['structured_script'], values['understanding'] or {})
    try:
        obj = await create_and_refresh(db, Chapter(**values, draft_instance_id=uuid4().hex))
    except IntegrityError as exc:
        # 共享库仍保留全局主键。冲突不返回其他租户的章节内容或实际项目。
        if "UNIQUE constraint failed: chapters.id" in str(exc.orig) or (
            exc.orig.args[:1] == (1062,) and "PRIMARY" in str(exc.orig)
        ):
            raise HTTPException(400, entity_already_exists("Chapter")) from exc
        raise
    await archive(db, obj, decision=bool(body.identity_changes or body.role_changes or body.draft_analysis or body.relation_decisions or body.outline_edit),
                  initiators=[request_initiator(db)] if body.draft_analysis else [])
    return await record_result(db, obj, body)


def chapter_update_values(body):
    """预览与正式保存使用同一组编辑字段。"""
    update = body.model_dump(exclude_unset=True, exclude={"expected_basis_version", "request_id", "source_choice"})
    if body.source_classifications is not None:
        update["source_classifications"] = [item.model_dump() for item in body.source_classifications]
    if body.source_explanations is not None:
        update["source_explanations"] = [item.model_dump() for item in body.source_explanations]
    return update


async def proposed_content(db, chapter, body, readable_project):
    """在隔离副本上应用正式编辑规则，保留原稿和章史。"""
    draft = Chapter(id=chapter.id, project_id=chapter.project_id, index=chapter.index,
                    draft_instance_id=chapter.draft_instance_id, **content(chapter).model_dump())
    return await save(db, draft, chapter_update_values(body), simulate=True, readable_project=readable_project)


async def preview_update(db, chapter_id, body, readable_project=None):
    """隔离临时副本，避免预演写入正式章节。"""
    obj = await get_or_404(db, Chapter, chapter_id, detail=entity_not_found("Chapter"))
    draft = Chapter(id=obj.id, project_id=obj.project_id, **content(obj).model_dump())
    return await save(db, draft, chapter_update_values(body), preview=True, readable_project=readable_project)


async def update_chapter(db, chapter_id, body, readable_project=None):
    """持有章节锁，先核对重放，再核对基线并保存。"""
    obj, prior = await prepare_update(db, chapter_id, body)
    if prior:
        return prior
    # 和草稿分析受理共用章节锁。正式章独立分析（含待答）另由交付时的依据核对保护。
    active = await db.scalar(select(Task.id).where(
        Task.project_id == obj.project_id, Task.target_type == 'chapter_draft_analysis', Task.target_removed.is_(False),
        Task.status.not_in(TERMINAL_TASK_STATUSES),
        Task.input_snapshot['task_public_metadata']['chapter_id'].as_string() == obj.id,
    ).limit(1).with_for_update())
    if active:
        raise HTTPException(409, '请等待原文分析结束或取消生效后再保存')
    if body.draft_analysis:
        task = await db.get(Task, body.draft_analysis.task_id)
        if task and (version := task.input_snapshot.get('draft_basis_version')) and version != body.expected_basis_version:
            raise HTTPException(409, '草稿分析依据已变化，请重新核对')
        if task and task.project_id == obj.project_id and (task.input_snapshot or {}).get('chapter_batch'):
            from app.services.chapters.batch_review import save_request
            if (obj.understanding_unsaved or 'basis_version' not in task.input_snapshot['chapter_batch']
                    or fingerprint(body) != fingerprint(save_request(task))):
                raise HTTPException(409, '请按原批次单独保存本章')
    update = chapter_update_values(body)
    if keys := update.pop('confirm_script_identities', None):
        await _confirm_script_identities(db, obj, keys, update)
        return await record_result(db, obj, body)
    if task_id := update.pop('undo_fact_task_id', None):
        if update or body.source_choice or not body.request_id:
            raise HTTPException(422, '请单独提交分析撤销及请求编号')
        state = dict(obj.understanding or {})
        pending = dict(state.get('_pending') or {})
        undo = pending.pop('undo_facts', None)
        if not undo or undo['task_id'] != task_id:
            raise HTTPException(409, '分析或决定已变化，请重新核对')
        for key in ('events', 'relations', 'fact_waits'):
            state.pop(key, None)
        if 'initiators' in undo:
            pending['initiators'] = undo['initiators']
        state.update(undo['before'], _pending=pending)
        obj.understanding = summarize(state, obj.raw_text)
        await flush_and_refresh(db, obj)
        return await record_result(db, obj, body)
    await save(db, obj, update, readable_project=readable_project, source_choice=body.source_choice)
    result = await record_result(db, obj, body)
    if trace_outline_save and (body.outline_edit or (result.understanding or {}).get('outline')):
        trace_outline_save(body, result.summary_from_outline)
    return result


async def delete_chapter(db, chapter_id: str, choice=None):
    """已删除时幂等返回。存在时按精确章节编号持锁重查删除权限。"""
    if await db.get(Chapter, chapter_id) is not None:
        chapter = await require_chapter(db, chapter_id, "delete", lock=True)
        from app.services.chapters import chapter_deletion
        if choice:
            await require_chapter(db, chapter_id, "read")
        await chapter_deletion.withdraw(db, chapter, choice)
        await remove_chapter(db, chapter)
