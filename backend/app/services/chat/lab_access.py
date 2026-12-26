"""实验室短事务在每次实际发送前按原受理身份重查模型、会话及文件。"""

from fastapi import HTTPException

from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.models.llm import ModelCategoryKey
from app.services.generation_canvas.assistant_media import resolve_assistant_media
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.resolver import get_model_by_category, get_provider_by_model_or_id
from app.services.llm.task_dispatch import on_dispatch_loop
from app.services.llm.task_execution import freeze_model_execution
from app.services.studio.experiment_access import require_experiment


async def verify_member(access):
    """资格无法核实与明确失效采用不同响应，均不可继续执行。"""
    try:
        await access.verify_member()
    except (InvalidMembership, MissingIdentity, UnknownUser) as error:
        raise HTTPException(403, 'LAB_ACCESS_DENIED') from error
    except IdentityUnavailable as error:
        raise HTTPException(503, 'LAB_ACCESS_UNAVAILABLE') from error


def text_authorization(access, session_id, model, provider, *, kind='chat', file_ids=(),
                       generation=None, turn_id=None, owner=None):
    """冻结实际选定的模型，工具线程的异步数据库检查仍在原事件循环进行。"""
    authorize, _ = text_binding(access, session_id, model, provider, kind=kind, file_ids=file_ids,
                                generation=generation, turn_id=turn_id, owner=owner)
    return authorize


def text_binding(access, session_id, model, provider, *, kind='chat', file_ids=(),
                 generation=None, turn_id=None, owner=None):
    """同一次解析提供外发核验和不含凭据的可持久化依据。"""
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    basis = freeze_model_execution(model, provider, config)

    async def verify(body):
        await verify_member(access)
        async with access.session() as reader:
            session = await require_experiment(reader, session_id, kind)
            if generation is not None and session.conversation_generation != generation:
                raise HTTPException(409, 'CHAT_COMPACTION_CHANGED')
            if turn_id is not None and (session.active_turn != turn_id
                                        or (session.chat_execution or {}).get('owner') != owner):
                raise HTTPException(409, 'CHAT_TURN_CHANGED')
            current = await get_model_by_category(reader, ModelCategoryKey.text, model_or_id=basis.model_id)
            source = await get_provider_by_model_or_id(reader, current)
            active = resolve_provider_config_from_provider(provider=source, category=ModelCategoryKey.text)
            if (active != config or freeze_model_execution(current, source, active) != basis
                    or (body is not None and body.get('model') != basis.model_name)):
                raise HTTPException(409, 'LAB_MODEL_CHANGED')
            if file_ids and set(await resolve_assistant_media(reader, None, list(file_ids))) != set(file_ids):
                raise HTTPException(403, 'LAB_ATTACHMENT_UNAVAILABLE')

    return on_dispatch_loop(verify), basis
