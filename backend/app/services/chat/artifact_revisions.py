"""Resolve previous laboratory outputs to their original generation inputs within one conversation."""
from typing import Literal

from fastapi import HTTPException
from langchain.tools import ToolRuntime, tool
from sqlalchemy import select

from app.core.contracts.generation import (
    FrozenGenerationConfig, GenerationModality, GenerationSubmitRequest,
    ImageGenerationOperationInput, VideoGenerationOperationInput,
)
from app.core.contracts.model_execution import ModelExecutionBasis
from app.core.integrations.media_provider import ProviderDataError
from app.models.llm import Model, ModelCategoryKey
from app.models.experiment_sessions import ExperimentMessage, ExperimentSessionEvent
from app.models.studio_prompts_files_timeline import FileItem
from app.models.task import Task, TaskOutput
from app.schemas.studio.lab_chat import ArtifactOption, ArtifactQuestion
from app.services.generation.media_execution import load_media_inputs
from app.services.llm.task_execution import frozen_model_basis, resolve_task_model_execution
from app.services.studio.experiment_messages import LAB_PROGRESS_KEY
from app.services.studio.file_access import file_condition
from app.services.studio.session_events import append_session_event


class ArtifactQuestionPending(Exception):
    """The turn has a durable question and must wait for its answer."""


async def historical_artifacts(db, session_id, turn_id, *, selected_file=None):
    """List only archived, live outputs of earlier tasks owned by this session."""
    query = (select(Task.id, FileItem.id, FileItem.type, FileItem.name,
                    Task.input_snapshot['execution_prompt'].as_string(),
                    ExperimentMessage.sequence, TaskOutput.ordinal)
        .select_from(ExperimentMessage).join(Task, Task.id == ExperimentMessage.task_id)
        .join(TaskOutput, TaskOutput.task_id == Task.id).join(FileItem, FileItem.id == TaskOutput.file_id)
        .where(ExperimentMessage.session_id == session_id, ExperimentMessage.role == 'task',
               ExperimentMessage.payload['turn_id'].as_string() != turn_id,
               Task.target_type == 'experiment_session', Task.target_id == session_id,
               Task.status == 'succeeded', Task.target_removed.is_(False),
               FileItem.type.in_(('image', 'video')), FileItem.deleted_at.is_(None),
               FileItem.delete_requested_at.is_(None), await file_condition(db))
        .order_by(ExperimentMessage.sequence, TaskOutput.ordinal))
    if selected_file is not None:
        query = query.where(FileItem.id == selected_file).with_for_update()
    rows = await db.execute(query)
    return [ArtifactOption(task_id=task_id, file_id=file_id, modality=kind, name=name,
                           prompt=prompt or '', sequence=sequence, ordinal=ordinal)
            for task_id, file_id, kind, name, prompt, sequence, ordinal in rows]


async def verify_inspected_outputs(db, session):
    """解读素材后仍须保有相同输出的访问权，文件存在不能替代已撤回的归档。"""
    for file_id, source in (session.chat_execution or {}).get('inspected_outputs', {}).items():
        current = await historical_artifacts(db, session.id, session.active_turn, selected_file=file_id)
        if not any([item.task_id, item.ordinal, item.modality] == source for item in current):
            raise HTTPException(422, 'CHAT_ARTIFACT_UNAVAILABLE')


async def user_turn(db, session_id, turn_id, *, refresh=False):
    return await db.scalar(select(ExperimentMessage).where(
        ExperimentMessage.session_id == session_id, ExperimentMessage.role == 'user',
        ExperimentMessage.payload['turn_id'].as_string() == turn_id).with_for_update().execution_options(populate_existing=refresh))


async def verify_revision_source(db, session_id, source, request):
    """在新任务受理事务内重核归档身份与原服务，不能借同名模型切换服务。"""
    task = await db.scalar(select(Task).join(TaskOutput, TaskOutput.task_id == Task.id)
        .join(FileItem, FileItem.id == TaskOutput.file_id)
        .where(Task.id == source.task_id, Task.target_type == 'experiment_session', Task.target_id == session_id,
               Task.status == 'succeeded', Task.target_removed.is_(False),
               TaskOutput.ordinal == source.ordinal, FileItem.id == source.file_id,
               FileItem.type == source.modality, FileItem.deleted_at.is_(None),
               FileItem.delete_requested_at.is_(None), await file_condition(db)).with_for_update())
    if task is None:
        raise HTTPException(422, 'CHAT_ARTIFACT_UNAVAILABLE')
    snapshot = task.input_snapshot
    if 'execution_config' in snapshot:
        try:
            frozen = FrozenGenerationConfig.model_validate(snapshot['execution_config'])
            if frozen.runtime_model_id != request.model_id:
                raise ValueError('model_id')
            await resolve_task_model_execution(db, frozen_model_basis(frozen),
                                               ModelCategoryKey(source.modality), for_dispatch=True)
        except (ProviderDataError, ValueError) as error:
            raise HTTPException(409, 'LAB_MODEL_CHANGED') from error
    else:
        # 旧任务只记录了模型 ID 和型号。
        model = await db.get(Model, request.model_id, with_for_update=True)
        if not model or model.name != snapshot.get('model_name'):
            raise HTTPException(409, 'LAB_MODEL_CHANGED')


def _validate_changes(modality, changes):
    """先按对应模态的输入契约检查差量，避免为任何候选都不支持的修订提问。"""
    if 'kind' in changes:
        raise HTTPException(422, 'Invalid revision parameters')
    try:
        if modality == 'image':
            ImageGenerationOperationInput.model_validate(changes)
        else:
            # 未改比例时由原视频提供，预检只核对本次传入的字段。
            VideoGenerationOperationInput.model_validate({'ratio': None, **changes})
    except ValueError as error:
        raise HTTPException(422, 'Invalid revision parameters') from error


async def _answered_source(db, session_id, turn_id, question_id, file_id):
    """首次作答、查回和执行均按原问题核对输出，文件不能转指其他任务或序位。"""
    question = await db.scalar(select(ExperimentSessionEvent.payload).where(
        ExperimentSessionEvent.session_id == session_id, ExperimentSessionEvent.turn_id == turn_id,
        ExperimentSessionEvent.kind == 'question.asked', ExperimentSessionEvent.payload['id'].as_string() == question_id))
    offered = [o for o in (question or {}).get('options', []) if o['file_id'] == file_id]
    current = await historical_artifacts(db, session_id, turn_id, selected_file=file_id)
    if len(offered) != 1 or len(current) != 1 or offered[0] != current[0].model_dump():
        raise HTTPException(422, 'CHAT_ARTIFACT_UNAVAILABLE')
    return current[0]


def revision_tool(media):
    @tool
    async def revise_artifact(runtime: ToolRuntime, modality: Literal['image', 'video'], changes: dict,
                              source_file_id: str | None = None, prompt: str | None = None,
                              submit_only: bool = False):
        """Revise a previous output using its original model, prompt and references. Supply only changed generation parameters.
        Specify source_file_id only for an unambiguous reference; omit it for the user to choose among possible outputs."""
        async with media.sessions.begin() as db:
            session = await media.require_active(db)
            user = await user_turn(db, media.session_id, media.turn_id)
            selected = (user.payload.get('artifact_answers') or {}).get(runtime.tool_call_id)
            if selected:
                options = [await _answered_source(db, media.session_id, media.turn_id, runtime.tool_call_id, selected)]
            else:
                options = await historical_artifacts(db, media.session_id, media.turn_id)
            options = [o for o in options if o.modality == modality and (not source_file_id or o.file_id == source_file_id)]
            # 答案只携带文件 ID，多个序位共用文件时无法安全接回原任务。
            if not options or len({o.file_id for o in options}) != len(options):
                raise HTTPException(422, 'CHAT_ARTIFACT_UNAVAILABLE')
            _validate_changes(modality, changes)
            if len(options) > 1:
                question = ArtifactQuestion(id=runtime.tool_call_id, options=options)
                # Persist the question and release the worker lease atomically. A late
                # heartbeat or tool result from the old owner must not reclaim this turn.
                await media.pause_tool(db, session, runtime.tool_call_id)
                session.chat_lease_until = None
                session.chat_execution = {**session.chat_execution, 'owner': None}
                if user.payload.get('artifact_question') != question.model_dump():
                    user.payload = {**user.payload, 'artifact_question': question.model_dump()}
                    await append_session_event(db, media.session_id, media.turn_id, 'question.asked', question.model_dump())
                await db.commit()
                raise ArtifactQuestionPending()
            source = options[0]
            task = await db.get(Task, source.task_id)
            try:
                basis, _ = await load_media_inputs(db, task)
            except (ProviderDataError, ValueError) as error:
                raise HTTPException(422, '原任务输入或参考不可用') from error
            original = basis.operation_input
            request = GenerationSubmitRequest(model_id=basis.model_id,
                execution_prompt=basis.execution_prompt if prompt is None else prompt, media=basis.media,
                operation_input={**original.model_dump(), **changes})
        return await media.execute(runtime.tool_call_id, 'revise_artifact', GenerationModality(modality),
                                   request, submit_only, source=source)
    return revise_artifact


async def record_answer(db, session, turn_id, answer, row):
    """Commit one validated choice under the session lock before resuming the graph."""
    answers = row.payload.get('artifact_answers', {})
    prior = answers.get(answer.question_id)
    if prior is not None:
        if prior != answer.file_id:
            raise HTTPException(409, 'Conflicting answer')
        await _answered_source(db, session.id, turn_id, answer.question_id, prior)
        return False
    question = row.payload.get('artifact_question')
    if session.active_turn != turn_id or not question or question['id'] != answer.question_id:
        raise HTTPException(409, 'Chat question no longer active')
    if not any(o['file_id'] == answer.file_id for o in question['options']):
        raise HTTPException(422, 'CHAT_ARTIFACT_UNAVAILABLE')
    await _answered_source(db, session.id, turn_id, answer.question_id, answer.file_id)
    # 接回前重核原轮次，不能先把选择写成已答再发现原服务或工具能力失效。
    await verify_inspected_outputs(db, session)
    try:
        basis = ModelExecutionBasis.model_validate(row.payload[LAB_PROGRESS_KEY].get('model'))
        await resolve_task_model_execution(db, basis, ModelCategoryKey.text, for_dispatch=True)
    except (ProviderDataError, ValueError) as error:
        raise HTTPException(409, 'LAB_MODEL_CHANGED') from error
    row.payload = {**row.payload, 'artifact_question': None,
                   'artifact_answers': {**answers, answer.question_id: answer.file_id}}
    await append_session_event(db, session.id, turn_id, 'question.answered', answer.model_dump())
    return True
