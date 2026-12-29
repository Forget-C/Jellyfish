"""画布助手只能复用仍有效的本轮资料，不向模型提供身份与授权对象。"""

import asyncio
from dataclasses import dataclass, field

from fastapi import HTTPException
from sqlalchemy import select

from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.permissions import PermissionUnavailable
from app.core.tenant_access import TenantAccess
from app.models.canvas_assistant import CanvasAssistantSession
from app.services.generation_canvas.assistant_execution import reserve_reply
from app.services.generation_canvas.assistant_media import ReferenceMedia, resolve_assistant_media
from app.services.generation_canvas.store import CanvasStore
from app.models.llm import ModelCategoryKey
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.resolver import get_model_by_category, get_provider_by_model_or_id
from app.services.llm.task_execution import freeze_model_execution, without_model_credentials
from app.services.studio.project_access import require_project


MODEL_CHANGED = 'ASSISTANT_MODEL_CHANGED'


class AssistantDispatch:
    """画布及方案共用的外发核权、模型冻结和执行预占。"""

    access: TenantAccess
    progress_lock: asyncio.Lock

    async def lock_session(self, db):
        raise NotImplementedError

    async def verify(self):
        raise NotImplementedError

    def dispatch(self, model, provider, budget=None, caps=None, *, compact=None, received=None):
        """绑定到传输层，子 Agent、压缩和自动重试沿用原模型及取材范围。"""
        config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
        basis = freeze_model_execution(model, provider, config)
        model_basis = CanvasStore.command_digest(basis.model_dump(mode='json'))
        if received and received['model'] != model_basis:
            raise HTTPException(409, MODEL_CHANGED)

        async def authorize(body):
            if body.get('model') != basis.model_name or without_model_credentials(body) != body:
                raise HTTPException(403, 'Unexpected assistant model input')
            async with self.progress_lock, self.access.session() as db:
                # 取得进展锁和会话行锁后才核权并读取模型。独立审批已由审批事务锁定。
                session = None
                if caps or compact:
                    session = await self.lock_session(db)
                await self.verify()
                try:
                    item = await get_model_by_category(db, ModelCategoryKey.text, model_or_id=basis.model_id)
                    owner = await get_provider_by_model_or_id(db, item)
                    current = resolve_provider_config_from_provider(provider=owner, category=ModelCategoryKey.text)
                except HTTPException as error:
                    raise HTTPException(error.status_code, MODEL_CHANGED) from error
                if current != config or freeze_model_execution(item, owner, current) != basis:
                    raise HTTPException(409, MODEL_CHANGED)
                if budget:
                    budget.check()
                if compact:
                    return await compact(db, session, body, basis.model_id)
                if caps:
                    return await reserve_reply(self, db, session, body, caps, basis.model_id, model_basis)
            return None

        return authorize


@dataclass(frozen=True)
class CanvasAgentAccess(AssistantDispatch):
    """主助手、并行子任务与工具共用不可变原范围，各自打开短会话。"""

    access: TenantAccess
    project_id: str | None
    canvas_id: str
    token: str | None
    references: tuple[tuple[str, int], ...]
    sources: tuple[ReferenceMedia, ...]

    progress_lock: asyncio.Lock = field(default_factory=asyncio.Lock, compare=False)

    async def lock_session(self, db):
        """锁定画布会话，确保预占和结算落在同一记录。"""
        return await db.get(CanvasAssistantSession, self.canvas_id, with_for_update=True)

    def turn_scope(self, session, request_id):
        return f"canvas:{self.canvas_id}:{session.conversation_generation}:{request_id}"

    async def verify(self):
        """先重核会话主人与租约，再判断外部画布和媒体是否仍可用。"""
        try:
            await self.access.verify_member()
            async with self.access.session() as db:
                store = CanvasStore(db, self.project_id)
                await store.ensure_access(self.canvas_id)
                if self.project_id:
                    await require_project(db, self.project_id, 'execute')
                lease = await db.scalar(select(CanvasAssistantSession.pending_token).where(
                    CanvasAssistantSession.canvas_id == self.canvas_id))
                if lease != self.token:
                    raise HTTPException(409, 'Canvas assistant reply lease expired')
                for source_id, revision in self.references:
                    if (await store.get(source_id)).revision != revision:
                        raise HTTPException(409, 'Referenced canvas has changed')
                if self.sources:
                    current = await resolve_assistant_media(db, self.project_id, [s.file_id for s in self.sources])
                    if any(current.get(s.file_id) != s for s in self.sources):
                        raise HTTPException(409, 'Referenced media has changed')
        except (MissingIdentity, UnknownUser, InvalidMembership) as exc:
            raise HTTPException(403, 'Canvas assistant access denied') from exc
        except (IdentityUnavailable, PermissionUnavailable) as exc:
            raise HTTPException(503, 'Canvas assistant access unavailable') from exc


async def reusable_history(store, turns, selected=None):
    """旧工具与回复共享依据。无法分离受影响的后续对话时，从最后一个安全前缀继续。"""
    history, references, sources = [], set(), {}
    for turn in turns:
        if selected is not None and (turn.canvas_references or turn.attachments or
                any(card['id'] not in selected for card in (turn.context or {}).get('cards', ()))):
            break
        # 历史回执固定当时的名称和版本。仅更名不使旧回执失效，来源或所引卡片缺失则停止复用。
        required = set()
        try:
            for reference in turn.canvas_references or ():
                canvas = await store.get(reference['canvas_id'])
                available = {card['id'] for card in canvas.document.get('cards', ())}
                if not available.issuperset(reference['card_ids']):
                    return history, references, sources
                required.add((canvas.id, canvas.revision))
        except HTTPException as exc:
            if exc.status_code not in (403, 404):
                raise
            break
        files = {item['file_id'] for item in turn.attachments or () if item['observation'] != 'unavailable'}
        current = await resolve_assistant_media(store.db, store.project_id, list(files - sources.keys()))
        if files - sources.keys() - current.keys():
            break
        references.update(required)
        sources.update(current)
        history.append(turn)
    return history, references, sources
