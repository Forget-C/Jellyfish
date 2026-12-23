"""一次性整合已核对的分镜，保存回执和草稿结束在同一事务内生效。"""
import logging
from hashlib import sha256
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import Field, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.chapters.storyboard_candidates import confirm_loss
from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.permissions import PermissionUnavailable
from app.services.generation_canvas.approval_access import recover_approval
from app.services.task_claim import scheduler_session
from app.services.studio.project_access import require_chapter
from app.services.chapters import storyboard_corrections
from app.services.chapters.storyboard_consolidation import consolidate, delivery_members
from app.core.contracts.directing.common import Contract
from app.models.directing import StoryboardDraft
from app.models.studio import Chapter, Project
from app.models.generation_canvas import GenerationCanvas
from app.models.task import Task
from app.models.llm import Model
from app.services.chapters.storyboard_objects import expired_references, load_object_statuses
from app.schemas.generation_canvas import (
    CanvasDocument, CanvasSave, CanvasSaved, CanvasSourceIndex, CanvasStoryboardOrigin, CanvasStoryboardApplicability,
    CanvasStoryboardScene, TextContentCard, CanvasFixedSource, DeliveredScene, DeliveredShot, CanvasDelivery,
)
from app.services.chapters.canvases import DELIVERY_RECEIPT, canvas_reading
from app.services.chapters.storyboard_generation import lock_draft, progress, record_initiator, verify_receipt
from app.services.chapters.storyboards import without_legacy_choices, DELIVERY_STAGES, DraftRead, DraftScene, load_draft, check_window, missing_continuity, read_draft, review_status
from app.services.generation_canvas.graph_edit import remove_card
from app.services.generation_canvas.store import CanvasStore
from app.services.directing.storyboard_assembly import StoryboardAssembly, record_production_basis


class SceneDeliveryError(HTTPException):
    """候选或引用存在确定的结构问题，按原任务定位修正入口。"""

    def __init__(self, scene: DraftScene, task_id: str, message: str):
        super().__init__(409, f'「{scene.title}」{message}')
        self.task_id = task_id


class DeliveryRequest(Contract):
    """不接受调用方提供的画布文档或候选正文。"""

    revision: int
    task_ids: list[str]
    defer: bool = False
    canvas_id: str | None = None
    discard_edits_version: int | None = None
    discard_candidate_edits: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)


def _retain_confirmed(document, objects):
    """章节分镜允许模型补漏，但补漏不等于创作者确认，也不形成画布引用。"""
    index = document.storyboard
    prepared = {item.object_id for item in index.objects if item.origin == 'prepared'}
    if prepared != objects:
        raise HTTPException(409, '对象或形象引用已变化，请重新核对本场')
    removed = {key for item in index.objects if item.origin == 'missed'
               for key in (item.description_card_id, item.reference_card_id)}
    if not removed:
        return
    index.objects = [item for item in index.objects if item.object_id in objects]
    for key in removed:
        remove_card(document, key)
        index.origins.pop(key, None)
        document.display_titles.pop(f'card:{key}', None)
    for card in document.cards:
        if bindings := getattr(card, 'input_bindings', None):
            card.input_bindings = [binding for binding in bindings if binding.source.card_id not in removed]
    for shot in index.shots:
        for part in [shot, *shot.segments]:
            part.object_ids = [key for key in part.object_ids if key in objects]
        shot.reference_uses = [use for use in shot.reference_uses if use.object_id in objects]
        shot.reference_overrides = {key: value for key, value in shot.reference_overrides.items() if key in objects}


def scene_document(draft: DraftRead, scene: DraftScene, task: Task, overrides) -> CanvasDocument:
    """以本次采用的整章版本定位场次，镜头与场次都引用同一张原文卡。"""
    snapshot, result = task.input_snapshot, task.result or {}
    start, end = scene.span.start, scene.span.end
    excerpt = draft.raw_text[start:end]
    if (task.target_type != 'storyboard_draft' or task.target_id != draft.id
            or snapshot['scene_id'] != scene.id or snapshot['canvas_id'] != draft.canvas_id
            or task.project_id != result.get('document', {}).get('project_id')):
        raise HTTPException(409, '分镜任务不属于当前草稿')
    args = snapshot['run_args']
    if args['script_text'] != excerpt or (args['source_version'] == draft.source_version and args['source_start'] != start):
        raise HTTPException(409, '场次原文依据已变化')
    document = CanvasDocument.model_validate(result['document'])
    # 保留既有任务时，前面新增或移除场次会改变显示序号，不改变镜头身份。
    previous_number = args.get('scene_number')
    current_number = draft.scenes.index(scene) + 1 if len(draft.scenes) > 1 else None
    if previous_number != current_number:
        old = f'第{previous_number}场 · ' if previous_number else ''
        new = f'第{current_number}场 · ' if current_number else ''
        for card in document.cards:
            if card.type == 'direction.shot':
                card.name = new + card.name.removeprefix(old)
    index = document.storyboard
    if (document.id != draft.canvas_id or not index or index.task_id != task.id
            or index.source_version != args['source_version']):
        raise HTTPException(409, '分镜候选不属于当前画布')
    objects = delivery_members(draft, scene.id, task)
    storyboard_corrections.apply(document, task, overrides)
    present = {obj['id'] for obj in (snapshot.get('scene_context') or {}).get('objects', [])}
    _retain_confirmed(document, present)
    additions = [obj for key, obj in objects.items() if key not in present]
    if additions:
        document = StoryboardAssembly({**args, 'objects': additions}, task.id, document).append_confirmed()
        index = document.storyboard
    descriptions = snapshot.get('chapter_descriptions', {})
    for card in document.cards:
        if card.type in ('content.character', 'content.place', 'content.prop') and (obj := objects.get(card.object_id)):
            # 场内预览的重名序号不属于本场称呼，画布整合后再统一编号。
            card.name = obj['name']
            card.text = obj.get('description') or card.text
        if card.type == 'direction.shot' and (origin := index.origins.get(card.id)):
            key = origin.semantic_key.removeprefix('shot:')
            if key in descriptions and card.visible_result.text == descriptions[key]:
                card.visible_result.authorship = 'user'
                origin.manually_edited = True
    for key, origin in index.origins.items():
        if origin.semantic_key.startswith('source_explanation:'):
            document.display_titles[f'card:{key}'] += f' · {scene.title}'
    if index.source_version != draft.source_version:
        _relocate_retained_scene(document, draft, scene, args)
    return document


def _relocate_retained_scene(document, draft, scene, args):
    """增量同步仅保留未受影响的任务。核验旧原文和场内摘录后，只移动交付副本的定位。"""
    fixed = document.fixed_source
    basis = next(card for card in document.cards if card.id == fixed.card_id)
    previous = args['source_start']
    end = previous + len(args['script_text'])
    if (not fixed.whole_chapter or fixed.chapter_version != args['source_version']
            or sha256(basis.text.encode()).hexdigest() != fixed.chapter_version
            or basis.text[previous:end] != args['script_text']):
        raise HTTPException(409, '场次原文依据已变化')
    delta = scene.span.start - previous
    for origin in document.storyboard.origins.values():
        for source in origin.sources:
            if source.card_id != basis.id:
                continue
            if (source.source_version != fixed.chapter_version or source.start is None or source.end is None
                    or not previous <= source.start < source.end <= end
                    or basis.text[source.start:source.end] != source.excerpt):
                raise HTTPException(409, '场次原文依据已变化')
            source.start += delta
            source.end += delta
            source.source_version = draft.source_version
    document.storyboard.source_version = fixed.chapter_version = draft.source_version
    basis.text = draft.raw_text
    basis.selection_end = len(draft.raw_text)
    basis.source_locator = f'{draft.name} · {draft.source_version[:8]}'


def append_notes(document, draft, tasks):
    """合并共享说明，以本次实际采用的解释身份和原文交集记录适用镜头。"""
    index = document.storyboard
    index.source_notes = [item.model_dump(mode='json') for item in draft.source_notes]
    index.effective_notes = [item.model_dump(mode='json') for item in draft.shooting_notes
                             if item.choice in ('adopt', 'delegate')]
    by_note = {}
    current_scopes = {item.id: item.scope for item in draft.shooting_notes}
    for scene in index.scenes:
        if not scene.task_id:
            continue
        snapshot = tasks[scene.task_id].input_snapshot
        scene.shooting_notes = snapshot['run_args'].get('shooting_notes', [])
        scene.source_explanations = snapshot['run_args'].get('source_explanations', [])
        scene.grouping_sources = snapshot.get('grouping_sources', [])
        for note in scene.shooting_notes:
            # 早期任务的揭示限制也从 reveal-0 起编号，交付时始终按场隔离。
            key = note['id']
            if key.startswith('reveal-') and note.get('source') == 'check':
                key = f'{scene.scene_id}:{key}'
            span = note.get('scope') or {'start': 0, 'end': len(draft.raw_text)}
            start, end = span['start'], span['end']
            args = snapshot['run_args']
            if note.get('scope') and args['source_version'] != draft.source_version:
                # 冻结快照仍展示实际任务的旧坐标。共用解释沿用同步时核实的范围，场内说明随镜头平移。
                if current := current_scopes.get(note['id']):
                    start, end = current.start, current.end
                else:
                    delta = scene.start - args['source_start']
                    start, end = start + delta, end + delta
            if key not in by_note:
                text = note['text']
                if note.get('implementation'):
                    text += f"\n方案实现 · {note['implementation']}"
                card = TextContentCard(id=uuid4().hex, text=text)
                document.cards.append(card)
                title = '交由生成设计' if note.get('choice') == 'delegate' else '拍摄解释'
                if note['id'] == scene.scene_id:
                    title += f' · {scene.title}'
                document.display_titles[f'card:{card.id}'] = title
                source = CanvasSourceIndex(card_id=document.fixed_source.card_id, start=start, end=end,
                    excerpt=draft.raw_text[start:end], source_version=draft.source_version)
                by_note[key] = CanvasStoryboardApplicability(fields=['text'], shot_ids=[],
                                                                    phase='all', occurrence_ids=[])
                index.origins[card.id] = CanvasStoryboardOrigin(semantic_key=f"note:{key}", sources=[source],
                                                                applicability=by_note[key])
            by_note[key].shot_ids.extend(
                shot.shot_id for shot in index.shots if shot.shot_id in scene.shot_ids
                and (not note.get('target_member_ids') or set(note['target_member_ids']).intersection(shot.object_ids))
                and (not note.get('last_shot_only') or shot.shot_id == scene.shot_ids[-1])
                and any(source.start < end and start < source.end for source in index.origins[shot.card_id].sources))


def assemble_scenes(draft: DraftRead, candidates: dict[str, CanvasDocument], links: dict) -> CanvasDocument:
    """保持原文顺序，合并各场独立图，未生成场次也保留摘录与来源。"""
    document = next(iter(candidates.values()))
    index = document.storyboard
    basis_id = document.fixed_source.card_id
    cards = [next(card for card in document.cards if card.id == basis_id)]
    for scene in draft.scenes:
        part = candidates.get(scene.id)
        start, end = scene.span.start, scene.span.end
        excerpt = draft.raw_text[start:end]
        card = TextContentCard(id=uuid4().hex, text=excerpt)
        cards.append(card)
        suffix = '' if part else ' · 未生成'
        document.display_titles[f'card:{card.id}'] = f'场次 · {scene.title}{suffix}'
        source = CanvasSourceIndex(card_id=basis_id, start=start, end=end, excerpt=excerpt,
                                   source_version=draft.source_version)
        index.origins[card.id] = CanvasStoryboardOrigin(semantic_key=f'scene:{scene.id}', sources=[source])
        continuity = links.get(scene.id)
        if continuity:
            previous = next((item for item in index.scenes if item.scene_id == continuity['scene_id']), None)
            if not previous or previous.task_id != continuity['task_id']:
                raise SceneDeliveryError(scene, part.storyboard.task_id, '前场任务已变化，请重新核对承接')
            note = TextContentCard(id=uuid4().hex, text=continuity['text'])
            cards.append(note)
            document.display_titles[f'card:{note.id}'] = f'承接 · {previous.title} → {scene.title}'
            index.origins[note.id] = CanvasStoryboardOrigin(
                semantic_key=f'continuity:{scene.id}', sources=index.origins[previous.card_id].sources)
        index.scenes.append(CanvasStoryboardScene(continuity=continuity, scene_id=scene.id, title=scene.title, card_id=card.id,
            start=start, end=end, task_id=part.storyboard.task_id if part else None,
            shot_ids=[shot.shot_id for shot in part.storyboard.shots] if part else []))
        if not part:
            continue
        if part.fixed_source != document.fixed_source:
            raise HTTPException(409, '场次原文依据已变化')
        cards.extend(item for item in part.cards if item.id != basis_id)
        if part is document:
            continue
        document.edges.extend(part.edges)
        document.input_order.update(part.input_order)
        document.display_titles.update(part.display_titles)
        for group in part.groups:
            if basis_id in group.card_ids:
                common = next((existing for existing in document.groups if basis_id in existing.card_ids), None)
                if common:
                    common.card_ids.extend(key for key in group.card_ids if key != basis_id)
                else:
                    document.groups.append(group)
            else:
                document.groups.append(group)
        index.origins.update(part.storyboard.origins)
        index.objects.extend(part.storyboard.objects)
        index.shots.extend(part.storyboard.shots)
    document.cards = cards
    return document


def delivery_source(document, draft, tasks):
    """原稿任务已逐镜校验顺序。只从受理快照读取原稿，不按当前章节重新划分。"""
    index = document.storyboard
    cards = {card.id: card for card in document.cards}
    shots = {shot.shot_id: shot for shot in index.shots}
    scenes = []
    for scene in index.scenes:
        snapshot = tasks[scene.task_id].input_snapshot if scene.task_id else {}
        args = snapshot.get('run_args', {})
        originals = args.get('original_shots') or [None] * len(scene.shot_ids)
        delivered = []
        for key, original in zip(scene.shot_ids, originals, strict=True):
            shot = shots[key]
            delivered.append(DeliveredShot(**shot.model_dump(), original=original,
                                           description=cards[shot.card_id].visible_result.text or ''))
        scenes.append(DeliveredScene(**scene.model_dump(), shots=delivered, model_name=snapshot.get('model_name'),
                                     chapter_clues=args.get('chapter_clues', []), related_scenes=args.get('related_scenes', [])))
    reading = draft.adopted_understanding
    return CanvasFixedSource(**{**document.fixed_source.model_dump(),
        'source_explanations': [note.model_dump(mode='json') for note in draft.current_explanations],
        'source_classifications': (reading or {}).get('classifications', []),
        'source_identities': (reading or {}).get('identities', []),
        'delivery': CanvasDelivery(understanding=canvas_reading(reading), scenes=scenes)})


def record_failure(row: StoryboardDraft, revision: int, task_ids: list[str]) -> None:
    """结束本次尝试并拒绝原请求迟到写入，保留候选和原画布。"""
    row.stage = 'configure'
    row.revision = revision + 1
    row.delivery_request = {'failed': True, 'task_ids': task_ids}


async def check_delivery(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                         body: DeliveryRequest) -> DraftRead:
    """核对原请求与首次保存回执，不重新发起交付。"""
    row = await load_draft(db, project_id, chapter_id, draft_id)
    if not body.canvas_id or row.canvas_id != body.canvas_id:
        raise HTTPException(409, '目标画布已变化')
    if row.stage == 'delivered':
        if row.revision != body.revision or sorted((row.task_ids or {}).values()) != sorted(body.task_ids):
            raise HTTPException(409, '交付请求已变化')
        if not await CanvasStore(db, project_id).save_receipt(row.canvas_id, DELIVERY_RECEIPT):
            raise HTTPException(404, '画布不存在')
    elif row.stage in DELIVERY_STAGES:
        verify_receipt(db, row, 'delivery')
        check_window(db, row)
        if without_legacy_choices(row.delivery_request) != body.model_dump(mode='json', exclude={'defer'}):
            raise HTTPException(409, '交付请求已变化')
    elif (row.delivery_request or {}).get('failed'):
        verify_receipt(db, row, 'delivery')
    return await progress(db, row, project_id)


async def deliver(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                  body: DeliveryRequest) -> CanvasSaved | None:
    """核实请求时只读首次保存回执，不读取已被继续编辑的画布修订。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if (body.defer or body.canvas_id is not None) and body.canvas_id != row.canvas_id:
        raise HTTPException(409, '目标画布已变化')
    from app.services.generation_canvas.retirement_upgrade import EXPIRED_REASON, RETIRED_STAGE
    if row.stage != 'delivered' and await db.scalar(select(Task.id).where(
            Task.id.in_(body.task_ids), Task.target_type == 'storyboard_draft', Task.target_id == row.id,
            Task.stage == RETIRED_STAGE).limit(1)):
        raise HTTPException(409, EXPIRED_REASON)
    active = row.task_ids or {}
    if row.stage != 'delivered':
        active = {item['id']: active[item['id']] for item in row.scenes
                  if item.get('selected', True) and item['id'] in active}
    if not row.canvas_id or row.revision != body.revision or sorted(active.values()) != sorted(body.task_ids):
        raise HTTPException(409, '请核对最新场次任务')
    store = CanvasStore(db, project_id)
    if row.stage == 'delivered':
        receipt = await store.save_receipt(row.canvas_id, DELIVERY_RECEIPT)
        if not receipt:
            raise HTTPException(404, '画布不存在')
        return CanvasSaved.model_validate(receipt)
    if row.stage != 'configure':
        raise HTTPException(409, '请先确认当前场次范围')
    draft = read_draft(row)
    selected = [scene for scene in draft.scenes if scene.selected]
    if missing_continuity(row.scenes).intersection(active):
        raise HTTPException(409, '请核对承接依据')
    if not selected or {scene.id for scene in selected} != set(active):
        raise HTTPException(409, '仍有场次待生成')
    tasks = {task.id: task for task in (await db.scalars(select(Task).where(
        Task.id.in_(body.task_ids), Task.status == 'succeeded', Task.project_id == project_id,
        Task.target_type == 'storyboard_draft', Task.target_id == row.id).with_for_update())).all()}
    if len(tasks) != len(selected):
        raise HTTPException(409, '场次任务已变化')
    if expired := await expired_references(db, project_id, draft):
        names = '、'.join(scene.title for scene in selected if scene.id in expired)
        raise HTTPException(409, f'「{names}」项目参考已失效，请更新对象参考')
    # 候选实质修改递增草稿修订，镜头暂存使用独立版本。两者均在草稿锁内核对。
    if draft.candidate_edits:
        await load_object_statuses(db, project_id, draft)
        confirm_loss(draft, draft.candidate_edits, body.discard_candidate_edits)
    if row.temporary_edits and body.discard_edits_version != row.temporary_edits['inputs']['version']:
        current = await progress(db, row, project_id)
        if current.unselected_edits or current.unapplied_edits():
            raise HTTPException(409, '请先核对尚未应用的镜头描述或意见')
    # 停用不改变已有镜头和卡片。提交与后台首次保存均核对实际卡片引用，防止排队期间删除。
    required = {scene.id: {card['model_id'] for card in
                            ((tasks[active[scene.id]].result or {}).get('document') or {}).get('cards', [])
                            if card.get('type') == 'model.video' and card.get('model_id')}
                for scene in selected}
    models = set().union(*required.values())
    if models:
        existing = set(await db.scalars(select(Model.id).where(
            Model.id.in_(models), Model.category == 'video').order_by(Model.id).with_for_update()))
        invalid = [scene.title for scene in selected if required[scene.id] - existing]
        if invalid:
            raise HTTPException(409, f'「{"、".join(invalid)}」的视频模型已删除或类别已变更，请重新选择或仅生成分镜设计')
    for scene in selected:
        task = tasks[active[scene.id]]
        for item in (task.result or {}).get('backfill_decisions', []):
            if item['required'] and item.get('choice') != 'repair':
                label = item['name'] + (f" · {item['appearance']}" if item.get('appearance') else '')
                raise SceneDeliveryError(scene, task.id, f'「{label}」必要引用待解决，请核对补漏详情')
        if review_status(task) != 'passed':
            raise SceneDeliveryError(scene, task.id, '请先核对分镜审查问题')
    if body.defer:
        record_initiator(db, row, 'delivery')
        row.stage = 'delivering'
        row.delivery_request = body.model_dump(mode='json', exclude={'defer'})
        row.record_action()
        return None
    candidates = {}
    for scene in selected:
        task = tasks[active[scene.id]]
        try:
            candidates[scene.id] = scene_document(draft, scene, task, (row.shot_corrections or {}).get(task.id))
        except (ValidationError, KeyError, HTTPException) as exc:
            message = exc.detail if isinstance(exc, HTTPException) else '分镜结构异常，请核对或重做本场'
            raise SceneDeliveryError(scene, task.id, message) from exc
    links = {scene.id: tasks[row.task_ids[scene.id]].input_snapshot['run_args'].get('continuity')
             for scene in selected}
    # 不改后场任务的受理依据。只将已核实等价的旧承接指向本次实际交付的前场。
    for key, link in links.items():
        if link and (previous := tasks.get(active.get(link['scene_id']))):
            if link['task_id'] in previous.result.get('equivalent_endings', []):
                links[key] = {**link, 'task_id': previous.id}
    document = assemble_scenes(draft, candidates, links)
    append_notes(document, draft, tasks)
    document.name = draft.name
    consolidate(document, tasks, draft)
    record_production_basis(document)
    canvas = await db.get(GenerationCanvas, row.canvas_id, with_for_update=True)
    if not canvas or canvas.project_id != project_id or canvas.kind != 'creating':
        raise HTTPException(409, '目标画布已变化')
    if any(task.result['base_revision'] != canvas.revision for task in tasks.values()):
        raise HTTPException(409, '目标画布版本已变化')
    document.fixed_source = delivery_source(document, draft, tasks)
    # 尚未公开的创建目标与交付同事务固定，后续仍由普通保存校验不可改写。
    canvas.document = {**canvas.document, 'fixed_source': document.fixed_source.model_dump(mode='json')}
    canvas.kind = 'scene'
    await db.flush()
    try:
        receipt = await store.save(canvas.id, CanvasSave(request_id=DELIVERY_RECEIPT,
                                   expected_revision=canvas.revision, document=document.model_dump()))
    except HTTPException as exc:
        if exc.status_code == 422 and isinstance(exc.detail, dict):
            card_id = exc.detail.get('target', {}).get('card_id')
            for scene in selected:
                task = tasks[active[scene.id]]
                if card_id and any(card['id'] == card_id for card in task.result['document']['cards']):
                    raise SceneDeliveryError(scene, task.id, exc.detail['message']) from exc
        raise
    # 保存、实际引用及首次回执仍在同一事务。晚到的失权会回滚整个交付。
    try:
        await db.access.verify_member()
    except IdentityUnavailable as error:
        raise PermissionUnavailable from error
    except (MissingIdentity, UnknownUser, InvalidMembership) as error:
        raise HTTPException(403, '原交付成员已失效') from error
    await require_chapter(db, chapter_id, 'update')
    row.organization_state = None
    row.waiting_authorizations = None
    row.receipt_initiators = None
    row.authorization_receipts = None
    row.task_ids = active
    row.shooting_notes = None
    row.initial_video_model = None
    row.contexts = None
    row.temporary_edits = None
    row.candidate_edits = None
    row.story_names = None
    row.appearances = None
    row.shot_corrections = None
    row.delivery_request = None
    row.stage, row.raw_text, row.scenes = 'delivered', '', []
    await db.flush()
    return CanvasSaved.model_validate(receipt)


async def advance_delivery(sessions, *, identities, policy) -> None:
    """调度只取归属线索。原成员暂时无法核实时保留原请求，其他租户仍可交付。"""
    async with sessions() as db:
        pending = list(await db.execute(select(StoryboardDraft.id, Project.tenant_id)
            .join(Chapter, Chapter.id == StoryboardDraft.chapter_id)
            .join(Project, Project.id == Chapter.project_id)
            .where(StoryboardDraft.stage.in_(DELIVERY_STAGES), Project.tenant_id.is_not(None))
            .order_by(StoryboardDraft.last_action_at)))
    for draft_id, tenant in pending:
        try:
            await _advance_one(sessions, draft_id, tenant, identities, policy)
            return
        except (IdentityUnavailable, PermissionUnavailable):
            continue


async def _advance_one(sessions, draft_id, tenant, identities, policy):
    """按原交付人恢复，行锁内再次比对归属和修订，不能消费另一次交付。"""
    engine = sessions.kw['bind']
    async with scheduler_session(engine, tenant) as queue:
        observed = (await queue.execute(select(StoryboardDraft.revision, StoryboardDraft.receipt_initiators)
            .where(StoryboardDraft.id == draft_id, StoryboardDraft.stage.in_(DELIVERY_STAGES)))).first()
    if not observed:
        return
    revision, owners = observed
    owner = (owners or {}).get('delivery')
    access = await recover_approval(sessions, tenant, owner, identities, policy)
    session = access.session() if access else scheduler_session(engine, tenant)
    async with session as db, db.begin():
        pending = (await db.execute(select(StoryboardDraft, Chapter.project_id).join(Chapter)
            .where(StoryboardDraft.id == draft_id, StoryboardDraft.revision == revision,
                   StoryboardDraft.stage.in_(DELIVERY_STAGES)).with_for_update(skip_locked=True))).first()
        if not pending:
            return
        row, project_id = pending
        if (row.receipt_initiators or {}).get('delivery') != owner:
            return
        if not access:
            record_failure(row, revision, list((row.task_ids or {}).values()))
            return
        request = without_legacy_choices(row.delivery_request)
        try:
            async with db.begin_nested():
                await require_chapter(db, row.chapter_id, 'update', lock=True)
                body = DeliveryRequest.model_validate(request)
                row.stage = 'configure'
                await db.flush()
                await deliver(db, project_id, row.chapter_id, UUID(row.id), body)
        except (IdentityUnavailable, PermissionUnavailable):
            raise
        except HTTPException as exc:
            record_failure(row, request['revision'], request['task_ids'])
            if isinstance(exc, SceneDeliveryError):
                row.delivery_request = {'blocked_task': exc.task_id, 'message': exc.detail, 'task_ids': request['task_ids']}
            elif exc.status_code == 409:
                # 模型或项目参考按最新状态重查，修复前不提供保存重试。
                row.delivery_request = None
        except Exception:
            logging.getLogger(__name__).exception('Storyboard delivery failed')
            record_failure(row, request['revision'], request['task_ids'])
