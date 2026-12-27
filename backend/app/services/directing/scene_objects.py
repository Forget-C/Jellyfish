"""前置对象提取交付与场次参考选择，不读取或更新旧场次版本。"""

from app.services.chapters.explanations import camera_note, explanation_basis, source_version, storyboard_explanations
from collections import Counter
from hashlib import sha256

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.directing.scene_objects import (
    ObjectExtractionRequest, SceneObjectCandidate, SceneObjectCandidateApplication, SceneObjectCandidateReceipt,
    SceneObjectCandidateReview, SceneObjectChoice, SceneObjectExtraction, SceneObjectExtractionInput,
    SceneObjectExtractionResult, SceneObjectRead, SceneObjectsRead, SceneObjectTaskRead,
)
from app.core.contracts.directing.workspace import SourceSpan
from app.core.contracts.task import TERMINAL_TASK_STATUSES, TaskStatus
from app.models.directing import Sequence
from app.models.llm import ModelCategoryKey
from app.models.studio import FileUsage
from app.models.task import Task
from app.services.directing.scene_canvas import SCENE_TASK_ORDER, SceneCanvasService
from app.services.directing.store import RevisionConflict
from app.services.llm.resolver import get_model_by_category
from app.schemas.task import TaskCreatedRead
from app.services.directing.storyboard_scope import source_span
from app.services.task_service import require_task_initiator
from app.services.one_shot_tasks import submit_one_shot_task
from app.services.one_shot_agents import SCENE_OBJECT_EXTRACTION


OBJECT_EXTRACTION_KIND = 'directing_object_extract'


def _source_digest(text: str, version: str, start: int | None) -> str:
    """同章修订的不同选取范围也必须区分。"""
    return sha256(f'{version}:{start}:{text}'.encode()).hexdigest()


async def extraction_basis_current(db, task):
    """发出前复查当前场次及允许的材料。选图不改变提取依据，应用时再核对准备修订。"""
    from app.models.studio import Chapter
    snapshot = task.input_snapshot
    result = (await db.execute(select(Sequence, Chapter).join(Chapter, Sequence.chapter_id == Chapter.id).where(
        Sequence.id == task.target_id, Sequence.is_current.is_(True), Chapter.id == snapshot['chapter_id'],
        Chapter.project_id == task.project_id,
    ).with_for_update())).one_or_none()
    if not result:
        return False
    sequence, chapter = result
    args = snapshot['agent_input']
    return (args['sequence_id'] == sequence.id and
            args['source_digest'] == _source_digest(sequence.source_text, sequence.source['version'], sequence.source_start) and
            args['explanation_version'] == explanation_basis(chapter)['version'])


def _candidates(result: SceneObjectExtraction, args: dict) -> list[SceneObjectCandidate]:
    """用冻结文本核对唯一摘录与资产建议，区分共用出处的对象。"""
    text = args['script_text']
    valid_assets = {(item['kind'], item['id']) for item in args['existing_assets']}
    known = {(item['kind'], item['id']) for item in args.get('confirmed_stories', [])}
    objects, identities, keys = [], {}, []
    for row in result.objects:
        try:
            start, end = source_span(text, row.excerpt)
        except ValueError as error:
            raise ValueError('对象出处必须是本场原文中可唯一定位的完整摘录') from error
        if row.story_id and (row.kind, row.story_id) not in known:
            raise ValueError('对象身份必须来自已确认的故事对象')
        if row.asset_id and (row.kind, row.asset_id) not in valid_assets:
            raise ValueError('对象建议关联了不存在或类型不符的项目资产')
        identity = sha256(f"{args['sequence_id']}:{args['source_digest']}:{row.kind}:{start}:{end}".encode()).hexdigest()
        key = ('story', row.story_id) if row.story_id else ('group', row.local_group) if row.local_group else ('name', row.name)
        keys.append(key)
        identities.setdefault(identity, set()).add(key)
        objects.append(SceneObjectCandidate(id=identity, kind=row.kind, name=row.name, description=row.description,
            excerpt=text[start:end], span=SourceSpan(start=start, end=end), suggested_asset_id=row.asset_id,
            suggested_story_id=row.story_id))
    # 单一出处保持旧 ID，避免重提改名丢失已选参考；并列对象不能靠返回顺序区分。
    for candidate, key in zip(objects, keys, strict=True):
        if len(identities[candidate.id]) > 1:
            candidate.id = sha256(f'{candidate.id}:{key}'.encode()).hexdigest()
    return objects


def object_candidates(result: SceneObjectExtraction, args: dict) -> list[SceneObjectCandidate]:
    """独立场次不支持把同一对象重复写入准备清单。"""
    objects = _candidates(result, args)
    for row, candidate in zip(result.objects, objects, strict=True):
        # 本场不建立章节形象。用明确的稳定形象区分同一出处，重排时仍能保留各自的选图。
        name = (row.appearance_name or '').strip()
        if name and row.appearance_kind not in (None, 'temporary'):
            candidate.id = sha256(f'{candidate.id}:{name}'.encode()).hexdigest()
            candidate.description = '；'.join(filter(None, (name, candidate.description)))
    if len({item.id for item in objects}) != len(objects):
        raise ValueError('同一对象不可重复提取')
    return objects


def _matching_source(current, old):
    """容许摘录边界调整，交集须覆盖短段八成以上，且至少占长段一半。"""
    if current['kind'] != old['kind']:
        return False
    hint = current['suggested_story_id']
    if (hint and hint != old['story']) or (not hint and current['name'] != old['name']):
        return False
    a, b = current['span'], old['span']
    if not b:
        return bool(hint and old['name'] in current['excerpt'])
    overlap = min(a['end'], b['end']) - max(a['start'], b['start'])
    short, long = sorted((a['end'] - a['start'], b['end'] - b['start']))
    return overlap * 5 >= short * 4 and overlap * 2 >= long


def _semantic_match(current, prior, assignment, link):
    """新旧摘录须分别有可核验证据，禁止仅靠名称或形象顺序沿用旧 ID。"""
    if not link or not link.continuity or not link.previous_quote or not link.current_quote:
        return []
    if link.current_quote.strip() == current['name'] or link.current_quote not in current['excerpt']:
        return []
    look = assignment.get('appearance', 'default')
    matches = [old for old in prior if old['kind'] == current['kind']
               and (not current['suggested_story_id'] or current['suggested_story_id'] == old['story'])
               and (old['appearance'] == look or assignment.get('name') and assignment['name'] == old.get('label'))
               and link.previous_quote.strip() != old['name'] and link.previous_quote in old.get('excerpt', '')]
    return matches if len(matches) == 1 and matches[0]['id'] == link.previous_id else []


def match_reextraction(result, prior):
    """保留稳定 ID，再只沿用新旧双向唯一的同场成员，避免多个摘录抢占同一身份。"""
    assignments = result['assignments']
    links = result.pop('reextraction_links', {})
    members = result['objects']
    stable = {item['id'] for item in members} & {old['id'] for old in prior}
    choices = {}
    # 仅同名同段新旧各一人时允许将形象变化提交核对，共用出处的多形象仍须分别匹配。
    def source_key(row):
        return row['kind'], row['name'], row['excerpt']

    old_sources = Counter(map(source_key, prior))
    new_sources = Counter(map(source_key, members))
    for item in members:
        if item['id'] in stable:
            continue
        assignment = assignments.get(item['id'], {})
        if assignment.get('match_required'):
            continue
        appearance = assignment.get('appearance', 'default')
        # 同形象多处出场可能仅后一个摘录能与旧成员可靠对应，逐处定位后再选主出处。
        sources = [(item, links.get(item['id'])), *item.get('additional_evidence', [])]
        found = {}
        for index, (source, link) in enumerate(sources):
            matches = [old for old in prior if _matching_source(source, old)
                       and (old['appearance'] == appearance
                            or assignment.get('name') and old.get('label') == assignment['name'])]
            if not matches and old_sources[source_key(source)] == new_sources[source_key(source)] == 1:
                matches = [old for old in prior if source_key(old) == source_key(source) and _matching_source(source, old)]
            if not matches:
                matches = _semantic_match(source, prior, assignment, link)
            for old in matches:
                found.setdefault(old['id'], (old, index))
        if not stable.intersection(found):
            choices[item['id']] = list(found.values())
    counts = Counter(old['id'] for matches in choices.values() for old, _ in matches)
    for current in members:
        matches = choices.get(current['id'], [])
        if len(matches) != 1 or counts[matches[0][0]['id']] != 1:
            continue
        old, index = matches[0]
        if index:
            source = current['additional_evidence'][index - 1][0]
            for field in ('name', 'excerpt', 'span'):
                current[field], source[field] = source[field], current[field]
        assignment = assignments.pop(current['id'], None)
        current['id'] = old['id']
        if assignment:
            if not current['suggested_story_id'] and assignment['name'] and assignment['name'] == old.get('label'):
                assignment.update(story=old['story'], appearance=old['appearance'])
            assignments[old['id']] = assignment
    result['merged_evidence'] = {
        item['id']: [(source['name'], source['excerpt']) for source, _ in item.pop('additional_evidence')]
        for item in members if 'additional_evidence' in item
    }


def extraction_scope(result, text):
    """核对问题对应的候选和原文，禁止借漏项替换已有对象。"""
    selected, spans = set(), []
    for issue in result.issues:
        if bool(issue.indices) == (issue.kind == 'missing'):
            raise ValueError('漏项不应引用已有对象，其他问题须指明候选')
        span = source_span(text, issue.excerpt)
        spans.append(span)
        for index in issue.indices:
            if not 0 <= index < len(result.objects):
                raise ValueError('问题引用的候选不存在')
            original = source_span(text, result.objects[index].excerpt)
            if original[0] >= span[1] or original[1] <= span[0]:
                raise ValueError('问题出处与候选无关')
            selected.add(index)
    return selected, spans


def repair_extraction(result, args, scope, correct):
    """只替换问题覆盖的候选，保留其他对象的出处和形象。"""
    selected, spans = scope
    patch = correct({**args, 'repair_objects': [dict(result.objects[i].model_dump(), index=i) for i in sorted(selected)],
                     'repair_issues': [issue.model_dump() for issue in result.issues]})
    covered = set()
    for row in patch.objects:
        start, end = source_span(args['script_text'], row.excerpt)
        matches = {i for i, (a, b) in enumerate(spans) if a <= start and end <= b}
        if not matches:
            raise ValueError('修正结果超出本场问题出处')
        covered.update(matches)
    if any(issue.kind != 'split' and i not in covered for i, issue in enumerate(result.issues)):
        raise ValueError('未完成对象修正，不能以删除代替补漏、别称合并或分类调整')
    kept = [row for index, row in enumerate(result.objects) if index not in selected]
    repaired = SceneObjectExtraction(objects=kept + patch.objects)
    storyboard_extraction(repaired, args)
    return repaired


def _participant_description(row, objects):
    """关系仅补入本场描述，不能据此把设备与语音角色、群体与队员归为同一身份。"""
    details = []
    for name, kind in ((row.voice_device, 'prop'), (row.member_of, 'character')):
        if not name:
            continue
        targets = [item for item in objects if item.kind == kind and item.name == name]
        if row.kind != 'character' or len(targets) != 1 or targets[0] is row:
            raise ValueError('角色关联的设备或群体须能在本场候选中唯一定位')
        if kind == 'prop':
            details.append(f'语音角色，通过{name}发声。')
        else:
            target = targets[0]
            if (row.local_group and row.local_group == target.local_group) or (row.story_id and row.story_id == target.story_id):
                raise ValueError('群体和独立成员不能共用故事身份')
            details.append(f'隶属{name}。')
    return ''.join(details) + row.description


def storyboard_extraction(result: SceneObjectExtraction, args: dict) -> dict:
    """章节提取允许同段多形象，场内临时分组不作为持久身份。"""
    members, assignments, groups, occupied = {}, {}, {}, {}
    links = {}
    for row, candidate in zip(result.objects, _candidates(result, args), strict=True):
        # 模型即使额外返回同名对象，也仅接纳所选出处的本场成员。
        suggestions = args.get('production_suggestions')
        if suggestions:
            selected = [item for item in suggestions if row.name in (item['name'], item['excerpt'])
                        and (candidate.span.start <= item['start'] and item['end'] <= candidate.span.end
                             or not item['identity_id'] and item['start'] <= candidate.span.start
                             and candidate.span.end <= item['end'])]
            if len(selected) != 1:
                continue
            source = selected[0]
            if source['identity_id']:
                candidate.span = SourceSpan(start=source['start'], end=source['end'])
                candidate.excerpt = source['excerpt']
            if source['role'] == '语音角色':
                candidate.suggested_asset_id = None
        candidate.description = _participant_description(row, result.objects)
        group = (row.kind, row.local_group or candidate.id)
        story = row.story_id or groups.setdefault(group, candidate.id)
        known = (args.get('known_appearances') or {}).get(story, {})
        name = row.appearance_name.strip() if row.appearance_kind not in (None, 'temporary') and row.appearance_name else ''
        appearance = row.appearance_id
        pending = not appearance and not name and len(known) > 1
        if appearance and appearance != 'default' and appearance not in known:
            raise ValueError('形象必须来自对应故事身份')
        if not appearance and name:
            matches = [key for key, label in known.items() if label == name]
            if len(matches) > 1:
                # 已有身份内的同名形象无法唯一匹配，不能另造一个同名形象。
                pending = True
            elif matches:
                appearance = matches[0]
            if not appearance and not pending:
                appearance = sha256(f'{story}:{name}'.encode()).hexdigest()[:32]
        appearance = appearance or 'default'
        slot = row.kind, story, appearance
        if slot in occupied:
            prior, prior_key = occupied[slot]
            if not row.story_id and prior != (row.local_group, row.name if not row.local_group else None):
                raise ValueError('同一出处存在不同对象，请分别标明出处')
            member = members[prior_key]
            if candidate.excerpt != member['excerpt'] or row.name != member['name']:
                member.setdefault('additional_evidence', []).append((candidate.model_dump(mode='json'), row))
            detail = candidate.description or (row.excerpt if row.appearance_kind == 'temporary' else '')
            if detail and detail not in member['description']:
                member['description'] = '；'.join(filter(None, (member['description'], detail)))
            continue
        if appearance != 'default':
            candidate.id = sha256(f'{candidate.id}:{appearance}'.encode()).hexdigest()
        if candidate.id in members:
            raise ValueError('同类型同形象对象必须使用可独立定位的原文出处')
        occupied[slot] = (row.local_group, row.name if not row.local_group else None), candidate.id
        members[candidate.id] = candidate.model_dump(mode='json')
        if row.previous_id:
            links[candidate.id] = row
        if pending or row.local_group or appearance != 'default':
            assignments[candidate.id] = {'story': story, 'appearance': appearance, 'name': known.get(appearance, name)}
            if pending:
                assignments[candidate.id]['match_required'] = True
    return {'objects': list(members.values()), 'assignments': assignments, 'reextraction_links': links}


class SceneObjectService(SceneCanvasService):
    """真实场次及项目为读写边界，任务和人工准备有各自的持久化职责。"""

    def _tasks(self, sequence_id: str):
        return select(Task).where(Task.project_id == self.project_id, Task.target_type == 'directing_sequence',
                                   Task.target_id == sequence_id, Task.kind == OBJECT_EXTRACTION_KIND)

    @staticmethod
    def task_read(task: Task) -> SceneObjectTaskRead:
        """将统一任务状态投影为场次对象状态。"""
        return SceneObjectTaskRead(task_id=task.id, status=TaskStatus(task.status), stage=task.stage, error=task.error_message)

    async def read_objects(self, chapter_id: str, sequence_id: str) -> SceneObjectsRead:
        """保留上次成功准备，单独展示最新任务及当前文件有效性。"""
        sequence, chapter = await self._scene(chapter_id, sequence_id)
        task = (await self.db.execute(self._tasks(sequence_id)
            .with_only_columns(Task.id, Task.status, Task.stage, Task.error_message)
            .order_by(SCENE_TASK_ORDER.desc(), Task.created_at.desc(), Task.id.desc()).limit(1))).one_or_none()
        if task and task.status == TaskStatus.succeeded:
            # 任务可能在两次查询之间提交，成功状态要随最新准备结果返回。
            await self.db.refresh(sequence, ['object_preparation'])
        prepared = sequence.object_preparation or {}
        assets = await self.assets(main_only=True)
        by_identity = {(asset.kind, asset.id): asset for asset in assets}
        candidates = [SceneObjectCandidate.model_validate(value) for value in prepared.get('objects', [])]
        objects = []
        for candidate in candidates:
            asset = by_identity.get((candidate.kind, candidate.asset_id))
            main = asset.main_image_file_id if asset else None
            state = 'ready' if main else 'unassociated' if not candidate.asset_id else 'missing' if asset else 'unavailable'
            objects.append(SceneObjectRead(**candidate.model_dump(), image_file_id=main, reference_state=state))
        digest = _source_digest(sequence.source_text, sequence.source['version'], sequence.source_start)
        latest_result = (await self.db.execute(self._tasks(sequence_id).with_only_columns(Task.id, Task.result).where(
            Task.input_snapshot['chapter_id'].as_string() == chapter_id,
            Task.status == TaskStatus.succeeded,
        ).order_by(SCENE_TASK_ORDER.desc(), Task.created_at.desc(), Task.id.desc()).limit(1))).one_or_none()
        candidate_task_id = latest_result.id if latest_result and (latest_result.result or {}).get('pending_application') else None
        return SceneObjectsRead(revision=prepared.get('revision', 0), source_version=prepared.get('source_version'),
            source_changed=bool(prepared and (prepared['source_digest'] != digest or
                (prepared.get('explanation_version') or source_version('[]')) != explanation_basis(chapter)['version'])), objects=objects, assets=assets,
            task=self.task_read(task) if task else None, candidate_task_id=candidate_task_id)

    async def submit_extraction_task(self, chapter_id: str, sequence_id: str, body: ObjectExtractionRequest) -> TaskCreatedRead:
        """在场次写锁下冻结依据，由通用任务服务受理。"""
        sequence, chapter = await self._scene(chapter_id, sequence_id, lock=True)
        request = body.model_dump(mode='json')
        tasks = self._tasks(sequence_id)
        existing = await self.db.scalar(tasks.where(Task.input_snapshot['object_extraction']['request_id'].as_string() == body.request_id))
        if existing:
            require_task_initiator(self.db, existing)
            if existing.input_snapshot['object_extraction'] != request:
                raise RevisionConflict('对象提取请求身份已用于另一份内容')
            return TaskCreatedRead(task_id=existing.id, status=TaskStatus(existing.status), reused=True)
        source = self.sequence_read(sequence, chapter).source
        if not sequence.is_current or not sequence.source_text.strip() or source.kind != 'chapter' or source.reference != chapter.id:
            raise ValueError('此场次没有可用的已确认原文')
        if await self.db.scalar(tasks.where(Task.status.not_in(TERMINAL_TASK_STATUSES)).limit(1)):
            raise RevisionConflict('本场已有对象提取任务，请等待或重试核实')
        model = await get_model_by_category(self.db, ModelCategoryKey.text, model_or_id=body.model_id)
        assets = sorted(await self.assets(), key=lambda asset: (asset.kind, asset.name, asset.id))
        explanations = explanation_basis(chapter) if source.version == source_version(chapter.raw_text) else None
        # 准备修订仍绑定整章解释版本。仅发送全章适用及与本场相交的原意解释。
        start = sequence.source_start
        applicable = [item for item in storyboard_explanations(chapter)
                      if not camera_note(item['text']) and (item.get('start') is None or
                          start is not None and item['start'] < start + len(sequence.source_text) and start < item['end'])]
        args = {'sequence_id': sequence_id, 'script_text': sequence.source_text, 'source_start': sequence.source_start, 'source_version': source.version,
                'source_digest': _source_digest(sequence.source_text, source.version, sequence.source_start),
                'source_explanations': applicable if explanations else [],
                'explanation_version': explanations['version'] if explanations else source_version('[]'),
                'preparation_revision': (sequence.object_preparation or {}).get('revision', 0),
                'existing_assets': [{'id': asset.id, 'kind': asset.kind, 'name': asset.name, 'description': asset.description[:800]}
                                    for asset in assets[:120]]}
        return await submit_one_shot_task(
            self.db, operation=SCENE_OBJECT_EXTRACTION, request_id=body.request_id,
            inputs=SceneObjectExtractionInput.model_validate(args), target_type='directing_sequence',
            target_id=sequence_id, project_id=self.project_id, model_id=model.id, reject_active=False,
            title='提取场次对象', request_payload=request, metadata={'chapter_id': chapter.id, 'sequence_id': sequence_id},
            snapshot_metadata={'scene_admission_order': await self._next_scene_task_order(sequence_id),
                               'object_extraction': request, 'chapter_id': chapter.id})

    @staticmethod
    def _extraction_args(task: Task) -> dict:
        """新任务和迁移前的候选均可读取提交时的依据。"""
        return task.input_snapshot.get('agent_input') or task.input_snapshot['run_args']

    async def save_choice(self, chapter_id: str, sequence_id: str, object_id: str, body: SceneObjectChoice) -> SceneObjectsRead:
        """按候选、资产类型与项目归属校验，只保存本场资源选用。"""
        sequence, _ = await self._scene(chapter_id, sequence_id, lock=True)
        if not sequence.is_current:
            raise ValueError('此场次已退出当前划分')
        preparation = sequence.object_preparation or {}
        if preparation.get('revision') != body.expected_revision:
            raise RevisionConflict('场次对象准备已更新，请重新核对')
        candidates = [SceneObjectCandidate.model_validate(item) for item in preparation['objects']]
        candidate = next((item for item in candidates if item.id == object_id), None)
        if candidate is None:
            raise HTTPException(404, 'Object not found in scene')
        from app.models.studio import Project
        await self.db.scalar(select(Project).where(Project.id == self.project_id).with_for_update())
        asset = next((item for item in await self.assets(main_only=True) if item.kind == candidate.kind and item.id == body.asset_id), None)
        if body.asset_id and not asset:
            raise ValueError('所选资产不属于当前项目或类型不符')
        candidate.asset_id = body.asset_id
        sequence.object_preparation = {**preparation, 'revision': body.expected_revision + 1,
                                       'objects': [item.model_dump(mode='json') for item in candidates]}
        await self.db.flush()
        return await self.read_objects(chapter_id, sequence_id)

    async def _extraction_task(self, chapter_id: str, sequence_id: str, task_id: str) -> Task:
        """候选读取及应用均先核实任务的真实章节和场次归属。"""
        task = await self.db.scalar(self._tasks(sequence_id).where(Task.id == task_id,
            Task.input_snapshot['chapter_id'].as_string() == chapter_id))
        if not task:
            raise HTTPException(404, '未找到此场次的对象提取任务')
        return task

    @staticmethod
    def _extraction_result(task: Task) -> SceneObjectExtractionResult | None:
        if task.status != TaskStatus.succeeded or 'pending_application' not in (task.result or {}):
            return None
        return SceneObjectExtractionResult.model_validate(task.result)

    async def _candidate_plan(self, sequence: Sequence, task: Task, result: SceneObjectExtractionResult
                        ) -> tuple[SceneObjectCandidateReview, list[SceneObjectCandidate]]:
        """按冻结出处产生的身份匹配，保留当前人工选择，并绑定当前准备修订。"""
        prepared = sequence.object_preparation or {}
        revision = prepared.get('revision', 0)
        digest = _source_digest(sequence.source_text, sequence.source['version'], sequence.source_start)
        current_explanation_version = explanation_basis(await self.chapter(sequence.chapter_id))['version']
        args = self._extraction_args(task)
        source_changed = (digest != args['source_digest'] or
            args.get('explanation_version', source_version('[]'))
            != current_explanation_version)
        previous = {row['id']: SceneObjectCandidate.model_validate(row) for row in prepared.get('objects', [])}
        new_ids = {row.id for row in result.objects}
        added, modified, retained_choices, merged = [], [], [], []
        removed = [row for row in previous.values() if row.id not in new_ids]
        for row in result.objects:
            prior = previous.get(row.id)
            if prior:
                row = row.model_copy(update={'asset_id': prior.asset_id})
                if row != prior:
                    modified.append(row)
                if prior.asset_id:
                    retained_choices.append(row)
            else:
                added.append(row)
            merged.append(row)
        token = None
        if sequence.is_current and not source_changed and result.pending_application:
            token = sha256(f'{task.id}:{revision}:{digest}'.encode()).hexdigest()
        review = SceneObjectCandidateReview(task=self.task_read(task), candidate_available=True, revision=revision, source_changed=source_changed,
            is_current=sequence.is_current, applied_revision=result.applied_revision, preview_token=token,
            added=added, removed=removed, modified=modified, retained_choices=retained_choices)
        return review, merged

    async def read_candidate(self, chapter_id: str, sequence_id: str, task_id: str) -> SceneObjectCandidateReview:
        """按身份读取任务状态，可用时提供整批差异。"""
        sequence, _ = await self._scene(chapter_id, sequence_id)
        task = await self._extraction_task(chapter_id, sequence_id, task_id)
        result = self._extraction_result(task)
        if result is None or not result.pending_application and result.applied_revision is None:
            return SceneObjectCandidateReview(task=self.task_read(task), candidate_available=False,
                revision=(sequence.object_preparation or {}).get('revision', 0), source_changed=False,
                is_current=sequence.is_current, added=[], removed=[], modified=[], retained_choices=[])
        review, _ = await self._candidate_plan(sequence, task, result)
        return review

    async def discard_candidate(self, chapter_id: str, sequence_id: str, task_id: str) -> SceneObjectTaskRead:
        """只退出尚未应用的候选，幂等保留任务结果和当前场次准备。"""
        await self._scene(chapter_id, sequence_id, lock=True)
        task = await self._extraction_task(chapter_id, sequence_id, task_id)
        result = self._extraction_result(task)
        if result is None:
            raise HTTPException(409, '此对象提取尚无可退出的候选')
        if result.applied_revision is not None:
            raise RevisionConflict('该对象提取结果已应用，不能退出')
        result.pending_application = False
        task.result = result.model_dump(mode='json')
        await self.db.flush()
        return self.task_read(task)

    async def apply_candidate(self, chapter_id: str, sequence_id: str, task_id: str,
                              body: SceneObjectCandidateApplication) -> SceneObjectCandidateReceipt:
        """在场次写锁内核对预览，并同时保存整批准备和该任务的原回执。"""
        sequence, _ = await self._scene(chapter_id, sequence_id, lock=True)
        task = await self._extraction_task(chapter_id, sequence_id, task_id)
        result = self._extraction_result(task)
        if result is None:
            raise HTTPException(404, '未找到此场次可核对的对象提取结果')
        if not result.pending_application:
            if result.application == body and result.applied_revision is not None:
                return SceneObjectCandidateReceipt(task_id=task.id, revision=result.applied_revision)
            raise RevisionConflict('该对象提取结果已应用或已退出')
        review, merged = await self._candidate_plan(sequence, task, result)
        if not review.is_current:
            raise RevisionConflict('此场次已退出当前划分，不能应用对象候选')
        if review.source_changed:
            raise RevisionConflict('已确认场次原文已变化，请重新提取对象')
        if review.revision != body.expected_revision or review.preview_token != body.preview_token:
            raise RevisionConflict('场次对象准备已更新，请重新核对差异')
        revision = review.revision + 1
        await self._save_preparation(sequence, self._extraction_args(task), merged, revision)
        result.pending_application = False
        result.applied_revision = revision
        result.application = body
        task.result = result.model_dump(mode='json')
        await self.db.flush()
        return SceneObjectCandidateReceipt(task_id=task.id, revision=revision)

    async def _save_preparation(self, sequence: Sequence, args: dict, objects: list[SceneObjectCandidate], revision: int) -> None:
        """沿用准备存储，使既有分镜输入只读取已采用对象。"""
        from sqlalchemy import delete
        previous = {item['id'] for item in (sequence.object_preparation or {}).get('objects', [])}
        removed = previous - {item.id for item in objects}
        if removed:
            await self.db.execute(delete(FileUsage).where(FileUsage.project_id == self.project_id,
                FileUsage.usage_kind == 'directing_reference',
                FileUsage.source_ref.in_([f'scene-object:{sequence.id}:{id_}' for id_ in removed])))
        sequence.object_preparation = {'revision': revision, 'source_version': args['source_version'],
            'source_digest': args['source_digest'], 'explanation_version': args.get('explanation_version'), 'objects': [item.model_dump(mode='json') for item in objects]}

    async def complete_extraction(self, task: Task, result: SceneObjectExtraction) -> SceneObjectExtractionResult:
        """首次适用结果直接交付，其他成功结果保留为待核对候选。"""
        args = self._extraction_args(task)
        await self._lock_sqlite_scene(task.input_snapshot['chapter_id'], task.target_id)
        sequence = await self.db.scalar(select(Sequence).where(Sequence.id == task.target_id,
            Sequence.chapter_id == task.input_snapshot['chapter_id']).with_for_update().execution_options(populate_existing=True))
        if sequence is None:
            raise RevisionConflict('此场次已不可用')
        objects = object_candidates(result, args)
        digest = _source_digest(sequence.source_text, sequence.source['version'], sequence.source_start)
        revision = (sequence.object_preparation or {}).get('revision', 0)
        current_explanation_version = explanation_basis(await self.chapter(sequence.chapter_id))['version']
        if (sequence.is_current and digest == args['source_digest'] and revision == args['preparation_revision'] == 0
                and args.get('explanation_version', source_version('[]'))
                == current_explanation_version):
            await self._save_preparation(sequence, args, objects, 1)
            return SceneObjectExtractionResult(objects=objects, pending_application=False, applied_revision=1)
        return SceneObjectExtractionResult(objects=objects, pending_application=True)
