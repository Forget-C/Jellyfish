"""Project task-bound storyboard decisions through shared chat sessions."""

from uuid import uuid4

from fastapi import HTTPException

from app.core.contracts.directing.scene_storyboard import StoryboardRetry
from app.core.contracts.task import TERMINAL_TASK_STATUSES, TaskStatus
from app.models.generation_canvas import GenerationCanvas
from app.models.task import Task
from app.schemas.interaction import ChatToolCall, InteractionEvent
from app.schemas.storyboard_interaction import StoryboardDialogueMessage, StoryboardFailureEvidence, StoryboardHistory
from app.services.chapters.explanations import explanation_basis, source_version
from app.services.directing.scene_canvas import SceneCanvasService
from app.services.directing.shooting_explanations import scene_shooting_notes
from app.services.directing.storyboard_confirmation_feedback import interpret_storyboard_feedback, received_feedback, verify_feedback_model
from app.services.directing.storyboard_pending_execution import remaining_output
from app.services.directing.storyboard_replan import approved_draft_revision, shared_scope_for_replan, storyboard_run_args
from app.services.directing.storyboard_structure import diagnose_retained_structure, user_structure_issues
from app.services.directing.store import RevisionConflict
from app.services.generation_canvas.model_options import get_canvas_model_option
from app.services.task_service import AWAITING_STORYBOARD_ANSWER, TaskService, require_task_access, require_task_initiator


def is_storyboard_session(task):
    """Only an admitted interactive new-canvas task can receive these commands."""
    return (task is not None and task.kind == 'directing_storyboard' and task.target_type == 'directing_sequence'
            and 'interactive_initial_revision' in task.input_snapshot)


async def storyboard_session(db, task_id):
    """Resolve the owning project and scene using the ordinary task boundary."""
    task = await db.get(Task, task_id)
    if not is_storyboard_session(task):
        raise HTTPException(404, 'Chat session not found')
    return task


async def answer_storyboard(db, session_id, turn_id, command):
    """Commit the answer and make the same task eligible for Worker execution."""
    if turn_id != session_id:
        raise HTTPException(404, 'Chat turn not found')
    task = await storyboard_session(db, session_id)
    # 解释反馈本身可能外发，须在读取卡片或解释意见前核实原授权。
    await require_task_access(db, task.project_id, task_id=task.id)
    require_task_initiator(db, task)
    if command.feedback_id:
        return await _answer_card_feedback(db, task, command)
    scene, chapter = await SceneCanvasService(db, task.project_id)._scene(  # pylint: disable=protected-access
        task.input_snapshot['chapter_id'], task.target_id, lock=True)
    current_scene = await storyboard_source_matches(db, task, scene, chapter)
    cursor, _ = await TaskService(db).answer_storyboard_question(task.id, command, current_scene=current_scene)
    return task.id, cursor


async def _answer_card_feedback(db, task, command):
    """Interpret a card submission, then lock and recheck the same card before recording it."""
    task_id, project_id = task.id, task.project_id
    scope = (task.input_snapshot['chapter_id'], task.target_id)
    submitted = command.model_dump(mode='json')
    failed = task.status == TaskStatus.failed
    if receipt := _feedback_receipt(task, submitted):
        return receipt
    card = await _feedback_card(db, task, scope, command, failed=failed)

    if not failed:
        initial = await SceneCanvasService(db, project_id)._scene(*scope)  # pylint: disable=protected-access
        await _verify_pending_scene(db, task, *initial, lock=False)

    async def authorize():
        # 解释请求独立于后续决定，发送前重读同一张卡，不跨网络持有事务。
        scene, chapter = await SceneCanvasService(db, project_id)._scene(*scope, lock=True)  # pylint: disable=protected-access
        current = await db.get(Task, task_id, with_for_update=True, populate_existing=True)
        if not is_storyboard_session(current) or current.project_id != project_id or (
                current.input_snapshot['chapter_id'], current.target_id) != scope:
            raise HTTPException(404, 'Chat session not found')
        await require_task_access(db, project_id, task_id=task_id)
        require_task_initiator(db, current)
        if await _feedback_card(db, current, scope, command, failed=failed) != card:
            raise HTTPException(409, '问题或草案版本已更新，请刷新后重试')

        if not failed:
            await _verify_pending_scene(db, current, scene, chapter)
        return current

    result = None
    if command.opinion:
        result = await interpret_storyboard_feedback(
            db, task.input_snapshot['model_execution_basis'], card, command.opinion, authorize,
            submitted, output=None if failed else remaining_output(task),
            received=received_feedback(task, submitted, card, failed=failed))
    scene, chapter = await SceneCanvasService(db, project_id)._scene(*scope, lock=True)  # pylint: disable=protected-access
    task = await db.get(Task, task_id, with_for_update=True, populate_existing=True)
    await require_task_access(db, task.project_id, task_id=task.id)
    require_task_initiator(db, task)
    if receipt := _feedback_receipt(task, submitted):
        return receipt
    if await _feedback_card(db, task, scope, command, failed=failed) != card:
        raise HTTPException(409, '问题或草案版本已更新，请刷新后重试')
    if command.opinion:
        await verify_feedback_model(db, task.input_snapshot["model_execution_basis"])
    if failed:
        return await _handle_failed_feedback(db, task, scope, command, card, result)
    await _verify_pending_scene(db, task, scene, chapter)
    return await _handle_pending_feedback(db, task, command, result)


async def _verify_pending_scene(db, task, scene, chapter, *, lock=True):
    canvas = await db.get(GenerationCanvas, task.input_snapshot['canvas_id'], with_for_update=lock, populate_existing=True)
    if (not await storyboard_source_matches(db, task, scene, chapter)
            or not canvas or canvas.revision != task.input_snapshot['interactive_initial_revision']):
        raise HTTPException(409, '问题或草案版本已更新，请刷新后重试')


def _feedback_receipt(task, submitted):
    state = task.storyboard_interaction or {}
    if previous := state.get('feedback_receipts', {}).get(submitted['feedback_id']):
        if previous['command'] != submitted:
            raise HTTPException(409, '该提交已用于其他卡片意见，请重新核对')
        return previous.get('turn_id', task.id), previous['cursor']
    # 即使会话还未写入，已外发的意见标识也不能被直接决定覆盖。
    progress = task.execution_progress or {}
    if not submitted.get('opinion') and any(submitted['feedback_id'] in progress.get(group, {})
                                            for group in ('confirmation_feedback', 'failure_feedback')):
        raise HTTPException(409, '该提交已用于其他卡片意见，请重新核对')
    if previous := state.get('answers', {}).get(submitted['question_id']):
        answer = {key: value for key, value in submitted.items() if key != 'feedback_id'}
        if previous['answer'] == answer:
            return task.id, previous['cursor']
    return None


async def _feedback_card(db, task, scope, command, *, failed):
    state = task.storyboard_interaction or {}
    if failed:
        if command.action not in ('opinion', 'reject'):
            raise HTTPException(422, '请使用所见建议的确认入口')
        if command.opinion and len(command.opinion) > 2000:
            raise HTTPException(422, '纠错意见最多 2000 字。')
        if task.status != TaskStatus.failed or state.get('failed_suggestion') == 'closed':
            raise HTTPException(409, '处理建议已变化，请重新核对')
        current = state.get('failed_suggestion')
        identity = f'{task.id}:regenerate' if current == 'regenerate' else task.id
        from app.services.directing.scene_storyboard import SceneStoryboardService
        try:
            preview = await SceneStoryboardService(db, task.project_id).read_storyboard_retry_basis(*scope, task.id)
        except RevisionConflict as error:
            raise HTTPException(409, str(error)) from error
        if (identity, preview.basis.token) != (command.question_id, command.draft_revision):
            raise HTTPException(409, '处理建议已变化，请重新核对')
        return {'issues': [item.model_dump() for item in preview.user_issues], 'reason': task.error_message,
                'local_repair': bool(preview.structure_only and (preview.local_correction or len(preview.structure_options) == 1) and not current),
                'can_regenerate': not (preview.production_only or preview.review_only or preview.prompt_only)}
    card = state.get('pending')
    if (task.stage != AWAITING_STORYBOARD_ANSWER or task.cancel_requested_at or not card
            or (card['id'], card['draft_revision']) != (command.question_id, command.draft_revision)):
        raise HTTPException(409, '问题或草案版本已更新，请刷新后重试')
    return card


async def _handle_failed_feedback(db, task, scope, command, card, result):
    service = TaskService(db)
    next_suggestion = None
    reply = result.reply if result else ''
    if command.action == 'reject' or result.intent == 'expand':
        can_offer = card['local_repair'] and card['can_regenerate'] and (
            command.action == 'reject' or result.retry == 'regenerate')
        next_suggestion = 'regenerate' if can_offer else 'closed' if command.action == 'reject' else None
        if can_offer:
            reply = '已提出重新生成整份分镜的方案，请先核对所有受影响的镜头。'
        else:
            reply = ('已拒绝建议。当前没有可执行的替代方案，已保留失败记录和草案，请核对原文或对象依据。'
                     if command.action == 'reject' else '当前只有卡片上已核实的处理方式，请核对该建议和影响范围。')
    elif result.intent == 'revise' and card['local_repair']:
        from app.services.directing.scene_storyboard import SceneStoryboardService
        try:
            task_read = await SceneStoryboardService(db, task.project_id).retry_storyboard(*scope, task.id, StoryboardRetry(
                request_id=command.feedback_id, basis_token=command.draft_revision, correction_notes=command.opinion))
        except RevisionConflict as error:
            raise HTTPException(409, str(error)) from error
        state = task.storyboard_interaction or {}
        cursor = len(state.get('events', []))
        task.storyboard_interaction = {**state, 'feedback_receipts': {**state.get('feedback_receipts', {}), command.feedback_id: {
            'command': command.model_dump(mode='json'), 'turn_id': task_read.task_id, 'cursor': cursor,
        }}}
        return task_read.task_id, cursor
    submitted = command.model_dump(mode='json')
    cursor = await service.record_storyboard_feedback(task, command.feedback_id, submitted, reply or
        '该意见无法用于当前的重试方式。请核对所见建议或说明需要先澄清的事项。', failed_suggestion=next_suggestion)
    return task.id, cursor


async def _handle_pending_feedback(db, task, command, result):
    service = TaskService(db)
    if result is None or result.intent == 'revise':
        cursor, _ = await service.answer_storyboard_question(task.id, command, current_scene=True)
        state = task.storyboard_interaction
        task.storyboard_interaction = {**state, 'feedback_receipts': {
            **state.get('feedback_receipts', {}), command.feedback_id: {
                'command': command.model_dump(mode='json'), 'cursor': cursor}}}
        return task.id, cursor
    next_card = await _expanded_card(db, task, result.change) if result.intent == 'expand' and result.change else None
    reply = result.reply if result.intent != 'expand' else (
        '请先核对新方案以及扩大后的影响范围。' if next_card else '暂时无法核实这项范围变更，请明确涉及的镜头与具体处理。')
    cursor = await service.record_storyboard_feedback(task, command.feedback_id, command.model_dump(mode='json'),
                                                       reply, pending=next_card)
    return task.id, cursor


def _expansion_basis(task, checkpoint, pending, kind):
    if 'document' in checkpoint:
        draft = (checkpoint.get('review_draft') or {}).get('shots', [])
        return (draft, None) if draft and approved_draft_revision(checkpoint) == pending['draft_revision'] else None
    if kind not in ('retime', 'change_model', 'change_shooting', 'change_reference'):
        return None
    structure = shared_scope_for_replan(task, checkpoint, pending['draft_revision'])
    if not structure or not structure.candidate:
        return None
    return structure.candidate.model_dump(mode='json')['shots'], structure


async def _expanded_card(db, task, change):
    pending = task.storyboard_interaction['pending']
    checkpoint = task.result or {}
    if not (basis := _expansion_basis(task, checkpoint, pending, change.kind)):
        return None
    draft, structure = basis
    selected = set(change.shot_ids)
    if not selected <= {shot['id'] for shot in draft} or not selected.intersection(pending['shot_ids']):
        return None
    try:
        models = {}
        capability = None
        if change.kind == 'change_model':
            option = await get_canvas_model_option(db, change.model_id)
            if option.category != 'video' or not option.capability:
                return None
            capability = option.capability.model_dump(mode='json')
            models[option.id] = {'name': option.name}
        suggestion = change.describe(draft, storyboard_run_args(task, checkpoint), models=models)
    except (HTTPException, ValueError):
        return None
    effect = change.effect()
    state = task.storyboard_interaction or {}
    if state.get('pending_proposal') == effect or any(entry.get('proposal') == effect for entry in state.get('answers', {}).values()):
        return None
    impact = '、'.join(f'镜头 {index}' for index, shot in enumerate(draft, 1) if shot['id'] in selected)
    if structure:
        suggestion = structure.suggestion + suggestion
        impact = structure.impact + '另有拍摄调整涉及' + impact + '。'
    return {'question': {**pending, 'id': uuid4().hex, 'alternatives': [],
                         'question': '你提出了超出原建议范围的调整，请先核对新方案。' + pending['question'],
                         'impact': impact, 'suggestion': suggestion, 'shot_ids': change.shot_ids},
            'proposal': effect, 'capability': capability,
            **({'phase': 'structure_replan'} if structure else {})}


async def storyboard_source_matches(db, task, scene, chapter):
    """Compare the frozen creative evidence under the caller's scene lock."""
    args = task.input_snapshot['run_args']
    return (scene.is_current and args['source_version'] == source_version(chapter.raw_text)
            and (args['source_start'], args['script_text']) == (scene.source_start, scene.source_text)
            and args['source_explanations'] == explanation_basis(chapter)['items']
            and args['shooting_notes'] == await scene_shooting_notes(db, scene))


def _failure_evidence(task):
    if task.status != TaskStatus.failed:
        return None
    result = task.result or {}
    saved = result.get('storyboard_structure') or {}
    args = task.input_snapshot['run_args']
    issues = []
    if saved.get('draft'):
        current = diagnose_retained_structure(saved, args)
        issues = [issue for issue in user_structure_issues(current, args['objects'], source_text=args['script_text'])
                  if issue['title'] not in ('上次纠错未采用', '需要调整处理方式')]
    draft = saved.get('draft') or result.get('review_draft')
    return StoryboardFailureEvidence(stop_reason=task.error_message or result.get('application_error'), issues=issues,
                                    draft_retained=bool(draft), shot_count=len(draft['shots']) if draft else None,
                                    diagnostics=saved.get('attempt_issues', []))


def storyboard_snapshot(task, *, include_failure=True):
    """Read history and its cursor from a single committed task row."""
    state = task.storyboard_interaction or {}
    events = state.get('events', [])
    pending = state.get('pending') if task.stage == AWAITING_STORYBOARD_ANSWER else None
    calls = {event['payload']['id']: event['payload'] for event in events if event['type'].startswith('tool.')}
    answers = state.get('answers', {})
    messages = [_answered_message(event['payload'], answers) for event in events if event['type'] == 'storyboard.message']
    if task.target_type == 'storyboard_draft' and task.status == TaskStatus.succeeded and (
            task.result or {}).get('unresolved_replan') and task.result.get('decision_reason'):
        messages.append(StoryboardDialogueMessage(id=task.id, role='assistant', text=task.result['decision_reason']))
    feedback_started_without_history = any(item['cursor'] == 0 for item in state.get('feedback_receipts', {}).values())
    if (not state or feedback_started_without_history) and task.status in TERMINAL_TASK_STATUSES:
        # Tasks completed before dialogue storage still have their original domain result.
        result = task.result or {}
        text = task.error_message or result.get('application_error')
        if not text:
            saved = task.status == TaskStatus.succeeded and result.get('review_state') == 'passed' and not (
                task.input_snapshot.get('review_exact_plan') or task.input_snapshot.get('review_targeted_repair'))
            text = '分镜已通过审查并保存。' if saved else '分镜尚未写入画布，请核对处理结果。'
        messages.insert(0, StoryboardDialogueMessage(id=task.id, role='assistant', text=text))
    return len(events), StoryboardHistory(pending_question=pending, tool_calls=list(calls.values()), messages=messages,
                                          failed_suggestion=state.get('failed_suggestion'),
                                          failure=_failure_evidence(task) if include_failure else None)


async def storyboard_conversation_snapshot(db, task):
    """Prepend committed replies from retries in this canvas, keeping the active cursor task-local."""
    cursor, history = storyboard_snapshot(task)
    preceding = []
    seen = {task.id}
    retry_of = task.retry_of_task_id
    while retry_of and retry_of not in seen:
        previous = await db.get(Task, retry_of)
        if (not is_storyboard_session(previous) or previous.project_id != task.project_id
                or previous.target_id != task.target_id
                or previous.input_snapshot['canvas_id'] != task.input_snapshot['canvas_id']):
            break
        seen.add(previous.id)
        _, earlier = storyboard_snapshot(previous, include_failure=False)
        if failure := _failure_evidence(previous):
            details = [issue.explanation for issue in failure.issues if issue.title != '待定位的问题']
            index = next((index for index, message in enumerate(earlier.messages)
                          if message.role == 'assistant' and message.text == failure.stop_reason), None)
            if details and index is not None:
                outcome = earlier.messages[index]
                earlier.messages[index] = outcome.model_copy(update={'result_details': [*outcome.result_details, *details]})
        preceding.append(earlier.messages)
        retry_of = previous.retry_of_task_id
    history.messages = [message for attempt in reversed(preceding) for message in attempt] + history.messages
    return cursor, history


def _answered_message(payload, answers):
    if (payload['role'] == 'user' and payload.get('question_resolved') is not False
            and (answer := answers.get(payload.get('question_id')))):
        return {**payload, 'answered_question': answer['question']}
    return payload


async def storyboard_event_page(db, task_id, after):
    """Read persisted public events without exposing task checkpoint fields."""
    task = await storyboard_session(db, task_id)
    state = task.storyboard_interaction or {}
    events = state.get('events', [])
    answers = state.get('answers', {})
    page = []
    for cursor, event in enumerate(events[after:after + 100], start=after + 1):
        kind, payload = event['type'], event['payload']
        if kind.startswith('tool.'):
            payload = ChatToolCall.model_validate(payload)
        elif kind == 'storyboard.message':
            payload = _answered_message(payload, answers)
        page.append(InteractionEvent(session_id=task_id, turn_id=task_id, cursor=cursor, type=kind, payload=payload))
    return page
