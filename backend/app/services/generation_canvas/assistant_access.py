"""画布助手只能复用仍有效的本轮资料，不向模型提供身份与授权对象。"""

from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import select

from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.permissions import PermissionUnavailable
from app.core.tenant_access import TenantAccess
from app.models.canvas_assistant import CanvasAssistantSession
from app.services.generation_canvas.assistant_media import ReferenceMedia, resolve_assistant_media
from app.services.generation_canvas.store import CanvasStore
from app.services.studio.project_access import require_project


@dataclass(frozen=True)
class CanvasAgentAccess:
    """主助手、并行子任务与工具共用不可变原范围，各自打开短会话。"""

    access: TenantAccess
    project_id: str | None
    canvas_id: str
    token: str
    references: tuple[tuple[str, int], ...]
    sources: tuple[ReferenceMedia, ...]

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
        evidence = (turn.proposal_receipt or {}).get('_reference_evidence') or []
        if len(evidence) != len(turn.canvas_references or ()):
            break
        required = {(item['canvas_id'], item['revision']) for item in evidence}
        try:
            for source_id, revision in required - references:
                if (await store.get(source_id)).revision != revision:
                    return history, references, sources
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
