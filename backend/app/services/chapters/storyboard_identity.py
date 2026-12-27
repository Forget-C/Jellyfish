"""对比各场已确认身份与待采用候选。故事身份与本场图片分别处理。"""
import re
from collections import Counter, defaultdict
from typing import Literal
from unicodedata import normalize
from uuid import uuid4

from fastapi import HTTPException
from pydantic import Field
from sqlalchemy import select

from app.core.contracts.directing.common import Contract, Identity, Text
from app.core.contracts.directing.scene_objects import SceneObjectCandidate, StoryLink
from app.core.contracts.directing.workspace import AssetSummary
from app.models.task import Task
from app.services.chapters import storyboard_candidates
from app.services.chapters.explanations import identity_basis, object_explanations, object_notes
from app.services.chapters.storyboard_appearances import (
    AppearanceChoice, SharedAppearanceEdit, choose_appearance, copy_appearance, set_description, validate_appearances,
)
from app.services.chapters.storyboard_context import SceneContext, invalidate_runs
from app.services.chapters.storyboard_objects import (
    organized_items, production_group,
    AdoptedObject, load_object_statuses, pending_candidates, record_adoption,
)
from app.services.directing.workspace import WorkspaceService


class CrossSceneDecision(AppearanceChoice):
    """正式采用时再次核对用户所见的候选与参考图。"""
    task_id: Identity | None
    review_update: bool = False
    reference_changed: bool = False
    name: Text | None = Field(default=None, max_length=255)
    description: str | None = Field(default=None, max_length=2000)
    story_id: Identity = Field(description='本草稿同类型的故事身份，允许先采用任意成员。')
    asset_id: Identity | None = None
    image_file_id: Identity | None = None


class StoryAdjustment(Contract):
    """未指定目标时拆出一组成员，指定目标时将整个原身份合并到该身份。"""
    source_id: Identity
    target_id: Identity | None = None
    member_ids: list[Identity] = Field(min_length=1)
    name: Text | None = Field(default=None, max_length=255)


class MemberChange(AppearanceChoice):
    """同一请求中具有相同目标身份的成员归入同组。"""
    task_id: Identity | None
    story_id: Identity = Field(description='本草稿同类型身份，或仅本次请求有效的 new: 临时标识，后者须在 group_names 中命名。')
    reference_changed: bool = Field(default=False, description=(
        '仅用于未列入 decisions 的未采用候选。已采用对象（含待核对更新）修改参考须通过 decisions 提交。'))
    asset_id: Identity | None = None
    image_file_id: Identity | None = None


class StoryGroupDeletion(Contract):
    """完整分组的原故事身份，及逐成员核对的来源批次。"""

    story_id: Identity
    members: dict[str, Identity | None] = Field(min_length=2)


class CrossSceneAdoption(Contract):
    keep_separate: bool = False
    report_id: Identity | None = None
    revision: int
    expected_impact: dict[str, str | None] | None = Field(
        default=None, description='各场保留的任务 ID 或等待授权，与本场对象编辑使用相同的影响核对。')
    shared_descriptions: list[SharedAppearanceEdit] = Field(default_factory=list)
    safe_only: bool = False
    decisions: dict[Identity, CrossSceneDecision]
    adjustment: StoryAdjustment | None = None
    delete_group: StoryGroupDeletion | None = None
    group_changes: dict[Identity, MemberChange] = Field(default_factory=dict)
    group_names: dict[Identity, Text] = Field(default_factory=dict)


class CrossSceneItem(Contract):
    basis_changed: bool = Field(default=False, exclude_if=lambda value: not value)
    scene_id: str
    task_id: str | None
    candidate: SceneObjectCandidate | AdoptedObject
    extracted_candidate: SceneObjectCandidate | None = None
    extracted_appearance_id: str | None = None
    appearance_id: str = 'default'
    adopted: bool
    selected: bool | None = None
    read_only: bool = False
    story_id: str | None = None
    asset_id: str | None = None
    image_file_id: str | None = None
    match_ids: list[Identity] = Field(default_factory=list)
    reason_code: Literal['match_required', 'image_changed', 'updated', 'shared_image', 'identity_unconfirmed'] | None = None
    reason: str | None = None


class OrganizationEntry(Contract):
    detail_of: str | None = None
    duplicate_of: str | None = None
    anchor: str | None = None
    target: str | None = None
    look: str | None = None
    id: str
    name: str
    scene: str
    task: str | None
    story: str
    appearance: str
    excerpt: str
    evidence: str
    reason: str
    stale: bool = False


class OrganizationPreview(Contract):
    """保存前在原始范围模拟得到的成员归属和阻塞原因。"""

    id: str
    story: str
    appearance: str
    reason: str
    related: list[str]


class OrganizationLink(StoryLink):
    """逐边保存提议与模拟结果，缺证端是允许补查的范围。"""

    evidence: str
    effective: bool
    reason: str
    missing: list[str]


class OrganizationCorrection(Contract):
    """保留修正前的断点和复核结果，便于区分提议与写入。"""

    rejected: list[OrganizationLink]
    issues: list[OrganizationPreview]
    checked: list[OrganizationLink]
    accepted: bool


class OrganizationReport(Contract):
    corrections: list[OrganizationCorrection] = Field(default_factory=list)
    links: list[OrganizationLink] = Field(default_factory=list)
    unchecked_clues: dict[str, list[str]] = Field(default_factory=dict)
    preview: list[OrganizationPreview] = Field(default_factory=list)
    id: str
    finished: str
    scope: str
    before: int
    after: int
    reused: int
    independent: int
    entries: list[OrganizationEntry]


class OrganizationUndoItem(Contract):
    scene: str
    name: str
    reason: str | None


class OrganizationUndo(Contract):
    items: list[OrganizationUndoItem]
    reasons: dict[str, int] = Field(default_factory=dict)
    id: str
    count: int
    skipped: int
    scenes: list[str]


class CrossSceneOverview(Contract):
    undo: OrganizationUndo | None = None
    report: OrganizationReport | None = None
    revision: int
    items: list[CrossSceneItem]
    assets: list[AssetSummary]


def _name_key(name):
    """与全场名称分组等价，只折叠宽度和英文大小写，保留其他字符区别。"""
    width = re.sub(r'[\uFF01-\uFFEF]+', lambda match: normalize('NFKC', match[0]), name.strip().replace('　', ' '))
    return re.sub('[A-Z]', lambda match: match[0].lower(), width)


async def overview(db, project_id, draft):
    """对象管理覆盖全部场次，勾选范围只约束批量提取和生成。"""
    if draft.delivered or draft.stage != 'configure':
        raise HTTPException(409, '请先确认场次划分')
    sources = await load_object_statuses(db, project_id, draft)
    tasks = {task.id: task for task in await db.scalars(select(Task).where(Task.id.in_(sources.values())))}
    assets = await WorkspaceService(db, project_id).assets(main_only=True)
    images = {(asset.kind, asset.id): asset.main_image_file_id for asset in assets}
    organized = await organized_items(db, tasks.values())
    confirmed = defaultdict(set)
    prior = defaultdict(set)
    updates = set()
    pending = set()
    items = []
    for scene in draft.scenes:
        context = draft.contexts.get(scene.id, SceneContext())
        saved = {item.id: item for item in context.objects}
        for item in saved.values():
            confirmed[item.kind, _name_key(item.name)].add(item.story_id or item.id)
        task_id, status = draft.object_task_ids.get(scene.id), draft.object_task_statuses.get(scene.id)
        task = tasks.get(sources.get(scene.id))
        changed = False
        if task:
            inputs = task.input_snapshot.get('agent_input', {})
            changed = identity_basis(inputs.get('source_explanations', []), inputs.get('object_notes', [])) != identity_basis(
                object_explanations(draft, scene), object_notes(draft, scene))
            for label, identities in task.input_snapshot.get('prior_object_names', {}).items():
                kind, _, name = label.partition(':')
                prior[task.id, kind, _name_key(name)].update(identities)
        candidates = {item.id: item for item in pending_candidates(task, context)}
        batch = draft.candidate_edits.get(scene.id)
        for candidate in (saved | candidates).values():
            old = saved.get(candidate.id)
            adopted = candidate.id not in candidates
            asset_id = old.asset_id if old else candidate.suggested_asset_id
            # 采用前比对提取时的主图，避免把后续更新的图片当作用户已核对的参考。
            image = images.get((candidate.kind, asset_id))
            if not old and asset_id:
                image = task.input_snapshot.get('suggested_images', {}).get(asset_id)
            item = CrossSceneItem(scene_id=scene.id, basis_changed=changed, task_id=task.id if task else task_id or context.reviewed_task,
                read_only=not adopted and status in ('queued', 'running'),
                candidate=old if adopted and old.manual_scene_id else SceneObjectCandidate.model_validate(
                    candidate.model_dump(exclude={'story_id', 'source_identity_id', 'production_mapping', 'previous_story_id', 'image_file_id', 'appearance_id'})),
                appearance_id=old.appearance_id if old else 'default',
                adopted=adopted, story_id=(old.story_id or old.id) if old else None,
                asset_id=asset_id, image_file_id=old.image_file_id if old else image)
            incoming = task.result.get('assignments', {}).get(candidate.id) if task and not adopted else None
            assigned = incoming if not old else None
            if not old and candidate.id in organized:
                assigned = organized[candidate.id]
                item.candidate.kind = assigned.get('kind', item.candidate.kind)
                item.candidate.description = assigned['description']
            if not old and not assigned:
                _, item.story_id = production_group(draft, scene, candidate)
                if storyboard_candidates.ambiguous_appearance(draft, item.story_id):
                    pending.add(candidate.id)
            if not old and not assigned and not item.story_id:
                item.match_ids = storyboard_candidates.match_options(context, candidate)
                if item.match_ids:
                    item.reason_code = 'match_required'
                    stories = {saved[key].story_id or key for key in item.match_ids}
                    if len(stories) == 1:
                        item.story_id = stories.pop()
                    item.asset_id = item.image_file_id = None
            if assigned:
                item.story_id = assigned['story']
                item.appearance_id = assigned['appearance']
                if assigned.get('match_required'):
                    pending.add(candidate.id)
            if old and not adopted:
                # 新旧描述须分开呈现。正式成员身份在核对完成前保持不变。
                item.extracted_appearance_id = (old.appearance_id if candidate.id in context.matched_objects.values()
                                                else incoming['appearance'] if incoming else 'default')
                updates.add(candidate.id)
            elif not old and batch:
                if candidate.id in task.input_snapshot.get('prior_candidate_edits', {}):
                    item.extracted_candidate = item.candidate.model_copy()
                    item.extracted_appearance_id = item.appearance_id
                storyboard_candidates.apply_text(item.candidate, batch.items.get(candidate.id))
            items.append(item)
    # 身份已定但形象未定，按当前成员列出每种可选形象，不将其他场次图片带入本场。
    for item in items:
        if item.candidate.id in pending:
            options = {}
            for peer in items:
                if peer.story_id != item.story_id or peer.candidate.id in pending:
                    continue
                if peer.scene_id == item.scene_id or peer.appearance_id not in options:
                    options[peer.appearance_id] = peer.candidate.id
            item.match_ids = list(options.values())
            item.asset_id = item.image_file_id = None
            item.reason_code = 'match_required'
    keys = [(item.candidate.kind, _name_key(item.candidate.name)) for item in items]
    names = Counter(keys)
    local_names = Counter((item.scene_id, *key) for item, key in zip(items, keys))
    files = Counter(item.image_file_id for item in items if item.image_file_id)
    for item, key in zip(items, keys):
        obj = item.candidate
        if item.match_ids:
            continue
        if item.asset_id and (not item.image_file_id or item.image_file_id != images.get((obj.kind, item.asset_id))):
            item.reason_code = 'image_changed'
        if item.adopted or item.reason_code:
            continue
        if item.story_id:
            if obj.id in updates:
                item.reason_code = 'updated'
            continue
        hint = obj.suggested_story_id
        previous_ids = prior.get((item.task_id, *key))
        if files[item.image_file_id] > 1:
            item.reason_code = 'shared_image'
        elif previous_ids and obj.id not in previous_ids:
            item.reason_code = 'identity_unconfirmed'
        elif hint and local_names[item.scene_id, *key] == 1 and confirmed[key] == {hint} and obj.name in obj.excerpt:
            item.story_id = hint
        elif names[key] > 1 or confirmed[key] or hint:
            item.reason_code = 'identity_unconfirmed'
        else:
            item.story_id = obj.id
    for item in items:
        batch = draft.candidate_edits.get(item.scene_id)
        change = batch.items.get(item.candidate.id) if batch and not item.adopted else None
        if not change:
            continue
        item.selected = change.selected
        if change.appearance_id and item.candidate.id not in updates:
            item.appearance_id = change.appearance_id
        if change.story_id and item.candidate.id not in updates:
            # 暂存时已按草稿和类型校验，恢复时只依赖本成员的有效批次。
            item.story_id = change.story_id
            item.match_ids = []
            if item.reason_code not in ('updated', 'image_changed'):
                item.reason_code = None
        if change.reference_changed:
            item.asset_id, item.image_file_id = change.asset_id, change.image_file_id
            if change.asset_id and images.get((item.candidate.kind, change.asset_id)) != change.image_file_id:
                item.reason_code = 'image_changed'
            elif item.candidate.id in updates:
                item.reason_code = 'updated'
            elif item.reason_code == 'image_changed':
                item.reason_code = None if item.story_id else 'identity_unconfirmed'
    labels = {'match_required': '待匹配', 'image_changed': '参考图已变化', 'updated': '有更新',
              'shared_image': '共用参考图待核对', 'identity_unconfirmed': '同名或身份待核对'}
    for item in items:
        item.reason = labels.get(item.reason_code)
    return CrossSceneOverview(revision=draft.revision, items=items, assets=assets)


def _adjust(draft, review, body, decisions):
    """在同一草稿修订内核对完整成员范围，统一保存关系与依赖名称。"""
    change = body.adjustment
    if body.group_changes or body.group_names or body.safe_only:
        raise HTTPException(409, '请重新核对身份成员')
    members = [item for item in review.items if item.story_id == change.source_id]
    moved = [item for item in members if item.candidate.id in change.member_ids]
    if len(moved) != len(change.member_ids):
        raise HTTPException(409, '请重新核对身份成员')
    target = change.target_id
    if target:
        kept = [item for item in review.items if item.story_id == target]
        combined = moved + kept
        confirmed = {item.story_id for item in combined if item.adopted or item.story_id != item.candidate.id}
        confirmed.update(edit.story_id for batch in draft.candidate_edits.values() for edit in batch.items.values())
        if (target == change.source_id or len(members) != len(moved) or not kept
                or not {target, change.source_id} <= confirmed):
            raise HTTPException(409, '请重新核对要合并的身份')
        if len({item.candidate.kind for item in combined}) != 1:
            raise HTTPException(409, '不同类型的对象不能合并')
        if any(item.candidate.id in decisions and decisions[item.candidate.id].story_id != target for item in kept):
            raise HTTPException(409, '请重新核对要保留的身份')
        default_name = draft.story_names.get(target, kept[0].candidate.name)
    else:
        if len(moved) == len(members):
            raise HTTPException(409, '请重新核对要拆分的成员')
        combined = moved
        target = 'new:' + uuid4().hex
        default_name = moved[0].candidate.name
    adopted = {obj.id for context in draft.contexts.values() for obj in context.objects}
    if any(item.read_only or (not item.adopted and item.candidate.id in adopted) for item in combined):
        raise HTTPException(409, '请重新核对身份成员')
    changes = {}
    for item in moved:
        key = item.candidate.id
        if key in decisions:
            if decisions[key].story_id != change.source_id:
                raise HTTPException(409, '请重新核对身份成员')
            decisions[key] = decisions[key].model_copy(update={'story_id': target})
        profile = draft.appearances.get(change.source_id, {}).get(item.appearance_id, {})
        changes[key] = MemberChange(task_id=item.task_id, story_id=target,
                                    appearance_name=profile.get('name') if change.target_id else None)
    return body.model_copy(update={'adjustment': None, 'group_changes': changes,
                                   'group_names': {target: change.name.strip() if change.name else default_name}})


def _apply_membership(row, draft, items, body, decisions, assets):
    """仅按原归属和最终归属核对同场冲突。新分组的临时标识只在这次请求内有效。"""
    changes = body.group_changes
    targets = {change.story_id for change in changes.values()}
    if (body.adjustment or body.safe_only or not changes.keys() <= items.keys()
            or not body.group_names.keys() <= targets):
        raise HTTPException(409, '请重新核对身份成员')
    existing = storyboard_candidates.story_ids(items.values())
    fresh = {key: uuid4().hex for key in targets if key.startswith('new:')}
    if not fresh.keys() <= body.group_names.keys():
        raise HTTPException(422, '请填写新分组名称')
    created = {}
    used = set()
    kinds = {}
    removed = set()
    edits = {key: batch.model_dump(mode='json') for key, batch in draft.candidate_edits.items()}
    affected = set()
    for key, item in items.items():
        change = changes.get(key)
        kind = item.candidate.kind
        story = item.story_id
        if change:
            target = change.story_id
            if (item.match_ids or item.read_only or change.task_id != item.task_id
                    or (target not in fresh and (kind, target) not in existing)):
                raise HTTPException(409, '请重新核对身份成员')
            context = draft.contexts.get(item.scene_id)
            member = next((obj for obj in context.objects if obj.id == key), None) if context else None
            if change.reference_changed:
                storyboard_candidates.check_new_reference(kind, change.asset_id)
                if member or key in decisions or (change.asset_id and (
                        not change.image_file_id or assets.get((kind, change.asset_id)) != change.image_file_id)):
                    raise HTTPException(409, '请更新失效的项目参考')
            if key in decisions:
                if decisions[key].story_id != target:
                    raise HTTPException(409, '请重新核对身份成员')
                decisions[key] = decisions[key].model_copy(update={'story_id': fresh.get(target, target)})
            if story:
                removed.add(story)
            source = story or key
            story = fresh.get(target, target)
            if target in fresh and not change.appearance_id and not change.appearance_name:
                copy_appearance(draft, source, story, item.appearance_id)
            elif source != story:
                # 同一来源形象跨场只建立一次，明确复用时始终保留目标资料。
                appearance = item.appearance_id
                link = (source, appearance, story, change.appearance_name, change.appearance_id)
                if link not in created:
                    profile = draft.appearances.get(source, {}).get(appearance, {})
                    selected = choose_appearance(draft, story, change, appearance, source)
                    if selected != 'default' and not change.appearance_id and profile.get('description'):
                        draft.appearances[story][selected]['description'] = profile['description']
                    created[link] = selected
                item.appearance_id = created[link]
            if member:
                if (member.story_id or key) != story:
                    if key not in context.manual_memberships:
                        context.manual_memberships.append(key)
                    member.story_id = story if story != key else None
                    member.appearance_id = item.appearance_id
                    affected.add(item.scene_id)
            else:
                batch = edits.setdefault(item.scene_id, {'task_id': item.task_id, 'items': {}})
                candidate = batch['items'].setdefault(key, {})
                candidate['story_id'] = story
                candidate['appearance_id'] = item.appearance_id
                if change.reference_changed:
                    candidate.update(reference_changed=True, asset_id=change.asset_id,
                                     image_file_id=change.image_file_id if change.asset_id else None)
            item.story_id = story
        if story and not item.match_ids:
            slot = (item.scene_id, story, item.appearance_id)
            if kinds.setdefault(story, kind) != kind:
                raise HTTPException(409, '不同类型的对象不能合并')
            if slot in used:
                raise HTTPException(409, '本场已有同一身份的相同形象，请选择其他形象')
            used.add(slot)
    for key in removed - kinds.keys():
        draft.story_names.pop(key, None)
        draft.appearances.pop(key, None)
    for key, name in body.group_names.items():
        if len(name.strip()) > 255:
            raise HTTPException(422, '请核对分组名称')
        draft.story_names[fresh.get(key, key)] = name.strip()
    row.candidate_edits = edits
    return affected


def _delete_group(row, draft, review, body):
    """在草稿锁内复核未筛选的全组范围，只结清组内候选及更新。"""
    deletion = body.delete_group
    if body.expected_impact is None or any((body.decisions, body.adjustment, body.group_changes, body.group_names,
                                            body.shared_descriptions, body.safe_only)):
        raise HTTPException(422, '请单独提交删除分组及影响范围')
    members = [item for item in review.items if (item.story_id or item.candidate.id) == deletion.story_id]
    if (row.revision != body.revision or {item.candidate.id: item.task_id for item in members} != deletion.members
            or any(item.read_only or draft.object_task_statuses.get(item.scene_id) in ('queued', 'running')
                   for item in members)):
        raise HTTPException(409, '分组成员已变化，请重新核对')
    contexts = dict(row.contexts or {})
    affected = set()
    pending = defaultdict(list)
    for item in review.items:
        if not item.adopted:
            pending[item.scene_id].append(item.candidate)
    for scene, task in {item.scene_id: item.task_id for item in members}.items():
        context = draft.contexts.get(scene, SceneContext())
        objects = [obj for obj in context.objects if obj.id not in deletion.members]
        if len(objects) != len(context.objects):
            affected.add(scene)
        context = context.model_copy(update={'objects': objects, 'skipped_objects': False})
        for member in members:
            if member.scene_id == scene and not getattr(member.candidate, 'manual_scene_id', None):
                context.rejected_objects[member.candidate.id] = member.candidate.name
        if task:
            record_adoption(context, task, pending[scene], deletion.members)
        contexts[scene] = context.model_dump(mode='json')
        if batch := draft.candidate_edits.get(scene):
            batch.items = {key: edit for key, edit in batch.items.items() if key not in deletion.members}
    invalidate_runs(row, draft.scenes, affected, body.expected_impact)
    row.contexts = contexts
    row.candidate_edits = {key: batch.model_dump(mode='json') for key, batch in draft.candidate_edits.items() if batch.items}
    row.story_names = {key: name for key, name in draft.story_names.items() if key != deletion.story_id}
    row.appearances = {key: value for key, value in draft.appearances.items() if key != deletion.story_id}
    row.revision += 1
    row.record_action()


def adopt(row, draft, review: CrossSceneOverview, body: CrossSceneAdoption, *, keep_draft=None):
    """按故事身份校验各场选择；保留未选对象与各场原文、描述和专用参考。"""
    if body.delete_group:
        _delete_group(row, draft, review, body)
        return
    decisions = dict(body.decisions)
    if not decisions and not body.adjustment and not body.group_changes and not body.shared_descriptions:
        raise HTTPException(422, '请选择要保存的对象')
    items = {item.candidate.id: item for item in review.items}
    if row.revision != body.revision or not decisions.keys() <= items.keys():
        raise HTTPException(409, '对象已变化，请重新核对')
    assets = {(asset.kind, asset.id): asset.main_image_file_id for asset in review.assets}
    affected = set()
    if body.adjustment:
        body = _adjust(draft, review, body, decisions)
    if body.group_changes or body.group_names:
        affected = _apply_membership(row, draft, items, body, decisions, assets)
    identities = storyboard_candidates.story_ids(review.items)
    identities.update((items[key].candidate.kind, key) for key, choice in decisions.items() if choice.story_id == key)
    names = dict(draft.story_names)
    contexts = dict(row.contexts or {})
    for key in affected:
        contexts[key] = draft.contexts[key].model_dump(mode='json')
    for scene in draft.scenes:
        entries = [item for item in review.items if item.scene_id == scene.id]
        target = [item for item in entries if item.candidate.id in decisions]
        if not target:
            continue
        context = draft.contexts.get(scene.id, SceneContext()).model_copy(deep=True)
        objects = {item.id: item for item in context.objects}
        completed = set()
        for entry in target:
            obj = entry.candidate
            choice = decisions[obj.id]
            if entry.match_ids or entry.read_only or choice.task_id != entry.task_id or (obj.kind, choice.story_id) not in identities:
                raise HTTPException(409, '请重新核对候选与故事身份')
            updating = not entry.adopted and obj.id in objects
            if body.safe_only and (entry.adopted or entry.reason_code or choice.story_id != entry.story_id
                                   or choice.asset_id != entry.asset_id):
                raise HTTPException(409, '请逐项核对存在冲突的对象')
            if choice.review_update:
                if not updating or choice.name is None or choice.description is None:
                    raise HTTPException(409, '请重新核对更新内容')
            elif updating and (not choice.reference_changed or choice.name is not None or choice.description is not None):
                raise HTTPException(409, '请在待采用对象详情中核对新旧描述')
            if not entry.adopted and (not updating or choice.review_update):
                completed.add(obj.id)
            if updating:
                old = objects[obj.id]
                if choice.story_id != (old.story_id or old.id):
                    raise HTTPException(409, '请重新核对成员归属')
                update_appearance = choice.review_update and entry.extracted_appearance_id != old.appearance_id
                allowed = (old.appearance_id, entry.extracted_appearance_id) if update_appearance else (None, old.appearance_id)
                if choice.appearance_name or choice.appearance_id not in allowed:
                    raise HTTPException(409, '请重新核对所属分组和形象')
                if not choice.reference_changed:
                    if (choice.asset_id, choice.image_file_id) != (old.asset_id, old.image_file_id):
                        raise HTTPException(409, '请重新核对对象参考')
                    objects[obj.id] = old.model_copy(update={
                        'name': choice.name.strip(), 'description': choice.description.strip(),
                        'appearance_id': choose_appearance(draft, choice.story_id, choice, old.appearance_id)})
                    continue
            storyboard_candidates.check_new_reference(obj.kind, choice.asset_id)
            keeping_reference = (not entry.adopted and not updating and not choice.reference_changed
                                 and (choice.asset_id, choice.image_file_id) == (entry.asset_id, entry.image_file_id))
            if choice.asset_id and not keeping_reference and (
                    not choice.image_file_id or assets.get((obj.kind, choice.asset_id)) != choice.image_file_id):
                raise HTTPException(409, '请更新失效的项目参考')
            # 核对只处理明确选择的字段，原有选段和对象身份不从重提结果覆盖。
            source = objects[obj.id] if updating else obj
            value = AdoptedObject(**source.model_dump(exclude={'asset_id', 'image_file_id', 'story_id'}), asset_id=choice.asset_id,
                story_id=choice.story_id if choice.story_id != obj.id else None,
                image_file_id=choice.image_file_id if choice.asset_id else None)
            if not entry.adopted and not updating:
                value.source_identity_id, _ = production_group(draft, scene, value)
            elif entry.adopted:
                value.source_identity_id = objects[obj.id].source_identity_id
                value.production_mapping = objects[obj.id].production_mapping
                value.previous_story_id = objects[obj.id].previous_story_id
            if choice.name is not None or choice.description is not None:
                if not entry.adopted and not updating:
                    raise HTTPException(409, '请先暂存候选文字再确认采用')
                if choice.name is not None:
                    value.name = choice.name.strip()
                if choice.description is not None:
                    value.description = choice.description.strip()
            value.appearance_id = choose_appearance(draft, choice.story_id, choice, entry.appearance_id)
            names.setdefault(choice.story_id, source.name)
            batch = draft.candidate_edits.get(scene.id)
            patch = batch.items.get(obj.id) if batch else None
            if (patch and patch.story_id or choice.story_id != (entry.story_id or obj.id)) and obj.id not in context.manual_memberships:
                context.manual_memberships.append(obj.id)
            objects[obj.id] = value
        context.objects = list(objects.values())
        context.skipped_objects = False
        validate_appearances(context.objects)
        if completed:
            record_adoption(context, target[0].task_id, [item.candidate for item in entries if not item.adopted], completed)
        if contexts.get(scene.id, {}).get('objects') != context.model_dump(mode='json')['objects']:
            affected.add(scene.id)
        contexts[scene.id] = context.model_dump(mode='json')
    shared = set()
    for edit in body.shared_descriptions:
        member = items.get(edit.member_id)
        identity = (edit.story_id, edit.appearance_id)
        if not member or member.read_only or member.task_id != edit.task_id:
            raise HTTPException(409, '请重新核对共享形象及使用场次')
        if (identity in shared
                or (member.story_id or edit.member_id, member.appearance_id) != identity
                or body.expected_impact is None):
            raise HTTPException(409, '请重新核对共享形象及使用场次')
        shared.add(identity)
        affected.update(set_description(draft, *identity, edit.description))
    affected.discard(keep_draft)
    invalidate_runs(row, draft.scenes, affected, body.expected_impact)
    row.story_names = names
    row.appearances = draft.appearances
    row.contexts = contexts
    row.revision += 1
    row.record_action()
